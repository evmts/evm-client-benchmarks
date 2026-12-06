import StateRootParityFormal.Parity

/-!
# Tamper rejection

Every mutation applied by `scripts/fuzz.ts`, `scripts/fuzz-adversarial.ts`, and
`scripts/fuzz-lean-differential.ts` to a block witness or to a block window is
proved to force `checkSuiteParity = false`: single-byte `stateRoot` and
`receiptsRoot` flips, `gasUsed` deltas, block renumbering, non-`VALID` status,
truncated windows, and empty windows.
-/

namespace StateRootParityFormal

/-- Tamper a single byte `byteIdx` (by XOR `mask`) in the `stateRoot` of block index `blkIdx`
of a client trace. -/
def tamperBlockStateRoot (t : ClientTrace) (blkIdx : Nat) (byteIdx : Fin 32) (mask : UInt8) : ClientTrace :=
  match t, blkIdx with
  | [], _ => []
  | b :: rest, 0 => { b with stateRoot := Bytes32.tamperByte b.stateRoot byteIdx mask } :: rest
  | b :: rest, k + 1 => b :: tamperBlockStateRoot rest k byteIdx mask

theorem tamperBlockStateRoot_length : ∀ (t : ClientTrace) (k : Nat) (idx : Fin 32) (m : UInt8),
    (tamperBlockStateRoot t k idx m).length = t.length
  | [], _, _, _ => rfl
  | _ :: _, 0, _, _ => rfl
  | _ :: rest, k + 1, idx, m => congrArg Nat.succ (tamperBlockStateRoot_length rest k idx m)

theorem tamperBlockStateRoot_getElem_eq : ∀ (t : ClientTrace) (k : Nat) (hk : k < t.length)
    (idx : Fin 32) (m : UInt8),
    (tamperBlockStateRoot t k idx m)[k]'(by rw [tamperBlockStateRoot_length]; exact hk) =
      { t[k] with stateRoot := Bytes32.tamperByte t[k].stateRoot idx m }
  | [], _, hk, _, _ => absurd hk (Nat.not_lt_zero _)
  | _ :: _, 0, _, _, _ => rfl
  | _ :: rest, k + 1, hk, idx, m =>
    tamperBlockStateRoot_getElem_eq rest k (Nat.lt_of_succ_lt_succ hk) idx m

/-- **Theorem 9 (Single-Byte State-Root Tamper Injection Rejection)**:
Given ANY valid baseline trace `base` and ANY matching trace `cand` (`WindowParityEquiv base cand`),
flipping even ONE bit/byte (`mask ≠ 0` at ANY `byteIdx : Fin 32`) of ANY block `k < cand.length`
in `cand` strictly breaks consensus and forces `checkSuiteParity` to return `false` across
any enclosing client suite containing both `base` and the tampered trace! -/
theorem single_byte_stateRoot_tamper_rejected
    {base cand : ClientTrace} (heq : WindowParityEquiv base cand)
    {k : Nat} (hk : k < cand.length)
    (byteIdx : Fin 32) {mask : UInt8} (hmask : mask ≠ 0)
    (suite : List ClientTrace)
    (hbase_mem : base ∈ suite)
    (htampered_mem : tamperBlockStateRoot cand k byteIdx mask ∈ suite) :
    checkSuiteParity suite = false := by
  have ⟨hlen, hget⟩ := (windowParityEquiv_iff_getElem base cand).mp heq
  have hk_base : k < base.length := by rw [hlen]; exact hk
  have hk_tamp : k < (tamperBlockStateRoot cand k byteIdx mask).length := by
    rw [tamperBlockStateRoot_length]; exact hk
  apply single_mismatch_rejected hbase_mem htampered_mem hk_base hk_tamp
  intro hmatch
  have horig := (hget k hk_base hk).2.1
  have htamp_sr : (tamperBlockStateRoot cand k byteIdx mask)[k].stateRoot =
      Bytes32.tamperByte cand[k].stateRoot byteIdx mask := by
    rw [tamperBlockStateRoot_getElem_eq cand k hk byteIdx mask]
  have heq_sr : cand[k].stateRoot = Bytes32.tamperByte cand[k].stateRoot byteIdx mask :=
    horig.symm.trans (hmatch.2.1.trans htamp_sr)
  exact Bytes32.tamperByte_ne cand[k].stateRoot byteIdx hmask heq_sr.symm

