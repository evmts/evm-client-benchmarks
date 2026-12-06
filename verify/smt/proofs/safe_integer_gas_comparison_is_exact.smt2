; Theorem: safe_integer_gas_comparison_is_exact
; Claim: For gas totals below 2^53 (Number.isSafeInteger), two different integers always parse
;   to two different doubles, so the cross-client `!==` on gasUsed detects every gas difference.
; Source: src/schema.ts::isSafeNonNegativeInteger
; Source: src/schema.ts::validateClientResult
; Source: src/schema.ts::validateSuiteParity
; Expected: unsat (no counterexample exists)
(set-logic QF_BVFP)
(declare-const a (_ BitVec 64))
(declare-const b (_ BitVec 64))
; JSON.parse / Number: nearest IEEE-754 binary64, ties to even
(define-fun toDouble ((x (_ BitVec 64))) (_ FloatingPoint 11 53) ((_ to_fp_unsigned 11 53) RNE x))
(define-fun twoPow53 () (_ BitVec 64) #x0020000000000000)
(assert (bvult a twoPow53))
(assert (bvult b twoPow53))
(assert (not (= a b)))
(assert (not (not (fp.eq (toDouble a) (toDouble b)))))
(check-sat)
