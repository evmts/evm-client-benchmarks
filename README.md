# `evm-client-benchmarks`

Full Ethereum execution client benchmark suite (`geth`, `reth`, `reth-guillotine`, `reth-evm2`, `nethermind`, `besu`, `erigon`, `ethrex`, `zevm`) built on [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology) and orchestrated with [Smithers](https://smithers.sh) durable workflows.

> **Review Gate Status:** Ready for human review. Do **not** launch live bare-metal client sync or Engine API replay benchmarks until reviewed and approved. All offline schema, parity, statistical, prompt, version-matrix, fuzz, formal, and documentation gates run deterministically via `bun run verify` and `bun run verify:formal`.

## Ecosystem Bridge: Tevm (`evmts/*`) + Smithers

`evmts/evm-client-benchmarks` sits at the intersection of the Tevm Ethereum stack and Smithers durable execution:

- **Tevm Execution Benchmarking (`evmts/*`):** Applies the shared controversy-first methodology from [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology) to full Ethereum execution clients over the Engine API (`engine_newPayloadV4` + `engine_forkchoiceUpdatedV3`), comparing canonical Geth, Reth, Nethermind, Besu, Erigon, Ethrex, and [ZEVM](https://zevm.sh) (`flat_lsm` FlatDB + PathTrie + Native LSM + Guillotine EVM) alongside Reth EVM engine swaps ([Guillotine](https://guillotine.tevm.sh), `alloy-rs/evm2` / [`evmts/evm2-turbo`](https://github.com/evmts/evm2-turbo)).
- **[Smithers](https://smithers.sh) Durable Orchestration (`smithers/`, `.smithers/`):** Encodes Phase-0 controversy research ([`smithers/research-controversies.flow.tsx`](./smithers/research-controversies.flow.tsx)), parallel per-client champion runs ([`smithers/client-benchmarks.flow.tsx`](./smithers/client-benchmarks.flow.tsx)), and scheduled release-drift / gardening jobs ([`.smithers/workflows/versions-drift.ts`](./.smithers/workflows/versions-drift.ts), [`.smithers/workflows/gardening.ts`](./.smithers/workflows/gardening.ts)) so multi-hour syncs, replays, and tamper-checked verification runs cache completed steps and resume cleanly.

## Client Version Matrix

Pinned against verified GitHub releases as of `2026-12-05` (source of truth: [`clients/versions.json`](./clients/versions.json), kept in 100% sync with `CLIENT_TARGETS` and this table by `bun run check:versions -- --offline`):

| Client ID | Client | Repository | Latest Verified Release | Language / Runtime | Storage / Execution | Min Configs |
|---|---|---|---|---|---|---:|
| `geth` | go-ethereum (Geth) *(canonical baseline)* | [ethereum/go-ethereum](https://github.com/ethereum/go-ethereum) | `v1.17.11` (2026-12-03) | Go | PathDB + Pebble | 2 |
| `reth` | Reth (revm) | [paradigmxyz/reth](https://github.com/paradigmxyz/reth) | `v2.11.0` (2026-11-11) | Rust | MDBX + Static Files | 2 |
| `reth-guillotine` | Reth + Guillotine | [evmts/guillotine](https://github.com/evmts/guillotine) | `v0.1.1` (2026-11-27) | Rust + Zig | MDBX + Guillotine EVM | 3 |
| `reth-evm2` | Reth + evm2 | [alloy-rs/evm2](https://github.com/alloy-rs/evm2) | `v1.0.0` (2026-12-03) | Rust | MDBX + evm2 | 2 |
| `nethermind` | Nethermind | [NethermindEth/nethermind](https://github.com/NethermindEth/nethermind) | `2.3.0` (2026-12-02) | C# (.NET) | RocksDB / Paprika | 2 |
| `besu` | Hyperledger Besu | [besu-eth/besu](https://github.com/besu-eth/besu) | `26.11.3` (2026-11-27) | Java (JVM) | Bonsai Trie + RocksDB | 2 |
| `erigon` | Erigon | [erigontech/erigon](https://github.com/erigontech/erigon) | `v3.8.3` (2026-12-02) | Go | MDBX + Erigon 3 Snapshots | 2 |
| `ethrex` | Ethrex | [lambdaclass/ethrex](https://github.com/lambdaclass/ethrex) | `v33.0.0` (2026-11-28) | Rust | MDBX / RocksDB + LEVM | 2 |
| `zevm` | ZEVM | [evmts/zevm](https://github.com/evmts/zevm) | `v0.2.0` (2026-12-06) | Zig | FlatDB + PathTrie + Native LSM + Guillotine EVM | 2 |

**Upstream Harness & Hardware References:**
- [ethpandaops/benchmarkoor](https://github.com/ethpandaops/benchmarkoor) (`v0.1.0`, 2026-02-17)
- [NethermindEth/gas-benchmarks](https://github.com/NethermindEth/gas-benchmarks) (`amsterdam-repricings-v5.2.0`, 2026-05-22)
- [EIP-7870 Hardware and Bandwidth Recommendations](https://eips.ethereum.org/EIPS/eip-7870) (Living informational spec)

**Interactive Visual Benchmark Dashboard:**
- [`site/public/index.html`](./site/public/index.html) (`site/spec.md`): Guillotine-grade dark-editorial dashboard displaying live on-disk Engine API (`engine_newPayloadV3` & `NP+FCU`), per-stage nanosecond telemetry flame bars, flood-style concurrent JSON-RPC throughput, and 0-diff canonical `stateRoot` parity witnesses (powered by `scripts/import-cross-client.ts`).

## Repository Layout

```text
evm-client-benchmarks/
├── README.md                              # Overview, client version matrix, formal proofs, and CLI reference
├── AGENTS.md                              # Maintainer invariants & review-gate policy
├── METHODOLOGY.md                         # Full-client Engine API methodology (extends evmts/benchmark-methodology)
├── spec.md                                # Top-level system specification
├── .smithers/
│   ├── factory.json                       # Smithers Cloud cron/manual triggers (gardening + versions-drift)
│   ├── prompts/gardening.md               # Daily gardening prompt
│   └── workflows/
│       ├── gardening.ts                   # Daily offline verification workflow
│       └── versions-drift.ts              # Daily upstream GitHub release drift & parity workflow
├── clients/
│   ├── spec.md                            # Registry parity invariants
│   └── versions.json                      # Machine-readable pinned client & harness versions
├── formal/
│   ├── spec.md                            # Lean 4 0-diff state-root parity theorem catalog
│   ├── lean-toolchain                     # Pinned Lean 4 toolchain (v4.32.0)
│   ├── lakefile.toml                      # Zero-dependency Lake build (-DwarningAsError=true)
│   └── StateRootParityFormal.lean         # Machine-checked proofs (equivalence relation, O(N) consensus, single-byte tamper rejection)
├── bench/
│   └── run.ts                             # Offline parity-verifier & aggregator microbenchmarks (never launches live clients)
├── harnesses/
│   └── spec.md                            # Engine API replay driver & EIP-7870 hardware isolation spec
├── prompts/
│   ├── spec.md                            # Champion prompt placeholder contract
│   └── client-champion.md                 # Per-client champion prompt ({{CLIENT_ID}}, {{CLIENT_NAME}}, {{CLIENT_REPO}}, {{MIN_CONFIGS}})
├── research/
│   ├── spec.md                            # Controversy ledger invariants
│   └── controversies.md                   # Seeded landscape survey & fairness countermeasures
├── results/
│   └── spec.md                            # Per-client result JSON & 0-diff parity witness contract
├── smithers/
│   ├── spec.md                            # Smithers workflow specification
│   ├── research-controversies.flow.tsx    # Workflow #1: controversy-first research
│   └── client-benchmarks.flow.tsx         # Workflow #2: multi-client champion + parity + publish pipeline
├── src/
│   ├── index.ts                           # Barrel exports
│   ├── schema.ts                          # 0-diff stateRoot/receiptsRoot/VALID & cross-client consensus validator
│   ├── stats.ts                           # Latency quantiles, exact MGas/s, outliers, Mann-Whitney U + Cliff's delta
│   └── aggregate.ts                       # Deterministic results/*.json -> site-data.json aggregator with geth ratios
├── scripts/
│   ├── verify-state-root-parity.ts        # CLI: 0-diff parity & fairness gate
│   ├── check-client-versions.ts           # CLI: offline registry parity & --live GitHub release drift checker
│   ├── verify-docs.ts                     # CLI: links, folder spec.md, controversy ledger, prompt placeholders
│   ├── build-site-data.ts                 # CLI: deterministic site-data.json builder / dry-run check
│   └── fuzz.ts                            # CLI: 1,200-trial offline multi-client trace & single-byte tamper fuzzer
└── tests/
    ├── schema-parity.test.ts              # Valid + adversarial tests covering every documented fairness dispute
    ├── stats-invariants.test.ts           # Property-based quantile, MGas/s, 1-nibble tamper & aggregation proofs
    ├── flows-and-prompts.test.ts          # Flow exports, prompt interpolation & versions.json sync tests
    └── cli.test.ts                        # End-to-end subprocess tests for all CLI scripts
```

## Offline Verification & CLI Reference

Requires [Bun](https://bun.sh/) `>= 1.3` (and Lean 4 `v4.32.0` via `elan` for formal proofs).

```bash
bun install
bun run verify
bun run verify:formal
```

Individual commands and exact CLI flags (every script supports `--help`):

| Command | Script | Key Flags | What It Verifies |
|---|---|---|---|
| `bun run typecheck` | `tsc --noEmit` | — | Strict TypeScript checks across `src/`, `scripts/`, `smithers/`, and `tests/`. |
| `bun test` | `bun test` | — | Unit, adversarial parity, property-based invariant, flow/prompt, and CLI integration suites. |
| `bun run test:fuzz` | `scripts/fuzz.ts` | `--trials <n>`, `--seed <u32>`, `-h, --help` | 1,200-trial randomized multi-client block trace & single-byte `stateRoot`/`receiptsRoot` tamper fuzzer (offline). |
| `bun run bench` | `bench/run.ts` | `--smoke`, `--iterations <n>`, `--json`, `-h, --help` | Offline parity-verifier & aggregator microbenchmarks (respects pre-benchmark review gate; never invokes live clients). |
| `bun run verify:formal` | `cd formal && lake build --wfail` | — | Compiles Lean 4 formal proofs (`StateRootParityFormal.lean`, 0 `sorry`, 0 custom axioms). |
| `bun run verify:docs` | `scripts/verify-docs.ts` | `-h, --help` | All local Markdown links, folder `spec.md` coverage, controversy/countermeasure pairing, prompt placeholders, and zero stale URLs. |
| `bun run check:versions -- --offline` | `scripts/check-client-versions.ts` | `--offline`, `--live`, `--json`, `-h, --help` | 100% parity between `clients/versions.json`, `CLIENT_TARGETS`, and `README.md` (use `--live` to check GitHub Releases for newer client versions). |
| `bun run verify:state-root-parity -- --allow-empty` | `scripts/verify-state-root-parity.ts` | `--results-dir <dir>`, `--allow-empty`, `--strict`, `-h, --help` | 0-diff canonical `stateRoot`, `receiptsRoot`, `VALID` status, cross-client consensus, cold+warm I/O, and hardware/pruning fairness. |
| `bun run build` | `scripts/build-site-data.ts` | `--results-dir <dir>`, `--out <path>`, `-h, --help` | Validates Smithers flow definitions and builds deterministic `site/public/site-data.json` when results exist. |

## Formal Verification (`formal/`)

[`formal/StateRootParityFormal.lean`](./formal/StateRootParityFormal.lean) builds under Lean 4 `v4.32.0` with zero external dependencies, `-DwarningAsError=true`, **0 `sorry`**, and **0 custom axioms** (audited in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml)):

- **Bit-exact 32-byte digest & tamper sensitivity** (`Bytes32.beq_iff_eq`, `Bytes32.tamperByte_ne`): XORing any byte index `k : Fin 32` with any non-zero mask strictly alters the digest.
- **Equivalence relation & O(N) consensus soundness** (`windowParityEquiv_refl`, `windowParityEquiv_symm`, `windowParityEquiv_trans`, `suite_all_pairs_iff_baseline`, `suite_parity_order_invariant`): O(N²) all-pairs parity across clients holds iff every client matches the canonical `geth` baseline, regardless of client order.
- **Soundness, completeness, and tamper rejection** (`checkSuiteParity_iff`, `single_mismatch_rejected`, `non_valid_engine_status_rejected`, `single_byte_stateRoot_tamper_rejected`): Any mismatch in `stateRoot`, `receiptsRoot`, `gasUsed`, `blockNumber`, any non-`VALID` Engine API status, or any single-byte `stateRoot` tamper forces `checkSuiteParity = false`.

## Methodology & Related Repositories

- **Shared methodology & statistical library:** [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology) ([`SKILL.md`](https://github.com/evmts/benchmark-methodology/blob/main/SKILL.md), [`METHODOLOGY.md`](https://github.com/evmts/benchmark-methodology/blob/main/METHODOLOGY.md))
- **Full-client methodology & specs:** [`METHODOLOGY.md`](./METHODOLOGY.md), [`harnesses/spec.md`](./harnesses/spec.md), [`research/controversies.md`](./research/controversies.md)
- **Tevm execution & node stack:** [Guillotine](https://guillotine.tevm.sh) (`reth-guillotine`), [ZEVM](https://zevm.sh) (watchlist), [Tevm](https://tevm.sh), [Voltaire](https://voltaire.tevm.sh), and [`evmts/evm2-turbo`](https://github.com/evmts/evm2-turbo)
- **Workflow orchestration:** [Smithers](https://smithers.sh) (`smithers/`, `.smithers/`)

## License

[MIT](./LICENSE) — Copyright (c) 2026 Tevm Inc.
