# `evm-client-benchmarks` — Full Ethereum Execution Client Benchmark Suite

A modular, spec-driven, **Smithers 1.0-maintained** benchmark suite for full Ethereum execution clients (`geth`, `reth`, `nethermind`, `besu`, `erigon`, `ethrex`, `reth-guillotine`, `reth-evm2`), built on [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology).

> **Status:** Ready for review. Do not run full-client sync/payload benchmarks until reviewed and approved. Run offline validation via `bun run verify`.

## Architecture
- [`README.md`](./README.md): Overview, verified Client Version Matrix, and CLI reference.
- [`AGENTS.md`](./AGENTS.md): Maintainer invariants and review-gate rules.
- [`METHODOLOGY.md`](./METHODOLOGY.md): Full-client methodology extending `evmts/benchmark-methodology` (Engine API `engine_newPayloadV4` + `engine_forkchoiceUpdatedV3`, cold page-cache vs warm page-cache I/O, full MPT/state-root commit, cgroup v2 RSS + NVMe IOPS, statistical rigor).
- [`clients/spec.md`](./clients/spec.md) & [`clients/versions.json`](./clients/versions.json): Machine-readable pinned client & upstream harness version registry.
- [`research/spec.md`](./research/spec.md) & [`research/controversies.md`](./research/controversies.md): Controversy-first survey maintained by `smithers/research-controversies.flow.tsx`.
- [`harnesses/spec.md`](./harnesses/spec.md): Engine API replay driver & [EIP-7870](https://eips.ethereum.org/EIPS/eip-7870) hardware isolation specification.
- [`prompts/spec.md`](./prompts/spec.md) & [`prompts/client-champion.md`](./prompts/client-champion.md): Ambitious per-client champion prompt (update client to latest release/tip, tune `>= {{MIN_CONFIGS}}` configurations, prove 0-diff `stateRoot` & `receiptsRoot`, justify every configuration).
- [`results/spec.md`](./results/spec.md): Per-client result JSON schema and cross-client parity contract.
- [`smithers/spec.md`](./smithers/spec.md), [`smithers/research-controversies.flow.tsx`](./smithers/research-controversies.flow.tsx), [`smithers/client-benchmarks.flow.tsx`](./smithers/client-benchmarks.flow.tsx): Smithers 1.0 workflow definitions.
- [`src/`](./src/index.ts), `scripts/`, `tests/`: Offline parity validator (`verify:state-root-parity`), version drift checker (`check:versions`), docs checker (`verify:docs`), statistical engine, deterministic `site-data.json` aggregator (`build`), and property-based verification tests.
