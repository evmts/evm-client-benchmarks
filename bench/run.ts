#!/usr/bin/env bun
/**
 * Reproducible OFFLINE benchmark suite for the evmts/evm-client-benchmarks
 * verification and aggregation pipeline.
 *
 * - Warm regime: in-process, after warmup, benchmarks interleaved round-robin with a
 *   rotating start so slow drift (GC, thermal, noisy neighbours) is spread evenly.
 * - Cold regime: one fresh `bun` subprocess per sample, timing the FIRST call of the
 *   function (cold JIT, cold caches), also interleaved across benchmarks.
 * - 0-tolerance parity gate: every timed call, warm or cold, must return a result whose
 *   fingerprint is bit-identical to the reference. One mismatch fails the run.
 * - Statistics: min, median, p95, p99, IQR, MAD, max, and Tukey/MAD outlier count,
 *   computed with this repository's own `src/stats.ts`.
 *
 * Strictly offline: respects the pre-benchmark human review gate (never invokes
 * live execution clients, Engine API, or bare-metal sync).
 *
 * Usage:
 *   bun bench/run.ts [--smoke] [--iterations <n>] [--cold-rounds <n>] [--json] [--help]
 */
import { CLIENT_TARGETS } from "../smithers/client-benchmarks.flow.tsx";
import {
  aggregateResults,
  compareLatencyRuns,
  detectLatencyOutliers,
  geometricMean,
  percentile,
  percentileFromSorted,
  summarizeBlockTrace,
  validateSuiteParity,
  type BlockExecutionSample,
  type BlockParityWitness,
  type ClientBenchmarkResultFile,
} from "../src/index.ts";

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`bench — Offline warm/cold benchmarks with a 0-tolerance parity gate (no live clients)

Usage:
  bun bench/run.ts [options]

Options:
  --smoke             Fast CI smoke mode (warmup 2, iterations 8, cold rounds 2)
  --iterations <n>    Measured warm iterations per benchmark (default: 60, smoke: 8)
  --cold-rounds <n>   Fresh-process cold samples per benchmark (default: 5, smoke: 2)
  --json              Emit JSON report
  -h, --help          Show this help message`);
  process.exit(0);
}

function readIntFlag(name: string, fallback: number, min: number): number {
  const idx = process.argv.indexOf(name);
  if (idx === -1) return fallback;
  const parsed = Number(process.argv[idx + 1]);
  if (!Number.isInteger(parsed) || parsed < min) {
    console.error(`Invalid ${name} value: ${String(process.argv[idx + 1])}`);
    process.exit(2);
  }
  return parsed;
}

const SMOKE = process.argv.includes("--smoke");
const JSON_OUT = process.argv.includes("--json");
const ITERATIONS = readIntFlag("--iterations", SMOKE ? 8 : 60, 1);
const COLD_ROUNDS = readIntFlag("--cold-rounds", SMOKE ? 2 : 5, 0);
const WARMUP = SMOKE ? 2 : 10;
const CHILD = process.argv.indexOf("--child") === -1 ? null : readIntFlag("--child", 0, 0);

// ---------------------------------------------------------------------------
// Deterministic fixtures (identical in the parent and in every cold child)
// ---------------------------------------------------------------------------
const rng = createSeededRng(0xecbe4c41);
const HEX = "0123456789abcdef";
const randHash = () => "0x" + Array.from({ length: 64 }, () => HEX[Math.floor(rng() * 16)]!).join("");

const BLOCKS = 100;
const blocks: BlockParityWitness[] = Array.from({ length: BLOCKS }, (_, i) => ({
  blockNumber: 22_000_000 + i,
  stateRoot: randHash(),
  receiptsRoot: randHash(),
  gasUsed: 15_000_000 + i * 1000,
  status: "VALID",
}));

