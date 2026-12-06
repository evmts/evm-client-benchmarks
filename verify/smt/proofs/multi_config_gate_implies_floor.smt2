; Theorem: multi_config_gate_implies_floor
; Claim: A client whose every config has role default or tuned, with at least one of each and at
;   least minConfigs configs, ran at least max(2, minConfigs) configurations. In particular the
;   gate can never accept a single-configuration result, whatever minConfigs is.
; Source: src/schema.ts::validateClientResult
; Expected: unsat (no counterexample exists)
(set-logic QF_LIA)
(declare-const defaults Int)
(declare-const tuned Int)
(declare-const minConfigs Int)
(define-fun configs () Int (+ defaults tuned))
(assert (>= defaults 0))
(assert (>= tuned 0))
(assert (>= configs minConfigs))
(assert (>= defaults 1))
(assert (>= tuned 1))
(assert (not (and (>= configs 2) (>= configs minConfigs))))
(check-sat)
