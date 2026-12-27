import { expect, test } from "bun:test";
import { aggregateResults, computeChangelogDeltas, type AggregatedConfigRow } from "../src/aggregate.ts";
import { makeClientConfig, makeClientResult } from "./schema-parity.test.ts";

const geth = makeClientResult("geth", "Reference", "https://example.com/geth", 200, 100);
const other = makeClientResult("reth", "Candidate", "https://example.com/reth", 400, 25);
const document = aggregateResults([other, geth]);
const candidate = document.rankedWarm.find(r => r.configId === "reth-default")!;
const row = (changes: Partial<AggregatedConfigRow>) => ({ ...candidate, ...changes });

test("an explicit publication time supersedes every input timestamp", () => {
  const generatedAt = "2026-02-10T07:10:10Z";
  expect(aggregateResults([geth, other], { generatedAt }).generatedAt).toBe(generatedAt);
});

test("default publication time comes from the first canonical client even when it is not geth", () => {
  const besu = { ...other, clientId: "besu", recordedAt: "2026-01-02T03:04:05Z" };
  expect(aggregateResults([geth, besu]).generatedAt).toBe(besu.recordedAt);
});

test("the report counts extra tuning variants without counting them as clients", () => {
  const extra = makeClientResult("reth-guillotine", "Guillotine", "https://example.com/rg", 300, 110, 2);
  const report = aggregateResults([geth, extra]);
  expect(report.clientCount).toBe(2);
  expect(report.configCount).toBe(6);
  expect(report.rankedWarm.map(r => r.verifiedBlocks)).toEqual(Array(6).fill(2));
});

test("a faster warm client can rank behind the reference in cold IO", () => {
  expect(document.rankedWarm.map(r => r.clientId)).toEqual(["reth", "reth", "geth", "geth"]);
  expect(document.rankedCold.map(r => r.clientId)).toEqual(["geth", "geth", "reth", "reth"]);
});

test("speedups use the respective regime of the default reference, not the tuned winner", () => {
  expect(candidate.vsGethWarmSpeedup).toBe(2);
  expect(candidate.vsGethColdSpeedup).toBe(0.25);
});

test("within a tied client, config IDs break throughput ties regardless of role", () => {
  const configs = [makeClientConfig("z", "default", 20, 10), makeClientConfig("a", "tuned", 20, 10)];
  const report = aggregateResults([{ ...geth, configs }]);
  expect(report.referenceBaselineConfigId).toBe("z");
  expect(report.rankedWarm.map(r => r.configId)).toEqual(["a", "z"]);
  expect(report.rankedCold.map(r => r.configId)).toEqual(["a", "z"]);
});

test("client IDs break ties before comparing config IDs across clients", () => {
  const a = { ...geth, configs: [makeClientConfig("z", "default", 100, 50), makeClientConfig("y", "tuned", 100, 50)] };
  const b = { ...other, configs: [makeClientConfig("a", "default", 100, 50), makeClientConfig("b", "tuned", 100, 50)] };
  expect(aggregateResults([b, a]).rankedWarm.map(r => r.configId)).toEqual(["y", "z", "a", "b"]);
});

test("projected latency and peak memory fields keep cold and warm sources separate", () => {
  expect(candidate).toMatchObject({
    warmP50Ms: 28, warmP95Ms: 65, warmP99Ms: 88, warmPeakRssBytes: 14_000_000_000,
    coldP50Ms: 60, coldP95Ms: 140, coldP99Ms: 190, coldPeakRssBytes: 12_000_000_000,
  });
});

test("reported disk footprint comes from the warm snapshot while IO counts are cold", () => {
  const cfg = geth.configs[0]!;
  const changed = { ...cfg, coldIo: { ...cfg.coldIo, diskSizeBytes: 99, nvmeReadBytes: 40, nvmeWriteBytes: 20 } };
  const report = aggregateResults([{ ...geth, configs: [changed, geth.configs[1]!] }]);
  expect(report.rankedCold.find(r => r.role === "default")).toMatchObject({
    diskSizeBytes: cfg.warmSteadyState.diskSizeBytes, nvmeReadBytesCold: 40, nvmeWriteBytesCold: 20,
  });
});

