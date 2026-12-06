import StateRootParityFormal.Aggregate

/-!
# Client manifest: the benchmark target registry

Mirror of `CLIENT_TARGETS` in `smithers/client-benchmarks.flow.tsx` and of
`clients/versions.json`. `verify/smt/run_smt_suite.py` parses the two tables
below (`ClientId.slug`, `ClientId.minConfigs`) and fails if they drift from the
TypeScript and JSON registries, so the theorems here are statements about the
shipped manifest.
-/

namespace StateRootParityFormal

/-- One constructor per entry of `CLIENT_TARGETS`. -/
inductive ClientId where
  | geth
  | reth
  | rethGuillotine
  | rethEvm2
  | nethermind
  | besu
  | erigon
  | ethrex
  | zevm
deriving DecidableEq

/-- `ClientTarget.id`. -/
def ClientId.slug : ClientId → String
  | .geth => "geth"
  | .reth => "reth"
  | .rethGuillotine => "reth-guillotine"
  | .rethEvm2 => "reth-evm2"
  | .nethermind => "nethermind"
  | .besu => "besu"
  | .erigon => "erigon"
  | .ethrex => "ethrex"
  | .zevm => "zevm"

/-- `ClientTarget.minConfigs`. -/
def ClientId.minConfigs : ClientId → Nat
  | .geth => 2
  | .reth => 2
  | .rethGuillotine => 3
  | .rethEvm2 => 2
  | .nethermind => 2
  | .besu => 2
  | .erigon => 2
  | .ethrex => 2
  | .zevm => 2

/-- Registry order of `CLIENT_TARGETS`. -/
def allClients : List ClientId :=
  [.geth, .reth, .rethGuillotine, .rethEvm2, .nethermind, .besu, .erigon, .ethrex, .zevm]

/-- `referenceBaselineId` in `clients/versions.json`. -/
def referenceBaseline : ClientId := .geth

theorem allClients_length : allClients.length = 9 := rfl

/-- **Theorem 40**: the registry list enumerates every client. -/
theorem allClients_complete (c : ClientId) : c ∈ allClients := by
  cases c <;> simp [allClients]

/-- **Theorem 41 (Multi-Configuration Floor)**: every registered client requires at least
two configurations (`renderClientChampionPrompt` rejects anything lower). -/
theorem minConfigs_ge_two (c : ClientId) : 2 ≤ c.minConfigs := by
  cases c <;> decide

/-- **Theorem 42**: `reth-guillotine` requires three configurations. -/
theorem rethGuillotine_minConfigs : ClientId.rethGuillotine.minConfigs = 3 := rfl

/-- **Theorem 43**: `reth-guillotine` is the only client with the three-config floor. -/
theorem minConfigs_three_only_guillotine (c : ClientId) (h : c.minConfigs = 3) :
    c = ClientId.rethGuillotine := by
  cases c <;> first | rfl | exact absurd h (by decide)

/-- **Theorem 44**: the canonical `geth` baseline is a registered client. -/
theorem baseline_registered : referenceBaseline ∈ allClients :=
  allClients_complete referenceBaseline

/-- **Theorem 45 (Registry Gate)**: any role list accepted for a registered client meets
that client's floor, holds at least two configs, and holds both roles. -/
theorem registry_gate {c : ClientId} {roles : List ConfigRole}
    (h : checkMultiConfig c.minConfigs roles = true) :
    c.minConfigs ≤ roles.length ∧ 2 ≤ roles.length ∧
      ConfigRole.default ∈ roles ∧ ConfigRole.tuned ∈ roles :=
  have ⟨hlen, hd, ht⟩ := (checkMultiConfig_iff c.minConfigs roles).mp h
  ⟨hlen, multiConfig_at_least_two h, hd, ht⟩

/-- **Theorem 46**: an accepted `reth-guillotine` result holds at least three configs. -/
theorem guillotine_gate {roles : List ConfigRole}
    (h : checkMultiConfig ClientId.rethGuillotine.minConfigs roles = true) :
    3 ≤ roles.length :=
  ((checkMultiConfig_iff _ roles).mp h).1

end StateRootParityFormal
