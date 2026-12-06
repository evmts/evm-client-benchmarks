; Theorem: mgas_formula_equivalence
; Claim: The implemented expression totalGasUsed / (totalElapsedMs * 1000) equals the documented
;   definition (totalGasUsed / (totalElapsedMs / 1000)) / 1e6 for every positive duration.
; Source: src/stats.ts::computeSustainedMgasPerSec
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const gas Real)
(declare-const ms Real)
(declare-const impl Real)
(declare-const perSecond Real)
(declare-const spec Real)
(assert (>= gas 0.0))
(assert (> ms 0.0))
(assert (= (* impl (* ms 1000.0)) gas))
(assert (= (* perSecond (/ ms 1000.0)) gas))
(assert (= (* spec 1000000.0) perSecond))
(assert (not (= impl spec)))
(check-sat)
