; Theorem: root_single_byte_xor_tamper_changes_digest (vacuity check: hypotheses only)
; Claim: XORing any one of the 32 bytes of a 256-bit root with any non-zero 8-bit mask yields a
;   different 256-bit value, so the single-byte tamper injected by the fuzzers always changes
;   the digest.
; Source: scripts/fuzz.ts::tamperSingleByte
; Source: src/schema.ts::validateSuiteParity
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_BV)
(declare-const root (_ BitVec 256))
(declare-const byteIdx (_ BitVec 256))
(declare-const mask (_ BitVec 8))
(define-fun tampered () (_ BitVec 256)
  (bvxor root (bvshl ((_ zero_extend 248) mask) (bvmul byteIdx #x0000000000000000000000000000000000000000000000000000000000000008))))
(assert (bvult byteIdx #x0000000000000000000000000000000000000000000000000000000000000020))
(assert (not (= mask #x00)))
(check-sat)
