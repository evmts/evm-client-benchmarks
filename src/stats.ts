/**
 * Statistical analysis, throughput calculation, outlier detection, and
 * non-parametric regression comparison for full Ethereum execution client
 * Engine API (`engine_newPayloadV4` + `engine_forkchoiceUpdatedV3`) benchmarks.
 */

export interface BlockExecutionSample {
  readonly blockNumber: number;
  readonly gasUsed: number;
  readonly latencyMs: number;
  readonly stateRoot: string;
  readonly receiptsRoot: string;
  readonly status: "VALID" | "INVALID" | "SYNCING" | "ACCEPTED";
}

export interface LatencySummary {
  readonly count: number;
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
  readonly stdDevMs: number;
  readonly q1Ms: number;
  readonly q3Ms: number;
  readonly iqrMs: number;
  readonly madMs: number;
  readonly worstBlockNumber: number | null;
  readonly totalGasUsed: number;
  readonly totalElapsedMs: number;
  /** Sustained throughput: totalGasUsed / (totalElapsedMs / 1000) / 1e6. */
  readonly sustainedMgasPerSec: number;
}

export interface OutlierFlag {
  readonly index: number;
  readonly valueMs: number;
  readonly reason: "tukey_low" | "tukey_high" | "mad_extreme";
  readonly score: number;
}

export interface OutlierSummary {
  readonly lowerFenceMs: number;
  readonly upperFenceMs: number;
  readonly medianMs: number;
  readonly madMs: number;
  readonly outliers: readonly OutlierFlag[];
  readonly outlierRate: number;
}

export interface RegressionCheck {
  readonly baselineMedianMs: number;
  readonly candidateMedianMs: number;
  /** baseline / candidate (> 1 means candidate is faster). */
  readonly speedupRatio: number;
  readonly percentChange: number;
  readonly u1: number;
  readonly u2: number;
  readonly pValueTwoSided: number;
  readonly cliffsDelta: number;
  readonly effectMagnitude: "negligible" | "small" | "medium" | "large";
  readonly verdict: "faster" | "slower" | "no_significant_change";
}

function assertFiniteArray(values: readonly number[], name = "values"): void {
  if (values.length === 0) {
    throw new RangeError(`${name} must not be empty`);
  }
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined || !Number.isFinite(v)) {
      throw new RangeError(`${name}[${i}] must be a finite number`);
    }
  }
}

/**
 * Latencies are wall-clock durations: zero or negative values make the median
 * ratio `baseline / candidate` NaN or infinite, so they are rejected up front.
 */
function assertPositiveLatencies(values: readonly number[], name: string): void {
  assertFiniteArray(values, name);
  for (let i = 0; i < values.length; i++) {
    if (values[i]! <= 0) {
      throw new RangeError(`${name}[${i}] must be a strictly positive latency, got ${values[i]}`);
    }
  }
}

export function percentileFromSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) {
    throw new RangeError("sorted array must not be empty");
  }
  if (!Number.isFinite(q) || q < 0 || q > 1) {
    throw new RangeError(`quantile q must be in [0, 1], got ${q}`);
  }
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const loVal = sorted[lo]!;
  const hiVal = sorted[hi]!;
  if (lo === hi) return loVal;
  const frac = pos - lo;
  const interpolated = loVal + frac * (hiVal - loVal);
  if (Number.isFinite(interpolated)) {
    // Clamp to the bracketing order statistics so min <= quantile <= max holds exactly.
    return Math.min(hiVal, Math.max(loVal, interpolated));
  }
  // `hiVal - loVal` overflowed to Infinity (opposite-signed values near MAX_VALUE);
  // the convex form never overflows for finite operands.
  return loVal * (1 - frac) + hiVal * frac;
}

export function percentile(values: readonly number[], q: number): number {
  assertFiniteArray(values);
  const sorted = [...values].sort((a, b) => a - b);
  return percentileFromSorted(sorted, q);
}

/**
 * Computes exact MGas/s = totalGasUsed / (totalElapsedMs / 1000) / 1e6.
 */
export function computeSustainedMgasPerSec(totalGasUsed: number, totalElapsedMs: number): number {
  if (!Number.isFinite(totalGasUsed) || totalGasUsed < 0) {
    throw new RangeError(`totalGasUsed must be >= 0, got ${totalGasUsed}`);
  }
  if (!Number.isFinite(totalElapsedMs) || totalElapsedMs <= 0) {
    throw new RangeError(`totalElapsedMs must be > 0, got ${totalElapsedMs}`);
  }
  return totalGasUsed / (totalElapsedMs * 1000);
}