const suite: ClientBenchmarkResultFile[] = CLIENT_TARGETS.map((target, idx) => ({
  schemaVersion: "1.0",
  clientId: target.id,
  clientName: target.name,
  clientRepo: target.repo,
  recordedAt: "2026-12-05T12:00:00Z",
  track: "mainnet-1000",
  hardfork: "Osaka",
  hardware: {
    profile: "eip-7870-full-node",
    hostId: "bench-synthetic-offline",
    cpuModel: "AMD EPYC 9354P",
    cpuCores: 32,
    ramGiB: 128,
    cgroupMemoryLimitGiB: 64,
    nvmeModel: "4TB NVMe Gen4",
    kernel: "Linux 6.12.0",
    cpuPinned: true,
    pruningMode: "full-standard",
    preSyncedHeight: 21_999_999,
  },
  configs: Array.from({ length: target.minConfigs }, (_, c) => ({
    id: `${target.id}-${c === 0 ? "default" : `tuned-${c}`}`,
    role: c === 0 ? "default" : "tuned",
    label: `${target.name} config ${c}`,
    version: "v1.0.0",
    commitSha: "a1b2c3d4e5f678901234567890abcdef12345678",
    toolchain: "synthetic",
    dbBackend: "mdbx",
    buildFlags: ["--release"],
    cliFlags: [],
    justification: "Synthetic offline fixture for measuring validator and aggregator latency.",
    parity: {
      allValid: true,
      verifiedBlockCount: blocks.length,
      startBlock: blocks[0]!.blockNumber,
      endBlock: blocks[blocks.length - 1]!.blockNumber,
      finalStateRoot: blocks[blocks.length - 1]!.stateRoot,
      finalReceiptsRoot: blocks[blocks.length - 1]!.receiptsRoot,
      blocks,
    },
    coldIo: {
      minMs: 10 + idx,
      p50Ms: 25 + idx,
      p95Ms: 60 + idx,
      p99Ms: 90 + idx,
      maxMs: 120 + idx,
      mgasPerSec: 120 + c * 15 + idx * 5,
      peakRssBytes: 12_000_000_000,
      diskSizeBytes: 850_000_000_000,
      nvmeReadBytes: 2_000_000_000,
      nvmeWriteBytes: 500_000_000,
      dropCachesVerified: true,
    },
    warmSteadyState: {
      minMs: 5 + idx,
      p50Ms: 15 + idx,
      p95Ms: 35 + idx,
      p99Ms: 55 + idx,
      maxMs: 75 + idx,
      mgasPerSec: 210 + c * 25 + idx * 8,
      peakRssBytes: 14_000_000_000,
      diskSizeBytes: 850_000_000_000,
      nvmeReadBytes: 100_000_000,
      nvmeWriteBytes: 500_000_000,
    },
  })),
}));

const CONFIG_COUNT = suite.reduce((n, f) => n + f.configs.length, 0);

// One flipped state-root nibble in the last client's last config, mid-window. Every config
// shares the same `blocks` array, and structuredClone preserves that sharing, so the victim
// gets its own copy of the window: otherwise the flip would apply to every client at once.
const tamperedSuite: ClientBenchmarkResultFile[] = suite.map((file, f) => ({
  ...file,
  configs: file.configs.map((cfg, c) => {
    if (f !== suite.length - 1 || c !== file.configs.length - 1) return cfg;
    const victimBlocks = blocks.map((b, i) =>
      i === BLOCKS >> 1 ? { ...b, stateRoot: `0x${b.stateRoot[2] === "0" ? "1" : "0"}${b.stateRoot.slice(3)}` } : b,
    );
    return { ...cfg, parity: { ...cfg.parity, blocks: victimBlocks } };
  }),
}));

const trace: BlockExecutionSample[] = Array.from({ length: 1000 }, (_, i) => ({
  blockNumber: 22_000_000 + i,
  gasUsed: 10_000_000 + Math.floor(rng() * 50_000_000),
  latencyMs: 4 + rng() * 60 + (i % 97 === 0 ? 400 : 0),
  stateRoot: blocks[i % BLOCKS]!.stateRoot,
  receiptsRoot: blocks[i % BLOCKS]!.receiptsRoot,
  status: "VALID",
}));
const latencies = trace.map((s) => s.latencyMs);
const baselineRun = Array.from({ length: 500 }, () => 20 + rng() * 10);
const candidateRun = Array.from({ length: 500 }, () => 18 + rng() * 10);
const quantileSample = Array.from({ length: 10_000 }, () => rng() * 1000);
// Keep setup outside the timed calls and independent of the existing random stream.
const ordered = [...quantileSample].sort((a, b) => a - b);
const ratios = Array.from({ length: 4096 }, (_, i) => i % 2 === 0 ? 4 : 0.25);
const tied = Array.from({ length: 512 }, (_, i) => 10 + (i % 8));
const reversedTies = [...tied].reverse();

