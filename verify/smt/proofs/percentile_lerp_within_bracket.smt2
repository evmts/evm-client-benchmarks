; Theorem: percentile_lerp_within_bracket
; Claim: Over exact reals, the interpolated quantile lies between the two bracketing order
;   statistics: lo <= lo + t*(hi-lo) <= hi whenever lo <= hi and the fractional position t is in
;   [0, 1]. The Math.min/Math.max clamp in the source enforces the same bound after IEEE-754
;   rounding.
; Source: src/stats.ts::percentileFromSorted
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const lo Real)
(declare-const hi Real)
(declare-const t Real)
; percentileFromSorted: loVal + (pos - lo) * (hiVal - loVal)
(define-fun lerp ((a Real) (b Real) (f Real)) Real (+ a (* f (- b a))))
(assert (<= lo hi))
(assert (<= 0.0 t))
(assert (<= t 1.0))
(assert (not (and (<= lo (lerp lo hi t)) (<= (lerp lo hi t) hi))))
(check-sat)