/**
 * Summarizes an Engine API block replay trace into quantiles, dispersion,
 * worst-case block, and exact sustained MGas/s.
 */
export function summarizeBlockTrace(samples: readonly BlockExecutionSample[]): LatencySummary {
  if (samples.length === 0) {
    throw new RangeError("block trace must contain at least one block");
  }
  const latencies = new Array<number>(samples.length);
  let totalGasUsed = 0;
  let totalElapsedMs = 0;
  let worstIdx = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    if (!Number.isFinite(s.latencyMs) || s.latencyMs <= 0) {
      throw new RangeError(`block ${s.blockNumber} has invalid latencyMs=${s.latencyMs}`);
    }
    if (!Number.isFinite(s.gasUsed) || s.gasUsed < 0) {
      throw new RangeError(`block ${s.blockNumber} has invalid gasUsed=${s.gasUsed}`);
    }
    latencies[i] = s.latencyMs;
    totalGasUsed += s.gasUsed;
    totalElapsedMs += s.latencyMs;
    if (s.latencyMs > samples[worstIdx]!.latencyMs) {
      worstIdx = i;
    }
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const n = sorted.length;
  const meanMs = totalElapsedMs / n;
  let sqDiff = 0;
  for (const v of sorted) {
    const d = v - meanMs;
    sqDiff += d * d;
  }
  const stdDevMs = n > 1 ? Math.sqrt(sqDiff / (n - 1)) : 0;
  const q1Ms = percentileFromSorted(sorted, 0.25);
  const p50Ms = percentileFromSorted(sorted, 0.5);
  const q3Ms = percentileFromSorted(sorted, 0.75);
  const p95Ms = percentileFromSorted(sorted, 0.95);
  const p99Ms = percentileFromSorted(sorted, 0.99);
  const absDevs = sorted.map((v) => Math.abs(v - p50Ms)).sort((a, b) => a - b);
  const madMs = percentileFromSorted(absDevs, 0.5);

  return {
    count: n,
    minMs: sorted[0]!,
    p50Ms,
    p95Ms,
    p99Ms,
    maxMs: sorted[n - 1]!,
    meanMs,
    stdDevMs,
    q1Ms,
    q3Ms,
    iqrMs: q3Ms - q1Ms,
    madMs,
    worstBlockNumber: samples[worstIdx]!.blockNumber,
    totalGasUsed,
    totalElapsedMs,
    sustainedMgasPerSec: computeSustainedMgasPerSec(totalGasUsed, totalElapsedMs),
  };
}

/**
 * Flags tail latency spikes (GC pauses, DB compaction cliffs, NVMe stalls)
 * using Tukey fences (1.5 IQR) + Iglewicz-Hoaglin MAD modified Z-score (> 3.5).
 */
export function detectLatencyOutliers(latenciesMs: readonly number[]): OutlierSummary {
  assertFiniteArray(latenciesMs, "latenciesMs");
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const q1 = percentileFromSorted(sorted, 0.25);
  const medianMs = percentileFromSorted(sorted, 0.5);
  const q3 = percentileFromSorted(sorted, 0.75);
  const iqr = q3 - q1;
  const lowerFenceMs = q1 - 1.5 * iqr;
  const upperFenceMs = q3 + 1.5 * iqr;
  const absDevs = sorted.map((v) => Math.abs(v - medianMs)).sort((a, b) => a - b);
  const madMs = percentileFromSorted(absDevs, 0.5);

  const outliers: OutlierFlag[] = [];
  for (let i = 0; i < latenciesMs.length; i++) {
    const v = latenciesMs[i]!;
    if (iqr > 0 && v < lowerFenceMs) {
      outliers.push({ index: i, valueMs: v, reason: "tukey_low", score: (q1 - v) / iqr });
    } else if (iqr > 0 && v > upperFenceMs) {
      outliers.push({ index: i, valueMs: v, reason: "tukey_high", score: (v - q3) / iqr });
    } else if (madMs > 0) {
      const modZ = (0.67448975 * Math.abs(v - medianMs)) / madMs;
      if (modZ > 3.5) {
        outliers.push({ index: i, valueMs: v, reason: "mad_extreme", score: modZ });
      }
    }
  }

  return {
    lowerFenceMs,
    upperFenceMs,
    medianMs,
    madMs,
    outliers,
    outlierRate: outliers.length / latenciesMs.length,
  };
}

