# `harnesses/` — Full-Client Harness Specification

## Framework Selection (per [evmts/benchmark-methodology/SKILL.md](https://github.com/evmts/benchmark-methodology/blob/main/SKILL.md))
- **Primary Driver:** Engine API replay harness (`engine_newPayloadV4` + `engine_forkchoiceUpdatedV3`) over local Unix socket / loopback JWT-authenticated HTTP, eliminating P2P network variance while exercising the full client stack (RLP, signature recovery, EVM execution, MPT/state-root commit, DB persistence). Compatible with [ethpandaops/benchmarkoor](https://github.com/ethpandaops/benchmarkoor) and [NethermindEth/gas-benchmarks](https://github.com/NethermindEth/gas-benchmarks) test fixtures.
- **Resource Telemetry:** Linux `cgroup v2` (`memory.peak`, `cpu.stat`, `io.stat`) + `perf stat` hardware counters on bare metal (`nyc-01` / `nyc-02`, isolated NVMe, pinned CPU cores via `taskset`).

## Reference Hardware Envelope ([EIP-7870](https://eips.ethereum.org/EIPS/eip-7870))
All bare-metal runs disclose their host envelope (`hardware` in `src/schema.ts`) relative to the living EIP-7870 reference specification (combined EL + CL node envelope):

| EIP-7870 Role | Storage | Memory | CPU Cores / Threads | PassMark (ST / MT) | Bandwidth (Down / Up) |
|---|---|---|---|---|---|
| **Full Node** | 4 TB NVMe | 32 GB | 4c / 8t | ~1,000 / 3,000 | 50 / 15 Mbps |
| **Attester** | 4 TB NVMe | 64 GB | 8c / 16t | ~3,500 / 25,000 | 50 / 25 Mbps |
| **Local Block Builder** | 4 TB NVMe | 64 GB | 8c / 16t | ~3,500 / 25,000 | 100 / 50 Mbps |

## Workload Tracks
1. **1,000-Block Mainnet Replay (`mainnet-1000`):** Contiguous pinned mainnet blocks (Osaka / Amsterdam hardfork window) starting from an identical pre-synced datadir at `startBlock - 1` under identical `pruningMode` (`full-standard`) and `cgroupMemoryLimitGiB`.
2. **Gas-Limit Stress Corpus (`gas-limit-stress`):** Worst-case compute, precompile, and cold-state-access blocks ([NethermindEth/gas-benchmarks](https://github.com/NethermindEth/gas-benchmarks) / [ethpandaops/benchmarkoor](https://github.com/ethpandaops/benchmarkoor) format) at 36M / 60M / 100M gas.
3. **Cold I/O vs Warm Steady-State:** Both page-cache-dropped (`sync && echo 3 > /proc/sys/vm/drop_caches` + fresh client restart, recorded as `dropCachesVerified: true`) and warm tip-sync passes.
