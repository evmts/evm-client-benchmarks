# `prompts/` — Per-Client Champion Prompt Specification

## Template Contract
- **`prompts/client-champion.md`** is rendered by `renderClientChampionPrompt(target)` in [`smithers/client-benchmarks.flow.tsx`](../smithers/client-benchmarks.flow.tsx).
- Required placeholders (all four must be interpolated with zero leftover `{{...}}` tokens):
  - `{{CLIENT_ID}}` — Machine identifier matching `results/{{CLIENT_ID}}.json` and `clients/versions.json`
  - `{{CLIENT_NAME}}` — Human-readable client display name
  - `{{CLIENT_REPO}}` — Canonical `https://` GitHub repository URL
  - `{{MIN_CONFIGS}}` — Minimum required configurations (`>= 2` for all clients, `3` for `reth-guillotine`)

## Verification
Verified automatically by `bun run verify:docs` and `tests/flows-and-prompts.test.ts`.
