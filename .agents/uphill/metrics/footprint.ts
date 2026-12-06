import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { createEmitter } from "./lib.ts";

const { emit, flush } = createEmitter();

// 1. Line count per production module
for (const file of [...new Glob("src/*.ts").scanSync("."), ...new Glob("scripts/*.ts").scanSync(".")].sort()) {
  emit(`file-lines ${file} ${readFileSync(file, "utf8").split("\n").length}`);
}

// 2. Longest top-level function per gate module
for (const file of [...new Glob("src/*.ts").scanSync(".")].sort()) {
  const lines = readFileSync(file, "utf8").split("\n");
  let longest = 0;
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (start === -1 && /^(export )?(async )?function \w+/.test(lines[i]!)) start = i;
    else if (start !== -1 && lines[i] === "}") {
      longest = Math.max(longest, i - start + 1);
      start = -1;
    }
  }
  emit(`function-length ${file} ${longest}`);
}

// 3. Runtime dependencies (the gates are dependency-free on purpose)
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies?: Record<string, string> };
emit(`runtime-dependencies ${Object.keys(pkg.dependencies ?? {}).length}`);

flush();
