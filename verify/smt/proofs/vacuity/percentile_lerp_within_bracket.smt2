; Theorem: percentile_lerp_within_bracket (vacuity check: hypotheses only)
; Claim: Over exact reals, the interpolated quantile lies between the two bracketing order
;   statistics: lo <= lo + t*(hi-lo) <= hi whenever lo <= hi and the fractional position t is in
;   [0, 1]. The Math.min/Math.max clamp in the source enforces the same bound after IEEE-754
;   rounding.
; Source: src/stats.ts::percentileFromSorted
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_NRA)
(declare-const lo Real)
(declare-const hi Real)
(declare-const t Real)
; percentileFromSorted: loVal + (pos - lo) * (hiVal - loVal)
(define-fun lerp ((a Real) (b Real) (f Real)) Real (+ a (* f (- b a))))
(assert (<= lo hi))
(assert (<= 0.0 t))
(assert (<= t 1.0))
(check-sat)
