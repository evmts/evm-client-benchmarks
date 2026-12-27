import { expect, test } from "bun:test";
import {
  compareLatencyRuns, computeSustainedMgasPerSec, detectLatencyOutliers, geometricMean,
  percentile, percentileFromSorted, summarizeBlockTrace, type BlockExecutionSample,
} from "../src/stats.ts";

const sample = (latencyMs: number, blockNumber = 10, gasUsed = 10_000): BlockExecutionSample => ({
  latencyMs, blockNumber, gasUsed, status: "VALID", stateRoot: "0x" + "1".repeat(64), receiptsRoot: "0x" + "2".repeat(64),
});
const trace = (latencies: number[]) => latencies.map((ms, i) => sample(ms, i + 10));

test("an empty trace cannot be summarized as a zero-throughput run", () => {
  expect(() => summarizeBlockTrace([])).toThrow(/at least one block/);
});

test("a singleton has zero sample dispersion and a defined worst block", () => {
  expect(summarizeBlockTrace([sample(3, 777)])).toMatchObject({
    stdDevMs: 0, madMs: 0, iqrMs: 0, worstBlockNumber: 777, p99Ms: 3, meanMs: 3,
  });
});

test("standard deviation uses the sample denominator", () => {
  expect(summarizeBlockTrace(trace([1, 2, 3])).stdDevMs).toBe(1);
});

test("the first tied worst latency wins independently of height and sort order", () => {
  const rows = [sample(12, 103), sample(1, 101), sample(12, 102)];
  expect(summarizeBlockTrace(rows).worstBlockNumber).toBe(103);
});

test("zero-gas blocks still contribute their full elapsed time", () => {
  const result = summarizeBlockTrace([sample(2, 1, 100_000), sample(8, 2, 0)]);
  expect(result).toMatchObject({ totalElapsedMs: 10, totalGasUsed: 100_000, sustainedMgasPerSec: 10 });
});

test("median absolute deviation is centered on the interpolated median, not the mean", () => {
  const result = summarizeBlockTrace(trace([1, 3, 5, 101]));
  expect(result.p50Ms).toBe(4);
  expect(result.madMs).toBe(2);
});

test("tail percentiles use linear interpolation even for two blocks", () => {
  const result = summarizeBlockTrace(trace([5, 105]));
  expect(result).toMatchObject({ q1Ms: 30, q3Ms: 80, p95Ms: 100, p99Ms: 104, iqrMs: 50 });
});

test("invalid latency identifies the source block instead of the sorted position", () => {
  expect(() => summarizeBlockTrace([sample(3), sample(-1, 91)])).toThrow(/block 91 has invalid latencyMs/);
});

test("negative per-block gas is rejected before offsetting a positive earlier block", () => {
  expect(() => summarizeBlockTrace([sample(3), sample(4, 82, -1)])).toThrow(/block 82 has invalid gasUsed/);
});

test("zero work in a valid wall-clock interval has zero throughput", () => {
  expect(computeSustainedMgasPerSec(0, 0.5)).toBe(0);
});

test("throughput cannot use a non-finite wall-clock denominator", () => {
  expect(() => computeSustainedMgasPerSec(1000, Infinity)).toThrow(/totalElapsedMs/);
});

test("throughput rejects non-finite aggregate gas", () => {
  expect(() => computeSustainedMgasPerSec(NaN, 1)).toThrow(/totalGasUsed/);
});

test("sparse latency arrays fail at the first missing index before sorting", () => {
  const sparse = new Array<number>(3);
  sparse[0] = 1;
  sparse[2] = 9;
  expect(() => percentile(sparse, 0.5)).toThrow("values[1] must be a finite number");
});

test("a singleton does not bypass quantile validation", () => {
  expect(() => percentileFromSorted([1], NaN)).toThrow(/quantile/);
});

test("the geometric mean stays finite when the direct product would overflow", () => {
  const value = geometricMean([1e200, 1e200, 1e-200, 1e-200]);
  expect(value).toBeCloseTo(1, 10);
});

test("the geometric mean rejects a zero observation at its original position", () => {
  expect(() => geometricMean([1, 2, 0])).toThrow(/index 2/);
});

test("Tukey extremes keep the input indexes, tail direction and distance in IQR units", () => {
  const result = detectLatencyOutliers([30, 10, 11, 1, 12, 13, 14, 15, 16]);
  expect(result.outliers).toEqual([
    { index: 0, valueMs: 30, reason: "tukey_high", score: 3.75 },
    { index: 3, valueMs: 1, reason: "tukey_low", score: 2.5 },
  ]);
  expect(result.outlierRate).toBe(2 / 9);
});

