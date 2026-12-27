/-!
# Multi-configuration fairness gate and deterministic ranking order

* `checkMultiConfig` models the `multi_config` checks of `validateClientResult`
  in `src/schema.ts`: at least `minConfigs` configurations, at least one
  `default`, at least one `tuned`.
* `rankBefore` models the comparator of `aggregateResults` in `src/aggregate.ts`:
  throughput descending, then `clientId`, then `configId` (code-unit order, here
  abstracted to the rank of each id). It is proved to be a strict total order on
  rows with distinct `(clientId, configId)`, so the published ranking is unique
  and independent of the order in which result files are read.
-/

namespace StateRootParityFormal

/-- `ClientConfigurationResult.role`. -/
inductive ConfigRole where
  | default
  | tuned
deriving DecidableEq

/-- Executable multi-configuration gate. -/
def checkMultiConfig (minConfigs : Nat) (roles : List ConfigRole) : Bool :=
  decide (minConfigs ≤ roles.length) &&
  roles.any (fun r => decide (r = ConfigRole.default)) &&
  roles.any (fun r => decide (r = ConfigRole.tuned))

/-- **Theorem 31 (Multi-Config Gate Soundness & Completeness)**. -/
theorem checkMultiConfig_iff (m : Nat) (roles : List ConfigRole) :
    checkMultiConfig m roles = true ↔
      m ≤ roles.length ∧ ConfigRole.default ∈ roles ∧ ConfigRole.tuned ∈ roles := by
  unfold checkMultiConfig
  simp only [Bool.and_eq_true, decide_eq_true_eq, List.any_eq_true, and_assoc]
  constructor
  · rintro ⟨h, ⟨x, hx, hxe⟩, ⟨y, hy, hye⟩⟩
    rw [hxe] at hx
    rw [hye] at hy
    exact ⟨h, hx, hy⟩
  · rintro ⟨h, hd, ht⟩
    exact ⟨h, ⟨_, hd, rfl⟩, ⟨_, ht, rfl⟩⟩

/-- Appending more roles preserves the minimum count and both required roles.
    This concerns configuration coverage alone, independent of result validity. -/
theorem checkMultiConfig_append {m : Nat} {roles extra : List ConfigRole}
    (h : checkMultiConfig m roles = true) :
    checkMultiConfig m (roles ++ extra) = true := by
  have ⟨hlen, hd, ht⟩ := (checkMultiConfig_iff m roles).mp h
  apply (checkMultiConfig_iff m (roles ++ extra)).mpr
  refine ⟨?_, List.mem_append.mpr (Or.inl hd), List.mem_append.mpr (Or.inl ht)⟩
  rw [List.length_append]
  exact Nat.le_trans hlen (Nat.le_add_right _ _)

/-- Reordering client configurations preserves the role coverage gate. -/
theorem checkMultiConfig_perm {m : Nat} {xs ys : List ConfigRole} (h : xs.Perm ys) :
    checkMultiConfig m xs = checkMultiConfig m ys := by
  apply Bool.eq_iff_iff.mpr
  rw [checkMultiConfig_iff, checkMultiConfig_iff, h.length_eq, h.mem_iff, h.mem_iff]

/-- **Theorem 32**: whatever `minConfigs` a registry entry declares, an accepted client
ran at least two configurations, because one config cannot be both `default` and `tuned`. -/
theorem multiConfig_at_least_two {m : Nat} {roles : List ConfigRole}
    (h : checkMultiConfig m roles = true) : 2 ≤ roles.length := by
  have ⟨_, hd, ht⟩ := (checkMultiConfig_iff m roles).mp h
  cases roles with
  | nil => cases hd
  | cons a rest =>
    cases rest with
    | nil =>
      rw [List.mem_singleton] at hd ht
      exact absurd (hd.trans ht.symm) (by decide)
    | cons _ rest' =>
      show 2 ≤ rest'.length + 2
      omega

/-- **Theorem 33**: a client that only ran tuned configurations (no official default
baseline) is rejected. -/
theorem all_tuned_rejected {m : Nat} {roles : List ConfigRole}
    (h : ∀ r ∈ roles, r = ConfigRole.tuned) : checkMultiConfig m roles = false := by
  cases hc : checkMultiConfig m roles with
  | false => rfl
  | true =>
    have ⟨_, hd, _⟩ := (checkMultiConfig_iff m roles).mp hc
    exact absurd (h _ hd) (by decide)

/-- **Theorem 34**: a client that only ran default configurations is rejected. -/
theorem all_default_rejected {m : Nat} {roles : List ConfigRole}
    (h : ∀ r ∈ roles, r = ConfigRole.default) : checkMultiConfig m roles = false := by
  cases hc : checkMultiConfig m roles with
  | false => rfl
  | true =>
    have ⟨_, _, ht⟩ := (checkMultiConfig_iff m roles).mp hc
    exact absurd (h _ ht) (by decide)

/-- **Theorem 35**: too few configurations is rejected regardless of roles. -/
theorem too_few_configs_rejected {m : Nat} {roles : List ConfigRole}
    (h : roles.length < m) : checkMultiConfig m roles = false := by
  cases hc : checkMultiConfig m roles with
  | false => rfl
  | true =>
    have ⟨hlen, _, _⟩ := (checkMultiConfig_iff m roles).mp hc
    omega

/-! ## Ranking comparator -/

/-- Sort key of one `AggregatedConfigRow`. `client` and `config` are the ranks of
`clientId` and `configId` in UTF-16 code-unit order (`compareCodeUnits`). -/
structure RankKey where
  mgas : Nat
  client : Nat
  config : Nat
