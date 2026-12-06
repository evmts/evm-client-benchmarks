; Theorem: manifest_guillotine_three_config_floor
; Claim: reth-guillotine requires at least 3 configurations, and it is the only registered
;   client with a floor above 2.
; Source: smithers/client-benchmarks.flow.tsx::CLIENT_TARGETS
; Source: smithers/client-benchmarks.flow.tsx::renderClientChampionPrompt
; Source: clients/versions.json::<registry>
; Source: formal/StateRootParityFormal/Manifest.lean::ClientId.slug
; Source: formal/StateRootParityFormal/Manifest.lean::ClientId.minConfigs
; Expected: unsat (no counterexample exists)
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
(assert (not (and (=> (= idx 2) (>= minConfigs 3)) (=> (> minConfigs 2) (= idx 2)))))
(check-sat)
