import StateRootParityFormal.Parity

/-!
# The TypeScript consensus-map algorithm equals the specification

`validateSuiteParity` in `src/schema.ts` does not compare client traces pairwise.
It folds every block witness of every config into one `Map<blockNumber, payload>`
per track (first writer wins) and reports a divergence when a later witness for
the same block number carries a different payload. Since the audit it also
requires every config to replay the identical block-number window.

This module models that algorithm (`cmFold`, `tsSuiteCheck`) and proves:

* `cmCheck_iff`: the map fold accepts iff all witnesses agree pairwise per block number.
* `cmCheck_order_invariant`: the verdict does not depend on file, config, or block order.
* `tsSuiteCheck_eq_checkSuiteParity`: the whole TypeScript gate computes exactly the
  specification verifier `checkSuiteParity`.
* `cmCheck_blind_to_subwindow`: the map fold alone accepts any sub-window of a valid
  trace, so the window gate is necessary (the defect fixed in `src/schema.ts`).
-/

namespace StateRootParityFormal

/-- The per-block payload stored in the TypeScript consensus map. -/
structure Payload where
  stateRoot : Bytes32
  receiptsRoot : Bytes32
  gasUsed : Nat
deriving DecidableEq

def BlockWitness.payload (b : BlockWitness) : Payload :=
  ⟨b.stateRoot, b.receiptsRoot, b.gasUsed⟩

theorem blockMatch_iff_payload (b₁ b₂ : BlockWitness) :
    BlockMatch b₁ b₂ ↔ b₁.blockNumber = b₂.blockNumber ∧ b₁.payload = b₂.payload := by
  unfold BlockMatch BlockWitness.payload
  constructor
  · rintro ⟨h1, h2, h3, h4⟩
    exact ⟨h1, by rw [h2, h3, h4]⟩
  · rintro ⟨h1, h⟩
    injection h with h2 h3 h4
    exact ⟨h1, h2, h3, h4⟩

/-- `Map<number, payload>` as an association list. -/
abbrev CMap := List (Nat × Payload)

def cmLookup : CMap → Nat → Option Payload
  | [], _ => none
  | (k, p) :: rest, n => if k = n then some p else cmLookup rest n

theorem cmLookup_cons_eq (m : CMap) (k : Nat) (p : Payload) :
    cmLookup ((k, p) :: m) k = some p := by
  simp [cmLookup]

theorem cmLookup_cons_ne (m : CMap) {k n : Nat} (p : Payload) (h : k ≠ n) :
    cmLookup ((k, p) :: m) n = cmLookup m n := by
  simp [cmLookup, h]

/-- The consensus loop body of `validateSuiteParity`: insert on first sight, compare
on every later sight, keep going after a mismatch. -/
def cmFold : CMap → List BlockWitness → Bool
  | _, [] => true
  | m, b :: rest =>
    match cmLookup m b.blockNumber with
    | none => cmFold ((b.blockNumber, b.payload) :: m) rest
    | some p => decide (p = b.payload) && cmFold m rest

theorem cmFold_cons_none {m : CMap} {b : BlockWitness} {rest : List BlockWitness}
    (h : cmLookup m b.blockNumber = none) :
    cmFold m (b :: rest) = cmFold ((b.blockNumber, b.payload) :: m) rest := by
  simp only [cmFold, h]

theorem cmFold_cons_some {m : CMap} {b : BlockWitness} {rest : List BlockWitness} {p : Payload}
    (h : cmLookup m b.blockNumber = some p) :
    cmFold m (b :: rest) = (decide (p = b.payload) && cmFold m rest) := by
  simp only [cmFold, h]

/-- A witness agrees with the map when the map holds no different payload for its block. -/
def MapAgrees (m : CMap) (b : BlockWitness) : Prop :=
  ∀ p, cmLookup m b.blockNumber = some p → p = b.payload

/-- Witnesses for the same block number carry the same payload. -/
def PairwiseAgree (ws : List BlockWitness) : Prop :=
  ∀ b₁ ∈ ws, ∀ b₂ ∈ ws, b₁.blockNumber = b₂.blockNumber → b₁.payload = b₂.payload

