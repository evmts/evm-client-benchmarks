import { describe, expect, test } from "bun:test";
import {
  validateClientResult,
  validateSuiteParity,
  type BlockParityWitness,
  type ClientBenchmarkResultFile,
  type ClientConfigurationResult,
} from "../src/schema.ts";

const ROOT_A = "0x1111111111111111111111111111111111111111111111111111111111111111";
const ROOT_B = "0x2222222222222222222222222222222222222222222222222222222222222222";
const RCPT_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const RCPT_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

export function makeBlockWitnesses(): BlockParityWitness[] {
  return [
    { blockNumber: 24_000_000, stateRoot: ROOT_A, receiptsRoot: RCPT_A, gasUsed: 18_500_000, status: "VALID" },
    { blockNumber: 24_000_001, stateRoot: ROOT_B, receiptsRoot: RCPT_B, gasUsed: 21_000_000, status: "VALID" },
  ];
}

export function makeClientConfig(
  id: string,
  role: "default" | "tuned",
  warmMgas: number,
  coldMgas: number,
  blocks: readonly BlockParityWitness[] = makeBlockWitnesses(),
): ClientConfigurationResult {
  const first = blocks[0]!;
  const last = blocks[blocks.length - 1]!;
  return {
    id,
    role,
    label: role === "default" ? "Official Default" : `Tuned (${id})`,
    version: "v1.17.11",
    commitSha: "0123456789abcdef0123456789abcdef01234567",
    toolchain: "go1.25.0",
    dbBackend: "PathDB + Pebble",
    buildFlags: ["go build ./cmd/geth"],
    cliFlags: role === "default" ? ["--state.scheme=path"] : ["--state.scheme=path", "--cache=16384"],
    justification:
      role === "default"
        ? "Official production flags from upstream documentation with synchronous state-root verification."
        : "Expands in-memory state cache and tunes GC at the trade-off of higher cgroup v2 Peak RSS.",
    parity: {
      allValid: true,
      verifiedBlockCount: blocks.length,
      startBlock: first.blockNumber,
      endBlock: last.blockNumber,
      finalStateRoot: last.stateRoot,
      finalReceiptsRoot: last.receiptsRoot,
      blocks,
    },
    coldIo: {
      dropCachesVerified: true,
      minMs: 25,
      p50Ms: 60,
      p95Ms: 140,
      p99Ms: 190,
      maxMs: 240,
      mgasPerSec: coldMgas,
      peakRssBytes: 12_000_000_000,
      diskSizeBytes: 850_000_000_000,
      nvmeReadBytes: 4_500_000_000,
      nvmeWriteBytes: 1_200_000_000,
    },
    warmSteadyState: {
      minMs: 12,
      p50Ms: 28,
      p95Ms: 65,
      p99Ms: 88,
      maxMs: 115,
      mgasPerSec: warmMgas,
      peakRssBytes: 14_000_000_000,
      diskSizeBytes: 850_000_000_000,
      nvmeReadBytes: 350_000_000,
      nvmeWriteBytes: 1_100_000_000,
    },
  };
}

export function makeClientResult(
  clientId: string,
  clientName: string,
  clientRepo: string,
  warmBase = 200,
  coldBase = 100,
  extraTuned = 0,
): ClientBenchmarkResultFile {
  const configs: ClientConfigurationResult[] = [
    makeClientConfig(`${clientId}-default`, "default", warmBase, coldBase),
    makeClientConfig(`${clientId}-tuned`, "tuned", warmBase * 1.25, coldBase * 1.15),
  ];
  for (let i = 0; i < extraTuned; i++) {
    configs.push(makeClientConfig(`${clientId}-tuned-${i + 2}`, "tuned", warmBase * (1.35 + i * 0.1), coldBase * 1.2));
  }
  return {
    schemaVersion: "1.0",
    clientId,
    clientName,
    clientRepo,
    recordedAt: "2026-12-05T14:00:00Z",
    track: "mainnet-1000",
    hardfork: "Osaka",
    hardware: {
      profile: "eip-7870-attester",
      hostId: "nyc-01",
      cpuModel: "AMD EPYC 9354P",
      cpuCores: 16,
      ramGiB: 64,
      cgroupMemoryLimitGiB: 48,
      nvmeModel: "Micron 7450 PRO 4TB NVMe",
      kernel: "Linux 6.12.0",
      cpuPinned: true,
      pruningMode: "full-standard",
      preSyncedHeight: 23_999_999,
    },
    configs,
  };
}

