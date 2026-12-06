; Theorem: mann_whitney_variance_nonnegative (vacuity check: hypotheses only)
; Claim: The tie-corrected variance (n1*n2/12) * (n + 1 - T/(n(n-1))) is never negative, because
;   the tie correction T = sum(t^3 - t) is at most n^3 - n. Math.sqrt(varianceU) is therefore
;   never NaN.
; Source: src/stats.ts::compareLatencyRuns
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_NRA)
(declare-const n1 Real)
(declare-const n2 Real)
(declare-const tie Real)
(declare-const tieFactor Real)
(define-fun n () Real (+ n1 n2))
(define-fun varianceU () Real (* (/ (* n1 n2) 12.0) (- (+ n 1.0) tieFactor)))
(assert (>= n1 1.0))
(assert (>= n2 1.0))
(assert (>= tie 0.0))
(assert (<= tie (- (* n n n) n)))
(assert (= (* tieFactor (* n (- n 1.0))) tie))
(check-sat)
