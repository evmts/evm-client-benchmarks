/**
 * Smithers 1.0 Workflow #1: Research Existing Full-Client Benchmarks & Controversies
 *
 * Reuses `evmts/benchmark-methodology` to survey all public Ethereum client
 * benchmarks and fairness controversies, saving structured findings to
 * `research/controversies.md`.
 *
 * Validate offline with:
 *   bun run verify:docs
 */
export const researchControversiesFlow = {
  id: "full-client-controversy-research",
  description: "Survey existing Ethereum execution client benchmarks & fairness controversies before harness design",
  methodologyRef: "https://github.com/evmts/benchmark-methodology",
  stages: [
    {
      id: "web-and-repo-survey",
      mode: "sequential" as const,
      prompt: [
        "Follow evmts/benchmark-methodology/prompts/research-controversies.md for Full Ethereum Execution Clients.",
        "Survey ethpandaops/benchmarkoor, NethermindEth/gas-benchmarks, EIP-7870, Reth/Geth/Erigon/Besu/Nethermind/Ethrex sync & Engine API benchmarks.",
        "Specifically hunt for public controversies where client engineers argued a benchmark was unfair (page cache, state-root skipping, DB compaction, JVM/.NET/Go warmup, single-config tuning, tail-latency omission).",
        "Update research/controversies.md with concrete harness countermeasures for every dispute.",
      ].join("\n"),
      outputPath: "research/controversies.md",
    },
  ],
};

export default researchControversiesFlow;
