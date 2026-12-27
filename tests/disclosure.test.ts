import { expect, test } from "bun:test";
import { validateClientResult, validateSuiteParity, type ParityValidationIssue } from "../src/schema.ts";
import { makeBlockWitnesses, makeClientConfig, makeClientResult } from "./schema-parity.test.ts";

const base = makeClientResult("geth", "Geth", "https://example.com/geth");
const main = base.configs[0]!;
const tuned = base.configs[1]!;
const withConfig = (change: object) => ({ ...base, configs: [main, { ...tuned, ...change }] });
const hardware = (patch: object) => ({ ...base, hardware: { ...base.hardware, ...patch } });
const parity = (patch: object) => withConfig({ parity: { ...tuned.parity, ...patch } });
const cold = (patch: object) => withConfig({ coldIo: { ...tuned.coldIo, ...patch } });
const warm = (patch: object) => withConfig({ warmSteadyState: { ...tuned.warmSteadyState, ...patch } });
const cfg = "$.configs[1]";
const proof = cfg + ".parity";

// Each independent disclosure rule should point to the offending field, not
// cascade into unrelated findings on the other configuration.
function violation(title: string, input: unknown, path: string, category: ParityValidationIssue["category"]) {
  test(title, () => {
    const result = validateClientResult(input);
    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => [issue.path, issue.category])).toEqual([[path, category]]);
  });
}

violation("numeric schema revisions cannot replace the version string", { ...base, schemaVersion: 1 }, "$.schemaVersion", "schema");
violation("a whitespace-only client ID cannot identify a baseline", { ...base, clientId: " " }, "$.clientId", "schema");
violation("a repository URL cannot replace the display name", { ...base, clientName: "" }, "$.clientName", "schema");
violation("source repositories require an HTTPS location", { ...base, clientRepo: "http://example.com" }, "$.clientRepo", "schema");
violation("recording timestamps require a timezone", { ...base, recordedAt: "2026-01-01T01:02:03" }, "$.recordedAt", "schema");
violation("an unknown workload cannot participate in a track", { ...base, track: "custom" }, "$.track", "schema");
violation("a benchmark must name its fork rules", { ...base, hardfork: " " }, "$.hardfork", "schema");
violation("a missing hardware envelope has a single actionable issue", { ...base, hardware: null }, "$.hardware", "hardware_fairness");
violation("hardware needs a physical host identifier", hardware({ hostId: "" }), "$.hardware.hostId", "hardware_fairness");
violation("CPU core counts must be integral", hardware({ cpuCores: 3.5 }), "$.hardware.cpuCores", "hardware_fairness");
violation("physical memory disclosure cannot be replaced with the cgroup limit", hardware({ ramGiB: 0 }), "$.hardware.ramGiB", "hardware_fairness");
violation("an unlimited cgroup is not a finite comparison budget", hardware({ cgroupMemoryLimitGiB: Infinity }), "$.hardware.cgroupMemoryLimitGiB", "hardware_fairness");
violation("the storage model cannot be inferred from the throughput", hardware({ nvmeModel: "" }), "$.hardware.nvmeModel", "hardware_fairness");
violation("pinning must be confirmed by a boolean", hardware({ cpuPinned: "true" }), "$.hardware.cpuPinned", "hardware_fairness");
violation("unsupported pruning modes cannot be ranked", hardware({ pruningMode: "auto" }), "$.hardware.pruningMode", "hardware_fairness");
violation("a negative pre-sync height cannot designate genesis", hardware({ preSyncedHeight: -1 }), "$.hardware.preSyncedHeight", "hardware_fairness");
violation("a tuned config must have its own ID", withConfig({ id: main.id }), cfg + ".id", "multi_config");
violation("a version label cannot stand in for a commit", withConfig({ commitSha: "v2.1.0" }), cfg + ".commitSha", "schema");
violation("the compiler toolchain is mandatory", withConfig({ toolchain: "" }), cfg + ".toolchain", "schema");
violation("every configuration discloses its database backend", withConfig({ dbBackend: null }), cfg + ".dbBackend", "hardware_fairness");
violation("build flag lists must not contain non-string members", withConfig({ buildFlags: ["release", 1] }), cfg + ".buildFlags", "schema");
violation("a joined command line is not a vector of run flags", withConfig({ cliFlags: "--one --two" }), cfg + ".cliFlags", "schema");
violation("padding a short rationale cannot satisfy the trade-off requirement", withConfig({ justification: " ".repeat(20) + "short" }), cfg + ".justification", "multi_config");
violation("a configuration without parity evidence is excluded", withConfig({ parity: undefined }), proof, "state_root_parity");
violation("the summary must attest VALID even with valid individual witnesses", parity({ allValid: false }), proof + ".allValid", "engine_status");
violation("claimed verification count must equal the actual witness count", parity({ verifiedBlockCount: 3 }), proof + ".verifiedBlockCount", "state_root_parity");
violation("window start must refer to the first witnessed block", parity({ startBlock: tuned.parity.startBlock - 1 }), proof + ".startBlock", "state_root_parity");
violation("window end must refer to the last witnessed block", parity({ endBlock: tuned.parity.endBlock + 1 }), proof + ".endBlock", "state_root_parity");
violation("a well-formed state root from the wrong block cannot summarize a window", parity({ finalStateRoot: tuned.parity.blocks[0]!.stateRoot }), proof + ".finalStateRoot", "state_root_parity");
violation("the final receipts root independently binds the last witness", parity({ finalReceiptsRoot: tuned.parity.blocks[0]!.receiptsRoot }), proof + ".finalReceiptsRoot", "state_root_parity");
violation("a warm-only result cannot substitute for the cold regime", withConfig({ coldIo: null }), cfg + ".coldIo", "cold_warm_io");
violation("invalid latency does not also produce a spurious ordering issue", warm({ p95Ms: Infinity }), cfg + ".warmSteadyState.p95Ms", "schema");
violation("a reported zero throughput cannot serve as a denominator", cold({ mgasPerSec: 0 }), cfg + ".coldIo.mgasPerSec", "schema");
violation("a peak RSS measurement must be positive", warm({ peakRssBytes: 0 }), cfg + ".warmSteadyState.peakRssBytes", "hardware_fairness");
violation("a datadir size cannot be supplied as a string", cold({ diskSizeBytes: "1024" }), cfg + ".coldIo.diskSizeBytes", "hardware_fairness");
violation("negative cumulative device reads fail even on a warm run", warm({ nvmeReadBytes: -1 }), cfg + ".warmSteadyState.nvmeReadBytes", "hardware_fairness");
violation("unmeasured device writes cannot be substituted with NaN", cold({ nvmeWriteBytes: NaN }), cfg + ".coldIo.nvmeWriteBytes", "hardware_fairness");

