import { expect, test } from "bun:test";
import {
  aggregateResults, compareLatencyRuns, computeChangelogDeltas, detectLatencyOutliers,
  geometricMean, percentile, summarizeBlockTrace, validateSuiteParity,
} from "../src/index.ts";
import { makeClientResult, makeClientConfig } from "./schema-parity.test.ts";

// Deterministic, tie-heavy integer series permit exact rank and sign comparisons.
const series = (seed: number) => Array.from({ length: seed % 17 + 3 }, (_, i) => 1 + ((seed * 7 + i * (i + 3)) % 13));
const row = (latencyMs: number, i: number) => ({
  blockNumber: 100 + i, status: "VALID" as const, latencyMs, gasUsed: (i + 1) * 1000,
  stateRoot: "0x" + "1".repeat(64), receiptsRoot: "0x" + "2".repeat(64),
});

test("Mann-Whitney ranks agree with direct pairwise scoring including ties", () => {
  for (let seed = 0; seed < 100; seed++) {
    const a = series(seed), b = series(97 + seed * 3);
    let wins = 0, ties = 0;
    for (const x of a) for (const y of b) {
      if (x > y) wins++;
      if (x === y) ties++;
    }
    const n = a.length * b.length;
    const r = compareLatencyRuns(a, b);
    expect(r.u1).toBe(wins + ties / 2);
    expect(r.u2).toBe(n - wins - ties / 2);
    expect(r.cliffsDelta).toBe((2 * wins + ties - n) / n);
  }
});

test("swapping samples preserves significance and reverses the directional effect", () => {
  for (let seed = 1; seed <= 80; seed++) {
    const a = series(seed), b = series(seed + 41);
    const ab = compareLatencyRuns(a, b), ba = compareLatencyRuns(b, a);
    expect(ab.pValueTwoSided).toBe(ba.pValueTwoSided);
    expect(ab.effectMagnitude).toBe(ba.effectMagnitude);
    expect(ab.cliffsDelta + ba.cliffsDelta).toBe(0);
    expect(ab.speedupRatio * ba.speedupRatio).toBeCloseTo(1, 12);
  }
});

test("positive affine latency changes preserve outlier classification and scale the fences", () => {
  for (let seed = 0; seed < 48; seed++) {
    const xs = [...series(seed), 90, 110], scale = 2 ** (1 + seed % 6);
    const original = detectLatencyOutliers(xs);
    const mapped = detectLatencyOutliers(xs.map(x => x * scale + 10));
    expect(mapped.lowerFenceMs).toBe(original.lowerFenceMs * scale + 10);
    expect(mapped.upperFenceMs).toBe(original.upperFenceMs * scale + 10);
    expect(mapped.outliers).toEqual(original.outliers.map(o => ({ ...o, valueMs: o.valueMs * scale + 10 })));
  }
});

test("complementary quantiles commute with reflection around a fixed midpoint", () => {
  for (let seed = 0; seed < 30; seed++) {
    const xs = series(seed);
    for (let k = 0; k <= 16; k++) {
      expect(percentile(xs, k / 16) + percentile(xs.map(x => 50 - x), 1 - k / 16)).toBe(50);
    }
  }
});

test("trace throughput composes by elapsed-time weighting across arbitrary cut points", () => {
  for (let seed = 0; seed < 24; seed++) {
    const trace = series(seed).map(row);
    const all = summarizeBlockTrace(trace);
    for (let cut = 1; cut < trace.length; cut++) {
      const a = summarizeBlockTrace(trace.slice(0, cut)), b = summarizeBlockTrace(trace.slice(cut));
      const weighted = (a.sustainedMgasPerSec * a.totalElapsedMs + b.sustainedMgasPerSec * b.totalElapsedMs)
        / (a.totalElapsedMs + b.totalElapsedMs);
      expect(weighted).toBeCloseTo(all.sustainedMgasPerSec, 12);
    }
  }
});

test("geometric speedups telescope through a shared intermediate reference", () => {
  for (let seed = 0; seed < 36; seed++) {
    const ratios = series(seed).map((v, i) => [v, 2 + i, 5 + i * 3] as const);
    const ab = geometricMean(ratios.map(([a, b]) => a / b));
    const bc = geometricMean(ratios.map(([, b, c]) => b / c));
    const ac = geometricMean(ratios.map(([a, , c]) => a / c));
    expect(ab * bc).toBeCloseTo(ac, 12);
  }
});

test("common throughput rescaling preserves rankings, reference ratios, and changelog percentages", () => {
  const geth = makeClientResult("geth", "Geth", "https://example.com/geth");
  for (let seed = 1; seed <= 20; seed++) {
    const configs = series(seed).map((v, i) => makeClientConfig("c" + i, i === 0 ? "default" : "tuned", v, 15 - v));
    const factor = 2 ** seed;
    const scaled = configs.map(c => makeClientConfig(c.id, c.role,
      c.warmSteadyState.mgasPerSec * factor, c.coldIo.mgasPerSec * factor));
    const before = aggregateResults([{ ...geth, configs }]);
    const after = aggregateResults([{ ...geth, configs: scaled }]);
    for (const rank of ["rankedWarm", "rankedCold"] as const) {
      const select = (doc: typeof before) => doc[rank].map(r => [r.configId, r.vsGethWarmSpeedup, r.vsGethColdSpeedup]);
      expect(select(after)).toEqual(select(before));
    }
    for (const delta of computeChangelogDeltas(before.rankedWarm, after.rankedCold)) {
      expect(delta.warmDeltaPct).toBe((factor - 1) * 100);
      expect(delta.coldDeltaPct).toBe((factor - 1) * 100);
    }
  }
});

test("a missing interior witness cannot be concealed by matching endpoint summaries", () => {
  const base = makeClientResult("geth", "Geth", "https://example.com/geth");
  for (let n = 3; n <= 12; n++) {
    const all = series(1);
    const blocks = Array.from({ length: n }, (_, i) => row(all[i % all.length]!, i));
    const reference = makeClientConfig("base", "default", 10, 20, blocks);
    for (let cut = 1; cut < n - 1; cut++) {
      const variant = makeClientConfig("tuned", "tuned", 11, 21, blocks.filter((_, i) => i !== cut));
      const report = validateSuiteParity([{ ...base, configs: [reference, variant] }]);
      expect(report.valid).toBe(false);
      expect(report.issues.map(i => i.message)).toEqual([expect.stringContaining("block window mismatch")]);
    }
  }
});
