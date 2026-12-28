import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (file: string) => readFileSync(resolve(import.meta.dir, "..", file), "utf8");

// Tevm withdrew every comparison measured on these hosts: https://benchmarks.tevm.sh/
const withdrawnHost = /\bnyc-0[12]\b/;

test("results from a withdrawn measurement host carry the withdrawal notice", () => {
  expect(withdrawnHost.test(read("README.md") + read("site/public/chain-1000-data.json"))).toBe(true);
  for (const file of ["README.md", "site/public/index.html"]) {
    const text = read(file);
    expect(text).toContain("https://benchmarks.tevm.sh/");
    expect(text).toMatch(/not been reproduced on an independently verified machine/);
  }
});

test("withdrawn results are not presented as the latest results", () => {
  expect(read("README.md")).not.toMatch(/^#+ Latest .*Results/m);
});
