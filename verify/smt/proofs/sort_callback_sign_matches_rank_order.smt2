; Theorem: sort_callback_sign_matches_rank_order
; Claim: The Array.prototype.sort callback `b.mgas - a.mgas || cmp(clientId) || cmp(configId)`
;   is negative exactly when row a ranks before row b and zero exactly when all three keys are
;   equal, given compareCodeUnits returns the sign of the id comparison.
; Source: src/aggregate.ts::aggregateResults
; Source: src/aggregate.ts::compareCodeUnits
; Expected: unsat (no counterexample exists)
(set-logic QF_LIRA)
(declare-const ma Real)
(declare-const mb Real)
(declare-const mc Real)
(declare-const ca Int)
(declare-const cb Int)
(declare-const cc Int)
(declare-const ka Int)
(declare-const kb Int)
(declare-const kc Int)
; row x is listed before row y: throughput descending, then clientId, then configId
(define-fun before ((mx Real) (cx Int) (kx Int) (my Real) (cy Int) (ky Int)) Bool
  (or (> mx my) (and (= mx my) (or (< cx cy) (and (= cx cy) (< kx ky))))))
(define-fun sign ((x Int) (y Int)) Real (ite (< x y) (- 1.0) (ite (> x y) 1.0 0.0)))
; JavaScript `x || y || z` on numbers: the first non-zero operand, else the last
(define-fun callback () Real
  (ite (not (= (- mb ma) 0.0)) (- mb ma) (ite (not (= (sign ca cb) 0.0)) (sign ca cb) (sign ka kb))))
(assert (not (and (= (< callback 0.0) (before ma ca ka mb cb kb))
     (= (= callback 0.0) (and (= ma mb) (= ca cb) (= ka kb))))))
(check-sat)
