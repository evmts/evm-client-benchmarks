import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { createEmitter } from "./lib.ts";

const { emit, flush, q } = createEmitter();

function stripLean(src: string): string {
  // Strip nested Lean 4 `/- ... -/` block comments and `--` line comments, keeping line numbers.
  let out = "";
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    const next = src[i + 1];
    if (ch === "/" && next === "-") {
      depth++;
      i++;
      continue;
    }
    if (depth > 0 && ch === "-" && next === "/") {
      depth--;
      i++;
      continue;
    }
    out += depth > 0 ? (ch === "\n" ? "\n" : " ") : ch;
  }
  return out.replace(/--.*$/gm, "").replace(/"(?:\\.|[^"\\])*"/g, '""');
}

// 1. Lean 4 proofs in formal/
const leanFiles = [...new Glob("formal/**/*.lean").scanSync(".")].filter((f) => !f.includes(".lake/")).sort();
let theorems = 0;
for (const file of leanFiles) {
  const lines = stripLean(readFileSync(file, "utf8")).split("\n");
  let problem: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const code = lines[i]!;
    if (/^theorem\s/.test(code)) theorems++;
    if (!problem && /\b(sorry|admit|native_decide)\b/.test(code)) problem = `line ${i + 1}: unproved or unchecked proof term`;
    else if (!problem && /^\s*axiom\s/.test(code)) problem = `line ${i + 1}: custom axiom`;
  }
  emit(problem ? `lean-no-sorry ${file} fail note ${q(problem)}` : `lean-no-sorry ${file} pass`);
}
emit(`lean-theorems ${theorems}`);

// 2. SMT-LIB2 proofs (vacuity and counterexample companions are not counted)
emit(`smt-proofs ${[...new Glob("verify/smt/proofs/*.smt2").scanSync(".")].length}`);

// 3. Source pins and proof files are in sync with the generator (no solver needed)
const smt = Bun.spawnSync(["python3", "verify/smt/run_smt_suite.py", "--check"], { stdout: "pipe", stderr: "pipe" });
const smtErr = (new TextDecoder().decode(smt.stderr).trim().split("\n")[1] ?? "").trim();
emit(smt.exitCode === 0 ? "smt-pin-drift verify/smt/model_pins.json pass" : `smt-pin-drift verify/smt/model_pins.json fail note ${q(smtErr)}`);
emit(`smt-source-pins ${Object.keys(JSON.parse(readFileSync("verify/smt/model_pins.json", "utf8"))).length}`);

// 4. Every exported gate function is exercised by name in at least one test file
const tests = [...new Glob("tests/*.test.ts").scanSync(".")].map((f) => readFileSync(f, "utf8")).join("\n");
for (const file of [...new Glob("src/*.ts").scanSync(".")].sort()) {
  const exported = [...readFileSync(file, "utf8").matchAll(/^export function (\w+)/gm)].map((m) => m[1]!);
  if (exported.length === 0) continue;
  const untested = exported.filter((name) => !new RegExp(`\\b${name}\\b`).test(tests));
  emit(
    untested.length === 0
      ? `exported-functions-tested ${file} pass`
      : `exported-functions-tested ${file} fail note ${q(`no test references ${untested.join(", ")}`)}`,
  );
}

// 5. Deterministic test cases declared in tests/
emit(`test-cases ${(tests.match(/^\s*test\(/gm) ?? []).length}`);

flush();
