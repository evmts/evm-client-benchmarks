# `formal/` — Lean 4 Formal Verification of 0-Diff State-Root Parity

## Purpose

Machine-checked Lean 4 specification and proofs (Lean 4 `v4.32.0`, zero external dependencies, `-DwarningAsError=true`) for the 0-diff Engine API consensus gate in [`../src/schema.ts`](../src/schema.ts) and [`../scripts/verify-state-root-parity.ts`](../scripts/verify-state-root-parity.ts).

## Verified Theorems (`StateRootParityFormal.lean`)

1. **`Bytes32.beq_iff_eq` & `Bytes32.tamperByte_ne`**: Bit-exact 32-byte digest equality and proof that XORing ANY byte index `k : Fin 32` with any non-zero mask `m ≠ 0` strictly alters the root.
2. **`windowParityEquiv_refl`, `windowParityEquiv_symm`, `windowParityEquiv_trans`**: 0-diff state-root/receipts-root/gasUsed parity is a mathematical equivalence relation.
3. **`suite_all_pairs_iff_baseline`**: Across any arbitrary non-empty set of clients, O(N²) all-pairs parity holds iff every client matches the canonical baseline (`geth`), proving soundness of the O(N) consensus algorithm in `validateSuiteParity`.
4. **`suite_parity_order_invariant`**: Multi-client parity is invariant to client ordering.
5. **`checkSuiteParity_iff`**: Full soundness AND completeness of the executable verifier (`checkSuiteParity suite = true ↔ suite ≠ [] ∧ AllTracesValid suite ∧ SuiteAllPairsParity suite`).
6. **`single_mismatch_rejected` & `non_valid_engine_status_rejected`**: Any divergence in `stateRoot`, `receiptsRoot`, `gasUsed`, or `blockNumber` — or any non-`VALID` Engine API status (`INVALID`, `SYNCING`, `ACCEPTED`) — deterministically rejects the suite.
7. **`single_byte_stateRoot_tamper_rejected`**: Flipping even a single bit/byte of ANY block's `stateRoot` in ANY client forces `checkSuiteParity = false`.

## Invariants

- **0 `sorry`** and **0 custom `axiom` declarations** (enforced via Lean metaprogramming audit in CI).
- Build reproducibly via `cd formal && lake build --wfail`.
