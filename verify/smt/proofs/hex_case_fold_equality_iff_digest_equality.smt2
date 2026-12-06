; Theorem: hex_case_fold_equality_iff_digest_equality
; Claim: Two characters accepted by BYTES32_HEX_RE are equal after .toLowerCase() exactly when
;   they encode the same nibble. The case-insensitive string comparison in the consensus loop is
;   therefore exact digest equality: it hides no single-nibble tamper and rejects no equal
;   digest.
; Source: src/schema.ts::BYTES32_HEX_RE
; Source: src/schema.ts::validateSuiteParity
; Expected: unsat (no counterexample exists)
(set-logic QF_BV)
(declare-const c1 (_ BitVec 8))
(declare-const c2 (_ BitVec 8))
(define-fun isDigit ((c (_ BitVec 8))) Bool (and (bvuge c #x30) (bvule c #x39)))
(define-fun isLowerHex ((c (_ BitVec 8))) Bool (and (bvuge c #x61) (bvule c #x66)))
(define-fun isUpperHex ((c (_ BitVec 8))) Bool (and (bvuge c #x41) (bvule c #x46)))
; BYTES32_HEX_RE is /^0x[0-9a-f]{64}$/i
(define-fun isHex ((c (_ BitVec 8))) Bool (or (isDigit c) (isLowerHex c) (isUpperHex c)))
; String.prototype.toLowerCase on ASCII
(define-fun lower ((c (_ BitVec 8))) (_ BitVec 8) (ite (and (bvuge c #x41) (bvule c #x5a)) (bvadd c #x20) c))
(define-fun nibble ((c (_ BitVec 8))) (_ BitVec 8)
  (ite (isDigit c) (bvsub c #x30) (ite (isLowerHex c) (bvsub c #x57) (bvsub c #x37))))
(assert (isHex c1))
(assert (isHex c2))
(assert (not (= (= (lower c1) (lower c2)) (= (nibble c1) (nibble c2)))))
(check-sat)