theorem pairwiseAgree_cons {b : BlockWitness} {rest : List BlockWitness}
    (hb : ∀ c ∈ rest, c.blockNumber = b.blockNumber → b.payload = c.payload)
    (hpa : PairwiseAgree rest) : PairwiseAgree (b :: rest) := by
  intro c₁ h₁ c₂ h₂ hbn
  cases List.mem_cons.mp h₁ with
  | inl e₁ =>
    cases List.mem_cons.mp h₂ with
    | inl e₂ => rw [e₁, e₂]
    | inr m₂ =>
      rw [e₁]
      rw [e₁] at hbn
      exact hb c₂ m₂ hbn.symm
  | inr m₁ =>
    cases List.mem_cons.mp h₂ with
    | inl e₂ =>
      rw [e₂]
      rw [e₂] at hbn
      exact (hb c₁ m₁ hbn).symm
    | inr m₂ => exact hpa c₁ m₁ c₂ m₂ hbn

theorem pairwiseAgree_tail {b : BlockWitness} {rest : List BlockWitness}
    (h : PairwiseAgree (b :: rest)) : PairwiseAgree rest :=
  fun c₁ h₁ c₂ h₂ hbn =>
    h c₁ (List.mem_cons_of_mem b h₁) c₂ (List.mem_cons_of_mem b h₂) hbn

/-- **Theorem 18 (Consensus Map Characterization)**: starting from any map `m`, the fold
accepts iff every witness agrees with `m` and all witnesses agree pairwise. -/
theorem cmFold_iff : ∀ (ws : List BlockWitness) (m : CMap),
    cmFold m ws = true ↔ (∀ b ∈ ws, MapAgrees m b) ∧ PairwiseAgree ws
  | [], m => by
    constructor
    · intro _
      refine ⟨?_, ?_⟩
      · intro b hb
        cases hb
      · intro b₁ h₁
        cases h₁
    · intro _
      rfl
  | b :: rest, m => by
    cases hlk : cmLookup m b.blockNumber with
    | none =>
      rw [cmFold_cons_none hlk, cmFold_iff rest ((b.blockNumber, b.payload) :: m)]
      constructor
      · rintro ⟨hmap, hpa⟩
        have hb_rest : ∀ c ∈ rest, c.blockNumber = b.blockNumber → b.payload = c.payload := by
          intro c hc h
          exact hmap c hc b.payload (by rw [h]; exact cmLookup_cons_eq m _ _)
        refine ⟨?_, pairwiseAgree_cons hb_rest hpa⟩
        intro c hc p hp
        cases List.mem_cons.mp hc with
        | inl e =>
          rw [e, hlk] at hp
          cases hp
        | inr hmem =>
          by_cases hbn : b.blockNumber = c.blockNumber
          · rw [← hbn, hlk] at hp
            cases hp
          · exact hmap c hmem p (by rw [cmLookup_cons_ne m _ hbn]; exact hp)
      · rintro ⟨hall, hpa⟩
        refine ⟨?_, pairwiseAgree_tail hpa⟩
        intro c hc p hp
        by_cases hbn : b.blockNumber = c.blockNumber
        · rw [← hbn, cmLookup_cons_eq] at hp
          have h1 : b.payload = p := Option.some.inj hp
          have h2 : b.payload = c.payload :=
            hpa b List.mem_cons_self c (List.mem_cons_of_mem b hc) hbn
          exact h1.symm.trans h2
        · rw [cmLookup_cons_ne m _ hbn] at hp
          exact hall c (List.mem_cons_of_mem b hc) p hp
    | some p₀ =>
      rw [cmFold_cons_some hlk, Bool.and_eq_true, decide_eq_true_eq, cmFold_iff rest m]
      constructor
      · rintro ⟨hp0, hmap, hpa⟩
        have hb_rest : ∀ c ∈ rest, c.blockNumber = b.blockNumber → b.payload = c.payload := by
          intro c hc h
          have h1 : p₀ = c.payload := hmap c hc p₀ (by rw [h]; exact hlk)
          exact hp0.symm.trans h1
        refine ⟨?_, pairwiseAgree_cons hb_rest hpa⟩
        intro c hc p hp
        cases List.mem_cons.mp hc with
        | inl e =>
          rw [e] at hp ⊢
          rw [hlk] at hp
          exact (Option.some.inj hp).symm.trans hp0
        | inr hmem => exact hmap c hmem p hp
      · rintro ⟨hall, hpa⟩
        exact ⟨hall b List.mem_cons_self p₀ hlk,
          fun c hc => hall c (List.mem_cons_of_mem b hc), pairwiseAgree_tail hpa⟩

