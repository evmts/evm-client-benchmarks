# Full Ethereum Execution Client Benchmarking Methodology

Extends [evmts/benchmark-methodology/METHODOLOGY.md](https://github.com/evmts/benchmark-methodology/blob/main/METHODOLOGY.md) for full-node execution clients.

## 1. What Full-Client Benchmarks Must Measure (Not Just EVM Execution)
Unlike standalone EVM benchmarks, full execution clients spend significant time in state I/O, MPT/state-root computation, RLP decoding, DB compaction, and Engine API serialization. Every benchmark run reports **four distinct metrics**:
1. **Engine API Payload Latency (`engine_newPayloadV4`):** `p50`, `p95`, `p99`, and worst-case block validation ms across a pinned mainnet window (e.g., 1,000+ consecutive mainnet blocks) AND worst-case gas-limit / DoS blocks (`gas-benchmarks` / `benchmarkoor` corpus).
2. **Cold Page-Cache vs Warm Page-Cache:**
   - **Cold I/O:** Linux page cache dropped (`sync && echo 3 > /proc/sys/vm/drop_caches`) and client restarted before the window, exposing real NVMe random-read / flat-DB / trie-read bottlenecks.
   - **Warm Steady-State:** Running node at chain tip with OS page cache + client in-memory state caches populated, measuring sustained MGas/s.
3. **Full State-Root & Receipt Commit (Mandatory):** Skipping state-root verification or deferring Merkleization hides 30–60% of real block validation work. Every client must return `VALID` with the exact canonical mainnet `stateRoot` and `receiptsRoot`.
4. **Resource Footprint:** Peak RSS (cgroup v2 `memory.peak`), disk size (post-compaction GiB), NVMe read/write bytes (`io.stat`), and CPU utilization.

## 2. Multi-Configuration Mandate Per Client
Every client is owned by an ambitious **Champion Agent** (`prompts/client-champion.md`) that tests **at least 2 configurations**:
- **Default Production:** Official recommended flags from the client's docs.
- **Tuned High-Throughput:** Best honest configuration (e.g., cache sizing `--cache` / `--engine.memory-block-buffer-target`, DB engine Pebble vs LevelDB / PathDB vs HashDB, `GOGC` / `GOMEMLIMIT`, JVM flags for Besu, `.NET` GC tuning for Nethermind, `--jit` / `evm2` / `guillotine` execution engine for Reth).
- Each configuration includes an AI-authored, evidence-backed justification displayed directly on the benchmark site.
