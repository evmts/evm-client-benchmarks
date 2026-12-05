# `evm-client-benchmarks` — Full Ethereum Execution Client Benchmark Suite

A modular, spec-driven, **Smithers 1.0-maintained** benchmark suite for full Ethereum execution clients (`geth`, `reth`, `nethermind`, `besu`, `erigon`, `ethrex`, `reth+guillotine`, `reth+evm2`), built on [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology).

> **Status:** Ready for review. Do not run full-client sync/payload benchmarks until reviewed and approved.

## Architecture
- `METHODOLOGY.md`: Full-client methodology extending `evmts/benchmark-methodology` (Engine API `engine_newPayloadV4`, cold page-cache vs warm page-cache I/O, full MPT/state-root commit, cgroup v2 RSS + NVMe IOPS).
- `research/`: Controversy-first survey (`research/controversies.md`) maintained by `smithers/research-controversies.flow.tsx`.
- `harnesses/spec.md`: Engine API replay driver & hardware isolation specification (EIP-7870 reference profile).
- `prompts/client-champion.md`: Ambitious per-client champion prompt (update client to latest release/tip, tune `>= 2` configurations, prove 0-diff state root & receipts, justify every configuration).
- `smithers/research-controversies.flow.tsx`: Smithers Script 1 — researches existing full-client benchmarks and fairness disputes before harness changes.
- `smithers/client-benchmarks.flow.tsx`: Smithers Script 2 — triggerable, self-maintaining pipeline: update client versions → parallel per-client champion optimization → 0-diff state-root parity gate → AI changelog & narratives → build & deploy.
