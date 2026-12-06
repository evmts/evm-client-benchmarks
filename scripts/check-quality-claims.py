#!/usr/bin/env python3
"""Lean proof hygiene and zero-drift check of the quality numbers quoted in README.md.

    python3 scripts/check-quality-claims.py           # exit 0 or 1
    python3 scripts/check-quality-claims.py --stats   # print the measured values
    python3 scripts/check-quality-claims.py --json    # machine-readable values

Checks
------
1. Lean hygiene: no `sorry`, `admit`, `axiom`, `native_decide`, or `unsafe` in any
   `formal/**/*.lean` source (comments and strings excluded). The kernel-level audit
   in `formal/Audit.lean` is the authority; this is the fast pre-build gate.
2. Every static count in the README table between `<!-- QUALITY_CLAIMS_START -->` and
   `<!-- QUALITY_CLAIMS_END -->` equals the value measured from the repository, so a
   quoted theorem, proof, pin, audit, or default fuzz-trial count cannot go stale.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CLAIMS_START = "<!-- QUALITY_CLAIMS_START -->"
CLAIMS_END = "<!-- QUALITY_CLAIMS_END -->"
FORBIDDEN = ("sorry", "admit", "native_decide")


def strip_lean(src: str) -> str:
    """Remove nested `/- -/` block comments, `--` line comments, and string contents."""
    out, depth, i, n = [], 0, 0, len(src)
    while i < n:
        two = src[i : i + 2]
        if two == "/-":
            depth += 1
            i += 2
            continue
        if depth > 0 and two == "-/":
            depth -= 1
            i += 2
            continue
        if depth > 0:
            out.append("\n" if src[i] == "\n" else " ")
            i += 1
            continue
        if two == "--":
            while i < n and src[i] != "\n":
                i += 1
            continue
        if src[i] == '"':
            j = i + 1
            while j < n and src[j] != '"':
                j += 2 if src[j] == "\\" else 1
            out.append('""')
            i = j + 1
            continue
        out.append(src[i])
        i += 1
    return "".join(out)


def lean_files() -> list:
    return sorted(p for p in (ROOT / "formal").rglob("*.lean") if ".lake" not in p.parts)


def lean_hygiene() -> list:
    errors = []
    for path in lean_files():
        rel = path.relative_to(ROOT).as_posix()
        for lineno, line in enumerate(strip_lean(path.read_text()).splitlines(), 1):
            for word in FORBIDDEN:
                if re.search(rf"\b{word}\b", line):
                    errors.append(f"{rel}:{lineno}: forbidden `{word}`")
            if re.match(r"\s*(?:private\s+|protected\s+)?axiom\b", line):
                errors.append(f"{rel}:{lineno}: custom `axiom` declaration")
            if re.match(r"\s*unsafe\b", line) or re.search(r"@\[\s*implemented_by", line):
                errors.append(f"{rel}:{lineno}: `unsafe` / `implemented_by` escape hatch")
    return errors


def int_default(path: str, pattern: str) -> int:
    m = re.search(pattern, (ROOT / path).read_text())
    if not m:
        raise LookupError(f"{path}: pattern {pattern!r} not found")
    return int(m.group(1))


def measure() -> dict:
    theorems = 0
    for path in lean_files():
        theorems += len(re.findall(r"^theorem\s", strip_lean(path.read_text()), re.M))
    proofs = ROOT / "verify" / "smt" / "proofs"
    safety = (ROOT / "SAFETY.md").read_text()
    registry = safety.split("<!-- SAFETY_AUDIT_REGISTRY_START -->", 1)[1].split("<!-- SAFETY_AUDIT_REGISTRY_END -->", 1)[0]
    findings = safety.split("## 3. Findings and remediations", 1)[1].split("## 4.", 1)[0]
    fuzz_trials = int_default("scripts/fuzz.ts", r'readIntFlag\("--trials", (\d+)\)')
    adversarial = int_default("scripts/fuzz-adversarial.ts", r'readIntFlag\("--trials", (\d+)\)')
    differential = int_default("scripts/fuzz-lean-differential.ts", r'readIntFlag\("--trials", (\d+)\)')
    return {
        "Lean modules": len(list((ROOT / "formal" / "StateRootParityFormal").glob("*.lean"))),
        "Lean theorems": theorems,
        "SMT-LIB2 theorems": len(list(proofs.glob("*.smt2"))),
        "SMT vacuity checks": len(list((proofs / "vacuity").glob("*.smt2"))),
        "SMT regression counterexamples": len(list((proofs / "counterexamples").glob("*.smt2"))),
        "SMT source pins": len(json.loads((ROOT / "verify" / "smt" / "model_pins.json").read_text())),
        "Safety audit entries": len(re.findall(r"^\| `", registry, re.M)),
        "Audit findings fixed": len(re.findall(r"^\| \d+ \|", findings, re.M)),
        "Tamper fuzz trials": fuzz_trials,
        "Adversarial fuzz trials": adversarial * 4,
        "Lean differential vectors": differential * 3,
        "Test files": len(list((ROOT / "tests").glob("*.test.ts"))),
    }


def check_readme(measured: dict) -> list:
    readme = (ROOT / "README.md").read_text()
    if CLAIMS_START not in readme or CLAIMS_END not in readme:
        return [f"README.md is missing {CLAIMS_START} / {CLAIMS_END} markers"]
    block = readme.split(CLAIMS_START, 1)[1].split(CLAIMS_END, 1)[0]
    errors = []
    for label, value in measured.items():
        m = re.search(r"^\|\s*" + re.escape(label) + r"\s*\|\s*\**([\d,]+)\**\s*\|", block, re.M)
        if not m:
            errors.append(f"README quality table is missing the row `{label}`")
        elif int(m.group(1).replace(",", "")) != value:
            errors.append(f"README says `{label}` = {m.group(1)} but the repository measures {value}")
    return errors


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stats", action="store_true", help="print the measured values")
    ap.add_argument("--json", action="store_true", help="print the measured values as JSON and exit")
    args = ap.parse_args()

    measured = measure()
    if args.json:
        print(json.dumps(measured, indent=2))
        return 0
    if args.stats:
        for label, value in measured.items():
            print(f"{label:34s} {value}")
    errors = lean_hygiene() + check_readme(measured)
    if errors:
        print(f"check-quality-claims FAILED ({len(errors)} issue(s)):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print(
        f"check-quality-claims OK: {len(lean_files())} Lean files with 0 sorry/admit/axiom/native_decide, "
        f"{len(measured)} README quality counts match the repository"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