export function geometricMean(values: readonly number[]): number {
  assertFiniteArray(values);
  let logSum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v <= 0) {
      throw new RangeError(`geometricMean requires strictly positive values; index ${i} was ${v}`);
    }
    logSum += Math.log(v);
  }
  return Math.exp(logSum / values.length);
}

function erf(x: number): number {
  if (x === 0) return 0;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t);
  return sign * (1 - poly * Math.exp(-ax * ax));
}

/**
 * Non-parametric Mann-Whitney U + Cliff's delta comparison for run-to-run
 * latency regression detection in changelogs.
 */
export function compareLatencyRuns(
  baselineMs: readonly number[],
  candidateMs: readonly number[],
  options: { alpha?: number; minPracticalPercent?: number } = {},
): RegressionCheck {
  assertPositiveLatencies(baselineMs, "baselineMs");
  assertPositiveLatencies(candidateMs, "candidateMs");
  const alpha = options.alpha ?? 0.05;
  const minPracticalPercent = options.minPracticalPercent ?? 2.0;
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new RangeError(`alpha must be in (0, 1), got ${alpha}`);
  }
  if (!Number.isFinite(minPracticalPercent) || minPracticalPercent < 0) {
    throw new RangeError(`minPracticalPercent must be >= 0, got ${minPracticalPercent}`);
  }

  const n1 = baselineMs.length;
  const n2 = candidateMs.length;
  const n = n1 + n2;

  const combined: Array<{ value: number; group: 1 | 2 }> = [];
  for (const v of baselineMs) combined.push({ value: v, group: 1 });
  for (const v of candidateMs) combined.push({ value: v, group: 2 });
  combined.sort((a, b) => a.value - b.value);

  let rankSum1 = 0;
  let tieCorrection = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && combined[j + 1]!.value === combined[i]!.value) j++;
    const size = j - i + 1;
    if (size > 1) tieCorrection += size * size * size - size;
    const avgRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) {
      if (combined[k]!.group === 1) rankSum1 += avgRank;
    }
    i = j + 1;
  }

  const u1 = rankSum1 - (n1 * (n1 + 1)) / 2;
  const u2 = n1 * n2 - u1;
  const meanU = (n1 * n2) / 2;
  const tieFactor = n > 1 ? tieCorrection / (n * (n - 1)) : 0;
  const varianceU = ((n1 * n2) / 12) * (n + 1 - tieFactor);

  let pValueTwoSided = 1;
  if (varianceU > 0) {
    const absDiff = Math.abs(u1 - meanU);
    const corrected = absDiff > 0.5 ? absDiff - 0.5 : 0;
    const z = corrected / Math.sqrt(varianceU);
    pValueTwoSided = Math.min(1, Math.max(0, 1 - erf(z / Math.SQRT2)));
  }

  let greater = 0;
  let less = 0;
  for (const bv of baselineMs) {
    for (const cv of candidateMs) {
      if (bv > cv) greater++;
      else if (bv < cv) less++;
    }
  }
  const cliffsDelta = (greater - less) / (n1 * n2);
  const absD = Math.abs(cliffsDelta);
  const effectMagnitude =
    absD < 0.147 ? "negligible" : absD < 0.33 ? "small" : absD < 0.474 ? "medium" : "large";

  const baselineMedianMs = percentile(baselineMs, 0.5);
  const candidateMedianMs = percentile(candidateMs, 0.5);
  const speedupRatio = baselineMedianMs / candidateMedianMs;
  const percentChange = (speedupRatio - 1) * 100;

  let verdict: RegressionCheck["verdict"] = "no_significant_change";
  if (pValueTwoSided < alpha && Math.abs(percentChange) >= minPracticalPercent) {
    // Equal medians (speedupRatio === 1) are never a regression, even when
    // minPracticalPercent is 0 and the rank test alone is significant.
    if (speedupRatio > 1) verdict = "faster";
    else if (speedupRatio < 1) verdict = "slower";
  }

  return {
    baselineMedianMs,
    candidateMedianMs,
    speedupRatio,
    percentChange,
    u1,
    u2,
    pValueTwoSided,
    cliffsDelta,
    effectMagnitude,
    verdict,
  };
}
