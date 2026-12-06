#!/usr/bin/env bun
/**
 * Reproducible OFFLINE microbenchmark suite for evmts/evm-client-benchmarks
 * verification and aggregation pipeline (validateSuiteParity + aggregateResults).
 *
 * Strictly offline — respects the pre-benchmark human review gate (never invokes
 * live execution clients, Engine API, or bare-metal sync).
 *
 * Usage:
 *   bun bench/run.ts [--smoke] [--iterations <n>] [--json] [--help]
 */
import { CLIENT_TARGETS } from "../smithers/client-benchmarks.flow.tsx";
import {
  aggregateResults,
  percentile,
  validateSuiteParity,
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
  console.log(`bench — Offline parity-verifier & aggregator benchmarks (no live clients)

Usage:
  bun bench/run.ts [options]

Options:
  --smoke            Fast CI smoke mode
  --iterations <n>   Measured iterations per benchmark (default: 30, smoke: 8)
  --json             Emit JSON report
  -h, --help         Show this help message`);
  process.exit(0);
}

const SMOKE = process.argv.includes("--smoke");
const JSON_OUT = process.argv.includes("--json");
const iterIdx = process.argv.indexOf("--iterations");
const ITERATIONS = iterIdx !== -1 ? Number(process.argv[iterIdx + 1]) : SMOKE ? 8 : 30;
const WARMUP = SMOKE ? 2 : 6;

const rng = createSeededRng(0xecbe4c41);
const HEX = "0123456789abcdef";
const randHash = () =>
  "0x" + Array.from({ length: 64 }, () => HEX[Math.floor(rng() * 16)]!).join("");

const blocks: BlockParityWitness[] = Array.from({ length: 100 }, (_, i) => ({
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

function runBench(name: string, fn: () => unknown) {
  for (let i = 0; i < WARMUP; i++) fn();
  const timesUs: number[] = [];
  for (let i = 0; i < ITERATIONS; i++) {
    const t0 = performance.now();
    fn();
    timesUs.push((performance.now() - t0) * 1000);
  }
  const p50Us = Number(percentile(timesUs, 0.5).toFixed(2));
  const p95Us = Number(percentile(timesUs, 0.95).toFixed(2));
  const p99Us = Number(percentile(timesUs, 0.99).toFixed(2));
  return {
    name,
    iterations: ITERATIONS,
    warmup: WARMUP,
    p50Us,
    p95Us,
    p99Us,
    opsPerSec: Number((1_000_000 / Math.max(p50Us, 1e-6)).toFixed(1)),
  };
}

const results = [
  runBench("validateSuiteParity(8 clients, 100 blks)", () => validateSuiteParity(suite, { strictAllTargets: true })),
  runBench("aggregateResults(8 clients, 100 blks)", () => aggregateResults(suite)),
];

if (JSON_OUT) {
  console.log(JSON.stringify({ mode: SMOKE ? "smoke" : "full", results }, null, 2));
} else {
  console.log(`evm-client-benchmarks offline bench (${SMOKE ? "smoke" : "full"}, warmup=${WARMUP}, iters=${ITERATIONS}):`);
  for (const r of results) {
    console.log(
      `  ${r.name.padEnd(42)} p50=${String(r.p50Us).padStart(8)}us  p95=${String(r.p95Us).padStart(8)}us  p99=${String(r.p99Us).padStart(8)}us  ops/s=${r.opsPerSec}`,
    );
  }
}
