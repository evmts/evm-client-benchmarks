# `smithers/` — Full-Client Benchmark Workflow Specifications

Contains the two modular Smithers 1.0 workflow definitions governing controversy research and self-maintaining multi-client benchmarking.

## Workflows
1. **`smithers/research-controversies.flow.tsx`** (Phase 0):
   - Mirrors [evmts/benchmark-methodology](https://github.com/evmts/benchmark-methodology) to survey existing Ethereum execution client benchmarks and update [`research/controversies.md`](../research/controversies.md).
2. **`smithers/client-benchmarks.flow.tsx`** (Pipeline):
   - Declares `CLIENT_TARGETS` (8 execution client targets in 1:1 parity with [`clients/versions.json`](../clients/versions.json)).
   - Exports `renderClientChampionPrompt(target)` interpolating `{{CLIENT_ID}}`, `{{CLIENT_NAME}}`, `{{CLIENT_REPO}}`, and `{{MIN_CONFIGS}}`.
   - Stages: `refresh-controversies` → parallel `client-champions` → `parity-and-schema-gate` (`bun run verify:state-root-parity`) → `aggregate-and-narrate` → `build-and-publish` (`bun run typecheck`, `bun run build`).

> **Review Gate:** Live execution of `client-benchmarks.flow.tsx` remains gated pending human review. Offline validation runs via `bun run verify`.
