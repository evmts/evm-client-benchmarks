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
5. **Zero-Sorry Formal Proofs:** Keep `formal/StateRootParityFormal.lean` building via `cd formal && lake build --wfail` with **0 `sorry`** and **0 custom `axiom`** declarations.
6. **Canonical Upstream URLs:** Use `https://github.com/besu-eth/besu` (not legacy `hyperledger/besu`).

## Verification Before Pushing
```bash
bun run verify
bun run verify:formal
```

## VCS Workflow
Use Jujutsu (`jj`) exclusively (never raw `git`):
```bash
jj describe -m "feat: ..."
jj bookmark set main -r @
jj git push --bookmark main
```