test("observations exactly on both Tukey fences are retained", () => {
  const result = detectLatencyOutliers([5, 10, 11, 12, 13, 14, 15, 16, 21]);
  expect(result).toMatchObject({ lowerFenceMs: 5, upperFenceMs: 21, outliers: [] });
});

test("MAD identifies a long tail inside broad quartile fences", () => {
  const result = detectLatencyOutliers([8, 9, 9, 10, 10, 10, 11, 16, 17, 18, 19]);
  expect(result.madMs).toBe(1);
  expect(result.outliers.map(o => o.reason)).toEqual(Array(4).fill("mad_extreme"));
  expect(result.outliers[0]?.score).toBeCloseTo(0.67448975 * 6, 10);
});

test("constant samples have no spurious outlier scores or divisions by zero", () => {
  expect(detectLatencyOutliers([7, 7, 7])).toEqual({
    lowerFenceMs: 7, upperFenceMs: 7, medianMs: 7, madMs: 0, outliers: [], outlierRate: 0,
  });
});

test("empty outlier input identifies the offending latency series", () => {
  expect(() => detectLatencyOutliers([])).toThrow(/latenciesMs must not be empty/);
});

test("mixed ties contribute half a win to rank sums and no directional Cliff weight", () => {
  const result = compareLatencyRuns([1, 2, 2], [2, 3]);
  expect(result).toMatchObject({ u1: 1, u2: 5, cliffsDelta: -4 / 6 });
});

test("complete ties have zero rank variance and a two-sided p-value of one", () => {
  expect(compareLatencyRuns([1, 1], [1, 1, 1])).toMatchObject({
    u1: 3, u2: 3, pValueTwoSided: 1, cliffsDelta: 0, effectMagnitude: "negligible",
  });
});

test("continuity correction neutralizes a half-rank displacement", () => {
  const result = compareLatencyRuns([2], [1, 3, 4]);
  expect(result.u1).toBe(1);
  expect(result.pValueTwoSided).toBe(1);
});

test("separated untied samples match the continuity-corrected normal approximation", () => {
  // U = 0, E[U] = 4.5, variance = 5.25, z = 4 / sqrt(5.25).
  expect(compareLatencyRuns([1, 2, 3], [4, 5, 6]).pValueTwoSided).toBeCloseTo(0.08085666, 5);
});

test("a significant slowdown reports a negative speedup change against the candidate denominator", () => {
  expect(compareLatencyRuns(Array(16).fill(10), Array(16).fill(20))).toMatchObject({
    speedupRatio: 0.5, percentChange: -50, verdict: "slower", cliffsDelta: -1,
  });
});

test("practical significance is inclusive at the configured improvement threshold", () => {
  const base = Array(16).fill(15), next = Array(16).fill(10);
  expect(compareLatencyRuns(base, next, { minPracticalPercent: 50 }).verdict).toBe("faster");
  expect(compareLatencyRuns(base, next, { minPracticalPercent: 50.01 }).verdict).toBe("no_significant_change");
});

test("the significance cutoff is strict when alpha equals the observed p-value", () => {
  const base = [4, 5, 6], next = [1, 2, 3];
  const alpha = compareLatencyRuns(base, next).pValueTwoSided;
  expect(compareLatencyRuns(base, next, { alpha }).verdict).toBe("no_significant_change");
  expect(compareLatencyRuns(base, next, { alpha: alpha + 0.001 }).verdict).toBe("faster");
});

test("an invalid significance level cannot force a verdict", () => {
  expect(() => compareLatencyRuns([1], [2], { alpha: 1 })).toThrow(/alpha/);
});

test("a negative practical threshold is rejected before ranking", () => {
  expect(() => compareLatencyRuns([1], [2], { minPracticalPercent: -1 })).toThrow(/minPracticalPercent/);
});

test("effect magnitude buckets include their lower endpoint", () => {
  const magnitude = (wins: number) =>
    compareLatencyRuns([2], [...Array(wins).fill(1), ...Array(1000 - wins).fill(2)]).effectMagnitude;
  expect([146, 147, 329, 330, 473, 474].map(magnitude)).toEqual([
    "negligible", "small", "small", "medium", "medium", "large",
  ]);
});

test("non-finite observations identify the affected candidate series", () => {
  expect(() => compareLatencyRuns([1], [2, Infinity])).toThrow("candidateMs[1] must be a finite number");
});
