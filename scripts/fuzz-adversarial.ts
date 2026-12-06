#!/usr/bin/env bun
/**
 * Structure-aware adversarial havoc fuzzer for the offline gates.
 *
 * Phase 1 (havoc):     random structural JSON mutations of valid suites. The validators
 *                      must never throw, and any suite they still accept must satisfy an
 *                      independently written reference checker (accept => invariants).
 * Phase 2 (tamper):    targeted semantic attacks (truncated / disjoint / shifted windows,
 *                      oracle gas, >= 2^53 gas, mixed tracks) must always be rejected.
 * Phase 3 (aggregate): aggregateResults is invariant under file and config permutation,
 *                      emits only finite numbers, and fails closed on invalid suites.
 * Phase 4 (stats):     quantile, outlier, and Mann-Whitney invariants on adversarial
 *                      samples (ties, extremes, tiny and huge magnitudes).
 *
 * Strictly offline: never launches an execution client or an Engine API replay.
 *
 * Usage:
 *   bun scripts/fuzz-adversarial.ts [--trials <n>] [--seed <u32>] [--help]
 */
import { CLIENT_TARGETS, type ClientTarget } from "../smithers/client-benchmarks.flow.tsx";
import {
  aggregateResults,
  compareLatencyRuns,
  computeChangelogDeltas,
  detectLatencyOutliers,
  geometricMean,
  percentile,
  summarizeBlockTrace,
  validateClientResult,
  validateSuiteParity,
  type BlockParityWitness,
  type ClientBenchmarkResultFile,
  type ClientConfigurationResult,
} from "../src/index.ts";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`fuzz-adversarial — Structure-aware havoc & tamper fuzzer for the offline gates

Usage:
  bun scripts/fuzz-adversarial.ts [options]

Options:
  --trials <n>   Trials per phase (default: 3000)
  --seed <u32>   Deterministic PRNG seed (default: 0xadc0ffee)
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

const TRIALS = readIntFlag("--trials", 3000);
const SEED = readIntFlag("--seed", 0xadc0ffee);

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
const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
const HEX = "0123456789abcdef";

let assertions = 0;
function assert(cond: boolean, msg: string): void {
  assertions++;
  if (!cond) throw new Error(`FUZZ INVARIANT VIOLATION: ${msg}`);
}

function randomRoot(): string {
  let out = "0x";
  for (let i = 0; i < 64; i++) out += HEX[int(16)]!;
  return out;
}

function shuffle<T>(arr: readonly T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = int(i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

function makeWindow(count: number): BlockParityWitness[] {
  const start = 22_000_000 + int(1_000_000);
  return Array.from({ length: count }, (_, i) => ({
    blockNumber: start + i,
    stateRoot: randomRoot(),
    receiptsRoot: randomRoot(),
    gasUsed: 21_000 + int(36_000_000),
    status: "VALID" as const,
  }));
}

function makeRegime(scale: number) {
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
    mgasPerSec: 40 + int(400),
    peakRssBytes: 4_000_000_000 + int(32_000_000_000),
    diskSizeBytes: 500_000_000_000 + int(900_000_000_000),
    nvmeReadBytes: int(10_000_000_000),
    nvmeWriteBytes: int(5_000_000_000),
  };
}

function makeConfig(id: string, role: "default" | "tuned", blocks: readonly BlockParityWitness[]): ClientConfigurationResult {
  const last = blocks[blocks.length - 1]!;
  return {
    id,
    role,
    label: `${id} (${role})`,
    version: "v1.0.0-havoc",
    commitSha: "a1b2c3d4e5f678901234567890abcdef12345678",
    toolchain: "havoc-fixture",
    dbBackend: "mdbx",
    buildFlags: ["--release"],
    cliFlags: role === "default" ? [] : ["--cache=16384"],
    justification: "Adversarial fuzz fixture exercising the 0-diff parity and fairness gates.",
    parity: {
      allValid: true,
      verifiedBlockCount: blocks.length,
      startBlock: blocks[0]!.blockNumber,
      endBlock: last.blockNumber,
      finalStateRoot: last.stateRoot,
      finalReceiptsRoot: last.receiptsRoot,
      blocks: blocks.map((b) => ({ ...b })),
    },
    coldIo: { ...makeRegime(2), dropCachesVerified: true },
    warmSteadyState: makeRegime(1),
  };
}

function makeFile(target: ClientTarget, blocks: readonly BlockParityWitness[]): ClientBenchmarkResultFile {
  const configs: ClientConfigurationResult[] = [];
  for (let c = 0; c < target.minConfigs; c++) {
    configs.push(makeConfig(`${target.id}-${c === 0 ? "default" : `tuned-${c}`}`, c === 0 ? "default" : "tuned", blocks));
  }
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
      hostId: "havoc-baremetal",
      cpuModel: "AMD EPYC 9354P",
      cpuCores: 32,
      ramGiB: 128,
      cgroupMemoryLimitGiB: 64,
      nvmeModel: "4TB NVMe Gen4",
      kernel: "Linux 6.12.0",
      cpuPinned: true,
      pruningMode: "full-standard",
      preSyncedHeight: blocks[0]!.blockNumber - 1,
    },
    configs,
  };
}

const gethTarget = CLIENT_TARGETS.find((t) => t.id === "geth")!;
const otherTargets = CLIENT_TARGETS.filter((t) => t.id !== "geth");

function makeSuite(): { suite: ClientBenchmarkResultFile[]; blocks: BlockParityWitness[] } {
  const blocks = makeWindow(1 + int(8));
  const chosen = shuffle([gethTarget, ...shuffle(otherTargets).slice(0, 1 + int(3))]);
  return { suite: chosen.map((t) => makeFile(t, blocks)), blocks };
}

// ---------------------------------------------------------------------------
// Independent reference checker: what an accepted suite must satisfy.
// Written directly from METHODOLOGY.md, sharing no code with src/schema.ts.
// ---------------------------------------------------------------------------
const ROOT_RE = /^0x[0-9a-fA-F]{64}$/;
/** Render any JSON value as a comparison key without calling its toString. */
const key = (v: unknown): string => (typeof v === "string" ? v.toLowerCase() : JSON.stringify(v) ?? "undefined");

function referenceViolations(files: readonly unknown[]): string[] {
  const out: string[] = [];
  const byTrack = new Map<string, { window: string; payload: Map<number, string>; hw: string; ids: Set<string> }>();
  const seenIds = new Set<string>();
  if (files.length === 0) out.push("empty suite");
  for (const f of files) {
    if (typeof f !== "object" || f === null || Array.isArray(f)) {
      out.push("file is not an object");
      continue;
    }
    const file = f as Record<string, any>;
    if (typeof file.clientId !== "string" || file.clientId.trim() === "") out.push("clientId missing");
    // A client may appear once per track.
    const dupKey = `${key(file.track)}|${key(file.clientId)}`;
    if (seenIds.has(dupKey)) out.push("duplicate clientId in track");
    seenIds.add(dupKey);
    if (file.track !== "mainnet-1000" && file.track !== "gas-limit-stress") out.push("bad track");
    const hw = file.hardware;
    if (typeof hw !== "object" || hw === null) {
      out.push("hardware missing");
      continue;
    }
    if (hw.cpuPinned !== true) out.push("cpu not pinned");
    const target = CLIENT_TARGETS.find((t) => t.id === file.clientId);
    const minConfigs = target?.minConfigs ?? 2;
    if (!Array.isArray(file.configs)) {
      out.push("configs not an array");
      continue;
    }
    if (file.configs.length < minConfigs) out.push("too few configs");
    const roles = new Set<unknown>();
    const cfgIds = new Set<unknown>();
    let track = byTrack.get(file.track);
    if (!track) {
      track = { window: "", payload: new Map(), hw: "", ids: new Set() };
      byTrack.set(file.track, track);
    }
    track.ids.add(file.clientId);
    const hwKey = [hw.pruningMode, hw.preSyncedHeight, hw.cgroupMemoryLimitGiB, file.hardfork].map(key).join("|");
    if (track.hw === "") track.hw = hwKey;
    else if (track.hw !== hwKey) out.push("fairness envelope mismatch");
    for (const cfg of file.configs) {
      if (typeof cfg !== "object" || cfg === null) {
        out.push("config not an object");
        continue;
      }
      roles.add(cfg.role);
      if (cfg.role !== "default" && cfg.role !== "tuned") out.push("bad role");
      if (cfgIds.has(cfg.id)) out.push("duplicate config id");
      cfgIds.add(cfg.id);
      if (typeof cfg.coldIo !== "object" || cfg.coldIo === null || cfg.coldIo.dropCachesVerified !== true) {
        out.push("cold I/O not verified");
      }
      for (const regime of [cfg.coldIo, cfg.warmSteadyState]) {
        if (typeof regime !== "object" || regime === null) {
          out.push("regime missing");
          continue;
        }
        const q = [regime.minMs, regime.p50Ms, regime.p95Ms, regime.p99Ms, regime.maxMs];
        if (!q.every((v) => typeof v === "number" && Number.isFinite(v) && v > 0)) out.push("quantile not positive finite");
        for (let i = 1; i < q.length; i++) if (!(q[i - 1] <= q[i])) out.push("quantile inversion");
        if (!(typeof regime.mgasPerSec === "number" && Number.isFinite(regime.mgasPerSec) && regime.mgasPerSec > 0)) {
          out.push("mgas not positive finite");
        }
      }
      const parity = cfg.parity;
      if (typeof parity !== "object" || parity === null || !Array.isArray(parity.blocks) || parity.blocks.length === 0) {
        out.push("no block witnesses");
        continue;
      }
      if (parity.allValid !== true) out.push("allValid not true");
      const numbers: unknown[] = [];
      let prev = -1;
      for (const blk of parity.blocks) {
        if (typeof blk !== "object" || blk === null) {
          out.push("block not an object");
          continue;
        }
        numbers.push(blk.blockNumber);
        if (!Number.isSafeInteger(blk.blockNumber) || blk.blockNumber <= prev) out.push("block numbers not strictly increasing safe integers");
        else prev = blk.blockNumber;
        if (blk.status !== "VALID") out.push("non-VALID status");
        if (typeof blk.stateRoot !== "string" || !ROOT_RE.test(blk.stateRoot)) out.push("bad stateRoot");
        if (typeof blk.receiptsRoot !== "string" || !ROOT_RE.test(blk.receiptsRoot)) out.push("bad receiptsRoot");
        if (!Number.isSafeInteger(blk.gasUsed) || blk.gasUsed < 0) out.push("bad gasUsed");
        const payload = [blk.stateRoot, blk.receiptsRoot, blk.gasUsed].map(key).join("|");
        const known = track.payload.get(blk.blockNumber);
        if (known === undefined) track.payload.set(blk.blockNumber, payload);
        else if (known !== payload) out.push("cross-client divergence");
      }
      const windowKey = JSON.stringify(numbers);
      if (track.window === "") track.window = windowKey;
      else if (track.window !== windowKey) out.push("block window mismatch");
      const lastBlk = parity.blocks[parity.blocks.length - 1];
      if (typeof lastBlk === "object" && lastBlk !== null) {
        if (key(parity.finalStateRoot) !== key(lastBlk.stateRoot)) out.push("finalStateRoot mismatch");
        if (key(parity.finalReceiptsRoot) !== key(lastBlk.receiptsRoot)) out.push("finalReceiptsRoot mismatch");
      }
    }
    if (!roles.has("default") || !roles.has("tuned")) out.push("missing default or tuned role");
  }
  for (const [name, track] of byTrack) {
    if (!track.ids.has("geth")) out.push(`track ${key(name)} has no geth baseline`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Phase 1: structural havoc
// ---------------------------------------------------------------------------
const JUNK: readonly unknown[] = [
  null, undefined, true, false, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
  2 ** 53, 2 ** 53 + 2, -(2 ** 53), 1e308, "", " ", "0x", "VALID", "valid", "geth", "__proto__", "constructor",
  "0x" + "g".repeat(64), "0x" + "A".repeat(64), "0x" + "0".repeat(63), "0x" + "0".repeat(65), [], {}, [null], [[]],
  { length: 3 }, { blockNumber: 1 }, "a".repeat(1000),
  // Valid JSON that String() and template interpolation cannot render.
  { toString: null }, { toString: null, valueOf: null }, [{ toString: null }],
];

type Path = Array<string | number>;

function collectPaths(node: unknown, prefix: Path, out: Path[]): void {
  if (typeof node !== "object" || node === null) return;
  const keys: Array<string | number> = Array.isArray(node) ? node.map((_, i) => i) : Object.keys(node);
  for (const key of keys) {
    const path = [...prefix, key];
    out.push(path);
    collectPaths((node as Record<string | number, unknown>)[key], path, out);
  }
}

function getParent(root: unknown, path: Path): Record<string | number, unknown> | null {
  let cur: unknown = root;
  for (let i = 0; i < path.length - 1; i++) {
    if (typeof cur !== "object" || cur === null) return null;
    cur = (cur as Record<string | number, unknown>)[path[i]!];
  }
  return typeof cur === "object" && cur !== null ? (cur as Record<string | number, unknown>) : null;
}

function havocOnce(suite: unknown[]): string {
  const paths: Path[] = [];
  collectPaths(suite, [], paths);
  if (paths.length === 0) return "noop (suite already empty)";
  const path = pick(paths);
  const parent = getParent(suite, path);
  if (!parent) return "noop";
  const key = path[path.length - 1]!;
  const op = int(8);
  switch (op) {
    case 0:
      parent[key] = pick(JUNK);
      return `replace ${path.join(".")}`;
    case 1:
      if (Array.isArray(parent)) parent.splice(key as number, 1);
      else delete parent[key];
      return `delete ${path.join(".")}`;
    case 2:
      if (Array.isArray(parent)) parent.splice(key as number, 0, structuredClone(parent[key as number]));
      return `duplicate ${path.join(".")}`;
    case 3: {
      const v = parent[key];
      if (typeof v === "number") parent[key] = v + pick([1, -1, 0.5, 2 ** 53, -v, v]);
      return `nudge ${path.join(".")}`;
    }
    case 4: {
      const v = parent[key];
      if (typeof v === "string" && v.length > 2) {
        const i = int(v.length);
        parent[key] = v.slice(0, i) + pick(["0", "f", "F", "g", "", "x", " "]) + v.slice(i + 1);
      }
      return `string-edit ${path.join(".")}`;
    }
    case 5:
      if (Array.isArray(parent) && parent.length > 1) {
        const j = int(parent.length);
        const tmp = parent[key as number];
        parent[key as number] = parent[j];
        parent[j] = tmp;
      }
      return `swap ${path.join(".")}`;
    case 6: {
      const other = pick(paths);
      const otherParent = getParent(suite, other);
      if (otherParent) parent[key] = structuredClone(otherParent[other[other.length - 1]!]);
      return `graft ${other.join(".")} -> ${path.join(".")}`;
    }
    default:
      if (Array.isArray(parent)) parent.length = int(parent.length + 1);
      return `truncate ${path.join(".")}`;
  }
}

let havocAccepted = 0;
let havocRejected = 0;
let havocSingleAccepted = 0;
for (let trial = 0; trial < TRIALS; trial++) {
  const { suite } = makeSuite();
  const mutated = structuredClone(suite) as unknown[];
  const ops: string[] = [];
  const opCount = 1 + int(3);
  for (let i = 0; i < opCount; i++) ops.push(havocOnce(mutated));

  let report: ReturnType<typeof validateSuiteParity>;
  try {
    report = validateSuiteParity(mutated);
  } catch (err) {
    throw new Error(`FUZZ INVARIANT VIOLATION: havoc trial ${trial} [${ops.join("; ")}] made validateSuiteParity throw: ${String(err)}`);
  }
  assertions++;
  assert(report.valid === (report.issues.length === 0), `havoc trial ${trial}: valid flag disagrees with issue list`);

  if (report.valid) {
    havocAccepted++;
    const violations = referenceViolations(mutated);
    assert(
      violations.length === 0,
      `havoc trial ${trial} [${ops.join("; ")}]: gate ACCEPTED a suite the reference checker rejects: ${violations.join(", ")}`,
    );
    // Whatever the gate accepts, the aggregator must turn into finite, null-free JSON.
    // The one exception is a suite spanning several tracks: each track is a separate
    // ranking, so the aggregator must refuse to merge them.
    const tracks = new Set((mutated as ClientBenchmarkResultFile[]).map((f) => f.track));
    if (tracks.size === 1) {
      // The aggregator may still refuse a gate-accepted suite whose geth ratio is not
      // representable; when it does publish, the output must be finite and null-free.
      let json: string | null = null;
      try {
        json = JSON.stringify(aggregateResults(mutated as ClientBenchmarkResultFile[]));
      } catch (err) {
        assert(err instanceof RangeError, `havoc trial ${trial}: aggregate of accepted suite threw ${String(err)}`);
      }
      if (json !== null) {
        assert(!json.includes("null") && !json.includes("NaN"), `havoc trial ${trial}: aggregate of accepted suite is not finite`);
      }
    } else {
      let threw = false;
      try {
        aggregateResults(mutated as ClientBenchmarkResultFile[]);
      } catch {
        threw = true;
      }
      assert(threw, `havoc trial ${trial}: aggregateResults merged ${tracks.size} tracks into one ranking`);
    }
  } else {
    havocRejected++;
    let threw = false;
    try {
      aggregateResults(mutated as ClientBenchmarkResultFile[]);
    } catch {
      threw = true;
    }
    assert(threw, `havoc trial ${trial} [${ops.join("; ")}]: aggregateResults published a suite the gate rejected`);
  }

  for (const file of mutated) {
    try {
      if (validateClientResult(file).valid) havocSingleAccepted++;
    } catch (err) {
      throw new Error(`FUZZ INVARIANT VIOLATION: havoc trial ${trial} [${ops.join("; ")}] made validateClientResult throw: ${String(err)}`);
    }
    assertions++;
  }
}
assert(havocAccepted > 0 && havocRejected > 0, "havoc phase is degenerate: one verdict never occurred");

// ---------------------------------------------------------------------------
// Phase 2: targeted tamper attacks that must ALWAYS be rejected
// ---------------------------------------------------------------------------
const ATTACKS = [
  "truncate-window",
  "disjoint-window",
  "shift-window",
  "extra-block",
  "oracle-gas",
  "unsafe-gas",
  "fractional-gas",
  "mixed-track-no-geth",
  "nibble-case-preserving",
  "status-with-allValid",
  "duplicate-client",
  "drop-geth",
  "mixed-hardfork",
  "overflowing-throughput-ratio",
] as const;
const attackCounts = new Map<string, number>();

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function reseal(cfg: ClientConfigurationResult, blocks: BlockParityWitness[]): void {
  const parity = cfg.parity as Mutable<ClientConfigurationResult["parity"]>;
  parity.blocks = blocks;
  parity.verifiedBlockCount = blocks.length;
  if (blocks.length > 0) {
    parity.startBlock = blocks[0]!.blockNumber;
    parity.endBlock = blocks[blocks.length - 1]!.blockNumber;
    parity.finalStateRoot = blocks[blocks.length - 1]!.stateRoot;
    parity.finalReceiptsRoot = blocks[blocks.length - 1]!.receiptsRoot;
  }
}

for (let trial = 0; trial < TRIALS; trial++) {
  const { suite, blocks } = makeSuite();
  const attack = ATTACKS[trial % ATTACKS.length]!;
  attackCounts.set(attack, (attackCounts.get(attack) ?? 0) + 1);
  const tampered = structuredClone(suite);
  const file = pick(tampered);
  const cfg = pick(file.configs);
  const own = cfg.parity.blocks.map((b) => ({ ...b }));
  let options: Parameters<typeof validateSuiteParity>[1] = {};
  let applicable = true;

  switch (attack) {
    case "truncate-window":
      if (own.length < 2) applicable = false;
      else reseal(cfg, rng() < 0.5 ? own.slice(1) : own.slice(0, -1));
      break;
    case "disjoint-window":
      reseal(cfg, own.map((b) => ({ ...b, blockNumber: b.blockNumber + 10_000_000 })));
      break;
    case "shift-window":
      reseal(cfg, own.map((b) => ({ ...b, blockNumber: b.blockNumber + 1 })));
      break;
    case "extra-block": {
      const last = own[own.length - 1]!;
      reseal(cfg, [...own, { ...last, blockNumber: last.blockNumber + 1 }]);
      break;
    }
    case "oracle-gas": {
      const k = int(blocks.length);
      options = {
        canonicalRoots: new Map(
          blocks.map((b, i) => [b.blockNumber, { stateRoot: b.stateRoot, receiptsRoot: b.receiptsRoot, gasUsed: b.gasUsed + (i === k ? 1 : 0) }]),
        ),
      };
      break;
    }
    case "unsafe-gas": {
      // Every client agrees on a gas total that a double cannot represent exactly.
      const k = int(blocks.length);
      for (const f of tampered) for (const c of f.configs) (c.parity.blocks[k] as Mutable<BlockParityWitness>).gasUsed = 2 ** 53 + 2 * int(1000);
      break;
    }
    case "fractional-gas": {
      const k = int(blocks.length);
      for (const f of tampered) for (const c of f.configs) (c.parity.blocks[k] as Mutable<BlockParityWitness>).gasUsed += 0.5;
      break;
    }
    case "mixed-track-no-geth": {
      const victim = tampered.find((f) => f.clientId !== "geth")!;
      (victim as Mutable<ClientBenchmarkResultFile>).track = "gas-limit-stress";
      break;
    }
    case "nibble-case-preserving": {
      // Flip one nibble and re-case the whole root: lowercasing must not hide the change.
      const k = int(own.length);
      const root = own[k]!.stateRoot;
      const pos = 2 + int(64);
      const flipped = root[pos] === "0" ? "1" : "0";
      own[k]!.stateRoot = `0x${(root.slice(2, pos) + flipped + root.slice(pos + 1)).toUpperCase()}`;
      reseal(cfg, own);
      break;
    }
    case "status-with-allValid": {
      own[int(own.length)]!.status = pick(["INVALID", "SYNCING", "ACCEPTED"] as const);
      reseal(cfg, own);
      break;
    }
    case "duplicate-client":
      tampered.push(structuredClone(file));
      break;
    case "overflowing-throughput-ratio": {
      // Schema-valid, parity-valid, but the geth ratio overflows: the aggregator must refuse.
      const geth = tampered.find((f) => f.clientId === "geth")!;
      const def = geth.configs.find((c) => c.role === "default")!;
      (def.warmSteadyState as Mutable<typeof def.warmSteadyState>).mgasPerSec = 1e-308;
      const other = geth.configs.find((c) => c !== def)!;
      (other.warmSteadyState as Mutable<typeof other.warmSteadyState>).mgasPerSec = 1e308;
      let threw = false;
      try {
        aggregateResults(tampered);
      } catch {
        threw = true;
      }
      assert(threw, `tamper trial ${trial}: aggregateResults published a non-finite geth speedup`);
      applicable = false; // the parity gate is not the layer under test here
      break;
    }
    case "mixed-hardfork":
      (tampered.find((f) => f.clientId !== "geth")! as Mutable<ClientBenchmarkResultFile>).hardfork = "Amsterdam";
      break;
    case "drop-geth":
      tampered.splice(tampered.findIndex((f) => f.clientId === "geth"), 1);
      if (tampered.length === 0) applicable = false;
      break;
  }
  if (!applicable) continue;

  const report = validateSuiteParity(tampered, options);
  assert(!report.valid, `tamper trial ${trial}: attack "${attack}" ESCAPED the parity gate`);
  if (attack !== "oracle-gas") {
    assert(referenceViolations(tampered).length > 0, `tamper trial ${trial}: reference checker missed attack "${attack}"`);
  }
}

// ---------------------------------------------------------------------------
// Phase 3: aggregation determinism
// ---------------------------------------------------------------------------
let aggregated = 0;
for (let trial = 0; trial < TRIALS; trial++) {
  const { suite } = makeSuite();
  const base = aggregateResults(suite, { generatedAt: "2026-12-06T12:00:00Z" });
  const permuted = shuffle(suite).map((f) => ({ ...f, configs: shuffle(f.configs) }));
  const again = aggregateResults(permuted, { generatedAt: "2026-12-06T12:00:00Z" });
  assert(JSON.stringify(base) === JSON.stringify(again), `aggregate trial ${trial}: output depends on file or config order`);

  const expectedConfigs = suite.reduce((n, f) => n + f.configs.length, 0);
  assert(base.configCount === expectedConfigs && base.rankedWarm.length === expectedConfigs, `aggregate trial ${trial}: lost or duplicated rows`);
  for (let i = 1; i < base.rankedWarm.length; i++) {
    assert(base.rankedWarm[i - 1]!.warmMgasPerSec >= base.rankedWarm[i]!.warmMgasPerSec, `aggregate trial ${trial}: warm ranking not descending`);
    assert(base.rankedCold[i - 1]!.coldMgasPerSec >= base.rankedCold[i]!.coldMgasPerSec, `aggregate trial ${trial}: cold ranking not descending`);
  }
  const gethRow = base.rankedWarm.find((r) => r.clientId === "geth" && r.configId === base.referenceBaselineConfigId)!;
  assert(gethRow.vsGethWarmSpeedup === 1 && gethRow.vsGethColdSpeedup === 1, `aggregate trial ${trial}: geth baseline ratio is not exactly 1`);
  for (const row of base.rankedWarm) {
    assert(Number.isFinite(row.vsGethWarmSpeedup) && row.vsGethWarmSpeedup > 0, `aggregate trial ${trial}: non-finite speedup`);
    assert(
      (row.warmMgasPerSec > gethRow.warmMgasPerSec) === (row.vsGethWarmSpeedup > 1),
      `aggregate trial ${trial}: speedup ratio disagrees with throughput order`,
    );
  }
  const deltas = computeChangelogDeltas(base.rankedWarm, again.rankedCold);
  assert(deltas.length === expectedConfigs && deltas.every((d) => d.warmDeltaPct === 0 && d.coldDeltaPct === 0), `aggregate trial ${trial}: self-changelog is not all zero`);
  aggregated++;
}

// ---------------------------------------------------------------------------
// Phase 4: statistics on adversarial samples
// ---------------------------------------------------------------------------
function adversarialSample(n: number): number[] {
  const mode = int(6);
  return Array.from({ length: n }, (_, i) => {
    switch (mode) {
      case 0:
        return 1 + rng() * 200;
      case 1:
        return 1 + int(4); // heavy ties
      case 2:
        return 7.25; // constant
      case 3:
        return i === 0 ? 1e9 : 1 + rng(); // one extreme spike
      case 4:
        return Number.MIN_VALUE * (1 + int(1000)); // subnormal
      default:
        return 1e300 * (1 + rng()); // near overflow
    }
  });
}

const QS = [0, 0.01, 0.25, 0.5, 0.75, 0.95, 0.99, 1];
for (let trial = 0; trial < TRIALS; trial++) {
  const xs = adversarialSample(1 + int(60));
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  let prev = -Infinity;
  for (const q of QS) {
    const v = percentile(xs, q);
    assert(Number.isFinite(v) && v >= lo && v <= hi, `stats trial ${trial}: percentile(${q})=${v} outside [${lo}, ${hi}]`);
    assert(v >= prev, `stats trial ${trial}: percentile not monotone at q=${q}`);
    prev = v;
  }
  assert(percentile(xs, 0) === lo && percentile(xs, 1) === hi, `stats trial ${trial}: q=0 / q=1 are not min / max`);

  const out = detectLatencyOutliers(xs);
  assert(out.lowerFenceMs <= out.medianMs && out.medianMs <= out.upperFenceMs, `stats trial ${trial}: median outside Tukey fences`);
  assert(out.outlierRate >= 0 && out.outlierRate <= 1 && out.madMs >= 0, `stats trial ${trial}: outlier summary out of range`);
  for (const o of out.outliers) {
    assert(o.score > 0 && xs[o.index] === o.valueMs, `stats trial ${trial}: malformed outlier flag`);
  }

  // Subnormal and near-overflow latencies are kept for the quantile checks above; the
  // throughput division gas / ms legitimately overflows there, so it is checked on
  // physically representable magnitudes only.
  if (hi < 1e200 && lo > 1e-150) {
    const trace = xs.map((latencyMs, i) => ({
      blockNumber: 24_000_000 + i,
      gasUsed: int(60_000_000),
      latencyMs,
      stateRoot: "0x" + "1".repeat(64),
      receiptsRoot: "0x" + "a".repeat(64),
      status: "VALID" as const,
    }));
    const s = summarizeBlockTrace(trace);
    assert(
      s.minMs <= s.q1Ms && s.q1Ms <= s.p50Ms && s.p50Ms <= s.q3Ms && s.p50Ms <= s.p95Ms && s.p95Ms <= s.p99Ms && s.p99Ms <= s.maxMs,
      `stats trial ${trial}: summary quantile chain violated`,
    );
    assert(s.iqrMs >= 0 && s.madMs >= 0 && s.stdDevMs >= 0, `stats trial ${trial}: negative dispersion`);
    assert(Number.isFinite(s.sustainedMgasPerSec) && s.sustainedMgasPerSec >= 0, `stats trial ${trial}: MGas/s not finite`);
    assert(trace.find((b) => b.blockNumber === s.worstBlockNumber)!.latencyMs === s.maxMs, `stats trial ${trial}: worst block is not the max latency`);
    // The summary this tool emits must itself pass the quantile gate it enforces.
    assert(s.minMs <= s.p50Ms && s.p50Ms <= s.p95Ms && s.p95Ms <= s.p99Ms && s.p99Ms <= s.maxMs, `stats trial ${trial}: summary fails its own gate`);
  }

  const ys = adversarialSample(1 + int(60));
  if (Math.max(hi, ...ys) < 1e200) {
    const ab = compareLatencyRuns(xs, ys, { minPracticalPercent: pick([0, 2]) });
    const ba = compareLatencyRuns(ys, xs, { minPracticalPercent: 0 });
    assert(ab.u1 + ab.u2 === xs.length * ys.length, `stats trial ${trial}: U1 + U2 != n1 * n2`);
    assert(ab.u1 >= 0 && ab.u2 >= 0, `stats trial ${trial}: negative U statistic`);
    assert(ab.pValueTwoSided >= 0 && ab.pValueTwoSided <= 1, `stats trial ${trial}: p-value outside [0, 1]`);
    assert(ab.cliffsDelta >= -1 && ab.cliffsDelta <= 1, `stats trial ${trial}: Cliff's delta outside [-1, 1]`);
    assert(ab.cliffsDelta === -ba.cliffsDelta || (ab.cliffsDelta === 0 && ba.cliffsDelta === 0), `stats trial ${trial}: Cliff's delta not antisymmetric`);
    assert(ab.u1 === ba.u2 && ab.u2 === ba.u1, `stats trial ${trial}: U statistics not swapped under argument swap`);
    assert(Math.abs(ab.pValueTwoSided - ba.pValueTwoSided) < 1e-12, `stats trial ${trial}: p-value not symmetric`);
    assert(!Number.isNaN(ab.speedupRatio) && ab.speedupRatio >= 0, `stats trial ${trial}: speedup ratio is NaN or negative`);
    const medians = [ab.baselineMedianMs, ab.candidateMedianMs];
    if (medians.every((m) => m > 1e-150 && m < 1e150)) {
      assert(Number.isFinite(ab.speedupRatio) && ab.speedupRatio > 0, `stats trial ${trial}: speedup ratio not positive finite`);
    }
    if (ab.verdict === "faster") assert(ab.candidateMedianMs < ab.baselineMedianMs, `stats trial ${trial}: "faster" with a slower median`);
    if (ab.verdict === "slower") assert(ab.candidateMedianMs > ab.baselineMedianMs, `stats trial ${trial}: "slower" without a slower median`);
    const self = compareLatencyRuns(xs, xs);
    assert(self.verdict === "no_significant_change" && self.cliffsDelta === 0, `stats trial ${trial}: self-comparison is not neutral`);
  }

  const gm = geometricMean(xs.map((v) => Math.min(Math.max(v, 1e-300), 1e300)));
  assert(Number.isFinite(gm) && gm > 0, `stats trial ${trial}: geometric mean not positive finite`);
}

console.log(
  `fuzz-adversarial OK: ${TRIALS * 4} trials, ${assertions} assertions (havoc=${TRIALS} [accepted=${havocAccepted}, rejected=${havocRejected}, single-file accepted=${havocSingleAccepted}], tamper=${TRIALS} [attack kinds=${attackCounts.size}], aggregate=${aggregated}, stats=${TRIALS}) [seed=0x${SEED.toString(16)}]`,
);
