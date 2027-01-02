import StateRootParityFormal.Tamper
import StateRootParityFormal.ConsensusMap
import StateRootParityFormal.Quantile
import StateRootParityFormal.Manifest

/-!
# Constructive non-vacuity witnesses

Every rejection theorem in this library has hypotheses. This module exhibits
concrete objects that satisfy them, so none of the theorems holds only because
its hypotheses are contradictory. It also exhibits both verdicts of
`checkSuiteParity`, `tsSuiteCheck`, `cmCheck`, `checkSortedLE`,
`checkMultiConfig`, and `rankBefore`.
-/

namespace StateRootParityFormal

def zeroRoot : Bytes32 := ⟨fun _ => 0⟩

/-- A concrete `VALID` block witness. -/
def witnessBlock (n : Nat) : BlockWitness :=
  { blockNumber := n, stateRoot := zeroRoot, receiptsRoot := zeroRoot, gasUsed := 21000,
    status := .valid }

theorem validTrace_single (n : Nat) : ValidTrace [witnessBlock n] := by
  refine ⟨List.cons_ne_nil _ _, ?_, trivial⟩
  intro b hb
  rw [List.mem_singleton] at hb
  rw [hb]
  rfl

theorem validTrace_pair : ValidTrace [witnessBlock 1, witnessBlock 2] := by
  refine ⟨List.cons_ne_nil _ _, ?_, ?_⟩
  · intro b hb
    cases List.mem_cons.mp hb with
    | inl e => rw [e]; rfl
    | inr h =>
      rw [List.mem_singleton] at h
      rw [h]
      rfl
  · exact ⟨by decide, trivial⟩

theorem checkSuiteParity_pair_self {t : ClientTrace} (hv : ValidTrace t) :
    checkSuiteParity [t, t] = true := by
  rw [checkSuiteParity_iff]
  refine ⟨List.cons_ne_nil _ _, ?_, ?_⟩
  · intro t' ht'
    cases List.mem_cons.mp ht' with
    | inl e => rw [e]; exact hv
    | inr h =>
      rw [List.mem_singleton] at h
      rw [h]
      exact hv
  · intro t₁ h₁ t₂ h₂
    have e₁ : t₁ = t := by
      cases List.mem_cons.mp h₁ with
      | inl e => exact e
      | inr h => exact List.mem_singleton.mp h
    have e₂ : t₂ = t := by
      cases List.mem_cons.mp h₂ with
      | inl e => exact e
      | inr h => exact List.mem_singleton.mp h
    rw [e₁, e₂]
    exact windowParityEquiv_refl t

/-- **Witness 1**: the verifier accepts a concrete two-client suite. -/
theorem exists_accepted_suite : ∃ suite, checkSuiteParity suite = true :=
  ⟨[[witnessBlock 1, witnessBlock 2], [witnessBlock 1, witnessBlock 2]],
    checkSuiteParity_pair_self validTrace_pair⟩

/-- **Witness 2**: the hypotheses of `single_byte_stateRoot_tamper_rejected` are
satisfiable, and the tampered suite is a concrete rejected suite. -/
theorem exists_rejected_tampered_suite :
    checkSuiteParity
      [[witnessBlock 1], tamperBlockStateRoot [witnessBlock 1] 0 0 1] = false :=
  single_byte_stateRoot_tamper_rejected (base := [witnessBlock 1]) (cand := [witnessBlock 1])
    (windowParityEquiv_refl _) (k := 0) (Nat.zero_lt_succ 0) 0 (mask := 1) (by decide)
    _ List.mem_cons_self (List.mem_cons_of_mem _ List.mem_cons_self)

/-- **Witness 3**: a concrete receipts-root tamper is rejected. -/
theorem exists_rejected_receipts_tamper :
    checkSuiteParity
      [[witnessBlock 1], tamperAt [witnessBlock 1] 0
        (fun b => { b with receiptsRoot := Bytes32.tamperByte b.receiptsRoot 31 128 })] = false :=
  single_byte_receiptsRoot_tamper_rejected (base := [witnessBlock 1]) (cand := [witnessBlock 1])
    (windowParityEquiv_refl _) (k := 0) (Nat.zero_lt_succ 0) 31 (mask := 128) (by decide)
    _ List.mem_cons_self (List.mem_cons_of_mem _ List.mem_cons_self)

/-- **Witness 4**: a concrete `+1 gas` tamper is rejected. -/
theorem exists_rejected_gas_tamper :
    checkSuiteParity
      [[witnessBlock 1], tamperAt [witnessBlock 1] 0
        (fun b => { b with gasUsed := b.gasUsed + 1 })] = false :=
  gasUsed_delta_rejected (base := [witnessBlock 1]) (cand := [witnessBlock 1])
    (windowParityEquiv_refl _) (k := 0) (Nat.zero_lt_succ 0) (delta := 1) (by decide)
    _ List.mem_cons_self (List.mem_cons_of_mem _ List.mem_cons_self)

