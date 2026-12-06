; Theorem: geth_speedup_ratio_is_order_preserving (vacuity check: hypotheses only)
; Claim: vsGethSpeedup = mgas / gethMgas is exactly 1 for the geth baseline row, greater than 1
;   exactly for rows faster than geth, and preserves the throughput order of any two rows.
; Source: src/aggregate.ts::aggregateResults
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_NRA)
(declare-const geth Real)
(declare-const a Real)
(declare-const b Real)
(declare-const ra Real)
(declare-const rb Real)
(declare-const rg Real)
(assert (> geth 0.0))
(assert (> a 0.0))
(assert (> b 0.0))
(assert (= (* ra geth) a))
(assert (= (* rb geth) b))
(assert (= (* rg geth) geth))
(check-sat)