test("minimum evidence length is checked per configuration rather than across the client", () => {
  const report = validateClientResult(base, { minBlockWindow: 3 });
  expect(report.valid).toBe(false);
  expect(report.issues.map(i => i.path)).toEqual(["$.configs[0].parity.blocks", "$.configs[1].parity.blocks"]);
  expect(report.verifiedBlocks).toBe(0);
});

test("custom target requirements apply to matching IDs only", () => {
  const target = { id: "geth", name: "Geth", repo: base.clientRepo, minConfigs: 4 };
  expect(validateClientResult(base, { targets: [target] }).issues[0]?.message).toContain("at least 4");
  expect(validateClientResult(base, { targets: [{ ...target, id: "other" }] }).valid).toBe(true);
});

test("enough duplicate-role configurations cannot satisfy the tuned requirement", () => {
  const report = validateClientResult(withConfig({ role: "default" }));
  expect(report.valid).toBe(false);
  expect(report.issues[0]?.message).toContain('"tuned"');
});

test("repeated witness numbers cannot inflate a complete-looking evidence count", () => {
  const blocks = makeBlockWitnesses();
  blocks.splice(1, 0, blocks[0]!);
  const report = validateClientResult(parity({ blocks, verifiedBlockCount: 3 }));
  expect(report.issues.map(i => i.path)).toEqual([proof + ".blocks[1].blockNumber"]);
});

test("genesis, zero gas, tied quantiles and zero IO counts are valid lower bounds", () => {
  const blocks = [{ ...makeBlockWitnesses()[0]!, blockNumber: 0, gasUsed: 0 }];
  const configs = base.configs.map(c => {
    const item = makeClientConfig(c.id, c.role, 1, 1, blocks);
    const measured = { minMs: 1, p50Ms: 1, p95Ms: 1, p99Ms: 1, maxMs: 1, nvmeReadBytes: 0, nvmeWriteBytes: 0 };
    return { ...item, coldIo: { ...item.coldIo, ...measured }, warmSteadyState: { ...item.warmSteadyState, ...measured } };
  });
  expect(validateSuiteParity([{ ...hardware({ preSyncedHeight: 0 }), configs }])).toMatchObject({
    valid: true, verifiedBlocks: 2, issues: [],
  });
});

test("per-file errors retain client and configuration identity when lifted to suite paths", () => {
  const report = validateSuiteParity([withConfig({ version: "" })]);
  expect(report.issues.map(i => i.path)).toEqual(["geth.configs[1].version"]);
});

test("strict target completeness reports just the omitted results", () => {
  const targets = ["geth", "besu", "reth"].map(id => ({ id, name: id, repo: base.clientRepo, minConfigs: 2 }));
  const report = validateSuiteParity([base], { targets, strictAllTargets: true });
  expect(report.issues.map(i => i.path)).toEqual(["results/besu.json", "results/reth.json"]);
});

test("an explicit baseline waiver does not waive same-track client uniqueness", () => {
  const other = makeClientResult("reth", "Reth", "https://example.com/reth");
  expect(validateSuiteParity([other], { requireGethBaseline: false }).valid).toBe(true);
  const report = validateSuiteParity([other, other], { requireGethBaseline: false });
  expect(report.issues.map(i => i.message)).toEqual([expect.stringContaining("duplicate result file")]);
});

test("an optional canonical map can cover only part of a replay and omit gas", () => {
  const b = makeBlockWitnesses()[0]!;
  const roots = { stateRoot: b.stateRoot, receiptsRoot: b.receiptsRoot.toUpperCase() };
  const report = validateSuiteParity([base], { canonicalRoots: new Map([[b.blockNumber, roots]]) });
  expect(report.valid).toBe(true);
});

test("an oracle mismatch is attributed to every affected configuration even when peers agree", () => {
  const [a, b] = makeBlockWitnesses();
  const report = validateSuiteParity([base], {
    canonicalRoots: new Map([[a!.blockNumber, { stateRoot: a!.stateRoot, receiptsRoot: b!.receiptsRoot }]]),
  });
  expect(report.valid).toBe(false);
  expect(report.issues.map(i => i.path)).toEqual(base.configs.map(c => "geth/" + c.id + ".block[" + a!.blockNumber + "].receiptsRoot"));
});
