import StateRootParityFormal.Bytes32

/-!
# 0-diff window parity, multi-client consensus, and the executable verifier

Specification of the cross-client parity gate in `src/schema.ts`
(`validateClientResult` + `validateSuiteParity`): per-block witnesses, valid
traces, the `WindowParityEquiv` equivalence relation, all-pairs consensus, and
the sound and complete executable verifier `checkSuiteParity`.
-/

namespace StateRootParityFormal

/-- Per-block Engine API execution witness (`src/schema.ts:BlockParityWitness`). -/
structure BlockWitness where
  blockNumber : Nat
  stateRoot : Bytes32
  receiptsRoot : Bytes32
  gasUsed : Nat
  status : EngineStatus
deriving DecidableEq

/-- Exact execution-output match between two block witnesses (canonical stateRoot,
receiptsRoot, gasUsed, and blockNumber). -/
def BlockMatch (b₁ b₂ : BlockWitness) : Prop :=
  b₁.blockNumber = b₂.blockNumber ∧
  b₁.stateRoot = b₂.stateRoot ∧
  b₁.receiptsRoot = b₂.receiptsRoot ∧
  b₁.gasUsed = b₂.gasUsed

/-- Executable per-block parity check. -/
def checkBlockMatch (b₁ b₂ : BlockWitness) : Bool :=
  (b₁.blockNumber == b₂.blockNumber) &&
  (b₁.stateRoot == b₂.stateRoot) &&
  (b₁.receiptsRoot == b₂.receiptsRoot) &&
  (b₁.gasUsed == b₂.gasUsed)

theorem checkBlockMatch_iff (b₁ b₂ : BlockWitness) :
    checkBlockMatch b₁ b₂ = true ↔ BlockMatch b₁ b₂ := by
  unfold checkBlockMatch BlockMatch
  simp only [Bool.and_eq_true, beq_iff_eq, Bytes32.beq_iff_eq, and_assoc]

theorem blockMatch_refl (b : BlockWitness) : BlockMatch b b :=
  ⟨rfl, rfl, rfl, rfl⟩

theorem blockMatch_symm {b₁ b₂ : BlockWitness} (h : BlockMatch b₁ b₂) : BlockMatch b₂ b₁ :=
  ⟨h.1.symm, h.2.1.symm, h.2.2.1.symm, h.2.2.2.symm⟩

theorem blockMatch_trans {b₁ b₂ b₃ : BlockWitness}
    (h12 : BlockMatch b₁ b₂) (h23 : BlockMatch b₂ b₃) : BlockMatch b₁ b₃ :=
  ⟨h12.1.trans h23.1, h12.2.1.trans h23.2.1, h12.2.2.1.trans h23.2.2.1, h12.2.2.2.trans h23.2.2.2⟩

/-- A client's execution trace over a contiguous block replay window. -/
abbrev ClientTrace := List BlockWitness

/-- Strictly increasing block numbers along a trace. -/
def StrictlyIncreasing : ClientTrace → Prop
  | [] => True
  | [_] => True
  | b₁ :: b₂ :: rest => b₁.blockNumber < b₂.blockNumber ∧ StrictlyIncreasing (b₂ :: rest)

def checkStrictlyIncreasing : ClientTrace → Bool
  | [] => true
  | [_] => true
  | b₁ :: b₂ :: rest => decide (b₁.blockNumber < b₂.blockNumber) && checkStrictlyIncreasing (b₂ :: rest)

theorem checkStrictlyIncreasing_iff : ∀ t : ClientTrace,
    checkStrictlyIncreasing t = true ↔ StrictlyIncreasing t
  | [] => by simp [checkStrictlyIncreasing, StrictlyIncreasing]
  | [_] => by simp [checkStrictlyIncreasing, StrictlyIncreasing]
  | b₁ :: b₂ :: rest => by
    simp only [checkStrictlyIncreasing, StrictlyIncreasing, Bool.and_eq_true, decide_eq_true_eq]
    rw [checkStrictlyIncreasing_iff (b₂ :: rest)]

/-- Every block in a trace returned Engine API `VALID`. -/
def AllEngineValid (t : ClientTrace) : Prop :=
  ∀ b ∈ t, b.status = .valid

def checkAllEngineValid (t : ClientTrace) : Bool :=
  t.all (fun b => b.status == .valid)