/-- The consensus check starting from the empty map. -/
def cmCheck (ws : List BlockWitness) : Bool := cmFold [] ws

/-- **Theorem 19**: the O(N) map fold accepts iff all witnesses agree per block number. -/
theorem cmCheck_iff (ws : List BlockWitness) : cmCheck ws = true ↔ PairwiseAgree ws := by
  unfold cmCheck
  rw [cmFold_iff ws []]
  constructor
  · exact fun h => h.2
  · intro h
    refine ⟨?_, h⟩
    intro b _ p hp
    simp [cmLookup] at hp

theorem bool_eq_of_iff {a b : Bool} (h : a = true ↔ b = true) : a = b := by
  cases a with
  | true => exact (h.mp rfl).symm
  | false =>
    cases b with
    | false => rfl
    | true => exact absurd (h.mpr rfl) (by decide)

/-- **Theorem 20 (Order Invariance of the Map Fold)**: the verdict depends only on the
set of witnesses, not on file order, config order, or block order. -/
theorem cmCheck_order_invariant {ws₁ ws₂ : List BlockWitness} (hmem : ∀ b, b ∈ ws₁ ↔ b ∈ ws₂) :
    cmCheck ws₁ = cmCheck ws₂ := by
  apply bool_eq_of_iff
  rw [cmCheck_iff, cmCheck_iff]
  constructor
  · intro h b₁ h₁ b₂ h₂ hbn
    exact h b₁ ((hmem b₁).mpr h₁) b₂ ((hmem b₂).mpr h₂) hbn
  · intro h b₁ h₁ b₂ h₂ hbn
    exact h b₁ ((hmem b₁).mp h₁) b₂ ((hmem b₂).mp h₂) hbn

/-! ## The suite-level TypeScript gate -/

/-- All block witnesses of all configs, in file order. -/
def flattenTraces : List ClientTrace → List BlockWitness
  | [] => []
  | t :: rest => t ++ flattenTraces rest

theorem mem_flattenTraces {b : BlockWitness} : ∀ {suite : List ClientTrace},
    b ∈ flattenTraces suite ↔ ∃ t, t ∈ suite ∧ b ∈ t
  | [] => by
    show b ∈ ([] : List BlockWitness) ↔ _
    constructor
    · intro h
      cases h
    · rintro ⟨_, ht, _⟩
      cases ht
  | t :: rest => by
    show b ∈ t ++ flattenTraces rest ↔ _
    rw [List.mem_append, mem_flattenTraces (suite := rest)]
    constructor
    · intro h
      cases h with
      | inl h => exact ⟨t, List.mem_cons_self, h⟩
      | inr h =>
        have ⟨t', ht', hb⟩ := h
        exact ⟨t', List.mem_cons_of_mem t ht', hb⟩
    · rintro ⟨t', ht', hb⟩
      cases List.mem_cons.mp ht' with
      | inl e => rw [e] at hb; exact Or.inl hb
      | inr hm => exact Or.inr ⟨t', hm, hb⟩

/-- The block-number window of a trace (`windowNumbers` in `validateSuiteParity`). -/
def blockNumbers (t : ClientTrace) : List Nat := t.map (fun b => b.blockNumber)

/-- Executable model of the audited TypeScript suite gate: every trace locally valid,
every trace replays the reference window, and the consensus map fold accepts. -/
def tsSuiteCheck : List ClientTrace → Bool
  | [] => false
  | base :: rest =>
    (base :: rest).all checkTraceValid &&
    rest.all (fun t => decide (blockNumbers t = blockNumbers base)) &&
    cmCheck (flattenTraces (base :: rest))

theorem tsSuiteCheck_cons_iff (base : ClientTrace) (rest : List ClientTrace) :
    tsSuiteCheck (base :: rest) = true ↔
      (∀ t ∈ base :: rest, ValidTrace t) ∧
      (∀ t ∈ rest, blockNumbers t = blockNumbers base) ∧
      PairwiseAgree (flattenTraces (base :: rest)) := by
  simp only [tsSuiteCheck, Bool.and_eq_true, List.all_eq_true, decide_eq_true_eq, cmCheck_iff,
    checkTraceValid_iff, and_assoc]

