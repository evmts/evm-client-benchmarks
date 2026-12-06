; Theorem: percentile_adjacent_brackets_monotone
; Claim: Across brackets the quantile is monotone: for sorted samples a <= b <= c, any value
;   interpolated in [a, b] is at most any value interpolated in [b, c]. With the within-bracket
;   theorem this gives p50 <= p95 <= p99 for every sorted trace.
; Source: src/stats.ts::percentileFromSorted
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const a Real)
(declare-const b Real)
(declare-const c Real)
(declare-const t1 Real)
(declare-const t2 Real)
(define-fun lerp ((x Real) (y Real) (f Real)) Real (+ x (* f (- y x))))
(assert (<= a b))
(assert (<= b c))
(assert (<= 0.0 t1))
(assert (<= t1 1.0))
(assert (<= 0.0 t2))
(assert (<= t2 1.0))
(assert (not (<= (lerp a b t1) (lerp b c t2))))
(check-sat)
