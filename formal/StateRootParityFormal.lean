import StateRootParityFormal.Bytes32
import StateRootParityFormal.Parity
import StateRootParityFormal.Tamper
import StateRootParityFormal.ConsensusMap
import StateRootParityFormal.Quantile
import StateRootParityFormal.Aggregate
import StateRootParityFormal.Manifest
import StateRootParityFormal.NonVacuity

/-!
# Formal Verification of the 0-Diff Parity Gate (`evmts/evm-client-benchmarks`)

Machine-checked Lean 4 specification and proofs (zero `sorry`, zero custom axioms,
zero external dependencies) for the offline gates in `src/schema.ts`,
`src/stats.ts`, `src/aggregate.ts`, and `smithers/client-benchmarks.flow.tsx`.

| Module | Subject | Production code |
|---|---|---|
| `Bytes32` | bit-exact 32-byte digests, single-byte XOR tamper | `BYTES32_HEX_RE`, root comparison in `src/schema.ts` |
| `Parity` | window parity equivalence, O(N) baseline consensus, sound and complete verifier | `validateClientResult`, `validateSuiteParity` |
| `Tamper` | state-root, receipts-root, gas, block-number, status, and window-shape tamper rejection | fuzz mutations in `scripts/fuzz*.ts` |
| `ConsensusMap` | the first-writer-wins `Map` fold plus window gate equals the specification | consensus loop of `validateSuiteParity` |
| `Quantile` | exact interpolation bounds and `min <= p50 <= p95 <= p99 <= max` | `percentileFromSorted`, `validateEngineRegime` |
| `Aggregate` | multi-config gate, strict total ranking order | `validateClientResult`, `aggregateResults` |
| `Manifest` | client registry floor (`>= 2`, `reth-guillotine >= 3`) | `CLIENT_TARGETS`, `clients/versions.json` |
| `NonVacuity` | concrete witnesses for the rejection theorems and both verdicts of each top-level check | all of the above |

`Main.lean` builds `parity_oracle`, an executable of the verified definitions that
`scripts/fuzz-lean-differential.ts` runs against the TypeScript implementation.
-/
