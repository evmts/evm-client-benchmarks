# `harnesses/` — Full-Client Harness Specification

## Framework Selection (per `evmts/benchmark-methodology/SKILL.md`)
- **Primary Driver:** Engine API replay harness (`engine_newPayloadV4` + `engine_forkchoiceUpdatedV3`) over local Unix socket / loopback JWT-authenticated HTTP, eliminating P2P network variance while exercising the full client stack (RLP, signature recovery, EVM execution, MPT/state-root commit, DB persistence).
- **Resource Telemetry:** Linux `cgroup v2` (`memory.peak`, `cpu.stat`, `io.stat`) + `perf stat` hardware counters on bare metal (`nyc-01` / `nyc-02`, isolated NVMe, pinned CPU cores).
- **Workload Tracks:**
  1. **1,000-Block Mainnet Replay:** Contiguous Osaka mainnet blocks with full pre-synced datadir at `start - 1`.
  2. **Gas-Limit Stress Corpus:** Worst-case compute, precompile, and cold-state-access blocks (`gas-benchmarks` / `benchmarkoor` format) at 36M / 60M / 100M gas.
  3. **Cold I/O vs Warm Steady-State:** Both page-cache-dropped (`echo 3 > /proc/sys/vm/drop_caches`) and warm tip-sync passes.
