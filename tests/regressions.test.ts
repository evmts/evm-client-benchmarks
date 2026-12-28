/**
 * Regression tests for defects found by the SAFETY.md audit, the Lean <-> TypeScript
 * differential oracle (`scripts/fuzz-lean-differential.ts`), the adversarial havoc
 * fuzzer (`scripts/fuzz-adversarial.ts`), and the SMT suite (`verify/smt/`).
 *
 * Every test in this file failed against the pre-audit sources.
 */
import { describe, expect, test } from "bun:test";
import { aggregateResults, compareCodeUnits, computeChangelogDeltas } from "../src/aggregate.ts";
import { validateClientResult, validateSuiteParity, type BlockParityWitness } from "../src/schema.ts";
import { compareLatencyRuns, percentile, percentileFromSorted } from "../src/stats.ts";
import { makeBlockWitnesses, makeClientConfig, makeClientResult } from "./schema-parity.test.ts";

const GETH = ["geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum"] as const;
const RETH = ["reth", "Reth (revm)", "https://github.com/paradigmxyz/reth"] as const;

function hexRoot(byte: string): string {
  return `0x${byte.repeat(32)}`;
}

function window(start: number, count: number): BlockParityWitness[] {
  return Array.from({ length: count }, (_, i) => ({
    blockNumber: start + i,
    stateRoot: hexRoot((0x10 + i).toString(16)),
    receiptsRoot: hexRoot((0xa0 + i).toString(16)),
    gasUsed: 15_000_000 + i,
    status: "VALID" as const,
  }));
}

function withBlocks(
  args: readonly [string, string, string],
  blocks: readonly BlockParityWitness[],
): ReturnType<typeof makeClientResult> {
  const [id, name, repo] = args;
  const file = makeClientResult(id, name, repo);
  return {
    ...file,
    configs: [
      makeClientConfig(`${id}-default`, "default", 200, 100, blocks),
      makeClientConfig(`${id}-tuned`, "tuned", 250, 115, blocks),
    ],
  };
}

describe("regression: block-window parity (vacuous 0-diff escape)", () => {
  test("rejects a client that replays a truncated prefix of the baseline window", () => {
    const full = window(24_000_000, 8);
    const report = validateSuiteParity([withBlocks(GETH, full), withBlocks(RETH, full.slice(0, 3))]);
    expect(report.valid).toBe(false);
    expect(
      report.issues.some((i) => i.category === "cross_client_consensus" && i.message.includes("block window mismatch")),
    ).toBe(true);
  });

  test("rejects a client that replays a disjoint window sharing zero blocks with geth", () => {
    const report = validateSuiteParity([
      withBlocks(GETH, window(24_000_000, 4)),
      withBlocks(RETH, window(25_000_000, 4)),
    ]);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.message.includes("block window mismatch"))).toBe(true);
  });

  test("rejects two configs of one client that replay different windows", () => {
    const full = window(24_000_000, 5);
    const geth = withBlocks(GETH, full);
    const mixed = {
      ...geth,
      configs: [geth.configs[0]!, makeClientConfig("geth-tuned", "tuned", 250, 115, full.slice(1))],
    };
    const report = validateSuiteParity([mixed]);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.message.includes("block window mismatch"))).toBe(true);
  });

  test("still accepts identical windows and reports no window issue", () => {
    const full = window(24_000_000, 6);
    const report = validateSuiteParity([withBlocks(GETH, full), withBlocks(RETH, full)]);
    expect(report.issues).toEqual([]);
    expect(report.valid).toBe(true);
  });
});

