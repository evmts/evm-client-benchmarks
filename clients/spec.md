# `clients/` — Pinned Execution Client Version Registry

`clients/versions.json` is the single machine-readable source of truth for all benchmarked Ethereum execution clients, upstream Engine API benchmark harnesses, and upcoming client candidates.

## Invariants
1. **1:1 Target Parity:** The `clients` array in `clients/versions.json` MUST match `CLIENT_TARGETS` in [`smithers/client-benchmarks.flow.tsx`](../smithers/client-benchmarks.flow.tsx) in `id`, `name`, `repo`, and `minConfigs`.
2. **Canonical Repository URLs:** Always use the canonical GitHub organization/repository URL (for example, `https://github.com/besu-eth/besu`, not legacy redirects).
3. **README Table Parity:** Every client `id` and `latestRelease` in `clients/versions.json` MUST match the Client Version Matrix in [`README.md`](../README.md), verified automatically via `bun run check:versions -- --offline`.
4. **Live Drift Checks:** Run `bun run check:versions -- --live` (requires `gh` auth or GitHub API access) to detect newer upstream client releases without mutating local files.
