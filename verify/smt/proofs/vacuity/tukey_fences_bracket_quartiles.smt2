; Theorem: tukey_fences_bracket_quartiles (vacuity check: hypotheses only)
; Claim: For q1 <= q3 the Tukey fences satisfy lowerFence <= q1 <= q3 <= upperFence, so no
;   sample inside the interquartile box is ever flagged tukey_low or tukey_high.
; Source: src/stats.ts::detectLatencyOutliers
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_LRA)
(declare-const q1 Real)
(declare-const q3 Real)
(declare-const v Real)
(define-fun iqr () Real (- q3 q1))
(define-fun lowerFence () Real (- q1 (* 1.5 iqr)))
(define-fun upperFence () Real (+ q3 (* 1.5 iqr)))
(assert (<= q1 q3))
(check-sat)
