# `evm-client-benchmarks` — Full Ethereum Execution Client Benchmark Suite

A modular, spec-driven, [Smithers](https://smithers.sh)-orchestrated benchmark suite for full Ethereum execution clients (`geth`, `reth`, `nethermind`, `besu`, `erigon`, `ethrex`, `reth-guillotine`, `reth-evm2`, plus [ZEVM](https://zevm.sh) on the upcoming watchlist), built on [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology).

> **Status:** Ready for review. Do not run full-client sync/payload benchmarks until reviewed and approved. Run offline validation via `bun run verify` and `bun run verify:formal`.

## Architecture

- [`README.md`](./README.md): Overview, Tevm + Smithers ecosystem bridge, verified Client Version Matrix, formal verification catalog, and CLI reference.
- [`AGENTS.md`](./AGENTS.md): Maintainer invariants and review-gate rules.
- [`METHODOLOGY.md`](./METHODOLOGY.md): Full-client methodology extending `evmts/benchmark-methodology` (Engine API `engine_newPayloadV4` + `engine_forkchoiceUpdatedV3`, cold page-cache vs warm page-cache I/O, full MPT/state-root commit, cgroup v2 RSS + NVMe IOPS, statistical rigor).
- [`.smithers/factory.json`](./.smithers/factory.json), [`.smithers/workflows/gardening.ts`](./.smithers/workflows/gardening.ts), & [`.smithers/workflows/versions-drift.ts`](./.smithers/workflows/versions-drift.ts): Smithers Cloud scheduled maintenance and upstream release-drift workflows.
- [`clients/spec.md`](./clients/spec.md) & [`clients/versions.json`](./clients/versions.json): Machine-readable pinned client & upstream harness version registry.
- [`formal/spec.md`](./formal/spec.md) & [`formal/StateRootParityFormal.lean`](./formal/StateRootParityFormal.lean): Lean 4 `v4.32.0` zero-dependency formal proofs of O(N) baseline consensus soundness, order invariance, and single-byte `stateRoot` tamper rejection.
- [`research/spec.md`](./research/spec.md) & [`research/controversies.md`](./research/controversies.md): Controversy-first survey maintained by `smithers/research-controversies.flow.tsx`.
- [`harnesses/spec.md`](./harnesses/spec.md): Engine API replay driver & [EIP-7870](https://eips.ethereum.org/EIPS/eip-7870) hardware isolation specification.
- [`prompts/spec.md`](./prompts/spec.md) & [`prompts/client-champion.md`](./prompts/client-champion.md): Ambitious per-client champion prompt (update client to latest release/tip, tune `>= {{MIN_CONFIGS}}` configurations, prove 0-diff `stateRoot` & `receiptsRoot`, justify every configuration).
- [`results/spec.md`](./results/spec.md): Per-client result JSON schema and cross-client parity contract.
- [`smithers/spec.md`](./smithers/spec.md), [`smithers/research-controversies.flow.tsx`](./smithers/research-controversies.flow.tsx), [`smithers/client-benchmarks.flow.tsx`](./smithers/client-benchmarks.flow.tsx): Smithers durable workflow definitions.
- [`bench/run.ts`](./bench/run.ts) & [`scripts/fuzz.ts`](./scripts/fuzz.ts): Offline parity-verifier/aggregator microbenchmarks and 1,200-trial multi-client trace & single-byte tamper fuzzer.
- [`src/`](./src/index.ts), `scripts/`, `tests/`: Offline parity validator (`verify:state-root-parity`), version drift checker (`check:versions`), docs checker (`verify:docs`), statistical engine, deterministic `site-data.json` aggregator (`build`), and property-based verification tests.