theorem checkAllEngineValid_iff (t : ClientTrace) :
    checkAllEngineValid t = true ↔ AllEngineValid t := by
  unfold checkAllEngineValid AllEngineValid
  rw [List.all_eq_true]
  constructor
  · intro h b hb
    exact (EngineStatus.beq_iff_eq b.status .valid).mp (h b hb)
  · intro h b hb
    exact (EngineStatus.beq_iff_eq b.status .valid).mpr (h b hb)

/-- A trace is locally valid iff it is non-empty, strictly increasing in blockNumber,
and every block returned Engine API status `VALID`. -/
def ValidTrace (t : ClientTrace) : Prop :=
  t ≠ [] ∧ AllEngineValid t ∧ StrictlyIncreasing t

def checkTraceValid (t : ClientTrace) : Bool :=
  !t.isEmpty && checkAllEngineValid t && checkStrictlyIncreasing t

theorem checkTraceValid_iff (t : ClientTrace) :
    checkTraceValid t = true ↔ ValidTrace t := by
  unfold checkTraceValid ValidTrace
  simp only [Bool.and_eq_true, Bool.not_eq_true', List.isEmpty_eq_false_iff,
    checkAllEngineValid_iff, checkStrictlyIncreasing_iff, and_assoc]

/-! ## Section 1: 0-Diff State-Root Parity Equivalence Relation -/

/-- Two client traces satisfy **0-diff window parity** iff they have identical length and
match bit-for-bit on `(blockNumber, stateRoot, receiptsRoot, gasUsed)` at every block. -/
def WindowParityEquiv : ClientTrace → ClientTrace → Prop
  | [], [] => True
  | b₁ :: r₁, b₂ :: r₂ => BlockMatch b₁ b₂ ∧ WindowParityEquiv r₁ r₂
  | _, _ => False

/-- Executable 0-diff trace parity comparator. -/
def checkTraceParity : ClientTrace → ClientTrace → Bool
  | [], [] => true
  | b₁ :: r₁, b₂ :: r₂ => checkBlockMatch b₁ b₂ && checkTraceParity r₁ r₂
  | _, _ => false

theorem checkTraceParity_iff : ∀ t₁ t₂ : ClientTrace,
    checkTraceParity t₁ t₂ = true ↔ WindowParityEquiv t₁ t₂
  | [], [] => by simp [checkTraceParity, WindowParityEquiv]
  | [], _ :: _ => by simp [checkTraceParity, WindowParityEquiv]
  | _ :: _, [] => by simp [checkTraceParity, WindowParityEquiv]
  | b₁ :: r₁, b₂ :: r₂ => by
    simp only [checkTraceParity, WindowParityEquiv, Bool.and_eq_true, checkBlockMatch_iff]
    rw [checkTraceParity_iff r₁ r₂]

/-- **Theorem 1 (Reflexivity)**: Every trace has 0-diff parity with itself. -/
theorem windowParityEquiv_refl : ∀ t : ClientTrace, WindowParityEquiv t t
  | [] => trivial
  | b :: rest => ⟨blockMatch_refl b, windowParityEquiv_refl rest⟩

/-- **Theorem 2 (Symmetry)**: 0-diff parity is symmetric between any two clients. -/
theorem windowParityEquiv_symm : ∀ {t₁ t₂ : ClientTrace},
    WindowParityEquiv t₁ t₂ → WindowParityEquiv t₂ t₁
  | [], [], _ => trivial
  | _ :: _, _ :: _, ⟨hb, hr⟩ => ⟨blockMatch_symm hb, windowParityEquiv_symm hr⟩

/-- **Theorem 3 (Transitivity)**: 0-diff parity is transitive across arbitrary clients. -/
theorem windowParityEquiv_trans : ∀ {t₁ t₂ t₃ : ClientTrace},
    WindowParityEquiv t₁ t₂ → WindowParityEquiv t₂ t₃ → WindowParityEquiv t₁ t₃
  | [], [], [], _, _ => trivial
  | _ :: _, _ :: _, _ :: _, ⟨h12, hr12⟩, ⟨h23, hr23⟩ =>
    ⟨blockMatch_trans h12 h23, windowParityEquiv_trans hr12 hr23⟩

