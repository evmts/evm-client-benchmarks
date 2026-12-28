import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { makeClientResult } from "./schema-parity.test.ts";

const ROOT = resolve(import.meta.dir, "..");

function runScript(script: string, args: string[] = []): { exitCode: number; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(["bun", script, ...args], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: proc.exitCode,
    stdout: new TextDecoder().decode(proc.stdout),
    stderr: new TextDecoder().decode(proc.stderr),
  };
}

describe("CLI scripts end-to-end integration", () => {
  test("all CLI scripts support --help with exit code 0", () => {
    for (const script of [
      "scripts/verify-state-root-parity.ts",
      "scripts/check-client-versions.ts",
      "scripts/verify-docs.ts",
      "scripts/build-site-data.ts",
      "scripts/fuzz.ts",
      "bench/run.ts",
    ]) {
      const res = runScript(script, ["--help"]);
      expect(res.exitCode, `${script} stderr: ${res.stderr}`).toBe(0);
      expect(res.stdout).toContain("Usage:");
    }
  });

  test("verify-docs and check-client-versions --offline pass on repository", () => {
    const docs = runScript("scripts/verify-docs.ts");
    expect(docs.exitCode, docs.stderr).toBe(0);
    expect(docs.stdout).toContain("verify-docs OK");

    const versions = runScript("scripts/check-client-versions.ts", ["--offline"]);
    expect(versions.exitCode, versions.stderr).toBe(0);
    expect(versions.stdout).toContain("check-client-versions OK");
  });

  test("verify-docs checks each controversy even when marker totals match", () => {
    const cwd = mkdtempSync(resolve(tmpdir(), "evm-ledger-"));
    try {
      for (const dir of [".", "clients", "formal", "harnesses", "prompts", "research", "results", "site", "smithers", "verify/smt"]) {
        mkdirSync(resolve(cwd, dir), { recursive: true });
        writeFileSync(resolve(cwd, dir, "spec.md"), "");
      }
      mkdirSync(resolve(cwd, "scripts"));
      for (const file of ["scripts/verify-docs.ts", "smithers/client-benchmarks.flow.tsx", "prompts/client-champion.md", "clients/versions.json"]) {
        copyFileSync(resolve(ROOT, file), resolve(cwd, file));
      }
      const verify = (first: string, second: string, label = "*Countermeasure:*") => {
        const ledger = [first, second, "Third", "Fourth", "Fifth"]
          .map((rule, i) => `${i + 1}. Dispute\n   - *Controversy:* Issue\n${rule && `   - ${label} ${rule}`}`)
          .join("\n");
        writeFileSync(resolve(cwd, "research/controversies.md"), ledger);
        return Bun.spawnSync(["bun", "scripts/verify-docs.ts"], { cwd });
      };
      const valid = verify("First", "Second");
      expect(valid.exitCode, valid.stderr.toString()).toBe(0);
      expect(verify("First", "Second", "**Our Harness Countermeasure:**").exitCode).toBe(0);
      for (const invalid of [verify("", "Second\n   - *Countermeasure:* Misplaced"), verify("   ", "Second")]) {
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stderr.toString()).toContain("controversy 1");
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("verify-state-root-parity & build-site-data succeed on valid fixtures and reject tampered state roots", () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), "evm-bench-cli-"));
    try {
      const geth = makeClientResult("geth", "go-ethereum (Geth)", "https://github.com/ethereum/go-ethereum", 180, 95);
      const reth = makeClientResult("reth", "Reth (revm)", "https://github.com/paradigmxyz/reth", 270, 130);

      writeFileSync(resolve(tempDir, "geth.json"), JSON.stringify(geth, null, 2));
      writeFileSync(resolve(tempDir, "reth.json"), JSON.stringify(reth, null, 2));

      // Valid fixtures pass non-strict gate
      const ok = runScript("scripts/verify-state-root-parity.ts", ["--results-dir", tempDir]);
      expect(ok.exitCode, ok.stderr).toBe(0);
      expect(ok.stdout).toContain("verify-state-root-parity OK");

      // Strict mode rejects missing clients from CLIENT_TARGETS
      const missing = runScript("scripts/verify-state-root-parity.ts", ["--results-dir", tempDir, "--strict"]);
      expect(missing.exitCode).toBe(1);
      expect(missing.stderr).toContain("missing required result file");

      // Build produces deterministic site-data.json
      const outPath = resolve(tempDir, "site-data.json");
      const built = runScript("scripts/build-site-data.ts", ["--results-dir", tempDir, "--out", outPath]);
      expect(built.exitCode, built.stderr).toBe(0);
      const siteData = JSON.parse(readFileSync(outPath, "utf8")) as {
        clientCount: number;
        configCount: number;
        referenceBaselineId: string;
      };
      expect(siteData.clientCount).toBe(2);
      expect(siteData.configCount).toBe(4);
      expect(siteData.referenceBaselineId).toBe("geth");

      // Tamper one block stateRoot in reth.json -> gate MUST exit 1
      const tampered = structuredClone(reth);
      const badRoot = "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
      (tampered.configs[0]!.parity.blocks[1] as { stateRoot: string }).stateRoot = badRoot;
      (tampered.configs[0]!.parity as { finalStateRoot: string }).finalStateRoot = badRoot;
      writeFileSync(resolve(tempDir, "reth.json"), JSON.stringify(tampered, null, 2));

      const failed = runScript("scripts/verify-state-root-parity.ts", ["--results-dir", tempDir]);
      expect(failed.exitCode).toBe(1);
      expect(failed.stderr).toContain("cross_client_consensus");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
