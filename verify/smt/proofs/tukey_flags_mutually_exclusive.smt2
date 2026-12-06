; Theorem: tukey_flags_mutually_exclusive
; Claim: A sample cannot be below the lower fence and above the upper fence at once, so the if /
;   else-if chain assigns each index at most one Tukey reason.
; Source: src/stats.ts::detectLatencyOutliers
; Expected: unsat (no counterexample exists)
(set-logic QF_LRA)
(declare-const q1 Real)
(declare-const q3 Real)
(declare-const v Real)
(define-fun iqr () Real (- q3 q1))
(define-fun lowerFence () Real (- q1 (* 1.5 iqr)))
(define-fun upperFence () Real (+ q3 (* 1.5 iqr)))
(assert (> iqr 0.0))
(assert (not (not (and (< v lowerFence) (> v upperFence)))))
(check-sat)
