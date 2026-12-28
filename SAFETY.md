# Safety Audit (`SAFETY.md`)

This document is the CI-enforced safety audit for `evmts/evm-client-benchmarks`. The repository publishes cross-client performance rankings that are only meaningful when every client executed the same blocks and produced the same `stateRoot`, `receiptsRoot`, and `gasUsed`. The audit therefore covers every place where untrusted data enters the gates, where the TypeScript compiler is told to trust an unchecked value, and where a tool exits, spawns a process, writes a file, or writes HTML.

[`scripts/check-safety-audit.py`](scripts/check-safety-audit.py) scans the production sources on every CI run and fails if this file and the code disagree.

## Summary

<!-- SAFETY_AUDIT_SUMMARY_START -->
| Metric | Audited and enforced count |
| --- | ---: |
| Production files scanned | **15** |
| Files with trust-boundary operations | **11** |
| Audited `(file, scope)` entries | **30** |
| Tracked trust-boundary operations | **162** |
| Entries backed by `[FV]` | **13** |
| Entries backed by `[FUZZ]` | **15** |
| Entries backed by `[TEST]` | **30** |
| Entries with an `[ARG]` safety argument | **30** |
<!-- SAFETY_AUDIT_SUMMARY_END -->

The linter recomputes every number in this table from the sources and rejects a mismatch.

## 1. Proof tiers

Each registry entry lists its evidence from strongest to weakest.

1. **`[FV]` formal verification.** Lean 4 `v4.35.0` proofs in [`formal/`](formal/spec.md) (0 `sorry`, 0 custom axioms, kernel audit in [`formal/Audit.lean`](formal/Audit.lean)) and source-pinned SMT-LIB2 proofs in [`verify/smt/`](verify/smt/spec.md). [`verify/smt/model_pins.json`](verify/smt/model_pins.json) hashes the exact source of every modelled function, so editing an audited function fails CI until the model is reviewed.
2. **`[FUZZ]` fuzzing.** [`scripts/fuzz.ts`](scripts/fuzz.ts) (multi-client tamper trials), [`scripts/fuzz-adversarial.ts`](scripts/fuzz-adversarial.ts) (structure-aware havoc, targeted attacks, aggregation and statistics invariants), and [`scripts/fuzz-lean-differential.ts`](scripts/fuzz-lean-differential.ts) (the TypeScript gate against the executable Lean definitions).
3. **`[TEST]` deterministic tests.** `bun test` suites in [`tests/`](tests/).
4. **`[ARG]` written argument.** Mandatory for every entry: what the operation trusts, and why that trust is justified or what bounds the damage.

## 2. Trust boundaries

```text
 results/*.json (written by per-client champion agents: UNTRUSTED)
        |
        v  JSON.parse                       scripts/verify-state-root-parity.ts
 +-------------------------------+          scripts/build-site-data.ts
 | validateClientResult          |  schema, multi-config, quantile gate, safe integers
 | validateSuiteParity           |  window gate + consensus map + fairness envelope
 +-------------------------------+
        | accepted suites only (aggregateResults re-runs the gate and throws otherwise)
        v
 aggregateResults -> site/public/site-data.json   (deterministic, finite numbers only)

 engine_gas_bench output (strings from third-party client binaries: UNTRUSTED)
        |
        v  JSON.parse                       scripts/import-cross-client.ts
 consensus cross-check -> site/public/cross-client-data.json
        |
        v  fetch + innerHTML                site/public/app.js  (every value HTML-escaped)

 clients/versions.json + CLIENT_TARGETS + README matrix   scripts/check-client-versions.ts
        |                                                 (offline parity; `gh api` only with --live)
        v
 formal/StateRootParityFormal/Manifest.lean  <-- cross-checked by verify/smt/run_smt_suite.py
```