theorem windowParity_blockNumbers : ∀ {t₁ t₂ : ClientTrace},
    WindowParityEquiv t₁ t₂ → blockNumbers t₁ = blockNumbers t₂
  | [], [], _ => rfl
  | b₁ :: r₁, b₂ :: r₂, ⟨hb, hr⟩ => by
    show b₁.blockNumber :: blockNumbers r₁ = b₂.blockNumber :: blockNumbers r₂
    rw [hb.1, windowParity_blockNumbers hr]

theorem windowParity_of_agree : ∀ (t₁ t₂ : ClientTrace),
    blockNumbers t₁ = blockNumbers t₂ →
    (∀ b₁ ∈ t₁, ∀ b₂ ∈ t₂, b₁.blockNumber = b₂.blockNumber → b₁.payload = b₂.payload) →
    WindowParityEquiv t₁ t₂
  | [], [], _, _ => trivial
  | [], _ :: _, h, _ => by cases h
  | _ :: _, [], h, _ => by cases h
  | b₁ :: r₁, b₂ :: r₂, h, hag => by
    have h' : b₁.blockNumber :: blockNumbers r₁ = b₂.blockNumber :: blockNumbers r₂ := h
    injection h' with hbn hrest
    exact ⟨(blockMatch_iff_payload b₁ b₂).mpr
        ⟨hbn, hag b₁ List.mem_cons_self b₂ List.mem_cons_self hbn⟩,
      windowParity_of_agree r₁ r₂ hrest (fun c₁ h₁ c₂ h₂ hc =>
        hag c₁ (List.mem_cons_of_mem b₁ h₁) c₂ (List.mem_cons_of_mem b₂ h₂) hc)⟩

theorem strictlyIncreasing_tail {b : BlockWitness} {t : ClientTrace}
    (h : StrictlyIncreasing (b :: t)) : StrictlyIncreasing t := by
  cases t with
  | nil => trivial
  | cons _ _ => exact h.2

theorem strictlyIncreasing_head_lt : ∀ {t : ClientTrace} {b : BlockWitness},
    StrictlyIncreasing (b :: t) → ∀ c ∈ t, b.blockNumber < c.blockNumber
  | [], _, _, _, hc => by cases hc
  | d :: _, b, h, c, hc => by
    have hbd : b.blockNumber < d.blockNumber := h.1
    cases List.mem_cons.mp hc with
    | inl e => rw [e]; exact hbd
    | inr hmem => exact Nat.lt_trans hbd (strictlyIncreasing_head_lt h.2 c hmem)

/-- Strictly increasing block numbers identify a block within a trace. -/
theorem strictlyIncreasing_inj : ∀ {t : ClientTrace}, StrictlyIncreasing t →
    ∀ b₁ ∈ t, ∀ b₂ ∈ t, b₁.blockNumber = b₂.blockNumber → b₁ = b₂
  | [], _, _, h₁, _, _, _ => by cases h₁
  | d :: _, h, b₁, h₁, b₂, h₂, hbn => by
    cases List.mem_cons.mp h₁ with
    | inl e₁ =>
      cases List.mem_cons.mp h₂ with
      | inl e₂ => rw [e₁, e₂]
      | inr m₂ =>
        have hlt := strictlyIncreasing_head_lt h b₂ m₂
        rw [e₁] at hbn
        omega
    | inr m₁ =>
      cases List.mem_cons.mp h₂ with
      | inl e₂ =>
        have hlt := strictlyIncreasing_head_lt h b₁ m₁
        rw [e₂] at hbn
        omega
      | inr m₂ => exact strictlyIncreasing_inj (strictlyIncreasing_tail h) b₁ m₁ b₂ m₂ hbn

theorem windowParity_mem : ∀ {t₁ t₂ : ClientTrace}, WindowParityEquiv t₁ t₂ →
    ∀ b₁ ∈ t₁, ∃ b₂, b₂ ∈ t₂ ∧ BlockMatch b₁ b₂
  | [], [], _, _, h₁ => by cases h₁
  | c₁ :: _, c₂ :: _, ⟨hb, hr⟩, b₁, h₁ => by
    cases List.mem_cons.mp h₁ with
    | inl e => exact ⟨c₂, List.mem_cons_self, by rw [e]; exact hb⟩
    | inr m =>
      have ⟨b₂, hm, hmatch⟩ := windowParity_mem hr b₁ m
      exact ⟨b₂, List.mem_cons_of_mem c₂ hm, hmatch⟩

