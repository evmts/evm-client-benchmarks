# `results/` — Per-Client Benchmark Output Contract

Each client champion emits `results/<clientId>.json` conforming to `ClientBenchmarkResultFile` in [`src/schema.ts`](../src/schema.ts).

## Mandatory Verification Gates (`bun run verify:state-root-parity`)
1. **0-Diff Canonical Parity:** Every block witness in `parity.blocks` MUST have Engine API status `"VALID"` plus exact 32-byte `0x` `stateRoot` and `receiptsRoot` matching every other client on the same block number.
2. **Multi-Configuration Mandate:** Each client file MUST include `>= minConfigs` entries (`>= 2`, or `>= 3` for `reth-guillotine`), including at least one `"default"` official production baseline and at least one `"tuned"` variant with substantive technical justification (`>= 20` chars).
3. **Cold I/O + Warm Steady-State:** Every configuration MUST report both `coldIo` (with `dropCachesVerified: true`) and `warmSteadyState` with monotonic latency quantiles (`minMs <= p50Ms <= p95Ms <= p99Ms <= maxMs`), positive `mgasPerSec`, `cgroup v2` `peakRssBytes`, post-compaction `diskSizeBytes`, and `io.stat` NVMe read/write bytes.
4. **Hardware Fairness Parity:** All clients within a track MUST share identical `pruningMode`, `preSyncedHeight`, and `cgroupMemoryLimitGiB`, with `cpuPinned: true`.

> During the pre-benchmark review phase, no live result JSON files are committed here; run `bun run verify:state-root-parity -- --allow-empty` to verify harness readiness.