test("a report retains reproducibility metadata without embedding block witnesses", () => {
  const cfg = other.configs[0]!;
  expect(candidate).toMatchObject({
    clientName: other.clientName, clientRepo: other.clientRepo, version: cfg.version, commitSha: cfg.commitSha,
    dbBackend: cfg.dbBackend, justification: cfg.justification, label: cfg.label,
  });
  expect(candidate).not.toHaveProperty("parity");
});

test("the report owns copies of the build and run flag lists", () => {
  const buildFlags = ["a"], cliFlags = ["b"];
  const config = { ...geth.configs[0]!, buildFlags, cliFlags };
  const report = aggregateResults([{ ...geth, configs: [config, geth.configs[1]!] }]);
  buildFlags.push("later");
  cliFlags.splice(0);
  expect(report.rankedWarm.find(r => r.role === "default")).toMatchObject({ buildFlags: ["a"], cliFlags: ["b"] });
});

test("aggregation reports every bad input field before touching the changelog", () => {
  const broken = { ...geth, hardfork: "", clientName: "" };
  expect(() => aggregateResults([broken], { previousRows: [row({ warmMgasPerSec: 0 })] }))
    .toThrow(/geth\.clientName[\s\S]*geth\.hardfork/);
});

test("a first publication has no synthetic changelog rows", () => {
  expect(document.changelog).toEqual([]);
});

test("a moved ranking is matched by identity instead of previous array index", () => {
  const previousRows = document.rankedWarm.slice().reverse();
  const next = aggregateResults([geth, other], { previousRows });
  expect(next.changelog).toHaveLength(4);
  for (const entry of next.changelog) expect([entry.warmDeltaPct, entry.coldDeltaPct]).toEqual([0, 0]);
});

test("changelog percentages use separate old values as their denominators", () => {
  const old = row({ warmMgasPerSec: 200, coldMgasPerSec: 50 });
  expect(computeChangelogDeltas([old], [candidate])).toEqual([{
    clientId: "reth", configId: "reth-default", warmMgasBefore: 200, warmMgasAfter: 400,
    warmDeltaPct: 100, coldMgasBefore: 50, coldMgasAfter: 25, coldDeltaPct: -50,
  }]);
});

test("unmatched added and retired configurations are omitted, even if retired data is unusable", () => {
  const old = row({ configId: "retired", warmMgasPerSec: 0 });
  expect(computeChangelogDeltas([old], [candidate])).toEqual([]);
});

test("identical config IDs on different clients have independent history", () => {
  const prior = [row({ clientId: "geth", warmMgasPerSec: 25 }), row({ warmMgasPerSec: 100 })];
  const deltas = computeChangelogDeltas(prior, [candidate, row({ clientId: "geth" })]);
  expect(deltas.map(d => [d.clientId, d.warmMgasBefore])).toEqual([["geth", 25], ["reth", 100]]);
});

test("changelog order is lexical by client and config even when the rank order differs", () => {
  const previous = [row({ configId: "z" }), row({ configId: "a" }), row({ clientId: "besu" })];
  const deltas = computeChangelogDeltas(previous, previous);
  expect(deltas.map(d => d.configId)).toEqual(["reth-default", "a", "z"]);
});

test("a malformed current row identifies the regime and matching configuration", () => {
  expect(() => computeChangelogDeltas([candidate], [row({ coldMgasPerSec: -1 })]))
    .toThrow(/reth:reth-default.*current coldMgasPerSec/);
});

test("a finite throughput gain cannot publish a percentage that overflows at the final multiplication", () => {
  const old = row({ warmMgasPerSec: 1 });
  expect(() => computeChangelogDeltas([old], [row({ warmMgasPerSec: 1e307 })])).toThrow(/not finite/);
});

test("changelog continuity survives a client release and label change", () => {
  const before = row({ version: "previous", label: "old", coldMgasPerSec: 12.5 });
  const report = aggregateResults([geth, other], { previousRows: [before] });
  expect(report.changelog).toMatchObject([{ clientId: other.clientId, configId: candidate.configId, coldDeltaPct: 100 }]);
});
