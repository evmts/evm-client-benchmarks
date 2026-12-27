import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLIENT_TARGETS } from "../smithers/client-benchmarks.flow.tsx";
import { makeClientResult } from "./schema-parity.test.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "report fixture "));
  roots.push(root);
  const input = join(root, "input");
  const out = join(root, "release", "site-data.json");
  mkdirSync(input);
  const put = (name: string, data: unknown) => writeFileSync(join(input, name), JSON.stringify(data));
  const launch = (name: string, code: number, args: string[]) => {
    const proc = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "scripts", name + ".ts"), ...args], {
      cwd: root, stdout: "pipe", stderr: "pipe", timeout: 10_000,
    });
    const stdout = proc.stdout.toString(), stderr = proc.stderr.toString();
    expect(proc.exitCode, stdout + stderr).toBe(code);
    return { stdout, stderr };
  };
  const gate = (code: number, ...flags: string[]) => launch("verify-state-root-parity", code, ["--results-dir=input", ...flags]);
  const build = (code: number) => launch("build-site-data", code, ["--results-dir", "input", "--out", "release/site-data.json"]);
  return { put, gate, build, out, input, launch };
}

const geth = makeClientResult("geth", "Geth", "https://example.com/geth");

test("strict review refuses empty evidence even with the pre-review waiver", () => {
  const { gate } = fixture();
  expect(gate(0, "--allow-empty").stdout).toContain("pre-benchmark review mode");
  expect(gate(1, "--strict", "--allow-empty").stderr).toContain("no result JSON files");
});

test("a directory argument is required before parity inspection", () => {
  const { launch } = fixture();
  expect(launch("verify-state-root-parity", 2, ["--results-dir"]).stderr).toContain("requires a directory");
});

test("malformed JSON identifies the offending input even when empty mode is enabled", () => {
  const { input, gate } = fixture();
  writeFileSync(join(input, "draft.json"), "{");
  expect(gate(1, "--allow-empty").stderr).toContain("invalid JSON in draft.json");
});

test("strict offline parity accepts the complete registered target matrix and counts witnesses", () => {
  const { put, gate } = fixture();
  let configs = 0;
  for (const t of CLIENT_TARGETS) {
    configs += t.minConfigs;
    put(t.id + ".json", makeClientResult(t.id, t.name, t.repo, 200, 100, t.minConfigs - 2));
  }
  expect(gate(0, "--strict").stdout).toContain(
    CLIENT_TARGETS.length + " client(s), " + configs + " config(s), " + 2 * configs + " verified block witness(es)",
  );
});

test("review-mode report generation ignores non-result notes and leaves no empty release", () => {
  const { put, build, out } = fixture();
  put("notes.md", { draft: true });
  expect(build(0).stdout).toContain("pre-benchmark review mode");
  expect(existsSync(out)).toBe(false);
});

test("renaming files and reversing configurations preserves byte-identical publication output", () => {
  const { put, build, out, input } = fixture();
  const reth = makeClientResult("reth", "Reth", "https://example.com/reth", 400, 50);
  put("1.json", geth);
  put("2.json", reth);
  build(0);
  const first = readFileSync(out, "utf8");
  expect(first.endsWith("\n")).toBe(true);
  expect(JSON.parse(first).rankedCold[0].clientId).toBe("geth");
  put("1.json", { ...reth, configs: [...reth.configs].reverse() });
  put("2.json", { ...geth, configs: [...geth.configs].reverse() });
  writeFileSync(join(input, "README.md"), "unrelated");
  build(0);
  expect(readFileSync(out, "utf8")).toBe(first);
});

test("a failed rebuild preserves the last validated publication", () => {
  const { put, build, out } = fixture();
  put("geth.json", geth);
  build(0);
  const first = readFileSync(out, "utf8");
  put("geth.json", { ...geth, hardware: { ...geth.hardware, cpuPinned: false } });
  expect(build(1).stderr).toContain("hardware_fairness");
  expect(readFileSync(out, "utf8")).toBe(first);
});

test("individually valid workloads pass parity but cannot share a single ranking artifact", () => {
  const { put, gate, build, out } = fixture();
  put("main.json", geth);
  put("stress.json", { ...geth, track: "gas-limit-stress" });
  gate(0);
  expect(build(1).stderr).toContain("mixed benchmark suite");
  expect(existsSync(out)).toBe(false);
});
