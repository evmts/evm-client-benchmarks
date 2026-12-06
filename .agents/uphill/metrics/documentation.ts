import { Glob } from "bun";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createEmitter } from "./lib.ts";

const { emit, flush, q } = createEmitter();

// 1. Spec-Is-Source: every documented directory carries spec.md
for (const dir of [".", "clients", "formal", "harnesses", "prompts", "research", "results", "site", "smithers", "verify/smt"]) {
  emit(existsSync(resolve(dir, "spec.md")) ? `spec-coverage ${dir} pass` : `spec-coverage ${dir} fail note ${q("missing spec.md")}`);
}

// 2. Relative Markdown links resolve
const md = [...new Glob("**/*.md").scanSync({ cwd: ".", dot: true })]
  .filter((f) => !/(^|\/)(node_modules|\.lake|\.jj|\.git|\.uphill)\//.test(f))
  .sort();
for (const file of md) {
  const broken: string[] = [];
  for (const m of readFileSync(file, "utf8").matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const target = (m[1] ?? "").trim();
    if (target === "" || /^(https?:|mailto:|#)/.test(target)) continue;
    const path = target.split("#")[0]!;
    if (path && !existsSync(resolve(dirname(file), path))) broken.push(target);
  }
  emit(broken.length === 0 ? `broken-links ${file} pass` : `broken-links ${file} fail note ${q(`broken: ${broken.slice(0, 3).join(", ")}`)}`);
}

// 3. README quality numbers match the repository
const claims = Bun.spawnSync(["python3", "scripts/check-quality-claims.py"], { stdout: "pipe", stderr: "pipe" });
const claimsErr = (new TextDecoder().decode(claims.stderr).trim().split("\n")[1] ?? "").trim();
emit(claims.exitCode === 0 ? "quality-claims README.md pass" : `quality-claims README.md fail note ${q(claimsErr)}`);

flush();