/-- **Theorem 21 (Implementation Equals Specification)**: the audited TypeScript gate
(local validity + identical block windows + first-writer-wins consensus map) returns
exactly the verdict of the all-pairs specification verifier, for every suite. -/
theorem tsSuiteCheck_eq_checkSuiteParity (suite : List ClientTrace) :
    tsSuiteCheck suite = checkSuiteParity suite := by
  apply bool_eq_of_iff
  cases suite with
  | nil =>
    show (false = true) ↔ (false = true)
    exact Iff.rfl
  | cons base rest =>
    rw [tsSuiteCheck_cons_iff, checkSuiteParity_iff, suite_all_pairs_iff_baseline]
    constructor
    · rintro ⟨hvalid, hwin, hpa⟩
      refine ⟨List.cons_ne_nil base rest, hvalid, ?_⟩
      intro t ht
      apply windowParity_of_agree base t (hwin t ht).symm
      intro b₁ h₁ b₂ h₂ hbn
      exact hpa b₁ (mem_flattenTraces.mpr ⟨base, List.mem_cons_self, h₁⟩)
        b₂ (mem_flattenTraces.mpr ⟨t, List.mem_cons_of_mem base ht, h₂⟩) hbn
    · rintro ⟨_, hvalid, hbase⟩
      have hall : SuiteAllPairsParity (base :: rest) :=
        (suite_all_pairs_iff_baseline base rest).mpr hbase
      refine ⟨hvalid, ?_, ?_⟩
      · intro t ht
        exact (windowParity_blockNumbers (hbase t ht)).symm
      · intro b₁ h₁ b₂ h₂ hbn
        have ⟨t₁, ht₁, hb₁⟩ := mem_flattenTraces.mp h₁
        have ⟨t₂, ht₂, hb₂⟩ := mem_flattenTraces.mp h₂
        have ⟨b₁', hb₁', hm⟩ := windowParity_mem (hall t₁ ht₁ t₂ ht₂) b₁ hb₁
        have ⟨_, _, hinc⟩ := hvalid t₂ ht₂
        have heq : b₁' = b₂ :=
          strictlyIncreasing_inj hinc b₁' hb₁' b₂ hb₂ (hm.1.symm.trans hbn)
        rw [← heq]
        exact ((blockMatch_iff_payload b₁ b₁').mp hm).2

/-- **Theorem 22**: the TypeScript gate is sound and complete for all-pairs 0-diff parity. -/
theorem tsSuiteCheck_iff (suite : List ClientTrace) :
    tsSuiteCheck suite = true ↔
      (suite ≠ [] ∧ AllTracesValid suite ∧ SuiteAllPairsParity suite) := by
  rw [tsSuiteCheck_eq_checkSuiteParity, checkSuiteParity_iff]

/-- **Theorem 23 (The Map Fold Alone Is Blind To Sub-Windows)**: for a strictly increasing
trace `t` and ANY trace `s` drawn from the blocks of `t` (a prefix, a suffix, a single
block, or the empty window), the consensus map fold accepts `[t, s]`. The window gate in
`tsSuiteCheck` is therefore necessary: without it a client could report a shorter window
and pass 0-diff parity. -/
theorem cmCheck_blind_to_subwindow {t s : ClientTrace} (hinc : StrictlyIncreasing t)
    (hsub : ∀ b ∈ s, b ∈ t) : cmCheck (flattenTraces [t, s]) = true := by
  have key : ∀ b, b ∈ flattenTraces [t, s] → b ∈ t := by
    intro b hb
    have ⟨t', ht', hb'⟩ := mem_flattenTraces.mp hb
    cases List.mem_cons.mp ht' with
    | inl e => rw [e] at hb'; exact hb'
    | inr h =>
      cases List.mem_cons.mp h with
      | inl e => rw [e] at hb'; exact hsub b hb'
      | inr h' => cases h'
  rw [cmCheck_iff]
  intro b₁ h₁ b₂ h₂ hbn
  rw [strictlyIncreasing_inj hinc b₁ (key b₁ h₁) b₂ (key b₂ h₂) hbn]

end StateRootParityFormal
