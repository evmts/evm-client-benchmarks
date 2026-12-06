import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { createEmitter, stripTsComments } from "./lib.ts";

const { emit, flush, q } = createEmitter();
const prod = [
  ...new Glob("src/*.ts").scanSync("."),
  ...new Glob("scripts/*.ts").scanSync("."),
  ...new Glob("smithers/*.tsx").scanSync("."),
  ...new Glob("bench/*.ts").scanSync("."),
].sort();

// 1. No `any` in the gates: the validators take `unknown` and narrow explicitly.
for (const file of [...new Glob("src/*.ts").scanSync(".")].sort()) {
  const lines = stripTsComments(readFileSync(file, "utf8")).split("\n");
  const hit = lines.findIndex((l) => /(:\s*any\b|\bas\s+any\b|<any>|\bany\[\])/.test(l));
  emit(hit === -1 ? `ts-no-any ${file} pass` : `ts-no-any ${file} fail note ${q(`line ${hit + 1}: any type in a gate module`)}`);
}

// 2. No compiler or linter suppressions anywhere in production TypeScript.
for (const file of prod) {
  const lines = readFileSync(file, "utf8").split("\n");
  const hit = lines.findIndex((l) => /@ts-ignore|@ts-expect-error|@ts-nocheck|eslint-disable/.test(l));
  emit(
    hit === -1
      ? `ts-no-suppressions ${file} pass`
      : `ts-no-suppressions ${file} fail note ${q(`line ${hit + 1}: type-check suppression`)}`,
  );
}

// 3. SAFETY.md registry is in exact sync with the scanned sources.
const audit = Bun.spawnSync(["python3", "scripts/check-safety-audit.py"], { stdout: "pipe", stderr: "pipe" });
const auditErr = new TextDecoder().decode(audit.stderr).trim().split("\n")[0] ?? "";
emit(audit.exitCode === 0 ? "safety-audit-drift SAFETY.md pass" : `safety-audit-drift SAFETY.md fail note ${q(auditErr)}`);

// 4. Unchecked compiler assertions (`as T` casts and postfix `!`) per gate module.
const dump = Bun.spawnSync(["python3", "scripts/check-safety-audit.py", "--dump-json"], { stdout: "pipe" });
const scopes = JSON.parse(new TextDecoder().decode(dump.stdout)) as Array<{ file: string; signature: string }>;
const unchecked = new Map<string, number>();
for (const scope of scopes) {
  if (!scope.file.startsWith("src/")) continue;
  let n = unchecked.get(scope.file) ?? 0;
  for (const part of scope.signature.split(", ")) {
    const [name, count] = part.split(":");
    if (name === "cast" || name === "non-null") n += Number(count);
  }
  unchecked.set(scope.file, n);
}
for (const [file, n] of [...unchecked].sort()) emit(`unchecked-assertions ${file} ${n}`);

// 5. Production code never swallows an error with an empty catch block.
for (const file of prod) {
  const src = stripTsComments(readFileSync(file, "utf8"));
  const hit = /catch\s*(\([^)]*\))?\s*\{\s*\}/.test(src);
  emit(hit ? `ts-no-empty-catch ${file} fail note ${q("empty catch block swallows an error")}` : `ts-no-empty-catch ${file} pass`);
}

flush();