describe("regression: validateSuiteParity is total on malformed JSON", () => {
  const malformed: ReadonlyArray<readonly [string, (f: Record<string, unknown>) => void]> = [
    ["configs contains null", (f) => void (f.configs = [null, null])],
    ["configs is a number", (f) => void (f.configs = 7)],
    ["configs is a string", (f) => void (f.configs = "geth-default")],
    ["parity is null", (f) => void ((f.configs as Array<Record<string, unknown>>)[0]!.parity = null)],
    [
      "parity.blocks contains null",
      (f) => void (((f.configs as Array<Record<string, unknown>>)[0]!.parity as Record<string, unknown>).blocks = [null]),
    ],
    [
      "parity.blocks is an object",
      (f) => void (((f.configs as Array<Record<string, unknown>>)[0]!.parity as Record<string, unknown>).blocks = { 0: 1 }),
    ],
    ["hardware is a string", (f) => void (f.hardware = "nyc-01")],
    ["track is an object", (f) => void (f.track = { name: "mainnet-1000" })],
    ["clientId is a number", (f) => void (f.clientId = 42)],
    // JSON.parse('{"toString":null}') is an object that String() and `${}` cannot render.
    ["a config id has a null toString", (f) => void ((f.configs as Array<Record<string, unknown>>)[0]!.id = { toString: null })],
    [
      "a block number has a null toString",
      (f) =>
        void ((((f.configs as Array<Record<string, unknown>>)[0]!.parity as Record<string, unknown>).blocks as Array<Record<string, unknown>>)[0]!.blockNumber =
          JSON.parse('{"toString":null,"valueOf":null}')),
    ],
    [
      "gasUsed and status have a null toString",
      (f) => {
        const blk = (((f.configs as Array<Record<string, unknown>>)[1]!.parity as Record<string, unknown>).blocks as Array<Record<string, unknown>>)[1]!;
        blk.gasUsed = { toString: null };
        blk.status = { toString: null };
      },
    ],
    [
      "hardware fairness fields have a null toString",
      (f) => {
        const hw = f.hardware as Record<string, unknown>;
        hw.pruningMode = { toString: null };
        hw.preSyncedHeight = { toString: null };
        hw.cgroupMemoryLimitGiB = { toString: null };
      },
    ],
    ["verifiedBlockCount, startBlock, and endBlock have a null toString", (f) => {
      const parity = (f.configs as Array<Record<string, unknown>>)[0]!.parity as Record<string, unknown>;
      parity.verifiedBlockCount = { toString: null };
      parity.startBlock = { toString: null };
      parity.endBlock = { toString: null };
    }],
  ];

  for (const [name, mutate] of malformed) {
    test(`reports issues instead of throwing when ${name}`, () => {
      const geth = makeClientResult(...GETH) as unknown as Record<string, unknown>;
      const bad = structuredClone(makeClientResult(...RETH)) as unknown as Record<string, unknown>;
      mutate(bad);
      let report: ReturnType<typeof validateSuiteParity> | undefined;
      expect(() => {
        report = validateSuiteParity([geth, bad]);
      }).not.toThrow();
      expect(report!.valid).toBe(false);
      expect(report!.issues.length).toBeGreaterThan(0);
    });
  }

  test("non-object files (null, array, string, number) are reported, never thrown", () => {
    for (const junk of [null, [], "x", 1, undefined, true]) {
      expect(() => validateSuiteParity([makeClientResult(...GETH), junk])).not.toThrow();
      expect(validateSuiteParity([makeClientResult(...GETH), junk]).valid).toBe(false);
    }
  });
});

describe("regression: gasUsed exactness and canonical oracle", () => {
  test("canonical oracle gasUsed is enforced, not ignored", () => {
    const blocks = makeBlockWitnesses();
    const oracle = new Map(
      blocks.map((b) => [b.blockNumber, { stateRoot: b.stateRoot, receiptsRoot: b.receiptsRoot, gasUsed: b.gasUsed + 1 }]),
    );
    const report = validateSuiteParity([makeClientResult(...GETH), makeClientResult(...RETH)], { canonicalRoots: oracle });
    expect(report.valid).toBe(false);
    expect(
      report.issues.some((i) => i.category === "state_root_parity" && i.path.endsWith(".gasUsed") && i.message.includes("canonical oracle")),
    ).toBe(true);

    const exact = new Map(
      blocks.map((b) => [b.blockNumber, { stateRoot: b.stateRoot, receiptsRoot: b.receiptsRoot, gasUsed: b.gasUsed }]),
    );
    expect(validateSuiteParity([makeClientResult(...GETH), makeClientResult(...RETH)], { canonicalRoots: exact }).valid).toBe(true);
  });

  test("rejects gasUsed at or above 2^53 where a +1 gas tamper is invisible to ===", () => {
    // JSON.parse maps both literals to the same double, so cross-client === cannot separate them.
    const a = JSON.parse('{"g": 9007199254740992}') as { g: number };
    const b = JSON.parse('{"g": 9007199254740993}') as { g: number };
    expect(a.g === b.g).toBe(true);

    const geth = structuredClone(makeClientResult(...GETH));
    for (const cfg of geth.configs) (cfg.parity.blocks[0] as { gasUsed: number }).gasUsed = a.g;
    const report = validateClientResult(geth);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.path.endsWith(".gasUsed") && i.message.includes("safe integer"))).toBe(true);
  });

  test("rejects fractional gasUsed and non-safe block numbers", () => {
    const fractional = structuredClone(makeClientResult(...GETH));
    (fractional.configs[0]!.parity.blocks[0] as { gasUsed: number }).gasUsed = 21_000.5;
    expect(validateClientResult(fractional).issues.some((i) => i.path.endsWith(".gasUsed"))).toBe(true);

    const hugeBlock = structuredClone(makeClientResult(...GETH));
    (hugeBlock.configs[0]!.parity.blocks[1] as { blockNumber: number }).blockNumber = 1e300;
    expect(validateClientResult(hugeBlock).issues.some((i) => i.path.endsWith(".blockNumber"))).toBe(true);
  });
});

