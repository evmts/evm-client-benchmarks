; Theorem: mgas_nonnegative_and_monotone
; Claim: MGas/s is non-negative, non-decreasing in gas, and non-increasing in elapsed time: a
;   client cannot raise its reported throughput by executing less gas or taking longer.
; Source: src/stats.ts::computeSustainedMgasPerSec
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const gas1 Real)
(declare-const gas2 Real)
(declare-const ms1 Real)
(declare-const ms2 Real)
(declare-const r11 Real)
(declare-const r21 Real)
(declare-const r12 Real)
(assert (<= 0.0 gas1))
(assert (<= gas1 gas2))
(assert (< 0.0 ms1))
(assert (<= ms1 ms2))
(assert (= (* r11 (* ms1 1000.0)) gas1))
(assert (= (* r21 (* ms1 1000.0)) gas2))
(assert (= (* r12 (* ms2 1000.0)) gas1))
(assert (not (and (>= r11 0.0) (<= r11 r21) (<= r12 r11))))
(check-sat)
