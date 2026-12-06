; Theorem: pre_audit_verdict_labels_equal_medians_slower
; Claim: Counterexample kept as a regression witness: the pre-audit ternary `speedupRatio > 1 ?
;   "faster" : "slower"` returns "slower" for equal medians when minPracticalPercent is 0 and
;   the rank test is significant (tests/regressions.test.ts).
; Source: src/stats.ts::compareLatencyRuns
; Expected: sat (documented pre-audit counterexample)
(set-logic QF_NRA)
(declare-const baselineMedian Real)
(declare-const candidateMedian Real)
(declare-const speedupRatio Real)
(declare-const minPracticalPercent Real)
(declare-const significant Bool)
(define-fun percentChange () Real (* (- speedupRatio 1.0) 100.0))
(define-fun absChange () Real (ite (>= percentChange 0.0) percentChange (- percentChange)))
(define-fun gate () Bool (and significant (>= absChange minPracticalPercent)))
(define-fun preAuditVerdict () Real (ite gate (ite (> speedupRatio 1.0) 1.0 2.0) 0.0))
(assert (> baselineMedian 0.0))
(assert (> candidateMedian 0.0))
(assert (= (* speedupRatio candidateMedian) baselineMedian))
(assert (>= minPracticalPercent 0.0))
(assert (not (=> (= preAuditVerdict 2.0) (> candidateMedian baselineMedian))))
(check-sat)
