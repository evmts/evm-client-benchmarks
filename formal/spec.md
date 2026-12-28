# `formal/` — Lean 4 Formal Verification of the Offline Gates

## Purpose

Machine-checked Lean 4 specification and proofs (Lean 4 `v4.35.0`, zero external dependencies, `-DwarningAsError=true`) for the offline gates in [`../src/schema.ts`](../src/schema.ts), [`../src/stats.ts`](../src/stats.ts), [`../src/aggregate.ts`](../src/aggregate.ts), and [`../smithers/client-benchmarks.flow.tsx`](../smithers/client-benchmarks.flow.tsx).

## Layout

| File | Subject | Production code it models |
| --- | --- | --- |
| [`StateRootParityFormal.lean`](./StateRootParityFormal.lean) | Root module: imports every module below | — |
| [`StateRootParityFormal/Bytes32.lean`](./StateRootParityFormal/Bytes32.lean) | Bit-exact 32-byte digests, Engine status, single-byte XOR tamper | `BYTES32_HEX_RE`, root comparison |
| [`StateRootParityFormal/Parity.lean`](./StateRootParityFormal/Parity.lean) | Window parity equivalence relation, O(N) baseline consensus, sound and complete verifier `checkSuiteParity` | `validateClientResult`, `validateSuiteParity` |
| [`StateRootParityFormal/Tamper.lean`](./StateRootParityFormal/Tamper.lean) | Rejection of state-root, receipts-root, gas, block-number, status, and window-shape tampering | fuzz mutations in `scripts/fuzz*.ts` |
| [`StateRootParityFormal/ConsensusMap.lean`](./StateRootParityFormal/ConsensusMap.lean) | The first-writer-wins `Map` fold plus the block-window gate equals `checkSuiteParity` | consensus loop of `validateSuiteParity` |
| [`StateRootParityFormal/Quantile.lean`](./StateRootParityFormal/Quantile.lean) | Exact linear-interpolation quantiles: bounds, monotonicity, `min <= p50 <= p95 <= p99 <= max` | `percentileFromSorted`, `validateEngineRegime` |
| [`StateRootParityFormal/Aggregate.lean`](./StateRootParityFormal/Aggregate.lean) | Multi-config gate; ranking comparator is a strict total order | `validateClientResult`, `aggregateResults` |
| [`StateRootParityFormal/Manifest.lean`](./StateRootParityFormal/Manifest.lean) | Client registry: every client `>= 2` configs, `reth-guillotine` `>= 3`, `geth` registered | `CLIENT_TARGETS`, `clients/versions.json` |
| [`StateRootParityFormal/NonVacuity.lean`](./StateRootParityFormal/NonVacuity.lean) | Concrete witnesses for the rejection theorems and both verdicts of each top-level check | all of the above |
| [`Main.lean`](./Main.lean) | `parity_oracle` executable of the verified definitions | driven by `scripts/fuzz-lean-differential.ts` |
| [`Audit.lean`](./Audit.lean) | Kernel audit: 0 `sorry`, 0 custom axioms, standard axioms only | CI |
| [`OracleTest.lean`](./OracleTest.lean) | Regression tests for the oracle's record protocol and exit codes | `Main.lean` |

## Key Theorems

1. **`Bytes32.beq_iff_eq`, `Bytes32.tamperByte_ne`**: bit-exact digest equality; XORing any byte index `k : Fin 32` with any non-zero mask changes the root.
2. **`windowParityEquiv_refl`, `windowParityEquiv_symm`, `windowParityEquiv_trans`**: 0-diff parity on `(blockNumber, stateRoot, receiptsRoot, gasUsed)` is an equivalence relation.
3. **`suite_all_pairs_iff_baseline`, `suite_parity_order_invariant`**: all-pairs parity holds iff every client matches the canonical baseline, independent of client order.
4. **`checkSuiteParity_iff`**: the executable verifier is sound and complete.
5. **`single_mismatch_rejected`, `non_valid_engine_status_rejected`, `single_byte_stateRoot_tamper_rejected`, `single_byte_receiptsRoot_tamper_rejected`, `gasUsed_delta_rejected`, `blockNumber_shift_rejected`, `status_tamper_rejected`**: every single-field tamper forces rejection.
6. **`length_mismatch_rejected`, `truncated_window_rejected`, `empty_trace_rejected`**: clients that replay different, shorter, or empty block windows are rejected.
7. **`cmCheck_iff`, `cmCheck_order_invariant`**: the consensus-map fold accepts iff witnesses agree per block number, independent of file, config, and block order.
8. **`tsSuiteCheck_eq_checkSuiteParity`**: the audited TypeScript gate (local validity, identical block windows, consensus map) returns exactly the verdict of the all-pairs specification, for every suite.
9. **`cmCheck_blind_to_subwindow`**: the consensus map alone accepts any sub-window of a valid trace, so the window gate is necessary. This is the defect the differential oracle found in the pre-audit source.
10. **`quantileScaled_mono`, `sorted_quantile_chain`, `sorted_iqr_nonneg`**: quantiles are monotone in `q`; every sorted sample satisfies `min <= p50 <= p95 <= p99 <= max` and `q1 <= q3`.
11. **`checkMultiConfig_iff`, `checkMultiConfig_append`, `checkMultiConfig_perm`, `multiConfig_at_least_two`, `rankBefore_trans`, `rankBefore_total`**: the multi-config gate and the ranking order.
12. **`minConfigs_ge_two`, `rethGuillotine_minConfigs`, `registry_gate`, `guillotine_gate`**: the shipped registry meets the multi-configuration fairness invariant.
13. `checkMultiConfig_relax`, `checkMultiConfig_merge` and `checkMultiConfig_threshold` cover changes to the minimum row count and combining separate role lists.
14. `rank_tie_iff`, `rank_equal_rate`, `rank_improve` and `rank_shift` cover tied keys, throughput improvements and common offsets.

## Differential Oracle

`lake build` also builds `.lake/build/bin/parity_oracle` from [`Main.lean`](./Main.lean). It evaluates the same definitions the theorems are about (`checkSuiteParity`, `tsSuiteCheck`, `quantileScaled`, `checkSortedLE`, `checkMultiConfig`) on a vector file. [`../scripts/fuzz-lean-differential.ts`](../scripts/fuzz-lean-differential.ts) generates the vectors and requires the TypeScript implementation to agree on every one.

The oracle exits 2 on malformed or out-of-place records, including a suite left open at end of file and a quantile query with a zero denominator, `num > den`, or no samples. After `lake build`, run its regression tests from `formal/` with `lake env lean --run OracleTest.lean`.

## Invariants

- **0 `sorry`**, **0 `admit`**, **0 `native_decide`**, and **0 custom `axiom` declarations**. [`Audit.lean`](./Audit.lean) checks this in the kernel environment and also checks that every theorem depends only on `propext`, `Classical.choice`, and `Quot.sound`. [`../scripts/check-quality-claims.py`](../scripts/check-quality-claims.py) checks it lexically before the build.
- `ClientId.slug` and `ClientId.minConfigs` in `Manifest.lean` must equal `CLIENT_TARGETS` and `clients/versions.json`; [`../verify/smt/run_smt_suite.py`](../verify/smt/run_smt_suite.py) fails on any difference.
- Build reproducibly via `cd formal && lake build --wfail && lake env lean Audit.lean` (`bun run verify:formal`).