describe("0-diff stateRoot, receiptsRoot, Engine VALID & fairness parity gate", () => {
  test("accepts a valid multi-client suite (geth + reth + reth-guillotine with 3 configs)", () => {
    const geth = makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum", 180, 90);
    const reth = makeClientResult("reth", "Reth (revm)", "https://github.com/paradigmxyz/reth", 260, 125);
    const rg = makeClientResult("reth-guillotine", "Reth + Guillotine", "https://github.com/evmts/guillotine", 340, 145, 1);

    const report = validateSuiteParity([geth, reth, rg]);
    expect(report.valid).toBe(true);
    expect(report.clientCount).toBe(3);
    expect(report.configCount).toBe(7);
    expect(report.verifiedBlocks).toBe(14);
  });

  test("equal counts and endpoints still require identical interior selections across all configs", () => {
    const geth = makeClientResult("geth", "Geth", "https://github.com/ethereum/go-ethereum");
    const reth = makeClientResult("reth", "Reth", "https://github.com/paradigmxyz/reth");
    // Every config keeps both endpoints and two of four interior heights. Shared
    // heights always agree, so only the window check can reject a different pair.
    const interior = [1, 2, 3, 4];
    const pairs = interior.flatMap((lo, i) => interior.slice(i + 1).map((hi) => [lo, hi] as const));
    const choices = pairs.flatMap((base) => pairs.map((tuned) => [base, tuned] as const));
    function config(role: "default" | "tuned", pair: readonly [number, number]) {
      const blocks = [0, ...pair, 5].map((i) => ({
        blockNumber: Number.MAX_SAFE_INTEGER - 5 + i,
        stateRoot: ROOT_A,
        receiptsRoot: RCPT_A,
        gasUsed: 21_000 + i,
        status: "VALID" as const,
      }));
      return makeClientConfig(role, role, 200, 100, blocks);
    }

    let accepted = 0;
    let rejected = 0;
    for (const [a, b] of choices) {
      for (const [c, d] of choices) {
        const report = validateSuiteParity([
          { ...geth, configs: [config("default", a), config("tuned", b)] },
          { ...reth, configs: [config("default", c), config("tuned", d)] },
        ]);
        const selection = [a, b, c, d].map((pair) => pair.join(","));
        const context = selection.join("/");
        const expectedIssues = ["geth/tuned", "reth/default", "reth/tuned"]
          .filter((_, i) => selection[i + 1] !== selection[0])
          .map((id) => `cross_client_consensus:${id}.parity.blocks`);
        const issues = report.issues.map(({ category, path }) => `${category}:${path}`).sort();
        expect(report.valid, context).toBe(new Set(selection).size === 1);
        expect(report.verifiedBlocks, context).toBe(16);
        expect(issues, context).toEqual(expectedIssues);
        if (report.valid) accepted++;
        else rejected++;
      }
    }
    expect({ accepted, rejected }).toEqual({ accepted: 6, rejected: 1290 });
  });

  test("unanimous empty selections fail local validation even though the windows agree", () => {
    const geth = makeClientResult("geth", "Geth", "https://github.com/ethereum/go-ethereum");
    const configs = geth.configs.map((cfg) => ({
      ...cfg,
      parity: { ...cfg.parity, verifiedBlockCount: 0, blocks: [] },
    }));
    const report = validateSuiteParity([{ ...geth, configs }]);
    expect(report.valid).toBe(false);
    expect(report.verifiedBlocks).toBe(0);
    expect(report.issues.map(({ category, path }) => [category, path])).toEqual([
      ["state_root_parity", "geth.configs[0].parity.blocks"],
      ["state_root_parity", "geth.configs[1].parity.blocks"],
    ]);
  });

  test("a window mismatch still reports conflicting gas at a shared height in different positions", () => {
    const start = makeBlockWitnesses()[0]!;
    function replay(file: ClientBenchmarkResultFile, offsets: number[], sharedGas: number) {
      const blocks = offsets.map((offset) => ({
        ...start,
        blockNumber: start.blockNumber + offset,
        gasUsed: offset === 3 ? sharedGas : 21_000 + offset,
      }));
      const configs = file.configs.map(({ id, role }) => makeClientConfig(id, role, 200, 100, blocks));
      return { ...file, configs };
    }
    const geth = replay(makeClientResult("geth", "Geth", "https://github.com/ethereum/go-ethereum"), [0, 1, 3, 5], 0);
    const reth = replay(makeClientResult("reth", "Reth", "https://github.com/paradigmxyz/reth"), [0, 3, 4, 5], 1);

    for (const [first, second] of [
      [geth, reth],
      [reth, geth],
    ] as const) {
      const report = validateSuiteParity([first, second]);
      const expected = second.configs.flatMap(({ id }) => [
        `${second.clientId}/${id}.parity.blocks`,
        `${second.clientId}/${id}.block[${start.blockNumber + 3}].gasUsed`,
      ]);
      expect(report.valid).toBe(false);
      expect(report.issues.map((issue) => issue.path).sort()).toEqual(expected.sort());
    }
  });

  test("rejects reth-guillotine with only 2 configs (requires minConfigs=3)", () => {
    const rgTwo = makeClientResult("reth-guillotine", "Reth + Guillotine", "https://github.com/evmts/guillotine", 340, 145, 0);
    const report = validateClientResult(rgTwo);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.category === "multi_config" && i.message.includes("at least 3"))).toBe(true);
  });

  test("rejects non-VALID Engine API status (SYNCING / ACCEPTED / INVALID)", () => {
    for (const badStatus of ["SYNCING", "ACCEPTED", "INVALID"] as const) {
      const geth = makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum");
      const tampered = structuredClone(geth);
      (tampered.configs[0]!.parity.blocks[1] as { status: string }).status = badStatus;
      const report = validateClientResult(tampered);
      expect(report.valid).toBe(false);
      expect(report.issues.some((i) => i.category === "engine_status")).toBe(true);
    }
  });

  test("rejects cross-client stateRoot divergence on any block", () => {
    const geth = makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum");
    const reth = structuredClone(makeClientResult("reth", "Reth (revm)", "https://github.com/paradigmxyz/reth"));
    const badRoot = "0x222222222222222222222222222222222222222222222222222222222222222f";
    (reth.configs[1]!.parity.blocks[1] as { stateRoot: string }).stateRoot = badRoot;
    (reth.configs[1]!.parity as { finalStateRoot: string }).finalStateRoot = badRoot;

    const report = validateSuiteParity([geth, reth]);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.category === "cross_client_consensus" && i.message.includes("stateRoot"))).toBe(true);
  });

  test("rejects cross-client receiptsRoot divergence", () => {
    const geth = makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum");
    const besu = structuredClone(makeClientResult("besu", "Hyperledger Besu", "https://github.com/besu-eth/besu"));
    const badRcpt = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbc";
    (besu.configs[0]!.parity.blocks[1] as { receiptsRoot: string }).receiptsRoot = badRcpt;
    (besu.configs[0]!.parity as { finalReceiptsRoot: string }).finalReceiptsRoot = badRcpt;

    const report = validateSuiteParity([geth, besu]);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.category === "cross_client_consensus" && i.message.includes("receiptsRoot"))).toBe(true);
  });

  test("rejects RAM-resident cheating (dropCachesVerified: false)", () => {
    const geth = structuredClone(makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum"));
    (geth.configs[0]!.coldIo as { dropCachesVerified: boolean }).dropCachesVerified = false;
    const report = validateClientResult(geth);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.category === "cold_warm_io")).toBe(true);
  });

  test("rejects mismatched pruningMode, preSyncedHeight, or cgroup memory limit across clients", () => {
    const geth = makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum");
    const erigon = structuredClone(makeClientResult("erigon", "Erigon", "https://github.com/erigontech/erigon"));
    (erigon.hardware as { pruningMode: string }).pruningMode = "archive";
    (erigon.hardware as { preSyncedHeight: number }).preSyncedHeight = 23_999_900;
    (erigon.hardware as { cgroupMemoryLimitGiB: number }).cgroupMemoryLimitGiB = 128;

    const report = validateSuiteParity([geth, erigon]);
    expect(report.valid).toBe(false);
    expect(report.issues.filter((i) => i.category === "hardware_fairness").length).toBe(3);
  });

  test("rejects suite missing canonical geth reference baseline", () => {
    const reth = makeClientResult("reth", "Reth (revm)", "https://github.com/paradigmxyz/reth");
    const report = validateSuiteParity([reth]);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.message.includes('"geth"'))).toBe(true);
  });

  test("rejects inverted latency quantiles and missing official default config", () => {
    const geth = structuredClone(makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum"));
    (geth.configs[0]!.warmSteadyState as { p95Ms: number }).p95Ms = 200; // > p99Ms (88)
    (geth.configs[0] as { role: string }).role = "tuned";
    const report = validateClientResult(geth);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.category === "quantile_monotonicity")).toBe(true);
    expect(report.issues.some((i) => i.category === "multi_config")).toBe(true);
  });
});
