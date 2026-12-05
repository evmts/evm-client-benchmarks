/**
 * Deterministic property-based verification of statistical formulas,
 * Engine API trace aggregation, cross-client consensus tamper detection,
 * and permutation-invariant site-data generation.
 */
import { describe, expect, test } from "bun:test";
import { aggregateResults, computeChangelogDeltas } from "../src/aggregate.ts";
import { validateSuiteParity } from "../src/schema.ts";
import {
  compareLatencyRuns,
  computeSustainedMgasPerSec,
  detectLatencyOutliers,
  geometricMean,
  summarizeBlockTrace,
  type BlockExecutionSample,
} from "../src/stats.ts";
import { makeClientResult } from "./schema-parity.test.ts";

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Full-client statistical & consensus invariants", () => {
  test("summarizeBlockTrace satisfies quantile monotonicity and exact MGas/s formula over 100 random traces", () => {
    const rng = makeRng(0x20261205);
    for (let trial = 0; trial < 100; trial++) {
      const count = 5 + Math.floor(rng() * 50);
      const trace: BlockExecutionSample[] = [];
      let sumGas = 0;
      let sumMs = 0;
      let maxMs = -1;
      let worstBlock = -1;

      for (let i = 0; i < count; i++) {
        const gasUsed = 1_000_000 + Math.floor(rng() * 59_000_000);
        const latencyMs = 2 + rng() * 250;
        const blockNumber = 24_000_000 + i;
        sumGas += gasUsed;
        sumMs += latencyMs;
        if (latencyMs > maxMs) {
          maxMs = latencyMs;
          worstBlock = blockNumber;
        }
        trace.push({
          blockNumber,
          gasUsed,
          latencyMs,
          stateRoot: "0x1111111111111111111111111111111111111111111111111111111111111111",
          receiptsRoot: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          status: "VALID",
        });
      }

      const summary = summarizeBlockTrace(trace);
      expect(summary.count).toBe(count);
      expect(summary.minMs).toBeLessThanOrEqual(summary.q1Ms + 1e-12);
      expect(summary.q1Ms).toBeLessThanOrEqual(summary.p50Ms + 1e-12);
      expect(summary.p50Ms).toBeLessThanOrEqual(summary.q3Ms + 1e-12);
      expect(summary.q3Ms).toBeLessThanOrEqual(summary.maxMs + 1e-12);
      expect(summary.p50Ms).toBeLessThanOrEqual(summary.p95Ms + 1e-12);
      expect(summary.p95Ms).toBeLessThanOrEqual(summary.p99Ms + 1e-12);
      expect(summary.p99Ms).toBeLessThanOrEqual(summary.maxMs + 1e-12);
      expect(summary.worstBlockNumber).toBe(worstBlock);
      expect(summary.sustainedMgasPerSec).toBeCloseTo(computeSustainedMgasPerSec(sumGas, sumMs), 12);
      expect(summary.sustainedMgasPerSec).toBeCloseTo((sumGas / (sumMs / 1000)) / 1e6, 12);
    }
  });

  test("single-nibble stateRoot tamper on ANY hex position is ALWAYS caught by cross-client consensus", () => {
    const geth = makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum");
    const baseReth = makeClientResult("reth", "Reth (revm)", "https://github.com/paradigmxyz/reth");
    const originalRoot = baseReth.configs[0]!.parity.blocks[1]!.stateRoot;

    for (let hexPos = 2; hexPos < originalRoot.length; hexPos++) {
      const flippedChar = originalRoot[hexPos] === "0" ? "1" : "0";
      const mutatedRoot = `${originalRoot.slice(0, hexPos)}${flippedChar}${originalRoot.slice(hexPos + 1)}`;

      const tamperedReth = structuredClone(baseReth);
      (tamperedReth.configs[0]!.parity.blocks[1] as { stateRoot: string }).stateRoot = mutatedRoot;
      (tamperedReth.configs[0]!.parity as { finalStateRoot: string }).finalStateRoot = mutatedRoot;

      const report = validateSuiteParity([geth, tamperedReth]);
      expect(report.valid).toBe(false);
      expect(report.issues.some((i) => i.category === "cross_client_consensus")).toBe(true);
    }
  });

  test("aggregateResults is invariant to input ordering and guarantees geth baseline ratio === 1.0", () => {
    const geth = makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum", 200, 100);
    const reth = makeClientResult("reth", "Reth (revm)", "https://github.com/paradigmxyz/reth", 300, 150);
    const ethrex = makeClientResult("ethrex", "Ethrex", "https://github.com/lambdaclass/ethrex", 240, 110);

    const out1 = aggregateResults([geth, reth, ethrex], { generatedAt: "2026-12-05T15:00:00Z" });
    const out2 = aggregateResults([ethrex, geth, reth], { generatedAt: "2026-12-05T15:00:00Z" });
    const out3 = aggregateResults([reth, ethrex, geth], { generatedAt: "2026-12-05T15:00:00Z" });

    expect(JSON.stringify(out1)).toBe(JSON.stringify(out2));
    expect(JSON.stringify(out1)).toBe(JSON.stringify(out3));

    const gethDefaultRow = out1.rankedWarm.find((r) => r.clientId === "geth" && r.role === "default");
    expect(gethDefaultRow?.vsGethWarmSpeedup).toBe(1);
    expect(gethDefaultRow?.vsGethColdSpeedup).toBe(1);

    const rethDefaultRow = out1.rankedWarm.find((r) => r.clientId === "reth" && r.role === "default");
    expect(rethDefaultRow?.vsGethWarmSpeedup).toBeCloseTo(1.5, 12);
    expect(rethDefaultRow?.vsGethColdSpeedup).toBeCloseTo(1.5, 12);

    // Changelog delta calculation
    const improvedReth = makeClientResult("reth", "Reth (revm)", "https://github.com/paradigmxyz/reth", 330, 165);
    const nextDoc = aggregateResults([geth, improvedReth, ethrex], {
      generatedAt: "2026-12-06T15:00:00Z",
      previousRows: out1.rankedWarm,
    });
    const rethDelta = nextDoc.changelog.find((d) => d.clientId === "reth" && d.configId === "reth-default");
    expect(rethDelta?.warmDeltaPct).toBeCloseTo(10, 10);
    expect(rethDelta?.coldDeltaPct).toBeCloseTo(10, 10);
    expect(computeChangelogDeltas(out1.rankedWarm, out1.rankedWarm).every((d) => d.warmDeltaPct === 0)).toBe(true);
  });

  test("detectLatencyOutliers, geometricMean, and compareLatencyRuns satisfy core properties", () => {
    const withSpike = [20, 21, 19.5, 20.5, 20.2, 19.8, 21.1, 19.9, 145.0];
    const outliers = detectLatencyOutliers(withSpike);
    expect(outliers.outliers.length).toBe(1);
    expect(outliers.outliers[0]?.index).toBe(8);

    expect(geometricMean([2, 8])).toBeCloseTo(4, 12);

    const fast = [10, 11, 10.5, 9.8, 10.2, 10.9, 10.1, 10.4, 9.9, 10.6];
    const slow = [22, 21, 23, 22.5, 21.8, 22.2, 23.1, 21.9, 22.4, 22.0];
    const cmp = compareLatencyRuns(slow, fast);
    expect(cmp.verdict).toBe("faster");
    expect(cmp.pValueTwoSided).toBeLessThan(0.001);
    expect(cmp.cliffsDelta).toBe(1);

    const identical = compareLatencyRuns(fast, fast);
    expect(identical.verdict).toBe("no_significant_change");
    expect(identical.pValueTwoSided).toBe(1);
    expect(identical.cliffsDelta).toBe(0);
  });
});
