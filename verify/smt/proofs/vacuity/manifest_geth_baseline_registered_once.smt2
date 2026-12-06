; Theorem: manifest_geth_baseline_registered_once (vacuity check: hypotheses only)
; Claim: The canonical geth reference baseline occupies exactly one registry slot.
; Source: smithers/client-benchmarks.flow.tsx::CLIENT_TARGETS
; Source: smithers/client-benchmarks.flow.tsx::renderClientChampionPrompt
; Source: clients/versions.json::<registry>
; Source: formal/StateRootParityFormal/Manifest.lean::ClientId.slug
; Source: formal/StateRootParityFormal/Manifest.lean::ClientId.minConfigs
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_LIA)
(declare-const idx Int)
(define-fun isGeth () Bool (or (= idx 0)))
(assert (<= 0 idx))
(assert (< idx 9))
(assert isGeth)
(check-sat)