/-- Equivalence characterization via length and index-wise `BlockMatch`. -/
theorem windowParityEquiv_iff_getElem : ∀ t₁ t₂ : ClientTrace,
    WindowParityEquiv t₁ t₂ ↔
      t₁.length = t₂.length ∧ ∀ (i : Nat) (h₁ : i < t₁.length) (h₂ : i < t₂.length),
        BlockMatch t₁[i] t₂[i]
  | [], [] => by
    constructor
    · intro _; exact ⟨rfl, fun _ h₁ _ => absurd h₁ (Nat.not_lt_zero _)⟩
    · intro _; trivial
  | [], _ :: _ => by
    constructor
    · intro h; exact False.elim h
    · intro ⟨h, _⟩; cases h
  | _ :: _, [] => by
    constructor
    · intro h; exact False.elim h
    · intro ⟨h, _⟩; cases h
  | b₁ :: r₁, b₂ :: r₂ => by
    constructor
    · intro ⟨hb, hr⟩
      have ⟨hlen, hget⟩ := (windowParityEquiv_iff_getElem r₁ r₂).mp hr
      refine ⟨congrArg Nat.succ hlen, ?_⟩
      intro i h₁ h₂
      cases i with
      | zero => exact hb
      | succ k => exact hget k (Nat.lt_of_succ_lt_succ h₁) (Nat.lt_of_succ_lt_succ h₂)
    · intro ⟨hlen, hget⟩
      have hb : BlockMatch b₁ b₂ := hget 0 (Nat.zero_lt_succ _) (Nat.zero_lt_succ _)
      have hr : WindowParityEquiv r₁ r₂ := (windowParityEquiv_iff_getElem r₁ r₂).mpr
        ⟨Nat.succ.inj hlen, fun k h₁ h₂ => hget (k + 1) (Nat.succ_lt_succ h₁) (Nat.succ_lt_succ h₂)⟩
      exact ⟨hb, hr⟩

/-! ## Section 2: Multi-Client Suite Consensus & Single-Mismatch Rejection -/

/-- All-pairs 0-diff state-root consensus across an arbitrary set (list) of clients. -/
def SuiteAllPairsParity (suite : List ClientTrace) : Prop :=
  ∀ t₁ ∈ suite, ∀ t₂ ∈ suite, WindowParityEquiv t₁ t₂

/-- Every client in `suite` matches a canonical reference baseline (e.g., `geth`). -/
def SuiteMatchesBaseline (baseline : ClientTrace) (suite : List ClientTrace) : Prop :=
  ∀ t ∈ suite, WindowParityEquiv baseline t

/-- Every client trace in the suite is locally valid (non-empty, strictly increasing, all `VALID`). -/
def AllTracesValid (suite : List ClientTrace) : Prop :=
  ∀ t ∈ suite, ValidTrace t

/-- **Theorem 4 (O(N) Canonical Baseline Equivalence)**:
Across any arbitrary non-empty set of execution clients `base :: rest`, pairwise 0-diff
parity across all `N²` client pairs holds IF AND ONLY IF every client matches the
single canonical reference baseline `base` (justifying the linear-time consensus check
in `src/schema.ts:validateSuiteParity`). -/
theorem suite_all_pairs_iff_baseline (base : ClientTrace) (rest : List ClientTrace) :
    SuiteAllPairsParity (base :: rest) ↔ SuiteMatchesBaseline base rest := by
  constructor
  · intro hAll t ht
    exact hAll base List.mem_cons_self t (List.mem_cons_of_mem base ht)
  · intro hBase t₁ ht₁ t₂ ht₂
    have hb1 : WindowParityEquiv base t₁ := by
      cases List.mem_cons.mp ht₁ with
      | inl heq => rw [heq]; exact windowParityEquiv_refl base
      | inr hmem => exact hBase t₁ hmem
    have hb2 : WindowParityEquiv base t₂ := by
      cases List.mem_cons.mp ht₂ with
      | inl heq => rw [heq]; exact windowParityEquiv_refl base
      | inr hmem => exact hBase t₂ hmem
    exact windowParityEquiv_trans (windowParityEquiv_symm hb1) hb2

