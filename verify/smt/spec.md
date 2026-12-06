# `verify/smt/` — Source-Pinned SMT-LIB2 Proofs

## Purpose

Solver-checked proofs of the arithmetic, comparison, and encoding logic in [`../../src/stats.ts`](../../src/stats.ts), [`../../src/schema.ts`](../../src/schema.ts), [`../../src/aggregate.ts`](../../src/aggregate.ts), [`../../scripts/fuzz.ts`](../../scripts/fuzz.ts), and the client registry. Lean ([`../../formal/spec.md`](../../formal/spec.md)) covers the structural properties of the parity gate; this suite covers real arithmetic, bit-vectors, and IEEE-754 doubles.

## Layout

| Path | Content |
| --- | --- |
| [`run_smt_suite.py`](./run_smt_suite.py) | Theorem definitions, proof generator, pin check, manifest audit, Z3 runner, self-test |
| [`model_pins.json`](./model_pins.json) | SHA-256 prefix of the exact source text of every modelled declaration |
| `proofs/*.smt2` | One theorem per file: hypotheses plus the negated claim. Expected answer `unsat` |
| `proofs/vacuity/*.smt2` | Hypotheses only. Expected answer `sat` (the hypotheses are consistent) |
| `proofs/counterexamples/*.smt2` | Pre-audit formulas of defects this suite found. Expected answer `sat` |

## What Is Proved

| Area | Theorems |
| --- | --- |
| Latency quantiles (`percentileFromSorted`) | interpolation stays inside its bracket, is monotone within and across brackets, index position is in bounds, overflow fallback equals the primary form, clamp is the identity on in-range values |
| Throughput (`computeSustainedMgasPerSec`) | implemented expression equals the documented MGas/s definition; non-negative and monotone |
| Outliers (`detectLatencyOutliers`) | fences bracket the quartiles, flags are mutually exclusive, scores exceed 1.5 |
| Regression test (`compareLatencyRuns`) | `U1 + U2 = n1 * n2`, variance is non-negative, p-value and Cliff's delta are in range, effect classes partition `[0, 1]`, the verdict never contradicts the medians |
| Quantile gate (`validateEngineRegime`) | four adjacent comparisons imply all global bounds; any single inversion is rejected |
| Tamper detection | a single-byte XOR changes a 256-bit root; the fuzz mask is always in `[1, 255]`; case-insensitive hex comparison is exact digest equality |
| Gas comparison (`isSafeNonNegativeInteger`) | distinct integers below 2^53 are distinct doubles |
| Multi-config gate (`validateClientResult`) | an accepted client ran at least `max(2, minConfigs)` configs |
| Aggregation (`aggregateResults`, `computeChangelogDeltas`) | ranking is a strict total order, the sort callback sign matches it, `geth` ratio is 1 and order-preserving, changelog sign is exact |
| Manifest (`CLIENT_TARGETS`, `clients/versions.json`, Lean `Manifest`) | every client requires `>= 2` configs, `reth-guillotine` alone requires `>= 3`, `geth` is registered once |

Real-number theorems hold over exact reals. IEEE-754 rounding of the same formulas is covered by [`../../scripts/fuzz-lean-differential.ts`](../../scripts/fuzz-lean-differential.ts) and [`../../scripts/fuzz-adversarial.ts`](../../scripts/fuzz-adversarial.ts).

## Fail-Closed Rules

1. A missing `model_pins.json`, a missing pin, a stale pin, or a changed source is an error. Only `--update-pins` writes pins.
2. A committed `.smt2` file that differs from the generated text, a missing file, or an orphan file is an error. Only `--emit` writes proofs.
3. Only the exact expected solver answer passes. `unknown`, a timeout, a solver error, or the opposite answer fails.
4. The TypeScript, JSON, and Lean registries must agree. `clients/versions.json` is pinned by its identity fields (`id`, `name`, `repo`, `ownerRepo`, `minConfigs`, `referenceBaselineId`), so a routine `latestRelease` bump does not invalidate pins.
5. `--self-test` exercises each rule above with a deliberately broken input and fails if any is accepted.

## Commands

```bash
python3 verify/smt/run_smt_suite.py              # pins + drift + manifest audit + solve (needs z3)
python3 verify/smt/run_smt_suite.py --check      # pins + drift + manifest audit, no solver
python3 verify/smt/run_smt_suite.py --self-test  # prove the suite fails closed
python3 verify/smt/run_smt_suite.py --emit       # rewrite proofs/ after editing a theorem
python3 verify/smt/run_smt_suite.py --update-pins  # after reviewing a changed source against its model
```
