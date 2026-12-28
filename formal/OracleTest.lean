/-!
Regression tests for the `parity_oracle` record protocol. After `lake build`, run from
`formal/` with `lake env lean --run OracleTest.lean`.
-/

def oraclePath : String := ".lake/build/bin/parity_oracle"

def zeroHex : String := "".pushn '0' 64

def blockLine : String := s!"B 1 {zeroHex} {zeroHex} 21000 V"

structure OracleCase where
  label : String
  records : List String
  exitCode : UInt32
  stdout : String

def oracleCases : List OracleCase := [
  ⟨"complete suite", ["S", "T", blockLine, "E"], 0, "P 1 1\n"⟩,
  ⟨"consecutive suites", ["S", "T", blockLine, "E", "S", "E"], 0, "P 1 1\nP 0 0\n"⟩,
  ⟨"end of file inside a suite", ["S", "T", blockLine], 2, ""⟩,
  ⟨"suite start inside a suite", ["S", "T", blockLine, "S", "E"], 2, ""⟩,
  ⟨"suite end outside a suite", ["E"], 2, ""⟩,
  ⟨"trace outside a suite", ["T"], 2, ""⟩,
  ⟨"median", ["Q 50 100 10 20 30 40"], 0, "Q 1 2500 100\n"⟩,
  ⟨"quantile at zero", ["Q 0 100 10 20"], 0, "Q 1 1000 100\n"⟩,
  ⟨"quantile at one", ["Q 100 100 10 20"], 0, "Q 1 2000 100\n"⟩,
  ⟨"zero denominator", ["Q 1 0 5 9"], 2, ""⟩,
  ⟨"quantile above one", ["Q 2 1 5 9"], 2, ""⟩,
  ⟨"empty sample", ["Q 50 100"], 2, ""⟩
]

def runCase (c : OracleCase) : IO Bool :=
  IO.FS.withTempFile fun _ path => do
    IO.FS.writeFile path ("\n".intercalate c.records ++ "\n")
    let out ← IO.Process.output { cmd := oraclePath, args := #[path.toString] }
    if out.exitCode == c.exitCode && out.stdout == c.stdout then
      return true
    else
      IO.eprintln s!"FAIL {c.label}: expected exit {c.exitCode}, stdout {repr c.stdout}"
      IO.eprintln s!"  got exit {out.exitCode}, stdout {repr out.stdout}, stderr {repr out.stderr}"
      return false

def main : IO UInt32 := do
  let mut failures := 0
  for c in oracleCases do
    let ok ← runCase c
    if !ok then
      failures := failures + 1
  if failures == 0 then
    IO.println s!"oracle-test OK: {oracleCases.length} cases"
    return 0
  else
    IO.eprintln s!"oracle-test: {failures} of {oracleCases.length} cases failed"
    return 1