/-- **Witness 5**: a concrete `SYNCING` status is rejected. -/
theorem exists_rejected_status_tamper :
    checkSuiteParity
      [tamperAt [witnessBlock 1] 0 (fun b => { b with status := .syncing })] = false :=
  status_tamper_rejected (t := [witnessBlock 1]) (k := 0) (Nat.zero_lt_succ 0)
    (s := .syncing) (by decide) List.mem_cons_self

/-- **Witness 6**: a concrete truncated window is rejected by the specification. -/
theorem exists_rejected_truncated_window :
    checkSuiteParity [[witnessBlock 1, witnessBlock 2], [witnessBlock 2]] = false :=
  truncated_window_rejected (b := witnessBlock 1) (t := [witnessBlock 2])
    List.mem_cons_self (List.mem_cons_of_mem _ List.mem_cons_self)

/-- **Witness 7**: the same truncated window is accepted by the consensus map fold alone.
Together with Witness 6 this is the concrete escape closed by the window gate. -/
theorem truncated_window_passes_map_fold :
    cmCheck (flattenTraces [[witnessBlock 1, witnessBlock 2], [witnessBlock 2]]) = true :=
  cmCheck_blind_to_subwindow validTrace_pair.2.2
    (fun _ hb => List.mem_cons_of_mem _ hb)

/-- **Witness 8**: the audited TypeScript gate model rejects that truncated window. -/
theorem ts_gate_rejects_truncated_window :
    tsSuiteCheck [[witnessBlock 1, witnessBlock 2], [witnessBlock 2]] = false := by
  rw [tsSuiteCheck_eq_checkSuiteParity]
  exact exists_rejected_truncated_window

/-- **Witness 9**: the audited TypeScript gate model accepts a concrete suite. -/
theorem ts_gate_accepts_valid_suite :
    tsSuiteCheck [[witnessBlock 1, witnessBlock 2], [witnessBlock 1, witnessBlock 2]] = true := by
  rw [tsSuiteCheck_eq_checkSuiteParity]
  exact checkSuiteParity_pair_self validTrace_pair

