/**
 * Smithers 1.0 Workflow #2: Self-Maintaining Full Ethereum Client Benchmark Suite
 *
 * Triggered on demand (or on a schedule) after human review approval to:
 *   1. Refresh controversy ledger & update all execution client pinned versions
 *   2. Fan out 1 ambitious Champion Agent per client (>= minConfigs each, LLM-tuned)
 *   3. Enforce deterministic 0-diff canonical stateRoot, receiptsRoot & VALID parity gate
 *   4. Generate AI changelog diffs & configuration justifications
 *   5. Build and deploy the spec-driven @bench/ui dashboard
 *
 * NOTE: Ready for human review — do not run live full-client sync/payload benchmarks until reviewed.
 * Validate offline with:
 *   bun run verify
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const PLACEHOLDER_RE = /\{\{([A-Z0-9_]+)\}\}/g;

export interface ClientTarget {
  readonly id: string;
  readonly name: string;
  readonly repo: string;
  readonly minConfigs: number;
}

export const CLIENT_TARGETS: readonly ClientTarget[] = [
  { id: "geth", name: "go-ethereum (Geth)", repo: "https://github.com/ethereum/go-ethereum", minConfigs: 2 },
  { id: "reth", name: "Reth (revm)", repo: "https://github.com/paradigmxyz/reth", minConfigs: 2 },
  { id: "reth-guillotine", name: "Reth + Guillotine", repo: "https://github.com/evmts/guillotine", minConfigs: 3 },
  { id: "reth-evm2", name: "Reth + evm2", repo: "https://github.com/alloy-rs/evm2", minConfigs: 2 },
  { id: "nethermind", name: "Nethermind", repo: "https://github.com/NethermindEth/nethermind", minConfigs: 2 },
  { id: "besu", name: "Hyperledger Besu", repo: "https://github.com/besu-eth/besu", minConfigs: 2 },
  { id: "erigon", name: "Erigon", repo: "https://github.com/erigontech/erigon", minConfigs: 2 },
  { id: "ethrex", name: "Ethrex", repo: "https://github.com/lambdaclass/ethrex", minConfigs: 2 },
  { id: "zevm", name: "ZEVM", repo: "https://github.com/evmts/zevm", minConfigs: 2 },
];

export function renderClientChampionPrompt(target: ClientTarget): string {
  if (!Number.isInteger(target.minConfigs) || target.minConfigs < 2) {
    throw new RangeError(`ClientTarget "${target.id}" must require minConfigs >= 2 (got ${target.minConfigs})`);
  }
  const tpl = readFileSync(resolve(MODULE_DIR, "../prompts/client-champion.md"), "utf8");
  const rendered = tpl
    .replaceAll("{{CLIENT_ID}}", target.id)
    .replaceAll("{{CLIENT_NAME}}", target.name)
    .replaceAll("{{CLIENT_REPO}}", target.repo)
    .replaceAll("{{MIN_CONFIGS}}", String(target.minConfigs));

  const leftover = [...rendered.matchAll(PLACEHOLDER_RE)].map((m) => m[0]);
  if (leftover.length > 0) {
    throw new Error(`Unreplaced prompt placeholders for ${target.id}: ${leftover.join(", ")}`);
  }
  return rendered;
}

export const clientBenchmarksFlow = {
  id: "full-evm-client-benchmarks",
  description:
    "Update client deps, run parallel LLM-optimized per-client champions (>=2 configs each, >=3 for reth-guillotine), verify 0-diff stateRoot parity, and publish",
  methodologyRef: "https://github.com/evmts/benchmark-methodology",
  stages: [
    {
      id: "refresh-controversies",
      mode: "sequential" as const,
      flowRef: "./research-controversies.flow.tsx",
    },
    {
      id: "client-champions",
      mode: "parallel" as const,
      tasks: CLIENT_TARGETS.map((target) => ({
        id: `champion-${target.id}`,
        prompt: renderClientChampionPrompt(target),
        outputPath: `results/${target.id}.json`,
        verify: {
          minConfigs: target.minConfigs,
          requireCanonicalStateRoot: true,
          requireColdAndWarmIo: true,
        },
      })),
    },
    {
      id: "parity-and-schema-gate",
      mode: "sequential" as const,
      command: "bun run verify:state-root-parity",
    },
    {
      id: "aggregate-and-narrate",
      mode: "sequential" as const,
      prompt:
        "Aggregate results/*.json into site/public/site-data.json, compute before->after changelog deltas, and preserve per-client config justifications.",
      outputPath: "site/public/site-data.json",
    },
    {
      id: "build-and-publish",
      mode: "sequential" as const,
      commands: ["bun run typecheck", "bun run build"],
    },
  ],
};

export default clientBenchmarksFlow;
