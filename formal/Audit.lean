import Lean
import StateRootParityFormal

/-!
Kernel-level audit, run with `lake env lean Audit.lean` after `lake build`:

* no declaration in any `StateRootParityFormal` module is an `axiom`,
* no declaration mentions `sorry`,
* every theorem depends only on Lean's three standard axioms
  (`propext`, `Classical.choice`, `Quot.sound`).
-/

open Lean Elab Command

run_cmd do
  let env ← getEnv
  let allowed : List Name := [``propext, ``Classical.choice, ``Quot.sound]
  let mut theorems := 0
  let mut decls := 0
  let mut usedAxioms : List Name := []
  for (name, info) in env.constants do
    let some idx := env.getModuleIdxFor? name | continue
    unless (`StateRootParityFormal).isPrefixOf env.header.moduleNames[idx.toNat]! do continue
    decls := decls + 1
    if let .axiomInfo _ := info then
      throwError "formal spec declares custom axiom {name}"
    if info.type.hasSorry || (info.value? (allowOpaque := true)).any Expr.hasSorry then
      throwError "formal spec declaration {name} uses sorry"
    if let .thmInfo _ := info then
      unless name.isInternalDetail do
        theorems := theorems + 1
      for ax in (← collectAxioms name) do
        unless allowed.contains ax do
          throwError "theorem {name} depends on non-standard axiom {ax}"
        unless usedAxioms.contains ax do
          usedAxioms := ax :: usedAxioms
  IO.println s!"lean-audit OK: {decls} declarations, {theorems} kernel-checked theorems, 0 sorry, 0 custom axioms; standard axioms used: {usedAxioms}"