describe("regression: per-track geth baseline and single-workload aggregation", () => {
  test("a track without geth has no canonical baseline even if another track has one", () => {
    const geth = makeClientResult(...GETH);
    const reth = { ...makeClientResult(...RETH), track: "gas-limit-stress" as const };
    const report = validateSuiteParity([geth, reth]);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.category === "multi_config" && i.path === "track[gas-limit-stress]")).toBe(true);
  });

  test("mixed hardforks within one track are rejected by the gate and never ranked together", () => {
    const geth = makeClientResult(...GETH);
    const reth = { ...makeClientResult(...RETH), hardfork: "Amsterdam" };
    const report = validateSuiteParity([geth, reth]);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.category === "hardware_fairness" && i.path === "reth.hardfork")).toBe(true);
    expect(() => aggregateResults([geth, reth])).toThrow();
  });

  test("two complete tracks, each with its own geth baseline, pass the gate but are never merged", () => {
    const stress = (args: readonly [string, string, string]) => ({ ...makeClientResult(...args), track: "gas-limit-stress" as const });
    const suite = [makeClientResult(...GETH), makeClientResult(...RETH), stress(GETH), stress(RETH)];
    const report = validateSuiteParity(suite);
    expect(report.issues).toEqual([]);
    expect(report.valid).toBe(true);
    expect(() => aggregateResults(suite)).toThrow(/mixed benchmark suite/);

    // The same client twice in ONE track is still a duplicate.
    const dup = validateSuiteParity([makeClientResult(...GETH), makeClientResult(...RETH), makeClientResult(...RETH)]);
    expect(dup.valid).toBe(false);
    expect(dup.issues.some((i) => i.message.includes("duplicate result file"))).toBe(true);
  });

  test("aggregateResults refuses mixed tracks", () => {
    const geth = makeClientResult(...GETH);
    const reth = { ...makeClientResult(...RETH), track: "gas-limit-stress" as const };
    expect(() => aggregateResults([geth, reth])).toThrow();
  });

  test("geth reference baseline does not depend on config order inside geth.json", () => {
    const blocks = makeBlockWitnesses();
    const base = makeClientResult(...GETH);
    const configs = [
      makeClientConfig("geth-default-b", "default", 220, 110, blocks),
      makeClientConfig("geth-default-a", "default", 180, 90, blocks),
      makeClientConfig("geth-tuned", "tuned", 260, 120, blocks),
    ];
    const forward = aggregateResults([{ ...base, configs }, makeClientResult(...RETH)]);
    const reversed = aggregateResults([{ ...base, configs: [...configs].reverse() }, makeClientResult(...RETH)]);
    expect(forward.referenceBaselineConfigId).toBe("geth-default-a");
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(forward));
  });

  test("compareCodeUnits is a locale-independent strict total order", () => {
    const ids = ["reth", "Reth", "reth-evm2", "reth-guillotine", "geth", "besu", "ä", "z", ""];
    for (const a of ids) {
      expect(compareCodeUnits(a, a)).toBe(0);
      for (const b of ids) {
        expect(compareCodeUnits(a, b)).toBe(-compareCodeUnits(b, a) || 0);
        if (a !== b) expect(compareCodeUnits(a, b)).not.toBe(0);
      }
    }
    expect(compareCodeUnits("Reth", "reth")).toBe(-1);
    expect(compareCodeUnits("z", "ä")).toBe(-1);
  });
});

test("changelog pairs client and configuration IDs even when either contains a colon", () => {
  const template = aggregateResults([makeClientResult(...GETH), makeClientResult(...RETH)]).rankedWarm[0]!;
  const first = { ...template, clientId: "a:b", configId: "c", warmMgasPerSec: 10 };
  const second = { ...template, clientId: "a", configId: "b:c", warmMgasPerSec: 40 };
  const current = [{ ...first, warmMgasPerSec: 15 }];
  expect(computeChangelogDeltas([second], current)).toEqual([]);
  for (const previous of [[first, second], [second, first]]) {
    const deltas = computeChangelogDeltas(previous, [...current, second, { ...second, warmMgasPerSec: 30 }]);
    expect(deltas.map(({ warmMgasBefore, warmDeltaPct }) => [warmMgasBefore, warmDeltaPct])).toEqual([
      [40, 0],
      [40, -25],
      [10, 50],
    ]);
  }
});

