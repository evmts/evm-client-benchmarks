# Rules

Uphill writes these rules from each metric's `description`. Write code that meets them. `uphill` scores each metric against its target, and `uphill --compare HEAD --compact` lists what a change made worse.

## Safety & Trust Boundaries

Fail-closed parity gates, zero unaudited trust-boundary operations, and no escape hatches from the type checker.

- Never use the `any` type in src/*.ts gate modules; accept `unknown` and narrow it explicitly.
- Never add @ts-ignore, @ts-expect-error, @ts-nocheck, or eslint-disable to production TypeScript.
- Keep SAFETY.md in exact sync with the sources; update the registry row and its evidence whenever an audited scope changes.
- Reduce `as` casts and non-null `!` assertions in src/*.ts by narrowing with type guards instead. At most 0.
- Never swallow an error with an empty catch block in production TypeScript.

## Verification & Tests

Lean 4 proofs, source-pinned SMT-LIB2 proofs, and deterministic tests of the offline gates.

- Never commit `sorry`, `admit`, `native_decide`, or a custom `axiom` in formal/**/*.lean; close every proof.
- Expand Lean 4 theorem coverage in formal/ for the parity gate, quantiles, ranking, and the client manifest. At least 120.
- Add source-pinned SMT-LIB2 proofs in verify/smt/ for arithmetic and comparison logic in src/. At least 48.
- Re-review the SMT model and run --update-pins / --emit whenever a pinned source function changes.
- Pin every production function an SMT theorem models so source drift fails CI. At least 24.
- Reference every exported src/*.ts function by name in at least one tests/*.test.ts file.
- Add a failing regression test in tests/ before fixing any gate, statistics, or dashboard defect. At least 80.

## Documentation

Spec-is-source coverage, link integrity, and zero-drift quality numbers.

- Maintain spec.md in the root and in clients/, formal/, harnesses/, prompts/, research/, results/, site/, smithers/, and verify/smt/.
- Fix broken relative links in every Markdown file.
- Keep every count in the README quality table equal to the value measured from the repository.

## Footprint & Modularity

Module and function size limits that keep the gates reviewable.

- Keep production modules under 600 lines; split a module when it grows past that. At most 600.
- Keep gate functions under 120 lines; extract per-section validators from long functions. At most 120.
- Keep package.json free of runtime dependencies; the offline gates use the Bun standard library only. At most 0.
