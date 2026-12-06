; Theorem: percentile_clamp_identity_inside_bracket
; Claim: Math.min(hiVal, Math.max(loVal, v)) returns v unchanged whenever lo <= v <= hi, and
;   always returns a value in [lo, hi]: the clamp cannot move a correctly rounded quantile.
; Source: src/stats.ts::percentileFromSorted
; Expected: unsat (no counterexample exists)
(set-logic QF_LRA)
(declare-const lo Real)
(declare-const hi Real)
(declare-const v Real)
(define-fun max2 ((x Real) (y Real)) Real (ite (>= x y) x y))
(define-fun min2 ((x Real) (y Real)) Real (ite (<= x y) x y))
(define-fun clamp () Real (min2 hi (max2 lo v)))
(assert (<= lo hi))
(assert (not (and (<= lo clamp) (<= clamp hi) (=> (and (<= lo v) (<= v hi)) (= clamp v)))))
(check-sat)
