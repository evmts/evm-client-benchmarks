# AGENTS.md — `evmts/evm-client-benchmarks`

## Repository Role
Full Ethereum execution client benchmark suite (`geth`, `reth`, `reth-guillotine`, `reth-evm2`, `nethermind`, `besu`, `erigon`, `ethrex`) built on [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology).

## Hard Safety & Review Gate
- **Do NOT trigger live bare-metal full-client sync or Engine API benchmark runs** until human review approval is explicitly granted (see `spec.md`).
- All offline verification, schema checks, statistical property tests, documentation checks, and version-drift queries are safe to run locally and in CI.

## Non-Negotiable Invariants
1. **0-Diff State-Root & Receipts-Root Gate:** Never weaken `src/schema.ts` or `scripts/verify-state-root-parity.ts`. Every block must return Engine API `VALID` with identical cross-client `stateRoot`, `receiptsRoot`, and `gasUsed`.
2. **Multi-Configuration Fairness:** Every client requires `>= 2` configurations (`default` + `tuned`), and `reth-guillotine` requires `>= 3`. Always retain `geth` as the canonical reference baseline.
3. **Version Registry Parity:** Keep `clients/versions.json`, `CLIENT_TARGETS` in `smithers/client-benchmarks.flow.tsx`, and the `README.md` Client Version Matrix in 100% sync (`bun run check:versions -- --offline`).
4. **Spec-Is-Source:** Maintain `spec.md` in the root and in `clients/`, `formal/`, `harnesses/`, `prompts/`, `research/`, `results/`, and `smithers/`.
5. **Zero-Sorry Formal Proofs:** Keep `formal/StateRootParityFormal.lean` and every module under `formal/StateRootParityFormal/` building via `cd formal && lake build --wfail` with **0 `sorry`** and **0 custom `axiom`** declarations (`lake env lean Audit.lean`).
6. **Canonical Upstream URLs:** Use `https://github.com/besu-eth/besu` (not legacy `hyperledger/besu`).
7. **Zero-Drift Safety Audit:** Any change to a scope listed in `SAFETY.md` must update its registry row; `python3 scripts/check-safety-audit.py` must report 0 drift. Never delete a registry row to make the linter pass.
8. **Source-Pinned SMT Proofs:** When `python3 verify/smt/run_smt_suite.py` reports pin drift, review the changed function against its SMT model in `verify/smt/run_smt_suite.py` before running `--update-pins`. An agent can perform this review without human approval. Record why the model still matches or update it, test the changed behavior, then run `bun run verify:all` with the new pins. This permission covers SMT pins only.
9. **Lean and TypeScript Agree:** `bun run test:fuzz:lean` must report 0 divergences between `src/schema.ts` and the `parity_oracle` built from `formal/`. A divergence is a defect in one of them, never a reason to change the fuzzer.
10. **Regression First:** Every gate, statistics, or dashboard defect gets a failing test in `tests/` before the fix.

## Verification Before Pushing
```bash
bun run verify          # typecheck, tests, fuzzers, bench parity gate, docs, versions, safety audit, SMT pin check
bun run verify:smt      # Z3 proofs (needs z3)
bun run verify:formal   # Lean 4 build + kernel audit (needs elan)
bun run test:fuzz:lean  # Lean oracle vs TypeScript differential fuzz (needs the Lean build)
```
`bun run verify:all` runs all four.

## VCS Workflow
Use Jujutsu (`jj`) exclusively (never raw `git`):
```bash
jj describe -m "feat: ..."
jj bookmark set main -r @
jj git push --bookmark main
```
