; Theorem: tamper_mask_always_nonzero_byte
; Claim: ((xorMask % 255) + 255) % 255 + 1 is in [1, 255] for every integer xorMask. JavaScript
;   `%` truncates toward zero, so xorMask % 255 is in [-254, 254]; the model covers that whole
;   range.
; Source: scripts/fuzz.ts::tamperSingleByte
; Expected: unsat (no counterexample exists)
(set-logic QF_LIA)
(declare-const jsRemainder Int)
(define-fun mask () Int (+ (mod (+ jsRemainder 255) 255) 1))
(assert (<= (- 254) jsRemainder))
(assert (<= jsRemainder 254))
(assert (not (and (<= 1 mask) (<= mask 255))))
(check-sat)
