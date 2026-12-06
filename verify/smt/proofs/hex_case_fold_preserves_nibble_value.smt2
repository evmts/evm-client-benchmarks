; Theorem: hex_case_fold_preserves_nibble_value
; Claim: Lowercasing a character accepted by BYTES32_HEX_RE keeps its 4-bit value and yields a
;   lowercase hex character, so .toLowerCase() never alters the digest a root string encodes.
; Source: src/schema.ts::BYTES32_HEX_RE
; Source: src/schema.ts::validateSuiteParity
; Expected: unsat (no counterexample exists)
(set-logic QF_BV)
(declare-const c (_ BitVec 8))
(define-fun isDigit ((c (_ BitVec 8))) Bool (and (bvuge c #x30) (bvule c #x39)))
(define-fun isLowerHex ((c (_ BitVec 8))) Bool (and (bvuge c #x61) (bvule c #x66)))
(define-fun isUpperHex ((c (_ BitVec 8))) Bool (and (bvuge c #x41) (bvule c #x46)))
; BYTES32_HEX_RE is /^0x[0-9a-f]{64}$/i
(define-fun isHex ((c (_ BitVec 8))) Bool (or (isDigit c) (isLowerHex c) (isUpperHex c)))
; String.prototype.toLowerCase on ASCII
(define-fun lower ((c (_ BitVec 8))) (_ BitVec 8) (ite (and (bvuge c #x41) (bvule c #x5a)) (bvadd c #x20) c))
(define-fun nibble ((c (_ BitVec 8))) (_ BitVec 8)
  (ite (isDigit c) (bvsub c #x30) (ite (isLowerHex c) (bvsub c #x57) (bvsub c #x37))))
(assert (isHex c))
(assert (not (and (= (nibble (lower c)) (nibble c)) (bvult (nibble c) #x10) (or (isDigit (lower c)) (isLowerHex (lower c))))))
(check-sat)
