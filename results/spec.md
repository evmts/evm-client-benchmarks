# `results/` — Per-Client Benchmark Output Contract

Each client champion emits `results/<clientId>.json` conforming to `ClientBenchmarkResultFile` in [`src/schema.ts`](../src/schema.ts).

## Mandatory Verification Gates (`bun run verify:state-root-parity`)
1. **0-Diff Canonical Parity:** Every block witness in `parity.blocks` MUST have Engine API status `"VALID"` plus exact 32-byte `0x` `stateRoot` and `receiptsRoot` matching every other client on the same block number.
2. **Multi-Configuration Mandate:** Each client file MUST include `>= minConfigs` entries (`>= 2`, or `>= 3` for `reth-guillotine`), including at least one `"default"` official production baseline and at least one `"tuned"` variant with substantive technical justification (`>= 20` chars).
3. **Cold I/O + Warm Steady-State:** Every configuration MUST report both `coldIo` (with `dropCachesVerified: true`) and `warmSteadyState` with monotonic latency quantiles (`minMs <= p50Ms <= p95Ms <= p99Ms <= maxMs`), positive `mgasPerSec`, `cgroup v2` `peakRssBytes`, post-compaction `diskSizeBytes`, and `io.stat` NVMe read/write bytes.
4. **Hardware Fairness Parity:** All clients within a track MUST share identical `pruningMode`, `preSyncedHeight`, `cgroupMemoryLimitGiB`, and `hardfork`, with `cpuPinned: true`.
5. **Identical Block Window:** Every configuration of every client within a track MUST list exactly the same block numbers in the same order. A shorter, longer, shifted, or disjoint window is a `cross_client_consensus` failure, because it would otherwise share no block with the baseline and pass unchecked.
6. **Exact Integers:** `blockNumber` and `gasUsed` MUST be non-negative safe integers (below 2^53). Larger or fractional values cannot be compared exactly as JSON numbers and are rejected.
7. **Per-Track Baseline:** Every track present in the suite MUST include the canonical `geth` result file.

> During the pre-benchmark review phase, no live result JSON files are committed here; run `bun run verify:state-root-parity -- --allow-empty` to verify harness readiness.