/-! ## Generic single-block tamper rejection -/

/-- Replace block `k` of a trace by `f` applied to it (identity when `k` is out of range). -/
def tamperAt (t : ClientTrace) (k : Nat) (f : BlockWitness → BlockWitness) : ClientTrace :=
  match t, k with
  | [], _ => []
  | b :: rest, 0 => f b :: rest
  | b :: rest, k + 1 => b :: tamperAt rest k f

theorem tamperAt_length : ∀ (t : ClientTrace) (k : Nat) (f : BlockWitness → BlockWitness),
    (tamperAt t k f).length = t.length
  | [], _, _ => rfl
  | _ :: _, 0, _ => rfl
  | _ :: rest, k + 1, f => congrArg Nat.succ (tamperAt_length rest k f)

theorem tamperAt_getElem : ∀ (t : ClientTrace) (k : Nat) (hk : k < t.length)
    (f : BlockWitness → BlockWitness),
    (tamperAt t k f)[k]'(by rw [tamperAt_length]; exact hk) = f t[k]
  | [], _, hk, _ => absurd hk (Nat.not_lt_zero _)
  | _ :: _, 0, _, _ => rfl
  | _ :: rest, k + 1, hk, f => tamperAt_getElem rest k (Nat.lt_of_succ_lt_succ hk) f

