; Theorem: manifest_min_config_floor (vacuity check: hypotheses only)
; Claim: Every one of the 9 registered clients requires at least 2 configurations, so
;   renderClientChampionPrompt never throws its minConfigs < 2 RangeError for a registry entry.
; Source: smithers/client-benchmarks.flow.tsx::CLIENT_TARGETS
; Source: smithers/client-benchmarks.flow.tsx::renderClientChampionPrompt
; Source: clients/versions.json::<registry>
; Source: formal/StateRootParityFormal/Manifest.lean::ClientId.slug
; Source: formal/StateRootParityFormal/Manifest.lean::ClientId.minConfigs
; Expected: sat (the hypotheses are jointly satisfiable)
(set-logic QF_LIA)
(declare-const idx Int)
; CLIENT_TARGETS, in registry order:
;   0: geth (minConfigs 2)
;   1: reth (minConfigs 2)
;   2: reth-guillotine (minConfigs 3)
;   3: reth-evm2 (minConfigs 2)
;   4: nethermind (minConfigs 2)
;   5: besu (minConfigs 2)
;   6: erigon (minConfigs 2)
;   7: ethrex (minConfigs 2)
;   8: zevm (minConfigs 2)
(define-fun minConfigs () Int (ite (= idx 0) 2 (ite (= idx 1) 2 (ite (= idx 2) 3 (ite (= idx 3) 2 (ite (= idx 4) 2 (ite (= idx 5) 2 (ite (= idx 6) 2 (ite (= idx 7) 2 (ite (= idx 8) 2 0))))))))))
(assert (<= 0 idx))
(assert (< idx 9))
(check-sat)
