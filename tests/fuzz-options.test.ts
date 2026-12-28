import { expect, test } from "bun:test";
import { readIntFlag } from "../scripts/fuzz-options.ts";

for (const script of ["fuzz", "fuzz-adversarial", "fuzz-lean-differential"]) {
  test(`${script} rejects wrapped and missing seeds before running trials`, () => {
    for (const values of [["4294967296"], ["0x100000001"], []]) {
      const result = Bun.spawnSync([process.execPath, `scripts/${script}.ts`, "--trials", "1", "--seed", ...values]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain("Invalid --seed value");
    }
  });
}

test("count and seed bounds include the full uint32 seed range", () => {
  expect(readIntFlag("--seed", 1, ["--seed", "0"])).toBe(0);
  expect(readIntFlag("--seed", 1, ["--seed", "0xffffffff"])).toBe(0xffffffff);
  expect(readIntFlag("--trials", 2000, [])).toBe(2000);
  for (const count of ["0", "-1", "9007199254740993"]) {
    expect(() => readIntFlag("--trials", 1, ["--trials", count])).toThrow("Invalid --trials");
  }
});
