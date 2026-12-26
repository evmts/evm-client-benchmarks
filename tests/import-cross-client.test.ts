/**
 * End-to-end tests for `scripts/import-cross-client.ts`, the importer that turns an
 * `engine_gas_bench.mjs` result into the dashboard dataset. It is a trust boundary:
 * it decides which clients the published page reports as consensus-verified.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const HEAD_ROOT = `0x${"b2".repeat(32)}`;
const HEAD_HASH = `0x${"20".repeat(32)}`;
const GENESIS = `0x${"e9".repeat(32)}`;

function makeRun(key: string, consensus: Record<string, unknown> | null | undefined) {
  return {
    client: key,
    key,
    storage: "disk",
    clientVersion: `${key}/v1.0.0`,
    consensus,
    blocks: ["warmup", "compute_keccak_alu", "erc20_transfer"].map((name, i) => ({
      name,
      category: "compute",
      txCount: 10 + i,
      gasUsed: 25_000_000 + i,
      newPayloadMs: 10 + i,
      fcuMs: 1,
      totalMs: 11 + i,
      newPayloadMgasS: 2000 - i,
      endToEndMgasS: 1900 - i,
    })),
    rpc: [{ name: "eth_chainId", rps: 90_000, p50Us: 70 }],
  };
}

const goodConsensus = () => ({ verified: true, genesisHash: GENESIS, validPayloads: 3, headHash: HEAD_HASH, headStateRoot: HEAD_ROOT });

function makeInput(overrides: Record<string, Record<string, unknown> | null | undefined> = {}) {
  const keys = ["zevm-flat", "nethermind", "reth", "geth"];
  return {
    timestamp: "2026-12-06T12:00:00Z",
    arch: "x64",
    platform: "linux",
    cpus: 48,
    cpuModel: "AMD EPYC 7443P",
    storageMode: "disk",
    rounds: 3,
    extraAccounts: 1000,
    extraHolders: 1000,
    coldWorkloads: true,
    genesisHash: GENESIS,
    loadavgStart: [0, 0, 0],
    loadavgEnd: [0, 0, 0],
    runs: keys.map((k) => makeRun(k, k in overrides ? overrides[k] : goodConsensus())),
  };
}

function runImport(input: unknown): { exitCode: number; stdout: string; stderr: string; out: any } {
  const dir = mkdtempSync(resolve(tmpdir(), "evm-bench-import-"));
  try {
    const inPath = resolve(dir, "in.json");
    const outPath = resolve(dir, "out.json");
    writeFileSync(inPath, JSON.stringify(input));
    const proc = Bun.spawnSync(["bun", "scripts/import-cross-client.ts", "--in", inPath, "--out", outPath], {
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });
    let out: any = null;
    try {
      out = JSON.parse(readFileSync(outPath, "utf8"));
    } catch {
      out = null;
    }
    return {
      exitCode: proc.exitCode,
      stdout: new TextDecoder().decode(proc.stdout),
      stderr: new TextDecoder().decode(proc.stderr),
      out,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("import-cross-client consensus accounting", () => {
  test("--help exits 0 and a missing --in exits 2", () => {
    const help = Bun.spawnSync(["bun", "scripts/import-cross-client.ts", "--help"], { cwd: ROOT, stdout: "pipe" });
    expect(help.exitCode).toBe(0);
    expect(new TextDecoder().decode(help.stdout)).toContain("Usage:");
    const missing = Bun.spawnSync(["bun", "scripts/import-cross-client.ts"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    expect(missing.exitCode).toBe(2);
  });

  test("four runs with matching consensus evidence import as 4/4 verified", () => {
    const res = runImport(makeInput());
    expect(res.exitCode, res.stderr).toBe(0);
    expect(res.out.consensus.clientsVerified).toBe(4);
    expect(res.out.consensus.clientsTotal).toBe(4);
    expect(res.out.consensus.headStateRoot).toBe(HEAD_ROOT);
    expect(res.out.parityWitnesses.length).toBe(2);
    expect(res.out.parityWitnesses[1].stateRoot).toBe(HEAD_ROOT);
  });

  test("a run with no consensus evidence is never counted as verified", () => {
    const res = runImport(makeInput({ reth: undefined }));
    expect(res.exitCode, res.stderr).toBe(0);
    expect(res.out.runs.length).toBe(4);
    expect(res.out.consensus.clientsTotal).toBe(4);
    expect(res.out.consensus.clientsVerified).toBe(3);
  });

  test("a run whose consensus block omits headStateRoot is not counted as verified", () => {
    const res = runImport(makeInput({ nethermind: { verified: true, genesisHash: GENESIS } }));
    expect(res.exitCode, res.stderr).toBe(0);
    expect(res.out.consensus.clientsVerified).toBe(3);
  });

  test("a null consensus block does not crash and is not counted as verified", () => {
    const res = runImport(makeInput({ reth: null }));
    expect(res.exitCode, res.stderr).toBe(0);
    expect(res.out.consensus.clientsVerified).toBe(3);
    expect(res.out.consensus.clientsTotal).toBe(4);
  });

  test("zero valid payloads or an empty head hash is a mismatch, not missing evidence", () => {
    for (const bad of [
      { ...goodConsensus(), validPayloads: 0 },
      { ...goodConsensus(), headHash: "" },
      { ...goodConsensus(), headStateRoot: "" },
    ]) {
      const res = runImport(makeInput({ reth: bad }));
      expect(res.exitCode).not.toBe(0);
      expect(res.out).toBeNull();
    }
  });

  test("a run that omits a field the reference reports is imported but not counted as verified", () => {
    const { validPayloads: _omitted, ...withoutPayloads } = goodConsensus();
    const res = runImport(makeInput({ nethermind: withoutPayloads }));
    expect(res.exitCode, res.stderr).toBe(0);
    expect(res.out.consensus.clientsVerified).toBe(3);
  });

  test("a head state root, head hash, genesis, or payload-count mismatch refuses the import", () => {
    for (const bad of [
      { ...goodConsensus(), headStateRoot: `0x${"00".repeat(32)}` },
      { ...goodConsensus(), headHash: `0x${"11".repeat(32)}` },
      { ...goodConsensus(), genesisHash: `0x${"22".repeat(32)}` },
      { ...goodConsensus(), validPayloads: 2 },
      { ...goodConsensus(), verified: false },
    ]) {
      const res = runImport(makeInput({ reth: bad }));
      expect(res.exitCode).not.toBe(0);
      expect(res.out).toBeNull();
    }
  });
});

test("zevm-flat consensus is the reference when geth has no consensus evidence", () => {
  const res = runImport(makeInput({ geth: undefined }));
  expect(res.exitCode, res.stderr).toBe(0);
  expect(res.out.consensus.clientsVerified).toBe(3);
  expect(res.out.consensus.clientsTotal).toBe(4);
  expect(res.out.consensus.headStateRoot).toBe(HEAD_ROOT);
});
