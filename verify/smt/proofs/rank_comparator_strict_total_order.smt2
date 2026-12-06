; Theorem: rank_comparator_strict_total_order
; Claim: The ranking order (MGas/s descending, then clientId, then configId, ids abstracted to
;   their code-unit rank) is irreflexive, asymmetric, transitive, and total on rows with
;   distinct (clientId, configId). A suite therefore has exactly one valid ranking, independent
;   of file order.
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
(assert (not (and (not (before ma ca ka ma ca ka))
     (=> (before ma ca ka mb cb kb) (not (before mb cb kb ma ca ka)))
     (=> (and (before ma ca ka mb cb kb) (before mb cb kb mc cc kc)) (before ma ca ka mc cc kc))
     (=> (or (not (= ca cb)) (not (= ka kb))) (or (before ma ca ka mb cb kb) (before mb cb kb ma ca ka))))))
(check-sat)
