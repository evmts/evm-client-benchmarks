; Theorem: mann_whitney_u_partition
; Claim: With rank sums R1 + R2 = n(n+1)/2 over n = n1 + n2 pooled samples, the implemented u2 =
;   n1*n2 - u1 equals the textbook U2 = R2 - n2(n2+1)/2, so u1 + u2 = n1*n2 is the true
;   partition of all sample pairs.
; Source: src/stats.ts::compareLatencyRuns
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const n1 Real)
(declare-const n2 Real)
(declare-const r1 Real)
(declare-const r2 Real)
(define-fun n () Real (+ n1 n2))
(define-fun u1 () Real (- r1 (/ (* n1 (+ n1 1.0)) 2.0)))
(define-fun u2 () Real (- (* n1 n2) u1))
(assert (>= n1 1.0))
(assert (>= n2 1.0))
(assert (= (+ r1 r2) (/ (* n (+ n 1.0)) 2.0)))
(assert (not (= u2 (- r2 (/ (* n2 (+ n2 1.0)) 2.0)))))
(check-sat)
