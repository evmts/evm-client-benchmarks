#!/usr/bin/env bun
/**
 * Lean <-> TypeScript differential oracle fuzzer.
 *
 * Generates randomized suites, quantile queries, and multi-config queries, runs
 * them through `parity_oracle` (the executable of the Lean definitions proved in
 * `formal/`, built by `cd formal && lake build`), and requires the TypeScript
 * implementation to return the identical verdict on every vector:
 *
 *   P  validateSuiteParity(suite).valid   === checkSuiteParity  === tsSuiteCheck
 *   Q  percentileFromSorted(sorted, n/d)  === quantileScaled / d   (exact rational)
 *   M  no multi_config issue              === checkMultiConfig
 *
 * Strictly offline: never launches an execution client or an Engine API replay.
 *
 * Usage:
 *   bun scripts/fuzz-lean-differential.ts [--trials <n>] [--seed <u32>] [--oracle <path>] [--help]
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClientTarget } from "../smithers/client-benchmarks.flow.tsx";
import {
  percentileFromSorted,
  validateClientResult,
  validateSuiteParity,
  type BlockParityWitness,
  type ClientBenchmarkResultFile,
  type ClientConfigurationResult,
  type EnginePayloadStatus,
} from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`fuzz-lean-differential — Lean 4 oracle vs TypeScript differential fuzzer (offline)

Usage:
  bun scripts/fuzz-lean-differential.ts [options]

Options:
  --trials <n>     Vectors per query kind: suites, quantiles, multi-config (default: 2000)
  --seed <u32>     Deterministic PRNG seed (default: 0x1ea40001)
  --oracle <path>  parity_oracle binary (default: formal/.lake/build/bin/parity_oracle)
  -h, --help       Show this help message`);
  process.exit(0);
}

function readFlag(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  return idx === -1 ? undefined : process.argv[idx + 1];
}

function readIntFlag(name: string, fallback: number): number {
  const raw = readFlag(name);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`Invalid ${name} value: ${raw}`);
  return parsed;
}

const TRIALS = readIntFlag("--trials", 2000);
const SEED = readIntFlag("--seed", 0x1ea40001);
const ORACLE = resolve(ROOT, readFlag("--oracle") ?? "formal/.lake/build/bin/parity_oracle");

if (!existsSync(ORACLE)) {
  console.error(`fuzz-lean-differential FAILED: oracle binary not found at ${ORACLE} (run: cd formal && lake build)`);
  process.exit(2);
}

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = createSeededRng(SEED);
const int = (n: number): number => Math.floor(rng() * n);
const HEX = "0123456789abcdef";

function randomRoot(): string {
  let out = "0x";
  for (let i = 0; i < 64; i++) out += HEX[int(16)]!;
  return out;
}

type Trace = BlockParityWitness[];

const SUITE_MUTATIONS = [
  "none",
  "none-uppercase-hex",
  "state-root-byte",
  "receipts-root-byte",
  "gas-plus-one",
  "gas-minus-one",
  "status",
  "drop-first-block",
  "drop-last-block",
  "drop-middle-block",
  "append-block",
  "shift-window",
  "renumber-block",
  "swap-adjacent-blocks",
  "duplicate-block",
  "empty-trace",
  "disjoint-window",
] as const;
type SuiteMutation = (typeof SUITE_MUTATIONS)[number];

function flipByte(hash: string): string {
  const byteIdx = int(32);
  const off = 2 + byteIdx * 2;
  const orig = Number.parseInt(hash.slice(off, off + 2), 16);
  const flipped = (orig ^ (1 + int(255))).toString(16).padStart(2, "0");
  return hash.slice(0, off) + flipped + hash.slice(off + 2);
}

function mutateTrace(trace: Trace, kind: SuiteMutation): Trace {
  const t = trace.map((b) => ({ ...b }));
  const k = int(t.length);
  switch (kind) {
    case "none":
      return t;
    case "none-uppercase-hex":
      return t.map((b) => ({
        ...b,
        stateRoot: `0x${b.stateRoot.slice(2).toUpperCase()}`,
        receiptsRoot: rng() < 0.5 ? `0x${b.receiptsRoot.slice(2).toUpperCase()}` : b.receiptsRoot,
      }));
    case "state-root-byte":
      t[k]!.stateRoot = flipByte(t[k]!.stateRoot);
      return t;
    case "receipts-root-byte":
      t[k]!.receiptsRoot = flipByte(t[k]!.receiptsRoot);
      return t;
    case "gas-plus-one":
      t[k]!.gasUsed += 1;
      return t;
    case "gas-minus-one":
      t[k]!.gasUsed -= 1;
      return t;
    case "status":
      t[k]!.status = (["INVALID", "SYNCING", "ACCEPTED"] as const)[int(3)]!;
      return t;
    case "drop-first-block":
      return t.slice(1);
    case "drop-last-block":
      return t.slice(0, -1);
    case "drop-middle-block":
      return t.filter((_, i) => i !== k);
    case "append-block": {
      const last = t[t.length - 1]!;
      return [...t, { ...last, blockNumber: last.blockNumber + 1, stateRoot: randomRoot() }];
    }
    case "shift-window":
      return t.map((b) => ({ ...b, blockNumber: b.blockNumber + 1 }));
    case "renumber-block":
      t[k]!.blockNumber += 1_000_000;
      return t;
    case "swap-adjacent-blocks": {
      if (t.length < 2) return t.slice(1);
      const i = int(t.length - 1);
      const tmp = t[i]!;
      t[i] = t[i + 1]!;
      t[i + 1] = tmp;
      return t;
    }
    case "duplicate-block":
      return [...t.slice(0, k + 1), { ...t[k]! }, ...t.slice(k + 1)];
    case "empty-trace":
      return [];
    case "disjoint-window":
      return t.map((b) => ({ ...b, blockNumber: b.blockNumber + 5_000_000 }));
  }
}

function regime(scale: number) {
  return {
    minMs: 5 * scale,
    p50Ms: 15 * scale,
    p95Ms: 35 * scale,
    p99Ms: 55 * scale,
    maxMs: 75 * scale,
    mgasPerSec: 200 / scale,
    peakRssBytes: 12_000_000_000,
    diskSizeBytes: 850_000_000_000,
    nvmeReadBytes: 2_000_000_000,
    nvmeWriteBytes: 500_000_000,
  };
}

function makeConfig(id: string, role: "default" | "tuned", blocks: Trace): ClientConfigurationResult {
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  return {
    id,
    role,
    label: `${id} (${role})`,
    version: "v1.0.0-diff",
    commitSha: "a1b2c3d4e5f678901234567890abcdef12345678",
    toolchain: "differential-fixture",
    dbBackend: "mdbx",
    buildFlags: ["--release"],
    cliFlags: [],
    justification: "Differential oracle fixture: every non-parity field is held valid on purpose.",
    parity: {
      allValid: true,
      verifiedBlockCount: blocks.length,
      startBlock: first?.blockNumber ?? 0,
      endBlock: last?.blockNumber ?? 0,
      finalStateRoot: last?.stateRoot ?? randomRoot(),
      finalReceiptsRoot: last?.receiptsRoot ?? randomRoot(),
      blocks,
    },
    coldIo: { ...regime(2), dropCachesVerified: true },
    warmSteadyState: regime(1),
  };
}

const CLIENT_POOL: readonly ClientTarget[] = [
  { id: "geth", name: "go-ethereum (Geth)", repo: "https://github.com/ethereum/go-ethereum", minConfigs: 2 },
  { id: "reth", name: "Reth (revm)", repo: "https://github.com/paradigmxyz/reth", minConfigs: 2 },
  { id: "nethermind", name: "Nethermind", repo: "https://github.com/NethermindEth/nethermind", minConfigs: 2 },
  { id: "besu", name: "Hyperledger Besu", repo: "https://github.com/besu-eth/besu", minConfigs: 2 },
];

function makeFile(target: ClientTarget, traces: readonly Trace[], preSyncedHeight: number): ClientBenchmarkResultFile {
  return {
    schemaVersion: "1.0",
    clientId: target.id,
    clientName: target.name,
    clientRepo: target.repo,
    recordedAt: "2026-12-06T12:00:00Z",
    track: "mainnet-1000",
    hardfork: "Osaka",
    hardware: {
      profile: "eip-7870-full-node",
      hostId: "differential-oracle",
      cpuModel: "AMD EPYC 9354P",
      cpuCores: 32,
      ramGiB: 128,
      cgroupMemoryLimitGiB: 64,
      nvmeModel: "4TB NVMe Gen4",
      kernel: "Linux 6.12.0",
      cpuPinned: true,
      pruningMode: "full-standard",
      preSyncedHeight,
    },
    configs: traces.map((t, i) => makeConfig(`${target.id}-${i === 0 ? "default" : `tuned-${i}`}`, i === 0 ? "default" : "tuned", t)),
  };
}

const STATUS_CODE: Record<EnginePayloadStatus, string> = { VALID: "V", INVALID: "I", SYNCING: "S", ACCEPTED: "A" };

interface Expectation {
  readonly kind: "P" | "Q" | "M";
  readonly describe: string;
  readonly check: (fields: readonly string[]) => string | null;
}

const lines: string[] = [];
const expectations: Expectation[] = [];
const mutationCounts = new Map<string, number>();
let acceptedSuites = 0;
let rejectedSuites = 0;

// ---- P: suite parity verdicts -------------------------------------------------
for (let trial = 0; trial < TRIALS; trial++) {
  const clientCount = 1 + int(CLIENT_POOL.length);
  const blockCount = 1 + int(6);
  const start = 22_000_000 + int(1_000_000);
  const canonical: Trace = Array.from({ length: blockCount }, (_, i) => ({
    blockNumber: start + i,
    stateRoot: randomRoot(),
    receiptsRoot: randomRoot(),
    gasUsed: 21_000 + int(36_000_000),
    status: "VALID" as const,
  }));

  const traceCount = clientCount * 2;
  const victim = int(traceCount);
  const mutation = SUITE_MUTATIONS[trial < SUITE_MUTATIONS.length ? trial : int(SUITE_MUTATIONS.length)]!;
  mutationCounts.set(mutation, (mutationCounts.get(mutation) ?? 0) + 1);

  const traces: Trace[] = [];
  for (let i = 0; i < traceCount; i++) {
    traces.push(i === victim ? mutateTrace(canonical, mutation) : canonical.map((b) => ({ ...b })));
  }

  const files = Array.from({ length: clientCount }, (_, c) =>
    makeFile(CLIENT_POOL[c]!, [traces[c * 2]!, traces[c * 2 + 1]!], start - 1),
  );
  const tsValid = validateSuiteParity(files, { targets: CLIENT_POOL }).valid;
  if (tsValid) acceptedSuites++;
  else rejectedSuites++;

  lines.push("S");
  for (const trace of traces) {
    lines.push("T");
    for (const b of trace) {
      lines.push(`B ${b.blockNumber} ${b.stateRoot.slice(2)} ${b.receiptsRoot.slice(2)} ${b.gasUsed} ${STATUS_CODE[b.status]}`);
    }
  }
  lines.push("E");
  expectations.push({
    kind: "P",
    describe: `suite trial ${trial} (mutation=${mutation}, clients=${clientCount}, blocks=${blockCount}, victim trace=${victim})`,
    check: ([spec, tsModel]) => {
      const want = tsValid ? "1" : "0";
      if (spec !== tsModel) return `Lean checkSuiteParity=${spec} disagrees with Lean tsSuiteCheck=${tsModel}`;
      if (spec !== want) return `Lean verdict ${spec} != TypeScript validateSuiteParity.valid ${want}`;
      return null;
    },
  });
}

// ---- Q: exact quantiles -------------------------------------------------------
const QUANTILES: ReadonlyArray<readonly [number, number]> = [
  [0, 100], [1, 100], [25, 100], [50, 100], [75, 100], [95, 100], [99, 100], [100, 100], [1, 3], [2, 3], [999, 1000],
];
let maxQuantileRelErr = 0;
for (let trial = 0; trial < TRIALS; trial++) {
  const n = 1 + int(40);
  const scale = [10, 1000, 1_000_000, 1_000_000_000][int(4)]!;
  const sorted = Array.from({ length: n }, () => int(scale)).sort((a, b) => a - b);
  const [num, den] = QUANTILES[trial % QUANTILES.length]!;
  const tsValue = percentileFromSorted(sorted, num / den);
  lines.push(`Q ${num} ${den} ${sorted.join(" ")}`);
  expectations.push({
    kind: "Q",
    describe: `quantile trial ${trial} (q=${num}/${den}, n=${n})`,
    check: ([isSorted, scaled, d]) => {
      if (isSorted !== "1") return "Lean checkSortedLE rejected a sorted sample";
      const exact = Number(BigInt(scaled!)) / Number(d);
      const err = Math.abs(tsValue - exact) / Math.max(1, Math.abs(exact));
      maxQuantileRelErr = Math.max(maxQuantileRelErr, err);
      if (err > 1e-9) return `TypeScript percentile ${tsValue} != exact Lean quantile ${scaled}/${d} = ${exact} (rel err ${err})`;
      if (tsValue < sorted[0]! || tsValue > sorted[n - 1]!) return `TypeScript percentile ${tsValue} outside [min, max]`;
      return null;
    },
  });
}

// ---- M: multi-config gate -----------------------------------------------------
const multiBlocks: Trace = [
  { blockNumber: 24_000_000, stateRoot: randomRoot(), receiptsRoot: randomRoot(), gasUsed: 30_000_000, status: "VALID" },
];
let multiAccepted = 0;
for (let trial = 0; trial < TRIALS; trial++) {
  const minConfigs = 2 + int(3);
  const count = int(6);
  const roles = Array.from({ length: count }, () => (rng() < 0.5 ? "default" : "tuned") as "default" | "tuned");
  const target: ClientTarget = { id: "fuzz-client", name: "Fuzz Client", repo: "https://github.com/evmts/fuzz", minConfigs };
  const file: ClientBenchmarkResultFile = {
    ...makeFile(target, [], 23_999_999),
    configs: roles.map((role, i) => makeConfig(`cfg-${i}`, role, multiBlocks)),
  };
  const report = validateClientResult(file, { targets: [target] });
  const tsOk = !report.issues.some((i) => i.category === "multi_config");
  if (tsOk) multiAccepted++;
  lines.push(count === 0 ? `M ${minConfigs}` : `M ${minConfigs} ${roles.map((r) => (r === "default" ? "D" : "T")).join("")}`);
  expectations.push({
    kind: "M",
    describe: `multi-config trial ${trial} (minConfigs=${minConfigs}, roles=[${roles.join(",")}])`,
    check: ([verdict]) => (verdict === (tsOk ? "1" : "0") ? null : `Lean checkMultiConfig=${verdict} != TypeScript ${tsOk ? "1" : "0"}`),
  });
}

// ---- Run the oracle -----------------------------------------------------------
const tempDir = mkdtempSync(resolve(tmpdir(), "evm-bench-lean-diff-"));
const started = performance.now();
let stdout: string;
try {
  const vectorPath = resolve(tempDir, "vectors.txt");
  writeFileSync(vectorPath, `${lines.join("\n")}\n`, "utf8");
  const proc = Bun.spawnSync([ORACLE, vectorPath], { stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) {
    console.error(`fuzz-lean-differential FAILED: oracle exited ${proc.exitCode}: ${new TextDecoder().decode(proc.stderr).trim()}`);
    process.exit(1);
  }
  stdout = new TextDecoder().decode(proc.stdout);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

const answers = stdout.split("\n").filter((l) => l.length > 0);
if (answers.length !== expectations.length) {
  console.error(`fuzz-lean-differential FAILED: oracle answered ${answers.length} of ${expectations.length} queries`);
  process.exit(1);
}

const failures: string[] = [];
for (let i = 0; i < expectations.length; i++) {
  const exp = expectations[i]!;
  const [kind, ...fields] = answers[i]!.split(" ");
  const problem = kind !== exp.kind ? `oracle answered record kind ${String(kind)}, expected ${exp.kind}` : exp.check(fields);
  if (problem) failures.push(`${exp.describe}: ${problem}`);
}

if (failures.length > 0) {
  console.error(`fuzz-lean-differential FAILED: ${failures.length} divergence(s) between Lean and TypeScript:`);
  for (const f of failures.slice(0, 25)) console.error(`  - ${f}`);
  process.exit(1);
}

if (acceptedSuites === 0 || rejectedSuites === 0 || multiAccepted === 0 || multiAccepted === TRIALS) {
  console.error("fuzz-lean-differential FAILED: vector set is degenerate (one verdict never occurred)");
  process.exit(1);
}

const elapsedMs = (performance.now() - started).toFixed(1);
console.log(
  `fuzz-lean-differential OK: ${expectations.length} vectors, 0 divergences (suites=${TRIALS} [accepted=${acceptedSuites}, rejected=${rejectedSuites}, mutation kinds=${mutationCounts.size}], quantiles=${TRIALS} [max rel err=${maxQuantileRelErr.toExponential(2)}], multiConfig=${TRIALS} [accepted=${multiAccepted}]) oracle ${elapsedMs}ms [seed=0x${SEED.toString(16)}]`,
);
