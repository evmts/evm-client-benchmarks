; Theorem: continuity_correction_and_pvalue_clamp_in_range (vacuity check: hypotheses only)
; Claim: The continuity-corrected distance is in [0, |U1 - mean|], and the clamped p-value
;   Math.min(1, Math.max(0, x)) is in [0, 1] for every real x.
; Source: src/stats.ts::compareLatencyRuns
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_LRA)
(declare-const absDiff Real)
(declare-const x Real)
(define-fun corrected () Real (ite (> absDiff 0.5) (- absDiff 0.5) 0.0))
(define-fun max2 ((a Real) (b Real)) Real (ite (>= a b) a b))
(define-fun min2 ((a Real) (b Real)) Real (ite (<= a b) a b))
(define-fun pValue () Real (min2 1.0 (max2 0.0 x)))
(assert (>= absDiff 0.0))
(check-sat)
