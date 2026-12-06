/-!
# Latency quantiles: exact linear interpolation is monotone and bracketed

`percentileFromSorted(sorted, q)` in `src/stats.ts` computes

```
pos = q * (n - 1);  lo = floor(pos);  hi = ceil(pos)
result = sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo])
```

With `q = num / den` this module models the result multiplied by `den` in exact
natural-number arithmetic (`quantileScaled`), so no rounding is involved, and proves

* the result lies between the bracketing samples (`lerpScaled_lower`, `lerpScaled_upper`),
* the quantile is monotone in `q` (`quantileScaled_mono`),
* `min ≤ p50 ≤ p95 ≤ p99 ≤ max` and `q1 ≤ q3` for every sorted sample
  (`sorted_quantile_chain`, `sorted_iqr_nonneg`), which is the `quantile_monotonicity`
  gate enforced by `validateEngineRegime` in `src/schema.ts`.

The TypeScript implementation evaluates the same formula in IEEE-754 doubles;
`scripts/fuzz-lean-differential.ts` checks it against this exact model.
-/

namespace StateRootParityFormal

/-- `den * (lo + (r / den) * (hi - lo))`: the interpolated value scaled by `den`. -/
def lerpScaled (lo hi r den : Nat) : Nat := den * lo + r * (hi - lo)

theorem lerpScaled_lower (lo hi r den : Nat) : den * lo ≤ lerpScaled lo hi r den :=
  Nat.le_add_right _ _

theorem lerpScaled_upper {lo hi r den : Nat} (h : lo ≤ hi) (hr : r ≤ den) :
    lerpScaled lo hi r den ≤ den * hi := by
  have h1 : r * (hi - lo) ≤ den * (hi - lo) := Nat.mul_le_mul hr (Nat.le_refl _)
  have h2 : den * lo + den * (hi - lo) = den * hi := by
    rw [← Nat.mul_add, Nat.add_sub_of_le h]
  calc lerpScaled lo hi r den
      = den * lo + r * (hi - lo) := rfl
    _ ≤ den * lo + den * (hi - lo) := Nat.add_le_add_left h1 _
    _ = den * hi := h2

theorem lerpScaled_mono_frac {lo hi r₁ r₂ den : Nat} (h : r₁ ≤ r₂) :
    lerpScaled lo hi r₁ den ≤ lerpScaled lo hi r₂ den :=
  Nat.add_le_add_left (Nat.mul_le_mul h (Nat.le_refl _)) _

/-- Scaled quantile of `n` samples `f 0 .. f (n-1)` at `q = num / den`.
`num * (n - 1) / den` is `floor(pos)` and `num * (n - 1) % den` is `den * (pos - floor(pos))`.
When the remainder is zero the `hi` sample does not contribute, matching the
`lo === hi` branch of the TypeScript source. -/
def quantileScaled (f : Nat → Nat) (n num den : Nat) : Nat :=
  lerpScaled (f (num * (n - 1) / den)) (f (num * (n - 1) / den + 1)) (num * (n - 1) % den) den

/-- Samples are sorted ascending on indices below `n`. -/
def MonoUpTo (f : Nat → Nat) (n : Nat) : Prop :=
  ∀ i j, i ≤ j → j < n → f i ≤ f j

/-- `floor(q * (n - 1))` is a valid index whenever `0 ≤ q ≤ 1` and the sample is non-empty. -/
theorem quantile_index_lt {n num den : Nat} (hn : 0 < n) (hden : 0 < den) (hq : num ≤ den) :
    num * (n - 1) / den < n := by
  have h1 : num * (n - 1) ≤ den * (n - 1) := Nat.mul_le_mul hq (Nat.le_refl _)
  have h2 : num * (n - 1) / den ≤ den * (n - 1) / den := Nat.div_le_div_right h1
  rw [Nat.mul_div_cancel_left _ hden] at h2
  omega

/-- When the position is fractional, `ceil(pos) = floor(pos) + 1` is still a valid index. -/
theorem quantile_succ_index_lt {n num den : Nat} (hq : num ≤ den)
    (hr : 0 < num * (n - 1) % den) : num * (n - 1) / den + 1 < n := by
  have e := Nat.div_add_mod (num * (n - 1)) den
  have h1 : num * (n - 1) ≤ den * (n - 1) := Nat.mul_le_mul hq (Nat.le_refl _)
  by_cases hlt : num * (n - 1) / den + 1 < n
  · exact hlt
  · exfalso
    have h2 : den * (n - 1) ≤ den * (num * (n - 1) / den) :=
      Nat.mul_le_mul (Nat.le_refl _) (Nat.sub_le_of_le_add (Nat.le_of_not_lt hlt))
    omega

