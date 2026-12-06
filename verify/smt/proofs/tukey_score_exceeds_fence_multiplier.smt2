; Theorem: tukey_score_exceeds_fence_multiplier
; Claim: Every reported Tukey score is strictly greater than 1.5: (v - q3)/iqr for tukey_high
;   and (q1 - v)/iqr for tukey_low. Scores are therefore positive and comparable across runs.
; Source: src/stats.ts::detectLatencyOutliers
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const q1 Real)
(declare-const q3 Real)
(declare-const v Real)
(define-fun iqr () Real (- q3 q1))
(define-fun lowerFence () Real (- q1 (* 1.5 iqr)))
(define-fun upperFence () Real (+ q3 (* 1.5 iqr)))
(declare-const highScore Real)
(declare-const lowScore Real)
(assert (> iqr 0.0))
(assert (= (* highScore iqr) (- v q3)))
(assert (= (* lowScore iqr) (- q1 v)))
(assert (not (and (=> (> v upperFence) (> highScore 1.5)) (=> (< v lowerFence) (> lowScore 1.5)))))
(check-sat)