| Boundary | Entry point | Invariant | Enforced by |
| --- | --- | --- | --- |
| Untrusted result JSON | [`src/schema.ts`](src/schema.ts) `validateClientResult`, `validateSuiteParity` | The gates are total: any JSON value yields a report, never an exception. Accepting implies identical block windows and bit-identical roots and gas across every config of every client in a track. | Lean `tsSuiteCheck_eq_checkSuiteParity`, differential oracle, havoc fuzzer |
| Unchecked compiler assertions | `as` casts and postfix `!` in `src/` | Every cast narrows a value that was just type-tested; every `!` indexes inside a bound established on the same path. | Havoc fuzzer (no `TypeError` in any trial), Lean `quantile_index_lt` |
| Published numbers | [`src/aggregate.ts`](src/aggregate.ts), [`src/stats.ts`](src/stats.ts) | Output is finite, deterministic under file and config permutation, and never mixes tracks or hardforks. | SMT ranking and ratio proofs, aggregation fuzz phase |
| Published HTML | [`site/public/app.js`](site/public/app.js) | No dataset string is parsed as markup. | [`tests/site-xss.test.ts`](tests/site-xss.test.ts) |
| Registry | [`smithers/client-benchmarks.flow.tsx`](smithers/client-benchmarks.flow.tsx), [`clients/versions.json`](clients/versions.json) | Every client requires at least 2 configs, `reth-guillotine` at least 3, `geth` is registered once. | Lean `Manifest`, SMT manifest audit |
| Process and filesystem | CLI scripts in [`scripts/`](scripts/) | Exit codes are fail-closed, writes go only to the requested output path, the only subprocess is `gh api` behind `--live`. | [`tests/cli.test.ts`](tests/cli.test.ts), [`tests/import-cross-client.test.ts`](tests/import-cross-client.test.ts) |

## 3. Findings and remediations

The audit found the defects below. Each one is fixed and has a regression test that fails on the pre-audit source.