/-- **Theorem 5 (Client-Order / Set Invariance)**:
`SuiteAllPairsParity` depends only on the set of client traces, not their ordering. -/
theorem suite_parity_order_invariant {s₁ s₂ : List ClientTrace}
    (hmem : ∀ t, t ∈ s₁ ↔ t ∈ s₂) :
    SuiteAllPairsParity s₁ ↔ SuiteAllPairsParity s₂ := by
  constructor
  · intro h t₁ ht₁ t₂ ht₂
    exact h t₁ ((hmem t₁).mpr ht₁) t₂ ((hmem t₂).mpr ht₂)
  · intro h t₁ ht₁ t₂ ht₂
    exact h t₁ ((hmem t₁).mp ht₁) t₂ ((hmem t₂).mp ht₂)

/-- Executable multi-client 0-diff parity & validity gate (`scripts/verify-state-root-parity.ts`). -/
def checkSuiteParity : List ClientTrace → Bool
  | [] => false
  | base :: rest =>
    checkTraceValid base &&
    rest.all (fun t => checkTraceValid t && checkTraceParity base t)

/-- **Theorem 6 (Executable Verifier Soundness & Completeness)**:
`checkSuiteParity suite = true` IF AND ONLY IF `suite` is non-empty, every client trace
is locally valid (`VALID` Engine status + strictly increasing blocks), AND every pair of
clients in the suite achieves 0-diff bit-exact parity. -/
theorem checkSuiteParity_iff (suite : List ClientTrace) :
    checkSuiteParity suite = true ↔
      (suite ≠ [] ∧ AllTracesValid suite ∧ SuiteAllPairsParity suite) := by
  cases suite with
  | nil =>
    simp [checkSuiteParity]
  | cons base rest =>
    simp only [checkSuiteParity, Bool.and_eq_true, List.all_eq_true, checkTraceValid_iff,
      checkTraceParity_iff, ne_eq, reduceCtorEq, not_false_eq_true, true_and]
    rw [suite_all_pairs_iff_baseline]
    constructor
    · rintro ⟨hvb, hrest⟩
      refine ⟨?_, ?_⟩
      · intro t ht
        cases List.mem_cons.mp ht with
        | inl heq => subst heq; exact hvb
        | inr hm => exact (hrest t hm).1
      · intro t ht
        exact (hrest t ht).2
    · rintro ⟨hvalid, hbase⟩
      refine ⟨hvalid base List.mem_cons_self, ?_⟩
      intro t ht
      exact ⟨hvalid t (List.mem_cons_of_mem base ht), hbase t ht⟩

/-- **Theorem 7 (Single-Mismatch Rejection across Arbitrary Client Sets)**:
If ANY two clients `t₁, t₂ ∈ suite` diverge on `stateRoot`, `receiptsRoot`, `gasUsed`,
or `blockNumber` at ANY block index `i`, then `checkSuiteParity suite = false`. -/
theorem single_mismatch_rejected {suite : List ClientTrace}
    {t₁ t₂ : ClientTrace} (ht₁ : t₁ ∈ suite) (ht₂ : t₂ ∈ suite)
    {i : Nat} (h₁ : i < t₁.length) (h₂ : i < t₂.length)
    (hdiff : ¬ BlockMatch t₁[i] t₂[i]) :
    checkSuiteParity suite = false := by
  cases h : checkSuiteParity suite with
  | false => rfl
  | true =>
    exfalso
    have ⟨_, _, hAll⟩ := (checkSuiteParity_iff suite).mp h
    have hEq := hAll t₁ ht₁ t₂ ht₂
    have ⟨_, hGet⟩ := (windowParityEquiv_iff_getElem t₁ t₂).mp hEq
    exact hdiff (hGet i h₁ h₂)

/-- **Theorem 8 (Non-VALID Engine API Status Rejection)**:
If ANY block in ANY client trace returns `INVALID`, `SYNCING`, or `ACCEPTED`
(`b.status ≠ .valid`), then `checkSuiteParity suite = false`. -/
theorem non_valid_engine_status_rejected {suite : List ClientTrace}
    {t : ClientTrace} (ht : t ∈ suite) {b : BlockWitness} (hb : b ∈ t)
    (hbad : b.status ≠ .valid) :
    checkSuiteParity suite = false := by
  cases h : checkSuiteParity suite with
  | false => rfl
  | true =>
    exfalso
    have ⟨_, hValid, _⟩ := (checkSuiteParity_iff suite).mp h
    have ⟨_, hAllValid, _⟩ := hValid t ht
    exact hbad (hAllValid b hb)

end StateRootParityFormal
