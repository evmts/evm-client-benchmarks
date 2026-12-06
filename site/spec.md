# `site/` — Interactive Full Ethereum Execution Client Benchmark Dashboard

Spec-driven, zero-framework static visualization site (`site/public/`) modeled on the `benchmarks.tevm.sh` (Guillotine) visual design system (`#080b11` dark editorial canvas, Instrument Serif / Inter / JetBrains Mono typography, sticky chapter navigation, reading progress bar, interactive Engine API & RPC charts, per-stage ZEVM telemetry flame bars, and 0-diff canonical `stateRoot` parity ledger).

## Data Inputs
- `site/public/cross-client-data.json`: Live on-disk Engine API (`engine_newPayloadV3` + `engine_forkchoiceUpdatedV3`), per-stage `zevm_telemetry`, concurrent JSON-RPC flood, and 0-diff canonical `stateRoot` parity dataset produced by `bench/cross-client/engine_gas_bench.mjs` and imported via `scripts/import-cross-client.ts`.
- `site/public/site-data.json` (when populated by `bun run build`): Multi-config Mainnet 1,000-block replay aggregation from `results/*.json`.

## Local Preview
```bash
bunx serve site/public
```

## Safety Invariants
- **Escaped rendering:** `site/public/app.js` passes every value read from `cross-client-data.json` through `esc()` before assigning `innerHTML`. The dataset carries strings reported by third-party client binaries (`web3_clientVersion`, workload and RPC method names), so none may be parsed as markup ([`tests/site-xss.test.ts`](../tests/site-xss.test.ts)).
- **Honest verification count:** `scripts/import-cross-client.ts` sets `consensus.clientsVerified` to the number of runs whose own consensus evidence matches the reference head state root, and `consensus.clientsTotal` to the number of imported runs. The dashboard shows BIT-IDENTICAL only when the two are equal ([`tests/import-cross-client.test.ts`](../tests/import-cross-client.test.ts)).