| # | Defect | Found by | Fix | Regression |
| ---: | --- | --- | --- | --- |
| 1 | **Vacuous 0-diff parity.** The consensus map compared only shared block numbers, so a client that reported a truncated, extended, shifted, or disjoint block window passed the gate without being compared. | Lean differential oracle: 615 of 2,000 suites diverged from `checkSuiteParity` on the pre-audit source | Identical block-window gate per track in `validateSuiteParity` | [`tests/regressions.test.ts`](tests/regressions.test.ts), Lean `cmCheck_blind_to_subwindow`, `length_mismatch_rejected` |
| 2 | **Gate crash on malformed JSON.** `configs: [null]`, `configs: 7`, `parity.blocks: [null]`, or `parity.blocks: {}` threw `TypeError` inside `validateSuiteParity` instead of producing a report. So did any diagnostic that rendered a value such as `{"toString": null}` with `String()` or template interpolation. | Havoc fuzzer; Codex Astra review | Malformed entries are skipped in the suite pass (the per-file pass already reports them); diagnostics render untrusted values with the total `show()` helper | `tests/regressions.test.ts` |
| 3 | **Canonical oracle `gasUsed` ignored.** `canonicalRoots` accepted a `gasUsed` but never compared it. | Audit of `validateSuiteParity` | Compared when provided | `tests/regressions.test.ts` |
| 4 | **Lossy gas comparison.** `gasUsed` at or above 2^53 and fractional `gasUsed` were accepted, although two different integers above 2^53 parse to the same double and compare equal. | SMT counterexample [`pre_audit_unsafe_gas_comparison_is_lossy`](verify/smt/proofs/counterexamples/pre_audit_unsafe_gas_comparison_is_lossy.smt2) | `gasUsed` and `blockNumber` must be safe integers | `tests/regressions.test.ts`, SMT `safe_integer_gas_comparison_is_exact` |
| 5 | **Fairness envelope gaps.** Clients in one track could declare different hardforks, and a track with no `geth` baseline passed when another track had one. | Adversarial fuzzer (gate accepted a suite the aggregator refused) | Hardfork is part of the per-track envelope; `geth` is required per track, and client uniqueness is scoped to the track so each track can carry its own baseline | `tests/regressions.test.ts` |
| 6 | **Non-deterministic or mixed ranking.** `aggregateResults` merged different tracks or hardforks into one ranking, chose the `geth` baseline by config order inside `geth.json`, and sorted with the host-locale `localeCompare`. | Audit plus aggregation fuzz phase (config permutation) | Refuse mixed suites; baseline is the lowest default config id; `compareCodeUnits` | `tests/regressions.test.ts`, SMT `rank_comparator_strict_total_order` |
| 7 | **`null` in published numbers.** A zero or non-finite previous throughput produced `Infinity` or `NaN` in the changelog, and positive finite throughputs far apart in magnitude (`1e308 / 1e-308`) produced an infinite `vsGeth` speedup or delta. `JSON.stringify` writes all of these as `null`. | Audit of `computeChangelogDeltas`; Codex Astra review | `RangeError` on a non-positive or non-finite operand and on any non-finite ratio or delta | `tests/regressions.test.ts`, SMT `changelog_delta_sign_is_exact` |
| 8 | **Quantile overflow.** `percentile([-1e308, 1e308], 0.5)` returned `Infinity` for finite input. | Audit of `percentileFromSorted` | Convex fallback form plus clamp to the bracketing samples | `tests/regressions.test.ts`, SMT `percentile_convex_fallback_equals_lerp` |
| 9 | **Wrong regression verdict.** Equal medians were labelled `slower` when `minPracticalPercent` was 0, and zero latencies produced `NaN` ratios. | SMT counterexample [`pre_audit_verdict_labels_equal_medians_slower`](verify/smt/proofs/counterexamples/pre_audit_verdict_labels_equal_medians_slower.smt2) | Three-way verdict; positive-latency and option validation | `tests/regressions.test.ts`, SMT `verdict_direction_sound` |
| 10 | **Stored XSS in the dashboard.** `web3_clientVersion`, workload names, RPC method names, and the CPU model were interpolated into `innerHTML` unescaped. | Audit of `dom-html` operations | `esc()` on every interpolated dataset value | [`tests/site-xss.test.ts`](tests/site-xss.test.ts) |
| 11 | **Over-counted verified clients.** The importer set `clientsVerified` to the number of imported runs, including runs that carried no consensus evidence, and its mismatch checks skipped falsy reports such as `validPayloads: 0` or an empty head hash. | Audit of `scripts/import-cross-client.ts`; Codex Astra review | Count only runs whose every consensus field matches the reference; compare a field whenever both sides report it; publish `clientsTotal` | [`tests/import-cross-client.test.ts`](tests/import-cross-client.test.ts) |

## 4. Audit registry

One row per `(file, scope)` that contains at least one trust-boundary operation. The signature column is the exact sorted operation count produced by the linter. `<module>` is top-level script code.

