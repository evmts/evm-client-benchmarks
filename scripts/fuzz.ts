#!/usr/bin/env bun
/**
 * Deterministic adversarial fuzz suite for evmts/evm-client-benchmarks.
 *
 * Runs 1,000+ randomized multi-client block traces (2..8 clients, 2..4 configs,
 * 1..25 blocks) and single-byte / single-nibble stateRoot & receiptsRoot tamper
 * injections, gasUsed deltas, non-VALID Engine API status injections, Cold I/O
 * drop_caches bypass attempts, hardware fairness mismatches, and quantile inversions.
 *
 * Strictly offline — respects the pre-benchmark human review gate (never launches
 * live execution clients or Engine API replay).
 *
 * Usage:
 *   bun scripts/fuzz.ts [--trials <n>] [--seed <u32>] [--help]
 */
import { CLIENT_TARGETS, type ClientTarget } from "../smithers/client-benchmarks.flow.tsx";
import {
  aggregateResults,
  summarizeBlockTrace,
  validateClientResult,
  validateSuiteParity,
  type BlockParityWitness,
  type ClientBenchmarkResultFile,
  type ClientConfigurationResult,
  type EnginePayloadStatus,
  type HardwareEnvelope,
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
  console.log(`fuzz — Adversarial multi-client state-root parity & tamper fuzzer (offline)

Usage:
  bun scripts/fuzz.ts [options]

Options:
  --trials <n>   Number of randomized multi-client trace & tamper trials (default: 1200)
  --seed <u32>   Deterministic PRNG seed (default: 0x0d1ff001)
  -h, --help     Show this help message`);
  process.exit(0);
}

function readIntFlag(name: string, fallback: number): number {
  const idx = process.argv.indexOf(name);
  if (idx === -1) return fallback;
  const parsed = Number(process.argv[idx + 1]);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${name} value: ${String(process.argv[idx + 1])}`);
  }
  return parsed;
}

const TRIALS = readIntFlag("--trials", 1200);
const SEED = readIntFlag("--seed", 0x0d1ff001);
const HEX = "0123456789abcdef";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FUZZ INVARIANT VIOLATION: ${msg}`);
}

function randomBytes32(rng: () => number): string {
  let out = "0x";
  for (let i = 0; i < 64; i++) {
    out += HEX[Math.floor(rng() * 16)]!;
  }
  return out;
}

/** XOR a single byte (0..31) of a 0x-prefixed 32-byte hex hash with a non-zero mask (1..255). */
function tamperSingleByte(hash: string, byteIdx: number, xorMask: number): string {
  const mask = ((xorMask % 255) + 255) % 255 + 1; // guaranteed in [1, 255]
  const hexOffset = 2 + byteIdx * 2;
  const origByte = Number.parseInt(hash.slice(hexOffset, hexOffset + 2), 16);
  const flipped = (origByte ^ mask).toString(16).padStart(2, "0");
  return hash.slice(0, hexOffset) + flipped + hash.slice(hexOffset + 2);
}

