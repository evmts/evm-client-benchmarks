import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const chain = {
  genesisHash: "0x" + "01".repeat(32),
  headHash: "0x" + "02".repeat(32),
  headStateRoot: "0x" + "03".repeat(32),
  headBlockNumber: 1000,
};
const geth = { key: "geth", blocksExecuted: 1000, consensus: chain };

function runImport(input: unknown) {
  const dir = mkdtempSync(resolve(tmpdir(), "evm-bench-chain-import-"));
  try {
    const source = resolve(dir, "input.json");
    const output = resolve(dir, "output.json");
    writeFileSync(source, JSON.stringify(input));
    const proc = Bun.spawnSync([process.execPath, "scripts/import-chain-1000.ts", "--in", source, "--out", output], {
      cwd: resolve(import.meta.dir, ".."),
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      status: proc.exitCode,
      error: proc.stderr.toString(),
      data: existsSync(output) ? JSON.parse(readFileSync(output, "utf8")) : undefined,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the inferred chain is reported and written when the top-level chain is absent", () => {
  const result = runImport({ clients: [geth, { ...geth, key: "reth" }] });
  expect(result.status).toBe(0);
  expect(result.data.chain).toEqual(chain);
});

test("missing consensus identifies the selected client without creating an output", () => {
  const result = runImport({ chain, clients: [{ key: "geth", blocksExecuted: 1000 }] });
  expect(result.status).not.toBe(0);
  expect(result.data).toBeUndefined();
  expect(result.error).toMatch(/missing consensus for geth/i);
});

test("missing hashes on both sides do not count as agreement", () => {
  const incomplete = { headBlockNumber: 1000 };
  const result = runImport({ chain: incomplete, clients: [{ ...geth, consensus: incomplete }] });
  expect(result.status).not.toBe(0);
  expect(result.data).toBeUndefined();
});

test("a mismatched consensus height cannot be hidden by the execution count", () => {
  const result = runImport({ chain, clients: [{ ...geth, consensus: { ...chain, headBlockNumber: 999 } }] });
  expect(result.status).not.toBe(0);
  expect(result.data).toBeUndefined();
});

test("the explicit reference must match every selected client", () => {
  const other = { ...geth, key: "reth", consensus: { ...chain, headHash: chain.genesisHash } };
  const result = runImport({ chain, clients: [geth, other] });
  expect(result.status).not.toBe(0);
  expect(result.error).toContain("Head hash mismatch for reth");
  expect(result.data).toBeUndefined();
});
