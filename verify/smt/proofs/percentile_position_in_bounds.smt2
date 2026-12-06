; Theorem: percentile_position_in_bounds
; Claim: For q in [0, 1] and n >= 1 samples the fractional position pos = q*(n-1) satisfies 0 <=
;   pos <= n-1, so Math.floor(pos) and Math.ceil(pos) are valid indices of the sorted array.
; Source: src/stats.ts::percentileFromSorted
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const q Real)
(declare-const n Real)
(define-fun pos () Real (* q (- n 1.0)))
(assert (<= 0.0 q))
(assert (<= q 1.0))
(assert (>= n 1.0))
(assert (not (and (<= 0.0 pos) (<= pos (- n 1.0)))))
(check-sat)
