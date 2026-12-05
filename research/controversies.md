# Full Ethereum Client Benchmarks: Landscape & Fairness Controversies

> Seeded Phase-0 ledger — maintained via [`smithers/research-controversies.flow.tsx`](../smithers/research-controversies.flow.tsx) and audited offline via `bun run verify:docs`.

## 1. Existing Full-Client Benchmark Suites & Specs
| Suite / Initiative | Maintainer | What It Measures | Key Blind Spots / Debates |
|---|---|---|---|
| **[ethpandaops/benchmarkoor](https://github.com/ethpandaops/benchmarkoor)** | Ethereum Foundation (ethPandaOps) | Automated Engine API (`newPayload`) latency across Geth, Reth, Nethermind, Besu, Erigon, and Nimbus on standardized gas-limit & mainnet fixtures. | Requires strict parity on OS page cache drops, client cache sizes, and pre-state snapshot age. |
| **[NethermindEth/gas-benchmarks](https://github.com/NethermindEth/gas-benchmarks)** | Nethermind | Worst-case opcode, precompile, and state-access gas-limit stress blocks (30M–100M+ gas/block, including Amsterdam repricings). | Synthetic worst-case blocks can over-index on single-opcode micro-loops vs real mainnet Zipf contract distributions. |
| **[EIP-7870 Hardware Reference](https://eips.ethereum.org/EIPS/eip-7870)** | EF / Client Teams | Standardized bare-metal validator/node hardware envelope (CPU, RAM, NVMe, bandwidth) for gas-limit scaling decisions. | Cloud VMs with noisy NVMe IOPS invalidate cold-I/O comparisons; bare metal with isolated NVMe is required. |
| **Client Sync Benchmarks (Reth / Erigon / Geth)** | Client teams | Full/snap sync wall time from genesis to tip. | Network/P2P peer variance often dominates over local execution speed unless replayed from local ERA/RLP archives. |

## 2. Recurring Fairness Controversies & Our Countermeasures

1. **Warm Page-Cache vs Cold Disk I/O ("RAM-resident cheating")**
   - *Controversy:* Clients with larger default in-memory caches (or tests that don't drop OS page cache between runs) look 3–10× faster on `SLOAD`-heavy blocks than clients reading from NVMe.
   - *Countermeasure:* Run and publish **both** Cold I/O (`sync && echo 3 > /proc/sys/vm/drop_caches` + fresh restart, enforced via `coldIo.dropCachesVerified: true`) and Warm Steady-State tracks under identical `cgroup v2` RAM limits, and report Peak RSS + NVMe read bytes alongside `MGas/s`.
2. **State-Root / Trie Deferral vs Synchronous Verification**
   - *Controversy:* Comparing a client that computes the full MPT state root synchronously inside `newPayload` against a benchmark harness that skips trie root calculation or defers persistence to background compaction.
   - *Countermeasure:* All full-client runs drive real `engine_newPayloadV4` + `engine_forkchoiceUpdatedV3` and verify exact canonical `stateRoot`, `receiptsRoot`, and `VALID` status on every block (`bun run verify:state-root-parity`); deferred-compaction write amplification is tracked via post-window `io.stat` and disk delta.
3. **Default vs Hand-Tuned Flags (Single-Config Cherry-Picking)**
   - *Controversy:* Benchmark authors heavily tune their own client (`--cache`, custom allocator, native CPU flags, JIT) while running Geth/Besu/Nethermind on out-of-the-box defaults.
   - *Countermeasure:* Every client gets its own ambitious **Champion Agent** ([`prompts/client-champion.md`](../prompts/client-champion.md)) required to submit `>= 2` configurations (`>= 3` for `reth-guillotine`): Official Default + Best Tuned, with full build/CLI flags and justification.
4. **JVM / .NET / JIT Warmup Asymmetry**
   - *Controversy:* Besu (JVM) and Nethermind (.NET RyuJIT) suffer steep cold-start penalties on short 10-block runs compared to AOT Rust/Go clients, while long mainnet runs reach steady-state JIT performance.
   - *Countermeasure:* Use `>= 1,000` consecutive mainnet blocks (plus explicit Cold First-Pass vs Warm Steady-State separation) so JVM/.NET/native JITs are evaluated fairly in both regimes.
5. **DB Layout & Pruning Regime Mismatch (HashDB vs PathDB / Pebble vs LevelDB / MDBX)**
   - *Controversy:* Comparing an archive node against a pruned PathDB node or comparing uncompacted vs freshly compacted databases skews I/O latency by >2×.
   - *Countermeasure:* Pin identical `pruningMode` (`full-standard`), identical `preSyncedHeight`, and identical `cgroupMemoryLimitGiB` across clients (enforced by `validateSuiteParity` in `src/schema.ts`), and disclose DB backend + on-disk size in every table row.
6. **Mean-Only Reporting & Silent Outlier Trimming**
   - *Controversy:* Reporting only mean `MGas/s` or silently dropping slow GC/compaction blocks hides multi-second `p99`/worst-case stalls that cause validators to miss attestations on mainnet.
   - *Countermeasure:* Report monotonic `min`/`p50`/`p95`/`p99`/`max` latencies, flag spikes transparently with Tukey + MAD modified Z-score detectors (`src/stats.ts`), aggregate multi-track ratios strictly via geometric mean, and test run-to-run diffs with Mann-Whitney U + Cliff's delta.
