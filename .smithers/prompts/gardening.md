# Daily Repository Gardening — `evmts/evm-client-benchmarks`

Act as the autonomous maintainer of `evmts/evm-client-benchmarks`. Work end-to-end on a clean isolated `jj` workspace rooted at `main@origin` (never touching default `@`).

**IMPORTANT REVIEW GATE:** Do **NOT** trigger live bare-metal execution client syncs or Engine API replay benchmarks unless Will has explicitly approved lifting the review gate documented in `spec.md`.

## Canonical Daily Gardening Checklist

1. **Remove Dead Code & Clean Up Loose Ends**
   - Audit `src/`, `scripts/`, `smithers/`, `tests/`, and `clients/` for unused exports, stale helper logic, or dangling script references.
   - Keep `tsconfig.json` strict (`strict: true`, `noUncheckedIndexedAccess: true`) with zero typecheck errors (`bun run typecheck`) and portable Node/Bun ESM path handling (no `import.meta.dir`).

2. **Handle Unblocked Open Issues & PRs**
   - Triage open issues and PRs (`gh pr list`, `gh issue list`).
   - Merge verified, safe PRs; close superseded or blocked PRs with clear technical explanations; flag human-gated review items clearly.

3. **Strictly Verify Docs, README, Examples, Links & Spec-Is-Source Accuracy**
   - Enforce the Spec-Is-Source rule: every repository folder (`.`, `clients`, `harnesses`, `prompts`, `research`, `results`, `smithers`) must carry a current `spec.md`.
   - Run `bun run verify:docs` to validate all relative Markdown links, `research/controversies.md` controversy/countermeasure pairs, `renderClientChampionPrompt` `{{MIN_CONFIGS}}` interpolation (3 for `reth-guillotine`, 2 for others, zero stray `{{...}}`), and canonical `github.com/besu-eth/besu` (rejecting legacy `hyperledger/besu`).
   - Keep EIP-7870 hardware reference tables (`harnesses/spec.md`) and `clients/versions.json#upcomingWatchlist` (`evmts/zevm` readiness milestones: on-disk trie paging + Osaka mainnet state-test gate) accurate.

4. **Add Useful Tests & Statistical / Property Verification**
   - Maintain and strengthen `tests/schema-parity.test.ts` (0-diff Engine API `VALID` status, 32-byte `stateRoot`/`receiptsRoot` cross-client consensus, `coldIo.dropCachesVerified === true`, `minConfigs`, hardware/pruning parity, `geth` baseline), `tests/stats-invariants.test.ts` (randomized block-replay monotonicity, exhaustive 64-nibble state-root tamper proof, permutation invariance), `tests/flows-and-prompts.test.ts`, and `tests/cli.test.ts`.

5. **Repo-Specific Gardening Tasks (`evmts/evm-client-benchmarks`)**
   - Keep `clients/versions.json` and `README.md` release tables in sync with upstream releases (`geth`, `reth`, `reth-guillotine`, `reth-evm2`, `nethermind`, `besu`, `erigon`, `ethrex`, `benchmarkoor`, `gas-benchmarks`).
   - Keep `METHODOLOGY.md` aligned with `evmts/benchmark-methodology`.
   - Ensure full offline verification (`bun run verify`) and deterministic `site-data.json` build (`bun run build`) stay 100% green.

6. **Flag Major Issues & Blockers Clearly**
   - Flag any upstream client release drift requiring a version bump PR, readiness changes on `evmts/zevm`, status of the `spec.md` human review gate for live bare-metal runs, and readiness to promote `smithers/client-benchmarks.flow.tsx` to an executable Smithers JSX workflow once approved.

## Graduated Deterministic Smithers Cloud Workflows

The following recurring checks have already graduated into deterministic Smithers Cloud workflows in `.smithers/workflows/` (scheduled in `.smithers/factory.json`):

- **`gardening`** (`.smithers/workflows/gardening.ts`) — Daily at `5 7 * * *` (`America/Los_Angeles`) + manual trigger. Verifies prompt/manifest hygiene, strict typecheck, full unit/property/CLI tests, `verify:docs`, offline version checks, state-root parity gate, and site-data build.
- **`versions-drift`** (`.smithers/workflows/versions-drift.ts`) — Daily at `35 5 * * *` (`America/Los_Angeles`) + manual trigger. Runs live upstream client release drift detection (`bun run check:versions -- --live --json`) plus 0-diff state-root parity & statistical invariant tests.
