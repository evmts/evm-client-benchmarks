# `evm-client-benchmarks`

Full Ethereum execution client benchmark suite (`geth`, `reth`, `reth-guillotine`, `reth-evm2`, `nethermind`, `besu`, `erigon`, `ethrex`, `zevm`) built on [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology) and orchestrated with [Smithers](https://smithers.sh) durable workflows.

> **Review Gate Status:** Ready for human review. Do **not** launch live bare-metal client sync or Engine API replay benchmarks until reviewed and approved. All offline schema, parity, statistical, prompt, version-matrix, fuzz, safety-audit, SMT, formal, and documentation gates run deterministically via `bun run verify:all`.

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
| `zevm` | ZEVM | [evmts/zevm](https://github.com/evmts/zevm) | `v0.2.0` (2026-12-07) | Zig | FlatDB + PathTrie + Native LSM + Guillotine EVM | 2 |

**Upstream Harness & Hardware References:**
- [ethpandaops/benchmarkoor](https://github.com/ethpandaops/benchmarkoor) (`v0.1.0`, 2026-02-17)
- [NethermindEth/gas-benchmarks](https://github.com/NethermindEth/gas-benchmarks) (`amsterdam-repricings-v5.2.0`, 2026-05-22)
- [EIP-7870 Hardware and Bandwidth Recommendations](https://eips.ethereum.org/EIPS/eip-7870) (Living informational spec)

**Interactive Visual Benchmark Dashboard:**
- [`site/public/index.html`](./site/public/index.html) (`site/spec.md`): Guillotine-grade dark-editorial dashboard displaying **1,000-block sustained real-workload execution** (wall-clock time, 100-block throughput progression SVG curve, p99 latency, peak RSS, final disk, 0-diff checkpoints, plus live 436.5M-account Ethereum Mainnet verification via `scripts/import-chain-1000.ts`), live on-disk Engine API (`engine_newPayloadV3` & `NP+FCU`), per-stage nanosecond telemetry flame bars, flood-style concurrent JSON-RPC throughput, and 0-diff canonical `stateRoot` parity witnesses (powered by `scripts/import-cross-client.ts`).

### Withdrawn 1,000-Block Real-Workload Results (`14.89 GGas`, `384,400 txs`, On-Disk, `--network host`, Kernel `VmHWM`, 0-Diff `5/5` Checkpoints)

> **These timings are withdrawn.** They come from a host whose comparisons were [withdrawn from benchmarks.tevm.sh](https://benchmarks.tevm.sh/) after a review of the measurement machines, and they have not been reproduced on an independently verified machine. Do not cite them.

All containerized clients run on Linux `--network host` (`host-loopback`) alongside native ZEVM to eliminate rootless published-port proxy distortion; memory reports kernel `VmHWM` peak resident high-water mark from `/proc/<pid>/status`:

| Client | Engine API Wall (Continuous) | Avg ms/blk | p50 / p99 ms | Engine API MGas/s | Peak `VmHWM` | Final Disk |
|---|---:|---:|---:|---:|---:|---:|
| **Reth v2.11.0** | **11.48 s** (12.00 s) | 11.48 ms | 9.70 / 32.09 ms | 1,296.7 MGas/s | 1,361.9 MiB | 134.9 MiB |
| **Nethermind v2.3.0 (HalfPath)** | **13.34 s** (13.87 s) | 13.34 ms | 10.51 / 40.56 ms | 1,116.2 MGas/s | 3,016.8 MiB | 265.2 MiB |
| **Geth v1.17.12** | **19.96 s** (20.50 s) | 19.96 ms | 18.51 / 57.30 ms | 746.1 MGas/s | 751.5 MiB | 899.9 MiB |
| **ZEVM `flat_lsm` (commit `77116d32`, binary `a95ed4f8…`)** | **25.13 s** (25.14 s) | 25.13 ms | 20.09 / 57.33 ms | 592.6 MGas/s | 666.3 MiB | 447.5 MiB |

Measured `2026-12-07T23:53Z` on `nyc-01` (load average about 5). ZEVM is the slowest of the four clients on this workload and has the lowest peak memory. The earlier table for ZEVM binary `7f8b4639…` (`29.25 s`) was taken on a busier host and is superseded.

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
├── SAFETY.md                              # CI-enforced trust-boundary audit (registry + findings)
├── formal/
│   ├── spec.md                            # Lean 4 theorem catalog
│   ├── lean-toolchain                     # Pinned Lean 4 toolchain (v4.35.0)
│   ├── lakefile.toml                      # Zero-dependency Lake build (-DwarningAsError=true)
│   ├── StateRootParityFormal.lean         # Root module
│   ├── StateRootParityFormal/             # Bytes32, Parity, Tamper, ConsensusMap, Quantile, Aggregate, Manifest, NonVacuity
│   ├── Main.lean                          # parity_oracle: executable of the verified definitions
│   └── Audit.lean                         # Kernel audit (0 sorry, 0 custom axioms)
├── verify/smt/
│   ├── spec.md                            # SMT suite specification
│   ├── run_smt_suite.py                   # Theorems, pin check, manifest audit, Z3 runner, self-test
│   ├── model_pins.json                    # Source hashes of every modelled declaration
│   └── proofs/                            # Generated .smt2 proofs, vacuity checks, counterexamples
├── bench/
│   └── run.ts                             # Offline warm/cold interleaved benchmarks with a 0-tolerance parity gate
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
│   ├── import-cross-client.ts             # CLI: engine_gas_bench result -> dashboard dataset (consensus cross-check)
│   ├── fuzz.ts                            # CLI: 1,200-trial offline multi-client trace & single-byte tamper fuzzer
│   ├── fuzz-adversarial.ts                # CLI: structure-aware havoc, attack, aggregation & statistics fuzzer
│   ├── fuzz-lean-differential.ts          # CLI: Lean parity_oracle vs TypeScript differential fuzzer
│   ├── check-safety-audit.py              # CLI: SAFETY.md zero-drift linter
│   └── check-quality-claims.py            # CLI: Lean hygiene + README quality-count drift check
├── .agents/uphill/                        # Uphill metrics (uphill.yaml, rules.md, baseline, metric scripts)
└── tests/
    ├── schema-parity.test.ts              # Valid + adversarial tests covering every documented fairness dispute
    ├── stats-invariants.test.ts           # Property-based quantile, MGas/s, 1-nibble tamper & aggregation proofs
    ├── regressions.test.ts                # One failing-before test per audit finding in the gates and statistics
    ├── dashboard-controls.test.ts         # Selection state while benchmark data loads
    ├── site-xss.test.ts                   # Dashboard HTML-escaping tests against a poisoned dataset
    ├── import-cross-client.test.ts        # Importer consensus accounting tests
    ├── flows-and-prompts.test.ts          # Flow exports, prompt interpolation & versions.json sync tests
    └── cli.test.ts                        # End-to-end subprocess tests for all CLI scripts
```

## Offline Verification & CLI Reference

Requires [Bun](https://bun.sh/) `>= 1.3` and Python 3. The SMT proofs also need `z3`; the Lean proofs and the differential oracle need Lean 4 `v4.35.0` via `elan`.

```bash
bun install
bun run verify          # typecheck, tests, fuzzers, bench parity gate, docs, versions, safety audit, SMT pin check
bun run verify:smt      # Z3 proofs
bun run verify:formal   # Lean 4 build + kernel audit
bun run test:fuzz:lean  # Lean oracle vs TypeScript
```

Individual commands and exact CLI flags (every script supports `--help`):

| Command | Script | Key Flags | What It Verifies |
|---|---|---|---|
| `bun run typecheck` | `tsc --noEmit` | — | Strict TypeScript checks across `src/`, `scripts/`, `smithers/`, and `tests/`. |
| `bun test` | `bun test` | — | Unit, adversarial parity, property-based invariant, flow/prompt, and CLI integration suites. |
| `bun run test:fuzz` | `scripts/fuzz.ts`, `scripts/fuzz-adversarial.ts` | `--trials <n>`, `--seed <u32>`, `-h, --help` | 1,200-trial multi-client tamper fuzzer, then the havoc / attack / aggregation / statistics fuzzer (offline). |
| `bun run test:fuzz:lean` | `scripts/fuzz-lean-differential.ts` | `--trials <n>`, `--seed <u32>`, `--oracle <path>`, `-h, --help` | Runs suites, quantiles, and multi-config queries through the Lean `parity_oracle` and requires identical TypeScript verdicts. |
| `bun run bench` | `bench/run.ts` | `--smoke`, `--iterations <n>`, `--cold-rounds <n>`, `--json`, `-h, --help` | Warm (in-process) and cold (fresh-process) interleaved benchmarks; every timed result must match the reference fingerprint. |
| `bun run verify:formal` | `cd formal && lake build --wfail && lake env lean Audit.lean` | — | Builds every Lean module and `parity_oracle`, then audits the kernel environment for `sorry` and non-standard axioms. |
| `bun run verify:smt` | `verify/smt/run_smt_suite.py` | `--check`, `--self-test`, `--emit`, `--update-pins`, `--list`, `--only <re>` | Source pins, proof-file drift, manifest audit, and every SMT-LIB2 proof with Z3. |
| `bun run verify:safety` | `scripts/check-safety-audit.py` | `--stats`, `--dump-json`, `--skeleton`, `--self-test` | `SAFETY.md` registry matches the scanned sources exactly. |
| `bun run verify:claims` | `scripts/check-quality-claims.py` | `--stats`, `--json` | Lean hygiene and every static count in the quality table below. |
| `bun run verify:docs` | `scripts/verify-docs.ts` | `-h, --help` | All local Markdown links, folder `spec.md` coverage, controversy/countermeasure pairing, prompt placeholders, and zero stale URLs. |
| `bun run check:versions -- --offline` | `scripts/check-client-versions.ts` | `--offline`, `--live`, `--json`, `-h, --help` | 100% parity between `clients/versions.json`, `CLIENT_TARGETS`, and `README.md` (use `--live` to check GitHub Releases for newer client versions). |
| `bun run verify:state-root-parity -- --allow-empty` | `scripts/verify-state-root-parity.ts` | `--results-dir <dir>`, `--allow-empty`, `--strict`, `-h, --help` | 0-diff canonical `stateRoot`, `receiptsRoot`, `VALID` status, cross-client consensus, cold+warm I/O, and hardware/pruning fairness. |
| `bun run build` | `scripts/build-site-data.ts` | `--results-dir <dir>`, `--out <path>`, `-h, --help` | Validates Smithers flow definitions and builds deterministic `site/public/site-data.json` when results exist. |

## Verification, Testing, Safety Audit & Benchmarks

Every count in this table is measured from the repository by [`scripts/check-quality-claims.py`](./scripts/check-quality-claims.py); CI fails if a row goes stale.

<!-- QUALITY_CLAIMS_START -->
| Artifact | Count | Where |
|---|---:|---|
| Lean modules | 8 | [`formal/StateRootParityFormal/`](./formal/spec.md) |
| Lean theorems | 124 | 0 `sorry`, 0 custom axioms ([`formal/Audit.lean`](./formal/Audit.lean)) |
| SMT-LIB2 theorems | 32 | [`verify/smt/proofs/`](./verify/smt/spec.md) |
| SMT vacuity checks | 29 | `verify/smt/proofs/vacuity/` |
| SMT regression counterexamples | 2 | `verify/smt/proofs/counterexamples/` |
| SMT source pins | 18 | [`verify/smt/model_pins.json`](./verify/smt/model_pins.json) |
| Safety audit entries | 31 | [`SAFETY.md`](./SAFETY.md) |
| Audit findings fixed | 11 | [`SAFETY.md` §3](./SAFETY.md) |
| Tamper fuzz trials | 1,200 | [`scripts/fuzz.ts`](./scripts/fuzz.ts) default |
| Adversarial fuzz trials | 12,000 | [`scripts/fuzz-adversarial.ts`](./scripts/fuzz-adversarial.ts) default (4 phases x 3,000) |
| Lean differential vectors | 6,000 | [`scripts/fuzz-lean-differential.ts`](./scripts/fuzz-lean-differential.ts) default (3 kinds x 2,000) |
| Test files | 16 | [`tests/`](./tests/) |
<!-- QUALITY_CLAIMS_END -->

### Measured results

Measured on 2026-12-06 in a 4-vCPU Cloudflare container (Bun 1.4.4, Lean 4.35.0, Z3 4.8.12, Python 3.11) with the commands shown. Counts are deterministic for the default seeds; benchmark timings are one sample run and vary by machine.

| Gate | Command | Result |
|---|---|---|
| Unit, regression, CLI, and dashboard tests | `bun test` | 67 pass, 0 fail, 8 files |
| Lean 4 proofs | `bun run verify:formal` | 23 build jobs, 0 warnings; kernel audit: 0 `sorry`, 0 custom axioms, only `propext`, `Classical.choice`, `Quot.sound` |
| SMT proofs | `bun run verify:smt` | 63 of 63 queries answered as expected (32 `unsat` theorems, 29 `sat` vacuity checks, 2 `sat` counterexamples); 18 pins, 0 drift |
| SMT fail-closed check | `run_smt_suite.py --self-test` plus 5 manual mutations | mutated pin, edited pinned source, deleted pin file, edited proof file, and weakened manifest each exit 1 |
| Safety audit | `bun run verify:safety` | 30 scopes, 156 trust-boundary operations, 0 drift; one added cast exits 1 |
| Tamper fuzz | `bun scripts/fuzz.ts` | 1,200 trials, 4,000 assertions |
| Adversarial fuzz | `bun scripts/fuzz-adversarial.ts` | 12,000 trials, 197,561 assertions |
| Lean differential fuzz | `bun run test:fuzz:lean` | 6,000 vectors, 0 divergences (the pre-audit `src/schema.ts` diverged on 615 of 2,000 suites) |
| Deep fuzz, seeds `7` and `20261206` | `--trials 20000` on each fuzzer | tamper: 20,000 trials, 66,668 assertions; adversarial: 80,000 trials per seed, 1,320,451 and 1,317,876 assertions; differential: 60,000 vectors per seed, 0 divergences |
| Benchmark parity gate | `bun bench/run.ts` | 7 reference results verified, 525 result fingerprints (warm + cold), 0 mismatches |
| Uphill | `bunx uphill --require-baseline` | safety 95, verification 95, documentation 100, footprint 73; no change from baseline |

Offline benchmark medians from the same run (warm: 60 interleaved in-process iterations after 10 warmup rounds; cold: first call in 5 fresh processes):

| Benchmark | Warm median | Warm p95 | Warm p99 | Warm IQR | Cold median |
|---|---:|---:|---:|---:|---:|
| `validateSuiteParity` accept (9 clients, 19 configs, 100 blocks) | 799.62 us | 1,081.65 us | 1,451.71 us | 221.96 us | 4,000.55 us |
| `validateSuiteParity` reject (1 flipped `stateRoot` nibble) | 752.94 us | 1,095.69 us | 1,341.61 us | 243.28 us | 3,869.99 us |
| `aggregateResults` (9 clients, 19 rows) | 800.79 us | 1,124.68 us | 1,737.93 us | 209.52 us | 4,735.77 us |
| `summarizeBlockTrace` (1,000 blocks) | 237.39 us | 279.78 us | 331.18 us | 38.27 us | 1,076.88 us |
| `detectLatencyOutliers` (1,000 samples) | 217.04 us | 246.17 us | 265.25 us | 41.30 us | 1,027.45 us |
| `compareLatencyRuns` (500 vs 500) | 1,121.62 us | 1,450.17 us | 1,632.05 us | 234.62 us | 3,545.17 us |
| `percentile` p99 (10,000 samples) | 2,157.80 us | 2,646.71 us | 2,801.97 us | 330.54 us | 2,866.05 us |

These are benchmarks of the offline verification pipeline only. No execution client was started and no Engine API replay was run; the review gate above still applies.

### Formal verification ([`formal/`](./formal/spec.md))

The Lean library builds under Lean 4 `v4.35.0` with zero external dependencies and `-DwarningAsError=true`:

- **Parity specification** (`Bytes32`, `Parity`): bit-exact digests, the 0-diff equivalence relation, O(N) baseline consensus, and a sound and complete executable verifier (`checkSuiteParity_iff`).
- **Tamper rejection** (`Tamper`): any single-byte `stateRoot` or `receiptsRoot` flip, gas delta, block renumbering, non-`VALID` status, truncated window, or empty window forces rejection.
- **Implementation equals specification** (`ConsensusMap`): `tsSuiteCheck_eq_checkSuiteParity` proves that the gate implemented in `src/schema.ts` (local validity, identical block windows, first-writer-wins consensus map) returns the verdict of the all-pairs specification for every suite. `cmCheck_blind_to_subwindow` proves the window gate is necessary.
- **Statistics and ranking** (`Quantile`, `Aggregate`): exact quantiles are monotone and satisfy `min <= p50 <= p95 <= p99 <= max`; the ranking comparator is a strict total order.
- **Manifest** (`Manifest`): every registered client requires at least 2 configurations and `reth-guillotine` at least 3.

### SMT proofs ([`verify/smt/`](./verify/smt/spec.md))

Z3 proves the real-arithmetic, bit-vector, and IEEE-754 properties of the statistics, the quantile gate, tamper detection, gas comparison, aggregation, and the manifest. `model_pins.json` hashes the exact source of every modelled declaration: editing `percentileFromSorted`, `validateSuiteParity`, `CLIENT_TARGETS`, or any other pinned source fails CI until the model is reviewed and re-pinned.

### Safety audit ([`SAFETY.md`](./SAFETY.md))

Every production scope that reads a file, parses JSON, casts or asserts past the type checker, exits, spawns a process, or writes HTML has a registry row with its exact operation signature, its evidence, and a written safety argument. [`scripts/check-safety-audit.py`](./scripts/check-safety-audit.py) fails on one added cast, one stale row, one missing artifact, or one wrong summary number.

## Methodology & Related Repositories

- **Shared methodology & statistical library:** [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology) ([`SKILL.md`](https://github.com/evmts/benchmark-methodology/blob/main/SKILL.md), [`METHODOLOGY.md`](https://github.com/evmts/benchmark-methodology/blob/main/METHODOLOGY.md))
- **Full-client methodology & specs:** [`METHODOLOGY.md`](./METHODOLOGY.md), [`harnesses/spec.md`](./harnesses/spec.md), [`research/controversies.md`](./research/controversies.md)
- **Tevm execution & node stack:** [Guillotine](https://guillotine.tevm.sh) (`reth-guillotine`), [ZEVM](https://zevm.sh) (`zevm`, active full client), [Tevm](https://tevm.sh), [Voltaire](https://voltaire.tevm.sh), and [`evmts/evm2-turbo`](https://github.com/evmts/evm2-turbo)
- **Workflow orchestration:** [Smithers](https://smithers.sh) (`smithers/`, `.smithers/`)

## License

[MIT](./LICENSE) — Copyright (c) 2026 Tevm Inc.

## Tested behavior

The [disclosure tests](tests/disclosure.test.ts) compare client results with a canonical reference. Agreement between clients still fails the comparison if the reference disagrees. The [parity tests](tests/schema-parity.test.ts) also reject a `SYNCING` Engine result. These tests use offline fixtures.

Replay comparisons require every configuration to select the same nonempty sequence of blocks. Matching counts and endpoints can hide different blocks in the middle. If the sequences differ, the parity report still flags conflicting gas usage at shared block heights.

The [CLI tests](tests/cli.test.ts) check each entry in the [controversy ledger](research/controversies.md). Run `bun run verify:docs` to find entries with a missing or blank countermeasure. Adding a second countermeasure to another entry still leaves the first one incomplete.

Run from the repository root.

```sh
bun test tests/dashboard-controls.test.ts tests/disclosure.test.ts tests/schema-parity.test.ts tests/cli.test.ts
```

If you change a linked test, update this guide in the same change. [How Smithers checks changes](https://github.com/smithersai/action/blob/201f5da6e2334d60b13ad220f33c391a5403cbab/docs/impact.md)
