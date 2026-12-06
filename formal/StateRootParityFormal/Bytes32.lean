/-!
# `Bytes32` — bit-exact 32-byte digests and Engine API status

Models the `stateRoot` / `receiptsRoot` strings matched by `BYTES32_HEX_RE` in
`src/schema.ts` and the `EnginePayloadStatus` union. Proves that executable
byte-wise comparison is sound and complete, and that XORing any byte with a
non-zero mask changes the digest.
-/

namespace StateRootParityFormal

/-- Engine API `engine_newPayloadV4` execution status (`src/schema.ts:EnginePayloadStatus`). -/
inductive EngineStatus where
  | valid
  | invalid
  | syncing
  | accepted
deriving DecidableEq, Repr

def EngineStatus.beq : EngineStatus → EngineStatus → Bool
  | .valid, .valid => true
  | .invalid, .invalid => true
  | .syncing, .syncing => true
  | .accepted, .accepted => true
  | _, _ => false

instance : BEq EngineStatus := ⟨EngineStatus.beq⟩

theorem EngineStatus.beq_iff_eq (a b : EngineStatus) : (a == b) = true ↔ a = b := by
  cases a <;> cases b <;> decide

/-- Exact 32-byte Ethereum digest (`stateRoot` or `receiptsRoot`). -/
structure Bytes32 where
  byte : Fin 32 → UInt8

namespace Bytes32

@[ext]
theorem ext {a b : Bytes32} (h : ∀ i : Fin 32, a.byte i = b.byte i) : a = b := by
  cases a; cases b
  congr
  funext i
  exact h i

/-- Executable bit-exact comparison over all 32 byte positions. -/
def beq (a b : Bytes32) : Bool :=
  (List.finRange 32).all (fun i => a.byte i == b.byte i)

instance : BEq Bytes32 := ⟨Bytes32.beq⟩

theorem beq_iff_eq (a b : Bytes32) : (a == b) = true ↔ a = b := by
  change (List.finRange 32).all (fun i => a.byte i == b.byte i) = true ↔ a = b
  rw [List.all_eq_true]
  constructor
  · intro h
    apply ext
    intro i
    have hi := h i (List.mem_finRange i)
    exact eq_of_beq hi
  · intro h
    subst h
    intro i _
    exact beq_self_eq_true _

instance : DecidableEq Bytes32 := fun a b =>
  if h : (a == b) = true then
    isTrue ((beq_iff_eq a b).mp h)
  else
    isFalse (fun heq => h ((beq_iff_eq a b).mpr heq))

/-- Flip byte `idx` by XOR mask `mask`. -/
def tamperByte (r : Bytes32) (idx : Fin 32) (mask : UInt8) : Bytes32 :=
  ⟨fun i => if i = idx then r.byte i ^^^ mask else r.byte i⟩

/-- XORing a `UInt8` with any non-zero mask strictly changes the byte. -/
theorem uint8_xor_ne_self {x m : UInt8} (hm : m ≠ 0) : x ^^^ m ≠ x := by
  intro heq
  have h1 : x ^^^ (x ^^^ m) = x ^^^ x := congrArg (fun v => x ^^^ v) heq
  have hcancel : ∀ a b : UInt8, a ^^^ (a ^^^ b) = b := by
    intro a b
    have := BitVec.xor_assoc a.toBitVec a.toBitVec b.toBitVec
    apply UInt8.eq_of_toBitVec_eq
    change a.toBitVec ^^^ (a.toBitVec ^^^ b.toBitVec) = b.toBitVec
    rw [← BitVec.xor_assoc, BitVec.xor_self, BitVec.zero_xor]
  have hself : x ^^^ x = 0 := by
    apply UInt8.eq_of_toBitVec_eq
    exact BitVec.xor_self
  rw [hcancel, hself] at h1
  exact hm h1

/-- **Single-Byte Tamper Theorem**:
Flipping ANY byte position `idx : Fin 32` by any non-zero mask `m ≠ 0` strictly alters
the 32-byte digest (`tamperByte r idx m ≠ r`). -/
theorem tamperByte_ne (r : Bytes32) (idx : Fin 32) {mask : UInt8} (hm : mask ≠ 0) :
    tamperByte r idx mask ≠ r := by
  intro heq
  have hAt : (tamperByte r idx mask).byte idx = r.byte idx :=
    congrArg (fun d => d.byte idx) heq
  simp only [tamperByte, ↓reduceIte] at hAt
  exact uint8_xor_ne_self hm hAt

end Bytes32

end StateRootParityFormal
