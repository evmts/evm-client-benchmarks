; Theorem: verdict_direction_sound
; Claim: The verdict never contradicts the medians: "faster" implies the candidate median is
;   strictly lower than the baseline median, and "slower" implies it is strictly higher, for
;   every minPracticalPercent >= 0 (including 0).
; Source: src/stats.ts::compareLatencyRuns
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const baselineMedian Real)
(declare-const candidateMedian Real)
(declare-const speedupRatio Real)
(declare-const minPracticalPercent Real)
(declare-const significant Bool)
(define-fun percentChange () Real (* (- speedupRatio 1.0) 100.0))
(define-fun absChange () Real (ite (>= percentChange 0.0) percentChange (- percentChange)))
(define-fun gate () Bool (and significant (>= absChange minPracticalPercent)))
; 0 = no_significant_change, 1 = faster, 2 = slower (audited if / else-if chain)
(define-fun verdict () Real (ite gate (ite (> speedupRatio 1.0) 1.0 (ite (< speedupRatio 1.0) 2.0 0.0)) 0.0))
(assert (> baselineMedian 0.0))
(assert (> candidateMedian 0.0))
(assert (= (* speedupRatio candidateMedian) baselineMedian))
(assert (>= minPracticalPercent 0.0))
(assert (not (and (=> (= verdict 1.0) (< candidateMedian baselineMedian))
     (=> (= verdict 2.0) (> candidateMedian baselineMedian)))))
(check-sat)
