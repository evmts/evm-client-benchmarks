import StateRootParityFormal

/-!
# `parity_oracle` — executable of the verified definitions

Reads a line-oriented vector file and prints one verdict line per query, computed
by the definitions the theorems are about (`checkSuiteParity`, `tsSuiteCheck`,
`quantileScaled`, `checkSortedLE`, `checkMultiConfig`). `scripts/fuzz-lean-differential.ts`
generates the vectors and compares every line with the TypeScript implementation.

```
S                                   start a suite
T                                   start a client-config trace
B <blockNumber> <stateRoot64> <receiptsRoot64> <gasUsed> <V|I|S|A>
E                                   end suite   -> "P <spec> <tsModel>"
Q <num> <den> <v0> <v1> ...         quantile    -> "Q <sorted> <scaled> <den>"
M <minConfigs> <roles: D/T chars>   multiconfig -> "M <verdict>"
```
-/

open StateRootParityFormal

namespace Oracle

def splitOn (sep : Char) : List Char → List (List Char)
  | [] => [[]]
  | c :: rest =>
    match splitOn sep rest with
    | [] => [[]]
    | w :: ws => if c = sep then [] :: w :: ws else (c :: w) :: ws

def parseNat (cs : List Char) : Option Nat :=
  if cs.isEmpty then none
  else
    cs.foldl
      (fun acc c =>
        match acc with
        | none => none
        | some n =>
          if '0' ≤ c ∧ c ≤ '9' then some (n * 10 + (c.toNat - '0'.toNat)) else none)
      (some 0)

def hexVal (c : Char) : Option Nat :=
  if '0' ≤ c ∧ c ≤ '9' then some (c.toNat - '0'.toNat)
  else if 'a' ≤ c ∧ c ≤ 'f' then some (c.toNat - 'a'.toNat + 10)
  else if 'A' ≤ c ∧ c ≤ 'F' then some (c.toNat - 'A'.toNat + 10)
  else none

def parseBytes : List Char → Option (List UInt8)
  | [] => some []
  | [_] => none
  | a :: b :: rest => do
    let hi ← hexVal a
    let lo ← hexVal b
    let tail ← parseBytes rest
    pure (UInt8.ofNat (hi * 16 + lo) :: tail)

def nthByte : List UInt8 → Nat → UInt8
  | [], _ => 0
  | a :: _, 0 => a
  | _ :: rest, i + 1 => nthByte rest i

def parseRoot (cs : List Char) : Option Bytes32 := do
  let bytes ← parseBytes cs
  if bytes.length = 32 then pure ⟨fun i => nthByte bytes i.val⟩ else none

def parseStatus : List Char → Option EngineStatus
  | ['V'] => some .valid
  | ['I'] => some .invalid
  | ['S'] => some .syncing
  | ['A'] => some .accepted
  | _ => none

def parseBlock (bn sr rr gas st : List Char) : Option BlockWitness := do
  let blockNumber ← parseNat bn
  let stateRoot ← parseRoot sr
  let receiptsRoot ← parseRoot rr
  let gasUsed ← parseNat gas
  let status ← parseStatus st
  pure { blockNumber, stateRoot, receiptsRoot, gasUsed, status }

def parseNats : List (List Char) → Option (List Nat)
  | [] => some []
  | w :: ws => do
    let n ← parseNat w
    let rest ← parseNats ws
    pure (n :: rest)

def parseRoles : List Char → Option (List ConfigRole)
  | [] => some []
  | 'D' :: rest => (parseRoles rest).map (fun r => ConfigRole.default :: r)
  | 'T' :: rest => (parseRoles rest).map (fun r => ConfigRole.tuned :: r)
  | _ => none

def bit (b : Bool) : String := if b then "1" else "0"

/-- Suite under construction: finished traces (reversed) and the open trace (reversed). -/
structure Builder where
  done : List ClientTrace
  open? : Option ClientTrace

def Builder.close (s : Builder) : List ClientTrace :=
  match s.open? with
  | none => s.done
  | some t => t.reverse :: s.done

def fail (lineNo : Nat) (msg : String) : IO UInt32 := do
  IO.eprintln s!"parity_oracle: line {lineNo}: {msg}"
  pure 2

partial def loop (h : IO.FS.Handle) (s : Builder) (lineNo : Nat) : IO UInt32 := do
  let line ← h.getLine
  if line.isEmpty then
    pure 0
  else
    let cs := line.toList.filter (fun c => c != '\n' && c != '\r')
    match splitOn ' ' cs with
    | [['S']] => loop h { done := [], open? := none } (lineNo + 1)
    | [['T']] => loop h { done := s.close, open? := some [] } (lineNo + 1)
    | [['B'], bn, sr, rr, gas, st] =>
      match parseBlock bn sr rr gas st, s.open? with
      | some b, some t => loop h { s with open? := some (b :: t) } (lineNo + 1)
      | none, _ => fail lineNo "malformed block witness"
      | _, none => fail lineNo "block witness outside a trace"
    | [['E']] =>
      let suite := s.close.reverse
      IO.println s!"P {bit (checkSuiteParity suite)} {bit (tsSuiteCheck suite)}"
      loop h { done := [], open? := none } (lineNo + 1)
    | ['Q'] :: num :: den :: vals =>
      match parseNat num, parseNat den, parseNats vals with
      | some n, some d, some xs =>
        IO.println s!"Q {bit (checkSortedLE xs)} {quantileScaled (nth xs) xs.length n d} {d}"
        loop h s (lineNo + 1)
      | _, _, _ => fail lineNo "malformed quantile query"
    | [['M'], minConfigs, roles] =>
      match parseNat minConfigs, parseRoles roles with
      | some m, some rs =>
        IO.println s!"M {bit (checkMultiConfig m rs)}"
        loop h s (lineNo + 1)
      | _, _ => fail lineNo "malformed multi-config query"
    | [['M'], minConfigs] =>
      match parseNat minConfigs with
      | some m =>
        IO.println s!"M {bit (checkMultiConfig m [])}"
        loop h s (lineNo + 1)
      | none => fail lineNo "malformed multi-config query"
    | _ => fail lineNo "unknown record"

end Oracle

def main (args : List String) : IO UInt32 := do
  match args with
  | [path] =>
    let h ← IO.FS.Handle.mk path IO.FS.Mode.read
    Oracle.loop h { done := [], open? := none } 1
  | _ =>
    IO.eprintln "usage: parity_oracle <vectors-file>"
    pure 2