describe("regression: changelog and statistics never emit NaN or Infinity", () => {
  test("computeChangelogDeltas rejects a zero or non-finite previous baseline", () => {
    const current = aggregateResults([makeClientResult(...GETH), makeClientResult(...RETH)]).rankedWarm;
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const previous = current.map((r) => ({ ...r, warmMgasPerSec: bad }));
      expect(() => computeChangelogDeltas(previous, current)).toThrow(RangeError);
    }
    const deltas = computeChangelogDeltas(current, current);
    expect(deltas.length).toBe(current.length);
    for (const d of deltas) {
      expect(d.warmDeltaPct).toBe(0);
      expect(d.coldDeltaPct).toBe(0);
    }
    expect(JSON.stringify(deltas)).not.toContain("null");
  });

  test("extreme but finite throughputs never publish an infinite or zero speedup", () => {
    const blocks = makeBlockWitnesses();
    const geth = {
      ...makeClientResult(...GETH),
      configs: [
        makeClientConfig("geth-default", "default", 1e-308, 1e-308, blocks),
        makeClientConfig("geth-tuned", "tuned", 1e308, 1e308, blocks),
      ],
    };
    expect(validateSuiteParity([geth]).valid).toBe(true);
    expect(() => aggregateResults([geth])).toThrow(RangeError);

    const current = aggregateResults([makeClientResult(...GETH), makeClientResult(...RETH)]).rankedWarm;
    const previous = current.map((r) => ({ ...r, warmMgasPerSec: 1e-308 }));
    expect(() => computeChangelogDeltas(previous, current)).toThrow(RangeError);
    expect(() => computeChangelogDeltas(current.map((r) => ({ ...r, coldMgasPerSec: 1e-308 })), current)).toThrow(RangeError);
  });

  test("percentile stays finite and inside [min, max] for opposite-signed extremes", () => {
    const big = 1e308;
    expect(percentile([-big, big], 0.5)).toBe(0);
    for (const q of [0, 0.01, 0.25, 0.5, 0.75, 0.95, 0.99, 1]) {
      const v = percentile([-big, big], q);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(-big);
      expect(v).toBeLessThanOrEqual(big);
    }
    expect(percentile([-big, -big / 2, big], 0.75)).toBeLessThanOrEqual(big);
  });

  test("percentileFromSorted matches exact rational interpolation and validates its inputs", () => {
    const sorted = [10, 20, 30, 40];
    // pos = q * 3: the values proved in formal/StateRootParityFormal/NonVacuity.lean (quantile_example)
    expect(percentileFromSorted(sorted, 0.5)).toBe(25);
    expect(percentileFromSorted(sorted, 0.95)).toBeCloseTo(38.5, 12);
    expect(percentileFromSorted(sorted, 0.99)).toBeCloseTo(39.7, 12);
    expect(percentileFromSorted(sorted, 0)).toBe(10);
    expect(percentileFromSorted(sorted, 1)).toBe(40);
    expect(percentileFromSorted([7], 0.99)).toBe(7);
    expect(() => percentileFromSorted([], 0.5)).toThrow(RangeError);
    for (const q of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => percentileFromSorted(sorted, q)).toThrow(RangeError);
    }
  });

  test("compareLatencyRuns rejects zero and negative latencies instead of returning NaN ratios", () => {
    expect(() => compareLatencyRuns([0, 0, 0], [0, 0, 0])).toThrow(RangeError);
    expect(() => compareLatencyRuns([1, 2, 3], [0, 1, 2])).toThrow(RangeError);
    expect(() => compareLatencyRuns([-1, 2, 3], [1, 2, 3])).toThrow(RangeError);
    expect(() => compareLatencyRuns([1, 2], [1, 2], { alpha: 0 })).toThrow(RangeError);
    expect(() => compareLatencyRuns([1, 2], [1, 2], { minPracticalPercent: -1 })).toThrow(RangeError);
  });

  test("equal medians are never labelled slower when minPracticalPercent is 0", () => {
    // Same median (10) but a significant rank shift: most baseline samples exceed most candidate samples.
    const baseline = [...Array.from({ length: 30 }, () => 9.95), 10, ...Array.from({ length: 30 }, () => 11)];
    const candidate = [...Array.from({ length: 30 }, () => 9.9), 10, ...Array.from({ length: 30 }, () => 10.05)];
    const cmp = compareLatencyRuns(baseline, candidate, { minPracticalPercent: 0 });
    expect(cmp.baselineMedianMs).toBe(cmp.candidateMedianMs);
    expect(cmp.speedupRatio).toBe(1);
    expect(cmp.pValueTwoSided).toBeLessThan(0.05);
    expect(cmp.verdict).toBe("no_significant_change");
  });
});
