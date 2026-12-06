; Theorem: changelog_delta_sign_is_exact (vacuity check: hypotheses only)
; Claim: For positive previous and current throughput the changelog percentage (after -
;   before)/before*100 is zero exactly when nothing changed, positive exactly on an improvement,
;   and always greater than -100.
; Source: src/aggregate.ts::computeChangelogDeltas
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_NRA)
(declare-const before Real)
(declare-const after Real)
(declare-const ratio Real)
(define-fun deltaPct () Real (* ratio 100.0))
(assert (> before 0.0))
(assert (> after 0.0))
(assert (= (* ratio before) (- after before)))
(check-sat)
