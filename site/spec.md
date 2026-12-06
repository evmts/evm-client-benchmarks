# `site/` — Interactive Full Ethereum Execution Client Benchmark Dashboard

Spec-driven, zero-framework static visualization site (`site/public/`) modeled on the `benchmarks.tevm.sh` (Guillotine) visual design system (`#080b11` dark editorial canvas, Instrument Serif / Inter / JetBrains Mono typography, sticky chapter navigation, reading progress bar, interactive Engine API & RPC charts, per-stage ZEVM telemetry flame bars, and 0-diff canonical `stateRoot` parity ledger).

## Data Inputs
- `site/public/cross-client-data.json`: Live on-disk Engine API (`engine_newPayloadV3` + `engine_forkchoiceUpdatedV3`), per-stage `zevm_telemetry`, concurrent JSON-RPC flood, and 0-diff canonical `stateRoot` parity dataset produced by `bench/cross-client/engine_gas_bench.mjs` and imported via `scripts/import-cross-client.ts`.
- `site/public/site-data.json` (when populated by `bun run build`): Multi-config Mainnet 1,000-block replay aggregation from `results/*.json`.

## Local Preview
```bash
bunx serve site/public
```