<!-- SAFETY_AUDIT_REGISTRY_START -->
| File | Scope | Operations | Evidence | `[ARG]` Safety argument |
| --- | --- | --- | --- | --- |
| `src/schema.ts` | `validateEngineRegime` | `cast:6` | [FV] `verify/smt/proofs/quantile_gate_implies_global_bounds.smt2` `verify/smt/proofs/quantile_gate_rejects_single_inversion.smt2` `formal/StateRootParityFormal/Quantile.lean` [FUZZ] `scripts/fuzz-adversarial.ts` `scripts/fuzz.ts` [TEST] `tests/schema-parity.test.ts` | `raw` is cast to a record only after the `typeof raw === "object"` and null check returns early. The five `as number` casts sit behind `allNumeric`, which is true only when `isPositiveFinite` passed for each key, so the monotonic comparison never sees a non-number. |
| `src/schema.ts` | `validateClientResult` | `cast:9` | [FV] `formal/StateRootParityFormal/Parity.lean` `formal/StateRootParityFormal/Aggregate.lean` `verify/smt/proofs/multi_config_gate_implies_floor.smt2` `verify/smt/proofs/safe_integer_gas_comparison_is_exact.smt2` [FUZZ] `scripts/fuzz-adversarial.ts` `scripts/fuzz-lean-differential.ts` `scripts/fuzz.ts` [TEST] `tests/schema-parity.test.ts` `tests/regressions.test.ts` | Input is `unknown` and is cast to a record only after the object and null check. Every nested cast (`hardware`, config, `parity`, block array, block number) follows a `typeof`, `Array.isArray`, or `Number.isInteger` test on the same value, and each block element is null-checked before its fields are read. The function returns a report for every JSON value and never throws. |
| `src/schema.ts` | `validateSuiteParity` | `cast:6` | [FV] `formal/StateRootParityFormal/ConsensusMap.lean` `formal/StateRootParityFormal/Tamper.lean` `verify/smt/proofs/hex_case_fold_equality_iff_digest_equality.smt2` `verify/smt/proofs/root_single_byte_xor_tamper_changes_digest.smt2` [FUZZ] `scripts/fuzz-lean-differential.ts` `scripts/fuzz-adversarial.ts` `scripts/fuzz.ts` [TEST] `tests/regressions.test.ts` `tests/stats-invariants.test.ts` `tests/schema-parity.test.ts` | The `Partial<ClientBenchmarkResultFile>` cast is a typing convenience only: every field read through it is re-tested (`typeof` string, `isRecord`, `Array.isArray`) before use, and malformed configs or blocks are skipped because `validateClientResult` already reported them. The `BlockParityWitness` cast is applied after `isRecord`, and its roots are compared only when they are strings. Lean proves the window gate plus consensus map equals all-pairs parity. |
| `src/aggregate.ts` | `computeChangelogDeltas` | `throw:2` | [FV] `verify/smt/proofs/changelog_delta_sign_is_exact.smt2` [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/regressions.test.ts` `tests/stats-invariants.test.ts` | Separate client and configuration keys preserve identity when either ID contains a colon. Previous rows come from an older `site-data.json` that this run did not validate. The first `RangeError` rejects any zero, negative, or non-finite throughput before the division. The second rejects a delta that still overflowed (a positive finite ratio such as `200 / 1e-308`). The published percentage is therefore always a finite number and never serializes as `null`. |
| `src/aggregate.ts` | `aggregateResults` | `non-null:3, throw:3` | [FV] `verify/smt/proofs/rank_comparator_strict_total_order.smt2` `verify/smt/proofs/sort_callback_sign_matches_rank_order.smt2` `verify/smt/proofs/geth_speedup_ratio_is_order_preserving.smt2` `formal/StateRootParityFormal/Aggregate.lean` [FUZZ] `scripts/fuzz-adversarial.ts` `scripts/fuzz.ts` [TEST] `tests/regressions.test.ts` `tests/stats-invariants.test.ts` | The first `throw` refuses any suite `validateSuiteParity` rejects, so nothing unverified is published. `sortedFiles[0]!` is safe because an empty suite is rejected by that gate. The `geth` file and its default config are asserted non-null because the gate requires a `geth` baseline with a `default` role. The second `throw` refuses mixed tracks or hardforks. The third refuses any row whose `vsGeth` ratio is not positive and finite, which positive finite throughputs far apart in magnitude can still produce. |
| `src/stats.ts` | `assertFiniteArray` | `throw:2` | [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/stats-invariants.test.ts` `tests/regressions.test.ts` | Both throws are input validation: an empty sample or a `NaN`, `Infinity`, or hole is rejected with the offending index before any statistic is computed, so no caller receives a value derived from a non-finite sample. |
| `src/stats.ts` | `assertPositiveLatencies` | `non-null:1, throw:1` | [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/regressions.test.ts` | `values[i]!` is read inside `i < values.length` after `assertFiniteArray` proved every slot holds a finite number. The throw rejects zero and negative latencies, which would make the median ratio `NaN` or infinite. |
| `src/stats.ts` | `percentileFromSorted` | `non-null:3, throw:2` | [FV] `formal/StateRootParityFormal/Quantile.lean` `verify/smt/proofs/percentile_position_in_bounds.smt2` `verify/smt/proofs/percentile_lerp_within_bracket.smt2` `verify/smt/proofs/percentile_adjacent_brackets_monotone.smt2` `verify/smt/proofs/percentile_convex_fallback_equals_lerp.smt2` `verify/smt/proofs/percentile_clamp_identity_inside_bracket.smt2` [FUZZ] `scripts/fuzz-lean-differential.ts` `scripts/fuzz-adversarial.ts` [TEST] `tests/regressions.test.ts` `tests/stats-invariants.test.ts` | The throws reject an empty array and any `q` outside `[0, 1]`. Given those, `pos = q * (n - 1)` lies in `[0, n - 1]` (Lean `quantile_index_lt`, SMT `percentile_position_in_bounds`), so `sorted[0]!`, `sorted[lo]!`, and `sorted[hi]!` index existing elements. The caller must pass an ascending array; both in-repo callers sort a copy first. |
| `src/stats.ts` | `computeSustainedMgasPerSec` | `throw:2` | [FV] `verify/smt/proofs/mgas_formula_equivalence.smt2` `verify/smt/proofs/mgas_nonnegative_and_monotone.smt2` [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/stats-invariants.test.ts` | The throws reject negative or non-finite gas and non-positive or non-finite elapsed time, so the single division has a positive finite denominator and a non-negative numerator. SMT proves the expression equals the documented MGas/s definition. |
| `src/stats.ts` | `summarizeBlockTrace` | `non-null:5, throw:3` | [FV] `formal/StateRootParityFormal/Quantile.lean` `verify/smt/proofs/percentile_adjacent_brackets_monotone.smt2` [FUZZ] `scripts/fuzz-adversarial.ts` `scripts/fuzz.ts` [TEST] `tests/stats-invariants.test.ts` | The first throw rejects an empty trace, so `samples[i]!` and `samples[worstIdx]!` (with `worstIdx` starting at 0 and only assigned loop indices) are in range, and `sorted[0]!` and `sorted[n - 1]!` exist. The other throws reject non-positive latency and negative gas per block. The emitted quantiles satisfy the gate the validator enforces. |
| `src/stats.ts` | `detectLatencyOutliers` | `non-null:1` | [FV] `verify/smt/proofs/tukey_fences_bracket_quartiles.smt2` `verify/smt/proofs/tukey_flags_mutually_exclusive.smt2` `verify/smt/proofs/tukey_score_exceeds_fence_multiplier.smt2` [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/stats-invariants.test.ts` | `latenciesMs[i]!` is read inside `i < latenciesMs.length` after `assertFiniteArray`. Both divisions are guarded by `iqr > 0` or `madMs > 0` on the same branch, so no score is `NaN` or infinite. |
| `src/stats.ts` | `geometricMean` | `non-null:1, throw:1` | [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/stats-invariants.test.ts` | `values[i]!` is read inside the loop bound after `assertFiniteArray`. The throw rejects any value that is not strictly positive before `Math.log`, so the log sum is finite and the result is a positive finite number. |
| `src/stats.ts` | `compareLatencyRuns` | `non-null:3, throw:2` | [FV] `verify/smt/proofs/mann_whitney_u_partition.smt2` `verify/smt/proofs/mann_whitney_variance_nonnegative.smt2` `verify/smt/proofs/cliffs_delta_bounded.smt2` `verify/smt/proofs/verdict_direction_sound.smt2` `verify/smt/proofs/effect_magnitude_partition.smt2` `verify/smt/proofs/continuity_correction_and_pvalue_clamp_in_range.smt2` [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/regressions.test.ts` `tests/stats-invariants.test.ts` | The throws reject `alpha` outside `(0, 1)` and a negative `minPracticalPercent`. `combined[j + 1]!`, `combined[i]!`, and `combined[k]!` are read under `j + 1 < n` and `i <= k <= j < n`. Samples are strictly positive, so the median ratio is finite for representable magnitudes. SMT proves the variance is non-negative and the verdict never contradicts the medians. |
| `scripts/verify-state-root-parity.ts` | `parseArgs` | `exit:2` | [TEST] `tests/cli.test.ts` | Both exits use status 2 for a usage error: a missing `--results-dir` argument or an unknown option. An unrecognized flag can therefore never be silently ignored and turn a strict run into a lenient one. |
| `scripts/verify-state-root-parity.ts` | `<module>` | `argv:1, exit:5, fs-read:3, json-parse:1` | [FV] `formal/StateRootParityFormal/ConsensusMap.lean` [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/cli.test.ts` | Reads only `*.json` directly inside the requested directory, in sorted order. `JSON.parse` is inside a `try` that exits 1 naming the file, and the parsed values go to `validateSuiteParity` as `unknown`. Exit 0 is reached only on a valid report, or on an empty directory when `--allow-empty` is set and `--strict` is not. |
| `scripts/build-site-data.ts` | `<module>` | `argv:3, cast:1, exit:4, fs-read:3, fs-write:2, json-parse:1` | [FUZZ] `scripts/fuzz-adversarial.ts` [TEST] `tests/cli.test.ts` | The single cast labels parsed JSON as result files, and `aggregateResults` re-validates the whole suite and throws before any row is built, so the cast cannot admit an invalid file. The only writes are `mkdirSync` and `writeFileSync` on the requested `--out` path, after aggregation succeeded. Unknown options exit 2. |
| `scripts/check-client-versions.ts` | `<module>` | `argv:1, cast:1, exit:6, fs-read:2, json-parse:1, spawn:1` | [FV] `formal/StateRootParityFormal/Manifest.lean` `verify/smt/proofs/manifest_min_config_floor.smt2` `verify/smt/proofs/manifest_guillotine_three_config_floor.smt2` [TEST] `tests/cli.test.ts` `tests/flows-and-prompts.test.ts` | `clients/versions.json` is a committed file, cast to the registry interface and then compared field by field with `CLIENT_TARGETS` and the README. The only subprocess is `gh api repos/<ownerRepo>/releases/latest`, reached only with `--live`, with an argument array (no shell) built from committed registry values. Drift exits 3, a parity error exits 1. |
| `scripts/import-cross-client.ts` | `<module>` | `argv:3, cast:3, exit:2, fs-read:2, fs-write:2, json-parse:2, throw:2` | [TEST] `tests/import-cross-client.test.ts` `tests/site-xss.test.ts` | Input is a benchmark result containing strings from third-party client binaries; the casts only describe its expected shape. Two throws refuse the import: one when a run is marked unverified, one (in a loop over genesis hash, head hash, head state root, and valid payload count) when a run and the reference both report a field and the values differ, including falsy reports such as `validPayloads: 0`. A run with a missing or `null` consensus block, or one that omits a field the reference reports, is imported but not counted in `clientsVerified`. Output strings are escaped by the dashboard before rendering. |
| `scripts/import-chain-1000.ts` | `<module>` | `argv:1, exit:1, fs-read:2, fs-write:2, json-parse:2, throw:9` | [TEST] `tests/import-chain-1000.test.ts` | Checks reference hashes and positive height before comparing every client. Reads the specified `chain_1000_bench.mjs` output JSON (and optional `--mainnet` proof JSON), enforces strict 0-diff canonical parity (`genesisHash`, `headHash`, `headStateRoot`, and `blocksExecuted`) across all primary clients by throwing on any mismatch, and writes only to the requested `--out` path. |
| `scripts/verify-docs.ts` | `<module>` | `argv:2, exit:2, fs-read:6` | [TEST] `tests/cli.test.ts` | Read-only: checks that required `spec.md` files and relative Markdown link targets exist, and reads the controversy ledger and registry files. It writes nothing and exits 1 with the full error list on any failure. |
| `scripts/verify-docs.ts` | `collectMarkdownFiles` | `fs-read:2` | [TEST] `tests/cli.test.ts` | Walks the repository from its own root with `readdirSync` and `statSync`, skipping `node_modules`, `.git`, `.jj`, `.smithers`, and `.lake`. It follows no user-supplied path and only collects file names ending in `.md`. |
| `smithers/client-benchmarks.flow.tsx` | `renderClientChampionPrompt` | `fs-read:1, throw:2` | [FV] `formal/StateRootParityFormal/Manifest.lean` `verify/smt/proofs/manifest_min_config_floor.smt2` [TEST] `tests/flows-and-prompts.test.ts` `tests/cli.test.ts` | Reads the committed prompt template at a path fixed relative to the module. The first throw rejects any target with `minConfigs` below 2; Lean and SMT prove no registry entry triggers it. The second throw rejects a rendered prompt that still contains a `{{PLACEHOLDER}}`, so an agent is never dispatched with an unfilled instruction. |
| `site/public/app.js` | `renderHero` | `dom-html:3` | [TEST] `tests/site-xss.test.ts` | Hardware strip, KPI cards, and client legend. Every dataset value (CPU model, storage mode, counts, `web3_clientVersion`, workload and RPC names inside card text) passes through `esc()`; colors and labels in attributes come from the constant `CLIENT_META` table. |
| `site/public/app.js` | `renderChain1000` | `coerce:1, dom-html:4` | [TEST] `tests/site-xss.test.ts` | The 1,000-block leaderboard reports checkpoint counts via `textContent` and requires evidence for all four clients. Only decimal counts with the expected denominator contribute to the total. The numerator must be at most five. See `tests/dashboard-controls.test.ts`. |
| `site/public/app.js` | `renderMainnetProof` | `dom-html:2` | [TEST] `tests/site-xss.test.ts` | Live Ethereum Mainnet execution proof card and per-block telemetry table. Every block hash, client string, and status label passes through `esc()` before interpolation. |
| `site/public/app.js` | `renderWorkloads` | `dom-html:1` | [TEST] `tests/site-xss.test.ts` | Workload names and transaction counts are escaped. Bar widths are produced by `toFixed` on numbers, class names by constant ternaries, and colors by the constant `CLIENT_META` table, so no dataset string reaches an attribute. |
| `site/public/app.js` | `renderStageBreakdown` | `coerce:1, dom-html:2` | [TEST] `tests/site-xss.test.ts` | `Number(s[def.key] or 0)` coerces stage timings, so a non-numeric value becomes `NaN` and is filtered out by the `ms > 0.01` test rather than rendered. Block names are escaped; the first `innerHTML` assignment is a constant string. |
| `site/public/app.js` | `renderRpc` | `dom-html:1` | [TEST] `tests/site-xss.test.ts` | RPC method names are escaped. Throughput and latency are formatted with `Math.round`, `toFixed`, and `toLocaleString("en-US")` on numbers, and bar attributes use constants. |
| `site/public/app.js` | `renderMatrixAndParity` | `dom-html:2` | [TEST] `tests/site-xss.test.ts` `tests/import-cross-client.test.ts` | Workload names, transaction counts, block numbers, state roots, the head hash, and the verified-client counts are escaped. The pill reads BIT-IDENTICAL only when `clientsVerified` equals `clientsTotal`. |
| `site/public/app.js` | `init` | `network:2, throw:1` | [TEST] `tests/site-xss.test.ts` | The only network requests are same-origin relative `fetch("./cross-client-data.json")` and `fetch("./chain-1000-data.json")`. Load failures use `textContent` and keep the 1,000-block chapter visible with its results hidden. |
<!-- SAFETY_AUDIT_REGISTRY_END -->

## 5. Keeping the audit current

```bash
python3 scripts/check-safety-audit.py            # CI gate: exit 1 on any drift
python3 scripts/check-safety-audit.py --stats    # the numbers in the summary table
python3 scripts/check-safety-audit.py --skeleton # registry rows for scopes not yet audited
python3 scripts/check-safety-audit.py --self-test
```

When the linter reports signature drift, read the changed scope, update the operation signature and the argument in the registry row, and add or extend the evidence. When the SMT suite reports pin drift for the same function, review the model in [`verify/smt/run_smt_suite.py`](verify/smt/run_smt_suite.py) before running `--update-pins`.
