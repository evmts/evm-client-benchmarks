; Theorem: pre_audit_unsafe_gas_comparison_is_lossy
; Claim: Counterexample kept as a regression witness: without the safe-integer bound two
;   different gas totals parse to the same double (2^53 and 2^53 + 1), so the pre-audit gate
;   could not see a +1 gas tamper on such values (tests/regressions.test.ts).
; Source: src/schema.ts::isSafeNonNegativeInteger
; Expected: sat (documented pre-audit counterexample)
(set-logic QF_BVFP)
(declare-const a (_ BitVec 64))
(declare-const b (_ BitVec 64))
; JSON.parse / Number: nearest IEEE-754 binary64, ties to even
(define-fun toDouble ((x (_ BitVec 64))) (_ FloatingPoint 11 53) ((_ to_fp_unsigned 11 53) RNE x))
(define-fun twoPow53 () (_ BitVec 64) #x0020000000000000)
(assert (not (= a b)))
(assert (not (not (fp.eq (toDouble a) (toDouble b)))))
(check-sat)
