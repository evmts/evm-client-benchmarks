; Theorem: quantile_gate_implies_global_bounds
; Claim: A regime accepted by the quantile gate has every quantile inside [minMs, maxMs] and
;   minMs <= maxMs: the four adjacent comparisons in the source are sufficient for all ten
;   pairs.
; Source: src/schema.ts::validateEngineRegime
; Expected: unsat (no counterexample exists)
(set-logic QF_LRA)
(declare-const minMs Real)
(declare-const p50Ms Real)
(declare-const p95Ms Real)
(declare-const p99Ms Real)
(declare-const maxMs Real)
(define-fun positive () Bool (and (> minMs 0.0) (> p50Ms 0.0) (> p95Ms 0.0) (> p99Ms 0.0) (> maxMs 0.0)))
(define-fun chain ((a Real) (b Real) (c Real) (d Real) (e Real)) Bool (and (<= a b) (<= b c) (<= c d) (<= d e)))
(assert positive)
(assert (chain minMs p50Ms p95Ms p99Ms maxMs))
(assert (not (and (<= minMs maxMs) (<= minMs p95Ms) (<= minMs p99Ms) (<= p50Ms p99Ms) (<= p50Ms maxMs)
     (<= p95Ms maxMs) (> maxMs 0.0))))
(check-sat)
