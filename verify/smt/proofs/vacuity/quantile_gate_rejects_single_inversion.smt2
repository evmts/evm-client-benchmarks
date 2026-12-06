; Theorem: quantile_gate_rejects_single_inversion (vacuity check: hypotheses only)
; Claim: Raising any one quantile strictly above its upper neighbour breaks the gate, whatever
;   the other four values are: a single inverted pair can never be accepted.
; Source: src/schema.ts::validateEngineRegime
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_LRA)
(declare-const minMs Real)
(declare-const p50Ms Real)
(declare-const p95Ms Real)
(declare-const p99Ms Real)
(declare-const maxMs Real)
(define-fun positive () Bool (and (> minMs 0.0) (> p50Ms 0.0) (> p95Ms 0.0) (> p99Ms 0.0) (> maxMs 0.0)))
(define-fun chain ((a Real) (b Real) (c Real) (d Real) (e Real)) Bool (and (<= a b) (<= b c) (<= c d) (<= d e)))
(declare-const delta Real)
(assert positive)
(assert (chain minMs p50Ms p95Ms p99Ms maxMs))
(assert (> delta 0.0))
(check-sat)