deriving DecidableEq

/-- `true` when `a` is listed strictly before `b`: higher throughput first, ties
broken by `clientId` then `configId` ascending. -/
def rankBefore (a b : RankKey) : Bool :=
  decide (b.mgas < a.mgas) ||
  (decide (a.mgas = b.mgas) &&
    (decide (a.client < b.client) ||
      (decide (a.client = b.client) && decide (a.config < b.config))))

theorem rankBefore_iff (a b : RankKey) :
    rankBefore a b = true ↔
      (b.mgas < a.mgas ∨
        (a.mgas = b.mgas ∧ (a.client < b.client ∨ (a.client = b.client ∧ a.config < b.config)))) := by
  unfold rankBefore
  simp only [Bool.or_eq_true, Bool.and_eq_true, decide_eq_true_eq]

/-- **Theorem 36**: no row ranks before itself. -/
theorem rankBefore_irrefl (a : RankKey) : rankBefore a a = false := by
  cases h : rankBefore a a with
  | false => rfl
  | true =>
    have h1 := (rankBefore_iff a a).mp h
    omega

/-- **Theorem 37**: the ranking is asymmetric. -/
theorem rankBefore_asymm {a b : RankKey} (hab : rankBefore a b = true) :
    rankBefore b a = false := by
  cases h : rankBefore b a with
  | false => rfl
  | true =>
    have h1 := (rankBefore_iff a b).mp hab
    have h2 := (rankBefore_iff b a).mp h
    omega

/-- **Theorem 38**: the ranking is transitive. -/
theorem rankBefore_trans {a b c : RankKey} (hab : rankBefore a b = true)
    (hbc : rankBefore b c = true) : rankBefore a c = true := by
  have h1 := (rankBefore_iff a b).mp hab
  have h2 := (rankBefore_iff b c).mp hbc
  apply (rankBefore_iff a c).mpr
  omega

/-- **Theorem 39 (Ranking Totality)**: two rows with different `(clientId, configId)`
are always strictly ordered, so the sorted output has exactly one valid order. -/
theorem rankBefore_total {a b : RankKey} (hne : a.client ≠ b.client ∨ a.config ≠ b.config) :
    rankBefore a b = true ∨ rankBefore b a = true := by
  rw [rankBefore_iff, rankBefore_iff]
  omega

/-- A fair matrix remains fair if a downstream report asks for fewer rows. -/
theorem checkMultiConfig_relax {m n : Nat} {roles : List ConfigRole} (h : n ≤ m)
    (ok : checkMultiConfig m roles = true) : checkMultiConfig n roles = true := by
  obtain ⟨count, both⟩ := (checkMultiConfig_iff _ _).mp ok
  exact (checkMultiConfig_iff _ _).mpr ⟨Nat.le_trans h count, both⟩

/-- Combining separately collected default and tuned results meets the
    two-row fairness rule. Neither side needs to be a complete report. -/
theorem checkMultiConfig_merge (xs ys : List ConfigRole)
    (base : ConfigRole.default ∈ xs) (tuned : ConfigRole.tuned ∈ ys) :
    checkMultiConfig 2 (xs ++ ys) = true := by
  apply (checkMultiConfig_iff _ _).mpr
  have x := List.length_pos_of_mem base
  have y := List.length_pos_of_mem tuned
  refine ⟨?_, List.mem_append_left _ base, List.mem_append_right _ tuned⟩
  rw [List.length_append]
  omega

/-- Adding just one extra candidate separates the two and three row policies. -/
theorem checkMultiConfig_threshold (roles : List ConfigRole) (m : Nat)
    (ok : checkMultiConfig m roles = true) :
    checkMultiConfig (m+1) roles = false ↔ roles.length = m := by
  obtain ⟨count, base, tuned⟩ := (checkMultiConfig_iff _ _).mp ok
  rw [← Bool.not_eq_true, checkMultiConfig_iff]
  simp only [base, tuned, and_true]
  omega

/-- Neither row precedes the other exactly when the complete ranking keys coincide. -/
theorem rank_tie_iff (a b : RankKey) :
    rankBefore a b = false ∧ rankBefore b a = false ↔ a = b := by
  constructor
  · intro h
    rw [← Bool.not_eq_true, ← Bool.not_eq_true, rankBefore_iff, rankBefore_iff] at h
    cases a
    cases b
    simp only [RankKey.mk.injEq]
    simp only at h
    omega
  · rintro rfl
    simp [rankBefore_irrefl]

theorem rank_equal_rate (a b : RankKey) (rates : a.mgas = b.mgas) :
    rankBefore a b = true ↔ a.client < b.client ∨ (a.client = b.client ∧ a.config < b.config) := by
  rw [rankBefore_iff]
  omega

/-- Improving only throughput cannot cost an existing lead. -/
theorem rank_improve (a b : RankKey) (rate : Nat) (improved : a.mgas ≤ rate)
    (lead : rankBefore a b = true) : rankBefore {a with mgas := rate} b = true := by
  rw [rankBefore_iff] at lead ⊢
  simp only
  omega

/-- A common additive correction to all rates preserves deterministic ordering. -/
theorem rank_shift (a b : RankKey) (delta : Nat) :
    rankBefore {a with mgas := a.mgas + delta} {b with mgas := b.mgas + delta} = true ↔
    rankBefore a b = true := by
  rw [rankBefore_iff, rankBefore_iff]
  simp only
  omega

end StateRootParityFormal
