; Theorem: cliffs_delta_bounded
; Claim: Cliff's delta (greater - less)/(n1*n2) is in [-1, 1] because the greater and less pair
;   counts are disjoint subsets of the n1*n2 sample pairs.
; Source: src/stats.ts::compareLatencyRuns
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const n1 Real)
(declare-const n2 Real)
(declare-const greater Real)
(declare-const less Real)
(declare-const delta Real)
(assert (>= n1 1.0))
(assert (>= n2 1.0))
(assert (>= greater 0.0))
(assert (>= less 0.0))
(assert (<= (+ greater less) (* n1 n2)))
(assert (= (* delta (* n1 n2)) (- greater less)))
(assert (not (and (>= delta (- 1.0)) (<= delta 1.0))))
(check-sat)
