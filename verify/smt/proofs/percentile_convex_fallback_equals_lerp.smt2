; Theorem: percentile_convex_fallback_equals_lerp
; Claim: The overflow fallback loVal*(1-frac) + hiVal*frac is the same real number as loVal +
;   frac*(hiVal-loVal), so switching form when hiVal-loVal overflows does not change the
;   quantile.
; Source: src/stats.ts::percentileFromSorted
; Expected: unsat (no counterexample exists)
(set-logic QF_NRA)
(declare-const lo Real)
(declare-const hi Real)
(declare-const t Real)
; percentileFromSorted: loVal + (pos - lo) * (hiVal - loVal)
(define-fun lerp ((a Real) (b Real) (f Real)) Real (+ a (* f (- b a))))
(assert (not (= (lerp lo hi t) (+ (* lo (- 1.0 t)) (* hi t)))))
(check-sat)
