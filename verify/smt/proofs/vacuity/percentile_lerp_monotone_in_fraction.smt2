; Theorem: percentile_lerp_monotone_in_fraction (vacuity check: hypotheses only)
; Claim: Within one bracket the quantile is monotone in the fractional position: t1 <= t2
;   implies lerp(t1) <= lerp(t2) for sorted samples lo <= hi.
; Source: src/stats.ts::percentileFromSorted
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_NRA)
(declare-const lo Real)
(declare-const hi Real)
(declare-const t Real)
; percentileFromSorted: loVal + (pos - lo) * (hiVal - loVal)
(define-fun lerp ((a Real) (b Real) (f Real)) Real (+ a (* f (- b a))))
(declare-const t2 Real)
(assert (<= lo hi))
(assert (<= 0.0 t))
(assert (<= t t2))
(assert (<= t2 1.0))
(check-sat)
