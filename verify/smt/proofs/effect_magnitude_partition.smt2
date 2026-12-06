; Theorem: effect_magnitude_partition
; Claim: The thresholds 0.147 / 0.33 / 0.474 split |delta| in [0, 1] into exactly one of
;   negligible, small, medium, large, and a larger |delta| never maps to a smaller class.
; Source: src/stats.ts::compareLatencyRuns
; Expected: unsat (no counterexample exists)
(set-logic QF_LRA)
(declare-const d Real)
(declare-const e Real)
; 0 = negligible, 1 = small, 2 = medium, 3 = large
(define-fun class ((x Real)) Real (ite (< x 0.147) 0.0 (ite (< x 0.33) 1.0 (ite (< x 0.474) 2.0 3.0))))
(assert (<= 0.0 d))
(assert (<= d e))
(assert (<= e 1.0))
(assert (not (and (<= 0.0 (class d)) (<= (class d) (class e)) (<= (class e) 3.0))))
(check-sat)