// ---------------------------------------------------------------------------
// Benchmarks: each returns a result and states the invariant that result must satisfy
// ---------------------------------------------------------------------------
interface Bench {
  readonly name: string;
  readonly run: () => unknown;
  /** Correctness gate on the reference result; returns a failure message or null. */
  readonly verify: (result: any) => string | null;
}

const BENCHES: readonly Bench[] = [
  {
    name: `validateSuiteParity accept (${CLIENT_TARGETS.length} clients, ${CONFIG_COUNT} configs, ${BLOCKS} blks)`,
    run: () => validateSuiteParity(suite, { strictAllTargets: true }),
    verify: (r) =>
      r.valid && r.issues.length === 0 && r.verifiedBlocks === CONFIG_COUNT * BLOCKS && r.configCount === CONFIG_COUNT
        ? null
        : `valid suite was not accepted: ${JSON.stringify(r.issues.slice(0, 2))}`,
  },
  {
    name: "validateSuiteParity reject (1 flipped stateRoot nibble)",
    run: () => validateSuiteParity(tamperedSuite, { strictAllTargets: true }),
    verify: (r) =>
      !r.valid && r.issues.length === 1 && r.issues[0].category === "cross_client_consensus" && r.issues[0].path.endsWith(".stateRoot")
        ? null
        : `tampered suite did not produce exactly one stateRoot consensus issue (got ${r.issues.length})`,
  },
  {
    name: `aggregateResults (${CLIENT_TARGETS.length} clients, ${CONFIG_COUNT} rows)`,
    run: () => aggregateResults(suite),
    verify: (r) => {
      if (r.configCount !== CONFIG_COUNT || r.rankedWarm.length !== CONFIG_COUNT) return "aggregate lost or duplicated rows";
      const reversed = aggregateResults([...suite].reverse().map((f) => ({ ...f, configs: [...f.configs].reverse() })));
      if (JSON.stringify(reversed) !== JSON.stringify(r)) return "aggregate depends on file or config order";
      const geth = r.rankedWarm.find((row: any) => row.clientId === "geth" && row.configId === r.referenceBaselineConfigId);
      return geth && geth.vsGethWarmSpeedup === 1 && geth.vsGethColdSpeedup === 1 ? null : "geth baseline ratio is not exactly 1";
    },
  },
  {
    name: "summarizeBlockTrace (1000 blocks)",
    run: () => summarizeBlockTrace(trace),
    verify: (r) =>
      r.count === 1000 && r.minMs <= r.p50Ms && r.p50Ms <= r.p95Ms && r.p95Ms <= r.p99Ms && r.p99Ms <= r.maxMs && r.iqrMs >= 0
        ? null
        : "summary violates min <= p50 <= p95 <= p99 <= max",
  },
  {
    name: "detectLatencyOutliers (1000 samples)",
    run: () => detectLatencyOutliers(latencies),
    verify: (r) =>
      r.outliers.length >= 11 && r.outliers.every((o: any) => o.score > 0) && r.lowerFenceMs <= r.medianMs && r.medianMs <= r.upperFenceMs
        ? null
        : `expected the 11 injected 400 ms spikes to be flagged (got ${r.outliers.length})`,
  },
  {
    name: "compareLatencyRuns (500 vs 500)",
    run: () => compareLatencyRuns(baselineRun, candidateRun),
    verify: (r) =>
      r.u1 + r.u2 === 250_000 && r.verdict === "faster" && r.cliffsDelta > 0 && r.cliffsDelta <= 1 && r.pValueTwoSided < 0.05
        ? null
        : `expected a significant "faster" verdict with U1 + U2 = n1*n2 (got ${r.verdict})`,
  },
  {
    name: "percentile p99 (sort + interpolate, 10000 samples)",
    run: () => percentile(quantileSample, 0.99),
    verify: (r) => (r >= percentile(quantileSample, 0.95) && r <= Math.max(...quantileSample) ? null : "p99 outside [p95, max]"),
  },
  {
    name: "percentileFromSorted (101-point latency curve from one sorted run)",
    run: () => Array.from({ length: 101 }, (_, i) => percentileFromSorted(ordered, i / 100)),
    verify: (curve: number[]) =>
      curve.length === 101 && curve[0] === ordered[0] && curve[100] === ordered.at(-1) &&
      curve[50] === percentile(quantileSample, 0.5) && curve.every((v, i) => i === 0 || v >= curve[i - 1]!)
        ? null : "invalid percentile curve",
  },
  {
    name: "geometricMean (4096 reciprocal speedup ratios)",
    run: () => geometricMean(ratios),
    verify: (r) => Math.abs(r - 1) < 1e-12 ? null : "reciprocal speedups did not cancel",
  },
  {
    name: "compareLatencyRuns (512 vs 512, eight repeated clock ticks)",
    run: () => compareLatencyRuns(tied, reversedTies),
    verify: (r) =>
      r.u1 === 131072 && r.u2 === r.u1 && r.cliffsDelta === 0 && r.pValueTwoSided === 1 &&
      r.verdict === "no_significant_change" ? null : "equal tied multisets changed rank statistics",
  },
];