/- Generalize the window examples to any number of configurations selecting blocks
from one valid replay. Even if their counts and endpoints coincide, the map alone
cannot distinguish selections. The full gate requires one common nonempty selection. -/
example {source : ClientTrace} (hv : ValidTrace source)
    (first : BlockWitness → Bool) (others : List (BlockWitness → Bool)) :
    let suite := (first :: others).map (fun keep => source.filter keep)
    cmCheck (flattenTraces suite) = true ∧
      (tsSuiteCheck suite = true ↔
        source.filter first ≠ [] ∧ ∀ keep ∈ others, ∀ b ∈ source, keep b = first b) := by
  intro suite
  have fromSource : ∀ b ∈ flattenTraces suite, b ∈ source := by
    intro b hb
    obtain ⟨t, ht, hbt⟩ := mem_flattenTraces.mp hb
    obtain ⟨keep, _, rfl⟩ := List.mem_map.mp ht
    exact (List.mem_filter.mp hbt).1
  have agree : PairwiseAgree (flattenTraces suite) := by
    intro b hb c hc heq
    rw [strictlyIncreasing_inj hv.2.2 b (fromSource b hb) c (fromSource c hc) heq]
  refine ⟨(cmCheck_iff _).mpr agree, ?_⟩
  unfold suite
  rw [List.map_cons, tsSuiteCheck_cons_iff]
  constructor
  · rintro ⟨valid, windows, _⟩
    refine ⟨(valid _ List.mem_cons_self).1, ?_⟩
    intro keep hk b hb
    have same := windows _ (List.mem_map_of_mem hk)
    have selected (p : BlockWitness → Bool) :
        b.blockNumber ∈ blockNumbers (source.filter p) ↔ p b = true := by
      constructor
      · intro h
        obtain ⟨c, hc, heq⟩ := List.mem_map.mp h
        obtain ⟨hc', hp⟩ := List.mem_filter.mp hc
        rwa [strictlyIncreasing_inj hv.2.2 c hc' b hb heq] at hp
      · exact fun hp => List.mem_map_of_mem (List.mem_filter.mpr ⟨hb, hp⟩)
    apply bool_eq_of_iff
    rw [← selected keep, ← selected first, same]
  · rintro ⟨hne, equal⟩
    have same : ∀ t ∈ others.map (fun keep => source.filter keep), t = source.filter first := by
      intro t ht
      obtain ⟨keep, hk, rfl⟩ := List.mem_map.mp ht
      exact List.filter_congr (equal keep hk)
    refine ⟨?_, fun t ht => congrArg blockNumbers (same t ht), agree⟩
    intro t ht
    have heq : t = source.filter first := (List.mem_cons.mp ht).elim id (same t)
    rw [heq]
    exact ⟨hne, fun b hb => hv.2.1 b (List.mem_filter.mp hb).1, filterIncreasing hv.2.2 first⟩
where
  filterIncreasing {t : ClientTrace} (h : StrictlyIncreasing t) (p : BlockWitness → Bool) :
      StrictlyIncreasing (t.filter p) := by
    induction t with
    | nil => trivial
    | cons b rest ih =>
      have tail := ih (strictlyIncreasing_tail h)
      rw [List.filter_cons]
      split
      · cases heq : rest.filter p with
        | nil => trivial
        | cons c cs =>
          rw [heq] at tail
          have hc : c ∈ rest.filter p := by rw [heq]; exact List.mem_cons_self
          exact ⟨strictlyIncreasing_head_lt h c (List.mem_filter.mp hc).1, tail⟩
      · exact tail

/-- **Witness 10**: a concrete sorted sample with its exact scaled quantiles
(`[10, 20, 30, 40]`: p50 = 25, p95 = 38.5, p99 = 39.7). -/
theorem quantile_example :
    SortedLE [10, 20, 30, 40] ∧
    quantileScaled (nth [10, 20, 30, 40]) 4 50 100 = 2500 ∧
    quantileScaled (nth [10, 20, 30, 40]) 4 95 100 = 3850 ∧
    quantileScaled (nth [10, 20, 30, 40]) 4 99 100 = 3970 := by
  refine ⟨⟨by decide, by decide, by decide, trivial⟩, ?_, ?_, ?_⟩ <;> decide

/-- **Witness 11**: both verdicts of the multi-config gate. -/
theorem multiConfig_examples :
    checkMultiConfig 2 [ConfigRole.default, ConfigRole.tuned] = true ∧
    checkMultiConfig 3 [ConfigRole.default, ConfigRole.tuned] = false ∧
    checkMultiConfig 2 [ConfigRole.tuned, ConfigRole.tuned] = false ∧
    checkMultiConfig ClientId.rethGuillotine.minConfigs
      [ConfigRole.default, ConfigRole.tuned, ConfigRole.tuned] = true := by
  refine ⟨?_, ?_, ?_, ?_⟩ <;> decide

/-- **Witness 12**: both verdicts of the ranking comparator. -/
theorem rank_examples :
    rankBefore ⟨300, 1, 0⟩ ⟨200, 0, 0⟩ = true ∧
    rankBefore ⟨200, 0, 0⟩ ⟨300, 1, 0⟩ = false ∧
    rankBefore ⟨200, 0, 0⟩ ⟨200, 0, 1⟩ = true := by
  refine ⟨?_, ?_, ?_⟩ <;> decide

/-- **Witness 13**: a concrete block renumbering is rejected. -/
theorem exists_rejected_blockNumber_shift :
    checkSuiteParity
      [[witnessBlock 1], tamperAt [witnessBlock 1] 0
        (fun b => { b with blockNumber := b.blockNumber + 1 })] = false :=
  blockNumber_shift_rejected (base := [witnessBlock 1]) (cand := [witnessBlock 1])
    (windowParityEquiv_refl _) (k := 0) (Nat.zero_lt_succ 0) (delta := 1) (by decide)
    _ List.mem_cons_self (List.mem_cons_of_mem _ List.mem_cons_self)

/-- **Witness 14**: a concrete suite with an empty trace is rejected. -/
theorem exists_rejected_empty_trace :
    checkSuiteParity [[witnessBlock 1], []] = false :=
  empty_trace_rejected (List.mem_cons_of_mem _ List.mem_cons_self)

/-- **Witness 15**: the consensus map fold rejects two payloads for one block number. -/
theorem cmCheck_rejects_conflicting_payload :
    cmCheck [witnessBlock 1, { witnessBlock 1 with gasUsed := 21001 }] = false := by
  cases h : cmCheck [witnessBlock 1, { witnessBlock 1 with gasUsed := 21001 }] with
  | false => rfl
  | true =>
    have hpa := (cmCheck_iff _).mp h
    have hp := hpa (witnessBlock 1) List.mem_cons_self { witnessBlock 1 with gasUsed := 21001 }
      (List.mem_cons_of_mem _ List.mem_cons_self) rfl
    have hg := congrArg Payload.gasUsed hp
    have hne : (21000 : Nat) ≠ 21001 := by decide
    exact False.elim (hne hg)

/-- **Witness 16**: both verdicts of the sortedness check. -/
theorem checkSortedLE_examples :
    checkSortedLE [1, 2] = true ∧ checkSortedLE [2, 1] = false := by
  refine ⟨?_, ?_⟩ <;> decide

/-- **Witness 17**: a client with only default configurations is rejected. -/
theorem exists_rejected_all_default :
    checkMultiConfig 2 [ConfigRole.default, ConfigRole.default] = false := by
  decide

end StateRootParityFormal
