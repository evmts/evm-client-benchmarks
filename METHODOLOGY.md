# Full Ethereum Execution Client Benchmarking Methodology

Extends [evmts/benchmark-methodology/METHODOLOGY.md](https://github.com/evmts/benchmark-methodology/blob/main/METHODOLOGY.md) for full-node execution clients.

## 1. What Full-Client Benchmarks Must Measure (Not Just EVM Execution)
Unlike standalone EVM benchmarks, full execution clients spend significant time in state I/O, MPT/state-root computation, RLP decoding, DB compaction, and Engine API serialization. Every benchmark run reports **four distinct metrics**:
1. **Engine API Payload Latency (`engine_newPayloadV4` + `engine_forkchoiceUpdatedV3`):** `min`, `p50`, `p95`, `p99`, `max`, `IQR`, `MAD`, and worst-case block validation ms across a pinned mainnet window (e.g., `>= 1,000` consecutive mainnet blocks) AND worst-case gas-limit / DoS blocks ([NethermindEth/gas-benchmarks](https://github.com/NethermindEth/gas-benchmarks) / [ethpandaops/benchmarkoor](https://github.com/ethpandaops/benchmarkoor) corpus).
2. **Cold Page-Cache vs Warm Page-Cache:**
   - **Cold I/O:** Linux page cache dropped (`sync && echo 3 > /proc/sys/vm/drop_caches`) and client restarted before the window (`dropCachesVerified: true`), exposing real NVMe random-read / flat-DB / trie-read bottlenecks.
   - **Warm Steady-State:** Running node at chain tip with OS page cache + client in-memory state caches populated, measuring sustained `MGas/s` (`totalGasUsed / (totalElapsedMs / 1000) / 1e6`).
3. **Full State-Root & Receipt Commit (Mandatory):** Skipping state-root verification or deferring Merkleization hides 30–60% of real block validation work. Every client must return Engine API status `VALID` with the exact canonical mainnet `stateRoot` and `receiptsRoot` across every block (enforced programmatically by `bun run verify:state-root-parity`).
4. **Resource Footprint:** Peak RSS (Linux `cgroup v2` `memory.peak`), post-compaction disk size (bytes / GiB), NVMe read/write bytes (`io.stat`), and CPU utilization under identical `cgroup v2` memory limits and pruning modes.

## 2. Multi-Configuration Mandate Per Client
Every client is owned by an ambitious [Smithers](https://smithers.sh) **Champion Agent** ([`prompts/client-champion.md`](./prompts/client-champion.md)) that tests **at least 2 configurations** (`>= 3` for `reth-guillotine`):
- **`default` (Official Default):** Official recommended production flags from the client's documentation.
- **`tuned` (Tuned High-Throughput):** Best honest configuration (e.g., cache sizing `--cache` / `--engine.memory-block-buffer-target`, DB engine Pebble vs LevelDB / PathDB vs HashDB, `GOGC` / `GOMEMLIMIT`, JVM ZGC/G1GC flags for Besu, `.NET` Server GC tuning for Nethermind, `--jit` / `evm2` / `guillotine` execution engine for Reth).
- Each configuration includes an evidence-backed justification displayed directly on the benchmark site alongside `vs geth` reference ratios (`src/aggregate.ts`).

## 3. Statistical Rigor & Regression Gating
- Cross-workload speedup ratios are aggregated strictly with the geometric mean (`src/stats.ts`).
- Run-to-run changelog regressions and improvements are evaluated with non-parametric two-sided **Mann-Whitney U** + **Cliff's delta** (`compareLatencyRuns`) rather than naive arithmetic means.
- Tail latency spikes (GC pauses, compaction cliffs, NVMe stalls) are flagged via Tukey (`1.5 * IQR`) and MAD modified Z-score (`> 3.5`) outlier detectors (`detectLatencyOutliers`) and disclosed transparently rather than dropped.