const fingerprint = (result: unknown): string => Bun.hash(JSON.stringify(result)).toString(16);

function timeOnce(bench: Bench): { us: number; print: string } {
  const t0 = performance.now();
  const result = bench.run();
  const us = (performance.now() - t0) * 1000;
  return { us, print: fingerprint(result) };
}

// ---------------------------------------------------------------------------
// Cold child: time the first call of one benchmark in a fresh process
// ---------------------------------------------------------------------------
if (CHILD !== null) {
  const bench = BENCHES[CHILD];
  if (!bench) {
    console.error(`Invalid --child index: ${CHILD}`);
    process.exit(2);
  }
  console.log(JSON.stringify(timeOnce(bench)));
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Parent: reference results, correctness gate, interleaved warm and cold sampling
// ---------------------------------------------------------------------------
const failures: string[] = [];
const reference: string[] = [];
for (const bench of BENCHES) {
  const result = bench.run();
  const problem = bench.verify(result);
  if (problem) failures.push(`${bench.name}: ${problem}`);
  reference.push(fingerprint(result));
}
if (failures.length > 0) {
  console.error(`bench CORRECTNESS GATE FAILED (${failures.length} issue(s)):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

let fingerprintsChecked = 0;
let mismatches = 0;
function gate(benchIdx: number, print: string, regime: string): void {
  fingerprintsChecked++;
  if (print !== reference[benchIdx]) {
    mismatches++;
    failures.push(`${BENCHES[benchIdx]!.name}: ${regime} result fingerprint ${print} != reference ${reference[benchIdx]}`);
  }
}

const warmSamples: number[][] = BENCHES.map(() => []);
for (let round = 0; round < WARMUP + ITERATIONS; round++) {
  for (let k = 0; k < BENCHES.length; k++) {
    const idx = (round + k) % BENCHES.length; // rotate the start so no benchmark always runs first
    const sample = timeOnce(BENCHES[idx]!);
    gate(idx, sample.print, "warm");
    if (round >= WARMUP) warmSamples[idx]!.push(sample.us);
  }
}

const coldSamples: number[][] = BENCHES.map(() => []);
const self = new URL(import.meta.url).pathname;
for (let round = 0; round < COLD_ROUNDS; round++) {
  for (let k = 0; k < BENCHES.length; k++) {
    const idx = (round + k) % BENCHES.length;
    const proc = Bun.spawnSync(["bun", self, "--child", String(idx)], { stdout: "pipe", stderr: "pipe" });
    if (proc.exitCode !== 0) {
      failures.push(`${BENCHES[idx]!.name}: cold child exited ${proc.exitCode}: ${new TextDecoder().decode(proc.stderr).trim()}`);
      continue;
    }
    const sample = JSON.parse(new TextDecoder().decode(proc.stdout)) as { us: number; print: string };
    gate(idx, sample.print, "cold");
    coldSamples[idx]!.push(sample.us);
  }
}

interface RegimeStats {
  readonly samples: number;
  readonly minUs: number;
  readonly medianUs: number;
  readonly p95Us: number;
  readonly p99Us: number;
  readonly iqrUs: number;
  readonly madUs: number;
  readonly maxUs: number;
  readonly outliers: number;
  readonly opsPerSec: number;
}

function describe(samples: readonly number[]): RegimeStats | null {
  if (samples.length === 0) return null;
  const r2 = (v: number) => Number(v.toFixed(2));
  const q1 = percentile(samples, 0.25);
  const q3 = percentile(samples, 0.75);
  const medianUs = percentile(samples, 0.5);
  const outlierSummary = detectLatencyOutliers(samples);
  return {
    samples: samples.length,
    minUs: r2(Math.min(...samples)),
    medianUs: r2(medianUs),
    p95Us: r2(percentile(samples, 0.95)),
    p99Us: r2(percentile(samples, 0.99)),
    iqrUs: r2(q3 - q1),
    madUs: r2(outlierSummary.madMs),
    maxUs: r2(Math.max(...samples)),
    outliers: outlierSummary.outliers.length,
    opsPerSec: Number((1_000_000 / Math.max(medianUs, 1e-6)).toFixed(1)),
  };
}

const results = BENCHES.map((bench, i) => {
  const warm = describe(warmSamples[i]!)!;
  const cold = describe(coldSamples[i]!);
  return {
    name: bench.name,
    warm,
    cold,
    coldOverWarm: cold ? Number((cold.medianUs / Math.max(warm.medianUs, 1e-6)).toFixed(1)) : null,
  };
});

const parity = { fingerprintsChecked, mismatches, referenceResultsVerified: BENCHES.length };

if (JSON_OUT) {
  console.log(
    JSON.stringify(
      { mode: SMOKE ? "smoke" : "full", warmup: WARMUP, iterations: ITERATIONS, coldRounds: COLD_ROUNDS, parity, results },
      null,
      2,
    ),
  );
} else {
  console.log(
    `evm-client-benchmarks offline bench (${SMOKE ? "smoke" : "full"}, warmup=${WARMUP}, warm iters=${ITERATIONS}, cold rounds=${COLD_ROUNDS}, interleaved round-robin):`,
  );
  const cell = (v: number) => String(v).padStart(10);
  for (const r of results) {
    console.log(`  ${r.name}`);
    console.log(
      `    warm  n=${String(r.warm.samples).padStart(3)}  median=${cell(r.warm.medianUs)}us  p95=${cell(r.warm.p95Us)}us  p99=${cell(r.warm.p99Us)}us  IQR=${cell(r.warm.iqrUs)}us  MAD=${cell(r.warm.madUs)}us  outliers=${r.warm.outliers}  ops/s=${r.warm.opsPerSec}`,
    );
    if (r.cold) {
      console.log(
        `    cold  n=${String(r.cold.samples).padStart(3)}  median=${cell(r.cold.medianUs)}us  p95=${cell(r.cold.p95Us)}us  p99=${cell(r.cold.p99Us)}us  IQR=${cell(r.cold.iqrUs)}us  MAD=${cell(r.cold.madUs)}us  cold/warm=${r.coldOverWarm}x`,
      );
    }
  }
}

if (failures.length > 0) {
  console.error(`bench PARITY GATE FAILED (${mismatches} mismatch(es) in ${fingerprintsChecked} fingerprints):`);
  for (const f of failures.slice(0, 20)) console.error(`  - ${f}`);
  process.exit(1);
}
if (!JSON_OUT) {
  console.log(
    `bench parity gate OK: ${BENCHES.length} reference results verified, ${fingerprintsChecked} result fingerprints checked (warm + cold), 0 mismatches.`,
  );
}