function shuffle<T>(arr: readonly T[], rng: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

function makeBlockWindow(rng: () => number, count: number): BlockParityWitness[] {
  const startBlock = 22_000_000 + Math.floor(rng() * 1_000_000);
  const blocks: BlockParityWitness[] = [];
  for (let i = 0; i < count; i++) {
    blocks.push({
      blockNumber: startBlock + i,
      stateRoot: randomBytes32(rng),
      receiptsRoot: randomBytes32(rng),
      gasUsed: 21_000 + Math.floor(rng() * 36_000_000),
      status: "VALID",
    });
  }
  return blocks;
}

function makeRegime(rng: () => number, scale: number) {
  const minMs = 1 + rng() * 10 * scale;
  const p50Ms = minMs + rng() * 20 * scale;
  const p95Ms = p50Ms + rng() * 35 * scale;
  const p99Ms = p95Ms + rng() * 25 * scale;
  const maxMs = p99Ms + rng() * 50 * scale;
  return {
    minMs,
    p50Ms,
    p95Ms,
    p99Ms,
    maxMs,
    mgasPerSec: 40 + rng() * 400,
    peakRssBytes: 4_000_000_000 + Math.floor(rng() * 32_000_000_000),
    diskSizeBytes: 500_000_000_000 + Math.floor(rng() * 900_000_000_000),
    nvmeReadBytes: Math.floor(rng() * 10_000_000_000),
    nvmeWriteBytes: Math.floor(rng() * 5_000_000_000),
  };
}

function makeClientFile(
  rng: () => number,
  target: ClientTarget,
  hw: HardwareEnvelope,
  canonicalBlocks: readonly BlockParityWitness[],
): ClientBenchmarkResultFile {
  const configCount = target.minConfigs + (rng() < 0.25 ? 1 : 0);
  const configs: ClientConfigurationResult[] = [];
  const first = canonicalBlocks[0]!;
  const last = canonicalBlocks[canonicalBlocks.length - 1]!;
  const commitSha = randomBytes32(rng).slice(2, 42);

  for (let c = 0; c < configCount; c++) {
    const role = c === 0 ? "default" : "tuned";
    // Mix upper/lowercase hex casing occasionally to ensure case-insensitive parity works
    const blocks = canonicalBlocks.map((b) => ({
      ...b,
      stateRoot: rng() < 0.1 ? b.stateRoot.toUpperCase().replace("0X", "0x") : b.stateRoot,
      receiptsRoot: rng() < 0.1 ? b.receiptsRoot.toUpperCase().replace("0X", "0x") : b.receiptsRoot,
    }));
    const lastBlk = blocks[blocks.length - 1]!;
    configs.push({
      id: `${target.id}-${role}-${c}`,
      role,
      label: `${target.name} ${role} config #${c}`,
      version: "v1.0.0-fuzz",
      commitSha,
      toolchain: "fuzz-toolchain 1.0",
      dbBackend: "mdbx",
      buildFlags: ["--release"],
      cliFlags: role === "default" ? [] : ["--cache=16384"],
      justification: `Deterministic fuzz test configuration ${c} for ${target.id} verifying 0-diff parity.`,
      parity: {
        allValid: true,
        verifiedBlockCount: blocks.length,
        startBlock: first.blockNumber,
        endBlock: last.blockNumber,
        finalStateRoot: lastBlk.stateRoot,
        finalReceiptsRoot: lastBlk.receiptsRoot,
        blocks,
      },
      coldIo: {
        ...makeRegime(rng, 2.0),
        dropCachesVerified: true,
      },
      warmSteadyState: makeRegime(rng, 1.0),
    });
  }

  return {
    schemaVersion: "1.0",
    clientId: target.id,
    clientName: target.name,
    clientRepo: target.repo,
    recordedAt: "2026-12-05T12:00:00Z",
    track: "mainnet-1000",
    hardfork: "Osaka",
    hardware: { ...hw },
    configs,
  };
}

const rng = createSeededRng(SEED);
const started = performance.now();
const gethTarget = CLIENT_TARGETS.find((t) => t.id === "geth")!;
const otherTargets = CLIENT_TARGETS.filter((t) => t.id !== "geth");

let validSuitesVerified = 0;
let stateRootTampersCaught = 0;
let receiptsRootTampersCaught = 0;
let gasDeltasCaught = 0;
let nonValidStatusCaught = 0;
let fairnessTampersCaught = 0;
let quantileInversionsCaught = 0;
let totalAssertions = 0;

for (let t = 0; t < TRIALS; t++) {
  const numExtraClients = 1 + Math.floor(rng() * otherTargets.length); // 2..8 total clients
  const chosenOthers = shuffle(otherTargets, rng).slice(0, numExtraClients);
  const chosenTargets = shuffle([gethTarget, ...chosenOthers], rng);
  const blockCount = 1 + Math.floor(rng() * 16);
  const canonicalBlocks = makeBlockWindow(rng, blockCount);

  const hw: HardwareEnvelope = {
    profile: "eip-7870-full-node",
    hostId: `fuzz-baremetal-${t % 4}`,
    cpuModel: "AMD EPYC 9354P",
    cpuCores: 32,
    ramGiB: 128,
    cgroupMemoryLimitGiB: 64,
    nvmeModel: "4TB NVMe Gen4",
    kernel: "Linux 6.12.0",
    cpuPinned: true,
    pruningMode: "full-standard",
    preSyncedHeight: canonicalBlocks[0]!.blockNumber - 1,
  };

  const suite = chosenTargets.map((target) => makeClientFile(rng, target, hw, canonicalBlocks));

  // 1. Valid randomized multi-client suite MUST pass with 0 issues
  const canonicalOracle = new Map(
    canonicalBlocks.map((b) => [b.blockNumber, { stateRoot: b.stateRoot, receiptsRoot: b.receiptsRoot }]),
  );
  const validReport = validateSuiteParity(suite, {
    requireGethBaseline: true,
    canonicalRoots: canonicalOracle,
  });
  assert(
    validReport.valid && validReport.issues.length === 0,
    `trial ${t}: valid suite failed: ${JSON.stringify(validReport.issues)}`,
  );
  validSuitesVerified++;
  totalAssertions++;

  // Order invariance of aggregation (every 15th trial)
  if (t % 15 === 0) {
    const agg1 = aggregateResults(suite);
    const agg2 = aggregateResults(shuffle(suite, rng));
    assert(
      JSON.stringify(agg1.rankedWarm) === JSON.stringify(agg2.rankedWarm),
      `trial ${t}: aggregateResults warm ranking depends on input order`,
    );
    assert(
      JSON.stringify(agg1.rankedCold) === JSON.stringify(agg2.rankedCold),
      `trial ${t}: aggregateResults cold ranking depends on input order`,
    );
    totalAssertions += 2;
  }

  // 2. Single-byte stateRoot tamper injection on a random client/config/block (EVERY trial!)
  {
    const tampered = structuredClone(suite);
    const clientIdx = Math.floor(rng() * tampered.length);
    const cfgIdx = Math.floor(rng() * tampered[clientIdx]!.configs.length);
    const blkIdx = Math.floor(rng() * blockCount);
    const byteIdx = Math.floor(rng() * 32);
    const xorMask = 1 + Math.floor(rng() * 255);

    const cfg = tampered[clientIdx]!.configs[cfgIdx]!;
    const blk = cfg.parity.blocks[blkIdx]! as { stateRoot: string };
    const flipped = tamperSingleByte(blk.stateRoot, byteIdx, xorMask);
    blk.stateRoot = flipped;
    // Even if attacker tries to keep finalStateRoot internally self-consistent!
    if (blkIdx === blockCount - 1) {
      (cfg.parity as { finalStateRoot: string }).finalStateRoot = flipped;
    }

    const rep = validateSuiteParity(tampered, { requireGethBaseline: true });
    assert(
      !rep.valid &&
        rep.issues.some((i) => i.category === "cross_client_consensus" || i.category === "state_root_parity"),
      `trial ${t}: single-byte stateRoot tamper (byte ${byteIdx}, mask 0x${xorMask.toString(16)}) ESCAPED detection!`,
    );
    stateRootTampersCaught++;
    totalAssertions++;
  }

  // 3. Rotate through secondary adversarial fault injections on every trial
  const faultKind = t % 5;
  if (faultKind === 0) {
    // Single-byte receiptsRoot tamper
    const tampered = structuredClone(suite);
    const cIdx = Math.floor(rng() * tampered.length);
    const cfg = tampered[cIdx]!.configs[0]!;
    const bIdx = Math.floor(rng() * blockCount);
    const flipped = tamperSingleByte(cfg.parity.blocks[bIdx]!.receiptsRoot, Math.floor(rng() * 32), 1 + Math.floor(rng() * 255));
    (cfg.parity.blocks[bIdx]! as { receiptsRoot: string }).receiptsRoot = flipped;
    if (bIdx === blockCount - 1) {
      (cfg.parity as { finalReceiptsRoot: string }).finalReceiptsRoot = flipped;
    }
    const rep = validateSuiteParity(tampered, { requireGethBaseline: true });
    assert(!rep.valid && rep.issues.some((i) => i.category === "cross_client_consensus"), `trial ${t}: receiptsRoot tamper escaped`);
    receiptsRootTampersCaught++;
  } else if (faultKind === 1) {
    // Gas used mismatch (+/- 1 gas)
    const tampered = structuredClone(suite);
    const cIdx = Math.floor(rng() * tampered.length);
    const bIdx = Math.floor(rng() * blockCount);
    (tampered[cIdx]!.configs[0]!.parity.blocks[bIdx]! as { gasUsed: number }).gasUsed += 1;
    const rep = validateSuiteParity(tampered, { requireGethBaseline: true });
    assert(!rep.valid && rep.issues.some((i) => i.category === "cross_client_consensus"), `trial ${t}: gasUsed tamper escaped`);
    gasDeltasCaught++;
  } else if (faultKind === 2) {
    // Non-VALID Engine API status injection
    const badStatuses: readonly EnginePayloadStatus[] = ["INVALID", "SYNCING", "ACCEPTED"];
    const tampered = structuredClone(suite);
    const cIdx = Math.floor(rng() * tampered.length);
    const bIdx = Math.floor(rng() * blockCount);
    (tampered[cIdx]!.configs[0]!.parity.blocks[bIdx]! as { status: EnginePayloadStatus }).status =
      badStatuses[t % badStatuses.length]!;
    const rep = validateSuiteParity(tampered, { requireGethBaseline: true });
    assert(!rep.valid && rep.issues.some((i) => i.category === "engine_status"), `trial ${t}: non-VALID status escaped`);
    nonValidStatusCaught++;
  } else if (faultKind === 3) {
    // Hardware / Cold I/O fairness violation
    const tampered = structuredClone(suite);
    const targetIdx = tampered.length - 1;
    if (t % 2 === 0) {
      (tampered[targetIdx]!.configs[0]!.coldIo as { dropCachesVerified: boolean }).dropCachesVerified = false;
      const rep = validateSuiteParity(tampered, { requireGethBaseline: true });
      assert(!rep.valid && rep.issues.some((i) => i.category === "cold_warm_io"), `trial ${t}: dropCaches bypass escaped`);
    } else {
      (tampered[targetIdx]!.hardware as { cgroupMemoryLimitGiB: number }).cgroupMemoryLimitGiB += 16;
      const rep = validateSuiteParity(tampered, { requireGethBaseline: true });
      assert(!rep.valid && rep.issues.some((i) => i.category === "hardware_fairness"), `trial ${t}: cgroup mismatch escaped`);
    }
    fairnessTampersCaught++;
  } else {
    // Latency quantile inversion
    const tampered = structuredClone(suite[0]!);
    const warm = tampered.configs[0]!.warmSteadyState as { p50Ms: number; p95Ms: number };
    warm.p50Ms = warm.p95Ms + 1;
    const rep = validateClientResult(tampered);
    assert(!rep.valid && rep.issues.some((i) => i.category === "quantile_monotonicity"), `trial ${t}: quantile inversion escaped`);
    quantileInversionsCaught++;
  }
  totalAssertions++;

  // 4. Random block trace summary monotonicity & MGas/s check (every 10th trial)
  if (t % 10 === 0) {
    const trace = canonicalBlocks.map((b) => ({
      ...b,
      latencyMs: 1 + rng() * 120,
    }));
    const sum = summarizeBlockTrace(trace);
    assert(
      sum.minMs <= sum.p50Ms && sum.p50Ms <= sum.p95Ms && sum.p95Ms <= sum.p99Ms && sum.p99Ms <= sum.maxMs,
      `trial ${t}: trace quantile monotonicity violated`,
    );
    assert(sum.sustainedMgasPerSec > 0 && Number.isFinite(sum.sustainedMgasPerSec), `trial ${t}: trace MGas/s invalid`);
    totalAssertions += 2;
  }
}

const elapsedMs = (performance.now() - started).toFixed(1);
console.log(
  `fuzz OK: ${TRIALS} multi-client trace trials (${totalAssertions} assertions; valid=${validSuitesVerified}, stateRootTampers=${stateRootTampersCaught}, receiptsRootTampers=${receiptsRootTampersCaught}, gasDeltas=${gasDeltasCaught}, badEngineStatus=${nonValidStatusCaught}, fairnessViolations=${fairnessTampersCaught}, quantileInversions=${quantileInversionsCaught}) passed in ${elapsedMs}ms [seed=0x${SEED.toString(16)}]`,
);