/-- **Theorem 10 (Generic Block Tamper Rejection)**:
If `cand` matches `base` and block `k` of `cand` is replaced by ANY `f cand[k]` that no
longer matches the original on `(blockNumber, stateRoot, receiptsRoot, gasUsed)`, then
every suite containing both `base` and the tampered trace is rejected. -/
theorem block_tamper_rejected
    {base cand : ClientTrace} (heq : WindowParityEquiv base cand)
    {k : Nat} (hk : k < cand.length) (f : BlockWitness → BlockWitness)
    (hchange : ¬ BlockMatch cand[k] (f cand[k]))
    (suite : List ClientTrace) (hbase_mem : base ∈ suite)
    (htampered_mem : tamperAt cand k f ∈ suite) :
    checkSuiteParity suite = false := by
  have ⟨hlen, hget⟩ := (windowParityEquiv_iff_getElem base cand).mp heq
  have hk_base : k < base.length := by rw [hlen]; exact hk
  have hk_tamp : k < (tamperAt cand k f).length := by rw [tamperAt_length]; exact hk
  apply single_mismatch_rejected hbase_mem htampered_mem hk_base hk_tamp
  intro hmatch
  have horig : BlockMatch base[k] cand[k] := hget k hk_base hk
  have htamp : (tamperAt cand k f)[k] = f cand[k] := tamperAt_getElem cand k hk f
  have hmatch' : BlockMatch base[k] (f cand[k]) := by rw [← htamp]; exact hmatch
  exact hchange (blockMatch_trans (blockMatch_symm horig) hmatch')

/-- **Theorem 11 (Single-Byte Receipts-Root Tamper Rejection)**. -/
theorem single_byte_receiptsRoot_tamper_rejected
    {base cand : ClientTrace} (heq : WindowParityEquiv base cand)
    {k : Nat} (hk : k < cand.length)
    (byteIdx : Fin 32) {mask : UInt8} (hmask : mask ≠ 0)
    (suite : List ClientTrace) (hbase_mem : base ∈ suite)
    (htampered_mem : tamperAt cand k
      (fun b => { b with receiptsRoot := Bytes32.tamperByte b.receiptsRoot byteIdx mask }) ∈ suite) :
    checkSuiteParity suite = false := by
  apply block_tamper_rejected heq hk _ _ suite hbase_mem htampered_mem
  intro h
  exact Bytes32.tamperByte_ne cand[k].receiptsRoot byteIdx hmask h.2.2.1.symm

/-- **Theorem 12 (Gas Delta Rejection)**: reporting `gasUsed + delta` for any `delta ≠ 0`
at any block of any client is rejected (the `+1 gas` fuzz mutation). -/
theorem gasUsed_delta_rejected
    {base cand : ClientTrace} (heq : WindowParityEquiv base cand)
    {k : Nat} (hk : k < cand.length) {delta : Nat} (hdelta : delta ≠ 0)
    (suite : List ClientTrace) (hbase_mem : base ∈ suite)
    (htampered_mem : tamperAt cand k (fun b => { b with gasUsed := b.gasUsed + delta }) ∈ suite) :
    checkSuiteParity suite = false := by
  apply block_tamper_rejected heq hk _ _ suite hbase_mem htampered_mem
  intro h
  have h2 : cand[k].gasUsed = cand[k].gasUsed + delta := h.2.2.2
  omega

/-- **Theorem 13 (Block Renumbering Rejection)**: shifting any block number by `delta ≠ 0`
is rejected, so a client cannot relabel blocks to dodge the comparison. -/
theorem blockNumber_shift_rejected
    {base cand : ClientTrace} (heq : WindowParityEquiv base cand)
    {k : Nat} (hk : k < cand.length) {delta : Nat} (hdelta : delta ≠ 0)
    (suite : List ClientTrace) (hbase_mem : base ∈ suite)
    (htampered_mem : tamperAt cand k (fun b => { b with blockNumber := b.blockNumber + delta }) ∈ suite) :
    checkSuiteParity suite = false := by
  apply block_tamper_rejected heq hk _ _ suite hbase_mem htampered_mem
  intro h
  have h2 : cand[k].blockNumber = cand[k].blockNumber + delta := h.1
  omega

/-- **Theorem 14 (Engine Status Tamper Rejection)**: overwriting the status of any
block with any non-`VALID` status is rejected, with no assumption on the other clients. -/
theorem status_tamper_rejected {suite : List ClientTrace} {t : ClientTrace} {k : Nat}
    (hk : k < t.length) {s : EngineStatus} (hs : s ≠ .valid)
    (hmem : tamperAt t k (fun b => { b with status := s }) ∈ suite) :
    checkSuiteParity suite = false := by
  have hk' : k < (tamperAt t k (fun b => { b with status := s })).length := by
    rw [tamperAt_length]; exact hk
  have hb : (tamperAt t k (fun b => { b with status := s }))[k] ∈
      tamperAt t k (fun b => { b with status := s }) := List.getElem_mem hk'
  apply non_valid_engine_status_rejected hmem hb
  rw [tamperAt_getElem t k hk]
  exact hs

/-! ## Window-shape rejection (truncated, extended, and empty windows) -/

theorem windowParityEquiv_length {t₁ t₂ : ClientTrace} (h : WindowParityEquiv t₁ t₂) :
    t₁.length = t₂.length :=
  ((windowParityEquiv_iff_getElem t₁ t₂).mp h).1

/-- **Theorem 15 (Window Length Mismatch Rejection)**: two clients that replay a
different number of blocks are never in 0-diff parity. This is the property the
pre-audit TypeScript gate did not enforce (`tests/regressions.test.ts`). -/
theorem length_mismatch_rejected {suite : List ClientTrace} {t₁ t₂ : ClientTrace}
    (h₁ : t₁ ∈ suite) (h₂ : t₂ ∈ suite) (hne : t₁.length ≠ t₂.length) :
    checkSuiteParity suite = false := by
  cases h : checkSuiteParity suite with
  | false => rfl
  | true =>
    exfalso
    have ⟨_, _, hAll⟩ := (checkSuiteParity_iff suite).mp h
    exact hne (windowParityEquiv_length (hAll t₁ h₁ t₂ h₂))

/-- **Theorem 16 (Truncated Window Rejection)**: a client that drops the first block
of another client's window is rejected. -/
theorem truncated_window_rejected {suite : List ClientTrace} {b : BlockWitness} {t : ClientTrace}
    (h₁ : (b :: t) ∈ suite) (h₂ : t ∈ suite) :
    checkSuiteParity suite = false :=
  length_mismatch_rejected h₁ h₂ (Nat.succ_ne_self t.length)

/-- **Theorem 17 (Empty Window Rejection)**: a client with zero verified blocks is rejected. -/
theorem empty_trace_rejected {suite : List ClientTrace} (h : ([] : ClientTrace) ∈ suite) :
    checkSuiteParity suite = false := by
  cases hc : checkSuiteParity suite with
  | false => rfl
  | true =>
    exfalso
    have ⟨_, hValid, _⟩ := (checkSuiteParity_iff suite).mp hc
    have ⟨hne, _, _⟩ := hValid [] h
    exact hne rfl

end StateRootParityFormal