/-- **Theorem 24**: every quantile is at least the minimum sample. -/
theorem quantileScaled_lower {f : Nat → Nat} {n num den : Nat} (hmono : MonoUpTo f n)
    (hn : 0 < n) (hden : 0 < den) (hq : num ≤ den) :
    den * f 0 ≤ quantileScaled f n num den := by
  have hk := quantile_index_lt hn hden hq
  have h0 : f 0 ≤ f (num * (n - 1) / den) := hmono 0 _ (Nat.zero_le _) hk
  exact Nat.le_trans (Nat.mul_le_mul (Nat.le_refl _) h0) (lerpScaled_lower _ _ _ _)

/-- **Theorem 25 (Quantile Monotonicity)**: `q₁ ≤ q₂ ≤ 1` implies
`quantile(q₁) ≤ quantile(q₂)` for every sorted sample. -/
theorem quantileScaled_mono {f : Nat → Nat} {n num₁ num₂ den : Nat} (hmono : MonoUpTo f n)
    (hn : 0 < n) (hden : 0 < den) (h12 : num₁ ≤ num₂) (hq : num₂ ≤ den) :
    quantileScaled f n num₁ den ≤ quantileScaled f n num₂ den := by
  have hpos : num₁ * (n - 1) ≤ num₂ * (n - 1) := Nat.mul_le_mul h12 (Nat.le_refl _)
  have hk : num₁ * (n - 1) / den ≤ num₂ * (n - 1) / den := Nat.div_le_div_right hpos
  have e₁ := Nat.div_add_mod (num₁ * (n - 1)) den
  have e₂ := Nat.div_add_mod (num₂ * (n - 1)) den
  have hk₂ : num₂ * (n - 1) / den < n := quantile_index_lt hn hden hq
  have hr₁ : num₁ * (n - 1) % den < den := Nat.mod_lt _ hden
  by_cases hkeq : num₁ * (n - 1) / den = num₂ * (n - 1) / den
  · have hr : num₁ * (n - 1) % den ≤ num₂ * (n - 1) % den := by
      rw [hkeq] at e₁
      omega
    unfold quantileScaled
    rw [hkeq]
    exact lerpScaled_mono_frac hr
  · have hlt : num₁ * (n - 1) / den + 1 ≤ num₂ * (n - 1) / den := by omega
    have hstep : f (num₁ * (n - 1) / den) ≤ f (num₁ * (n - 1) / den + 1) :=
      hmono _ _ (Nat.le_succ _) (by omega)
    have hup : quantileScaled f n num₁ den ≤ den * f (num₁ * (n - 1) / den + 1) :=
      lerpScaled_upper hstep (Nat.le_of_lt hr₁)
    have hmid : f (num₁ * (n - 1) / den + 1) ≤ f (num₂ * (n - 1) / den) := hmono _ _ hlt hk₂
    exact Nat.le_trans hup
      (Nat.le_trans (Nat.mul_le_mul (Nat.le_refl _) hmid) (lerpScaled_lower _ _ _ _))

/-- At `q = 1` the quantile is exactly the last sample. -/
theorem quantileScaled_full (f : Nat → Nat) (n : Nat) {den : Nat} (hden : 0 < den) :
    quantileScaled f n den den = den * f (n - 1) := by
  unfold quantileScaled lerpScaled
  rw [Nat.mul_div_cancel_left _ hden, Nat.mul_mod_right, Nat.zero_mul, Nat.add_zero]

/-- At `q = 0` the quantile is exactly the first sample. -/
theorem quantileScaled_zero (f : Nat → Nat) (n den : Nat) :
    quantileScaled f n 0 den = den * f 0 := by
  unfold quantileScaled lerpScaled
  rw [Nat.zero_mul, Nat.zero_div, Nat.zero_mod, Nat.zero_mul, Nat.add_zero]

/-- **Theorem 26**: every quantile is at most the maximum sample. -/
theorem quantileScaled_upper {f : Nat → Nat} {n num den : Nat} (hmono : MonoUpTo f n)
    (hn : 0 < n) (hden : 0 < den) (hq : num ≤ den) :
    quantileScaled f n num den ≤ den * f (n - 1) := by
  rw [← quantileScaled_full f n hden]
  exact quantileScaled_mono hmono hn hden hq (Nat.le_refl _)

/-- **Theorem 27 (Latency Quantile Chain)**: `min ≤ p50 ≤ p95 ≤ p99 ≤ max`. -/
theorem quantile_chain {f : Nat → Nat} {n : Nat} (hmono : MonoUpTo f n) (hn : 0 < n) :
    100 * f 0 ≤ quantileScaled f n 50 100 ∧
    quantileScaled f n 50 100 ≤ quantileScaled f n 95 100 ∧
    quantileScaled f n 95 100 ≤ quantileScaled f n 99 100 ∧
    quantileScaled f n 99 100 ≤ 100 * f (n - 1) :=
  ⟨quantileScaled_lower hmono hn (by decide) (by decide),
   quantileScaled_mono hmono hn (by decide) (by decide) (by decide),
   quantileScaled_mono hmono hn (by decide) (by decide) (by decide),
   quantileScaled_upper hmono hn (by decide) (by decide)⟩

