import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import clientBenchmarksFlow, {
  CLIENT_TARGETS,
  renderClientChampionPrompt,
} from "../smithers/client-benchmarks.flow.tsx";
import researchControversiesFlow from "../smithers/research-controversies.flow.tsx";

const ROOT = resolve(import.meta.dir, "..");

describe("Smithers flow specs, client registry & champion prompts", () => {
  test("CLIENT_TARGETS contains all 9 clients with canonical repos (including besu-eth/besu and evmts/zevm)", () => {
    const ids = CLIENT_TARGETS.map((t) => t.id);
    expect(ids).toEqual([
      "geth",
      "reth",
      "reth-guillotine",
      "reth-evm2",
      "nethermind",
      "besu",
      "erigon",
      "ethrex",
      "zevm",
    ]);

    const besu = CLIENT_TARGETS.find((t) => t.id === "besu");
    expect(besu?.repo).toBe("https://github.com/besu-eth/besu");

    const rg = CLIENT_TARGETS.find((t) => t.id === "reth-guillotine");
    expect(rg?.minConfigs).toBe(3);
  });

  test("renderClientChampionPrompt interpolates CLIENT_ID, CLIENT_NAME, CLIENT_REPO, and MIN_CONFIGS completely", () => {
    for (const target of CLIENT_TARGETS) {
      const prompt = renderClientChampionPrompt(target);
      expect(prompt).toContain(target.name);
      expect(prompt).toContain(target.repo);
      expect(prompt).toContain(`results/${target.id}.json`);
      expect(prompt).toContain(`at least ${target.minConfigs} meaningful configurations`);
      expect(prompt).toContain(`>= ${target.minConfigs}`);
      expect(prompt).not.toMatch(/\{\{[A-Z0-9_]+\}\}/);
    }
  });

  test("renderClientChampionPrompt rejects minConfigs < 2", () => {
    expect(() =>
      renderClientChampionPrompt({
        id: "bad",
        name: "Bad Client",
        repo: "https://github.com/example/bad",
        minConfigs: 1,
      }),
    ).toThrow(RangeError);
  });

  test("clients/versions.json is in 100% sync with CLIENT_TARGETS", () => {
    const registry = JSON.parse(readFileSync(resolve(ROOT, "clients/versions.json"), "utf8")) as {
      clients: Array<{ id: string; name: string; repo: string; minConfigs: number; latestRelease: string }>;
    };
    expect(registry.clients.length).toBe(CLIENT_TARGETS.length);
    for (const target of CLIENT_TARGETS) {
      const row = registry.clients.find((c) => c.id === target.id);
      expect(row).toBeDefined();
      expect(row?.name).toBe(target.name);
      expect(row?.repo).toBe(target.repo);
      expect(row?.minConfigs).toBe(target.minConfigs);
      expect(row?.latestRelease.length).toBeGreaterThan(0);
    }
  });

  test("flow definitions declare expected stages and commands matching package.json scripts", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(researchControversiesFlow.stages.length).toBe(1);
    expect(clientBenchmarksFlow.stages.length).toBe(5);
    expect(pkg.scripts["verify:state-root-parity"]).toBeDefined();
    expect(pkg.scripts.typecheck).toBeDefined();
    expect(pkg.scripts.build).toBeDefined();
  });
});
