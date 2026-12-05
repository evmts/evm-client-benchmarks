/**
 * Smithers 1.0 Workflow #2: Self-Maintaining Full Ethereum Client Benchmark Suite
 *
 * Triggered on demand (or on a schedule) to:
 *   1. Update all execution client dependencies & pinned versions
 *   2. Fan out 1 ambitious Champion Agent per client (>=2 configs each, LLM-tuned)
 *   3. Enforce deterministic 0-diff canonical stateRoot & VALID parity gate
 *   4. Generate AI changelog diffs & configuration justifications
 *   5. Build and deploy the spec-driven @bench/ui dashboard
 *
 * NOTE: Ready for human review — do not trigger until reviewed.
 * Run with:
 *   smthrs flow run smithers/client-benchmarks.flow.tsx
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface ClientTarget {
  id: string;
  name: string;
  repo: string;
  minConfigs: number;
}

export const CLIENT_TARGETS: ClientTarget[] = [
  { id: "geth", name: "go-ethereum (Geth)", repo: "https://github.com/ethereum/go-ethereum", minConfigs: 2 },
  { id: "reth", name: "Reth (revm)", repo: "https://github.com/paradigmxyz/reth", minConfigs: 2 },
  { id: "reth-guillotine", name: "Reth + Guillotine", repo: "https://github.com/evmts/guillotine", minConfigs: 3 },
  { id: "reth-evm2", name: "Reth + evm2", repo: "https://github.com/alloy-rs/evm2", minConfigs: 2 },
  { id: "nethermind", name: "Nethermind", repo: "https://github.com/NethermindEth/nethermind", minConfigs: 2 },
  { id: "besu", name: "Hyperledger Besu", repo: "https://github.com/hyperledger/besu", minConfigs: 2 },
  { id: "erigon", name: "Erigon", repo: "https://github.com/erigontech/erigon", minConfigs: 2 },
  { id: "ethrex", name: "Ethrex", repo: "https://github.com/lambdaclass/ethrex", minConfigs: 2 },
];

export function renderClientChampionPrompt(target: ClientTarget): string {
  const tpl = readFileSync(resolve(import.meta.dir, "../prompts/client-champion.md"), "utf8");
  return tpl
    .replaceAll("{{CLIENT_ID}}", target.id)
    .replaceAll("{{CLIENT_NAME}}", target.name)
    .replaceAll("{{CLIENT_REPO}}", target.repo);
}

export const clientBenchmarksFlow = {
  id: "full-evm-client-benchmarks",
  description: "Update client deps, run parallel LLM-optimized per-client champions (>=2 configs each), verify 0-diff stateRoot parity, and publish",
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
      prompt: "Aggregate results/*.json into site-data.json, compute before->after changelog deltas, and preserve per-client config justifications.",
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