/-- **Theorem 28**: `q1 ≤ median ≤ q3`, so the interquartile range is never negative. -/
theorem quartile_chain {f : Nat → Nat} {n : Nat} (hmono : MonoUpTo f n) (hn : 0 < n) :
    quantileScaled f n 25 100 ≤ quantileScaled f n 50 100 ∧
    quantileScaled f n 50 100 ≤ quantileScaled f n 75 100 :=
  ⟨quantileScaled_mono hmono hn (by decide) (by decide) (by decide),
   quantileScaled_mono hmono hn (by decide) (by decide) (by decide)⟩

/-! ## Bridge from sorted lists (the `sorted` array of the TypeScript source) -/

/-- `sorted[i]`, with `0` out of range. -/
def nth : List Nat → Nat → Nat
  | [], _ => 0
  | a :: _, 0 => a
  | _ :: rest, i + 1 => nth rest i

/-- Ascending order, as produced by `[...values].sort((a, b) => a - b)`. -/
def SortedLE : List Nat → Prop
  | [] => True
  | [_] => True
  | a :: b :: rest => a ≤ b ∧ SortedLE (b :: rest)

def checkSortedLE : List Nat → Bool
  | [] => true
  | [_] => true
  | a :: b :: rest => decide (a ≤ b) && checkSortedLE (b :: rest)

theorem checkSortedLE_iff : ∀ xs : List Nat, checkSortedLE xs = true ↔ SortedLE xs
  | [] => by simp [checkSortedLE, SortedLE]
  | [_] => by simp [checkSortedLE, SortedLE]
  | a :: b :: rest => by
    simp only [checkSortedLE, SortedLE, Bool.and_eq_true, decide_eq_true_eq]
    rw [checkSortedLE_iff (b :: rest)]

theorem sortedLE_tail : ∀ {a : Nat} {xs : List Nat}, SortedLE (a :: xs) → SortedLE xs
  | _, [], _ => trivial
  | _, _ :: _, h => h.2

theorem sortedLE_head_le : ∀ (xs : List Nat) (a : Nat), SortedLE (a :: xs) →
    ∀ j, j < (a :: xs).length → a ≤ nth (a :: xs) j
  | _, a, _, 0, _ => Nat.le_refl a
  | [], _, _, j + 1, hj => by simp at hj
  | b :: rest, _, h, j + 1, hj =>
    Nat.le_trans h.1 (sortedLE_head_le rest b h.2 j (Nat.lt_of_succ_lt_succ hj))

theorem sortedLE_nth_le : ∀ (xs : List Nat), SortedLE xs →
    ∀ i j, i ≤ j → j < xs.length → nth xs i ≤ nth xs j
  | [], _, _, _, _, hj => absurd hj (Nat.not_lt_zero _)
  | a :: rest, h, 0, j, _, hj => sortedLE_head_le rest a h j hj
  | _ :: _, _, i + 1, 0, hij, _ => absurd hij (Nat.not_succ_le_zero i)
  | _ :: rest, h, i + 1, j + 1, hij, hj =>
    sortedLE_nth_le rest (sortedLE_tail h) i j (Nat.le_of_succ_le_succ hij)
      (Nat.lt_of_succ_lt_succ hj)

theorem sortedLE_monoUpTo {xs : List Nat} (h : SortedLE xs) : MonoUpTo (nth xs) xs.length :=
  sortedLE_nth_le xs h

/-- **Theorem 29 (Sorted Sample Quantile Chain)**: for every non-empty ascending sample,
`100·min ≤ 100·p50 ≤ 100·p95 ≤ 100·p99 ≤ 100·max`. -/
theorem sorted_quantile_chain {xs : List Nat} (h : SortedLE xs) (hne : 0 < xs.length) :
    100 * nth xs 0 ≤ quantileScaled (nth xs) xs.length 50 100 ∧
    quantileScaled (nth xs) xs.length 50 100 ≤ quantileScaled (nth xs) xs.length 95 100 ∧
    quantileScaled (nth xs) xs.length 95 100 ≤ quantileScaled (nth xs) xs.length 99 100 ∧
    quantileScaled (nth xs) xs.length 99 100 ≤ 100 * nth xs (xs.length - 1) :=
  quantile_chain (sortedLE_monoUpTo h) hne

/-- **Theorem 30**: the interquartile range of a sorted sample is non-negative. -/
theorem sorted_iqr_nonneg {xs : List Nat} (h : SortedLE xs) (hne : 0 < xs.length) :
    quantileScaled (nth xs) xs.length 25 100 ≤ quantileScaled (nth xs) xs.length 75 100 :=
  let ⟨h1, h2⟩ := quartile_chain (sortedLE_monoUpTo h) hne
  Nat.le_trans h1 h2

end StateRootParityFormal
