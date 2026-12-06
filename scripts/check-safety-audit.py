#!/usr/bin/env python3
"""Enforce complete, up-to-date safety audit coverage in SAFETY.md.

Run from the repository root:

    python3 scripts/check-safety-audit.py             # exit 0 or 1
    python3 scripts/check-safety-audit.py --stats     # coverage and proof-tier summary
    python3 scripts/check-safety-audit.py --dump-json # machine-readable scan output
    python3 scripts/check-safety-audit.py --skeleton  # registry rows for unaudited scopes
    python3 scripts/check-safety-audit.py --self-test # run embedded regression tests

What this linter enforces
-------------------------
1. Every production TypeScript / JavaScript file under `src/`, `scripts/`,
   `smithers/`, `.smithers/workflows/`, and `site/public/app.js` is lexically
   scanned (comments, quoted strings, and template-literal text are excluded;
   code inside `${...}` holes is kept). The fuzz harnesses `scripts/fuzz*.ts`
   and `bench/` are excluded: they are verification artifacts, not gates.
2. Every trust-boundary operation is extracted and grouped by
   `(file_path, scope)` with an exact sorted operation-count signature such as
   `cast:2, fs-read:1, json-parse:1`. The operation classes are:

     fs-read     readFileSync / readdirSync / existsSync / statSync
     fs-write    writeFileSync / mkdirSync / mkdtempSync / rmSync
     json-parse  JSON.parse of untrusted text
     coerce      Number(...) / parseInt / parseFloat on untrusted text
     cast        TypeScript `as T` assertions (unchecked by the compiler)
     non-null    TypeScript postfix `!` assertions (unchecked by the compiler)
     spawn       Bun.spawn / Bun.spawnSync subprocesses
     network     fetch(...)
     exit        process.exit
     argv        process.argv
     env         process.env
     throw       throw new ...
     dom-html    innerHTML assignment / insertAdjacentHTML

3. Every scanned `(file_path, scope)` with at least one operation must appear in
   SAFETY.md between `<!-- SAFETY_AUDIT_REGISTRY_START -->` and
   `<!-- SAFETY_AUDIT_REGISTRY_END -->` with:
     - an exact matching operation signature (adding even ONE new cast,
       JSON.parse, or process.exit inside an audited function fails CI),
     - no stale and no duplicate entries,
     - at least one machine-checked tier (`[FV]`, `[FUZZ]`, or `[TEST]`),
     - valid on-disk paths for every referenced proof artifact,
     - a substantive English safety argument (at least 25 non-placeholder chars).
4. The summary table between `<!-- SAFETY_AUDIT_SUMMARY_START -->` and
   `<!-- SAFETY_AUDIT_SUMMARY_END -->` must quote the exact scanned counts.
"""

from __future__ import annotations

import argparse
import collections
import json
import pathlib
import re
import sys
import tempfile
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent

REGISTRY_START = "<!-- SAFETY_AUDIT_REGISTRY_START -->"
REGISTRY_END = "<!-- SAFETY_AUDIT_REGISTRY_END -->"
SUMMARY_START = "<!-- SAFETY_AUDIT_SUMMARY_START -->"
SUMMARY_END = "<!-- SAFETY_AUDIT_SUMMARY_END -->"

SCAN_GLOBS = (
    "src/*.ts",
    "scripts/*.ts",
    "smithers/*.tsx",
    ".smithers/workflows/*.ts",
    "site/public/app.js",
)
# Verification harnesses, not production trust boundaries: they generate their own
# inputs and are themselves the [FUZZ] / benchmark artifacts the registry cites.
EXCLUDED_FILES = (
    "scripts/fuzz.ts",
    "scripts/fuzz-adversarial.ts",
    "scripts/fuzz-lean-differential.ts",
)

MODULE_SCOPE = "<module>"
MIN_ARGUMENT_CHARS = 25
PLACEHOLDER_RE = re.compile(r"\b(TODO|TBD|FIXME|XXX)\b|\.\.\.$", re.I)

# Order matters only for documentation; every pattern is counted independently.
OPERATIONS = (
    ("fs-read", re.compile(r"\b(?:readFileSync|readdirSync|existsSync|statSync)\s*\(")),
    ("fs-write", re.compile(r"\b(?:writeFileSync|mkdirSync|mkdtempSync|rmSync)\s*\(")),
    ("json-parse", re.compile(r"\bJSON\.parse\s*\(")),
    ("coerce", re.compile(r"(?<![\w.])(?:Number|parseInt|parseFloat)\s*\(|\bNumber\.parse(?:Int|Float)\s*\(")),
    ("cast", re.compile(r"(?<![*\w])\bas\s+(?!const\b)(?=[A-Za-z_{(\[\"'])")),
    ("non-null", re.compile(r"(?<=[\w)\]])!(?=[.\[);,\s\]}])(?!=)")),
    ("spawn", re.compile(r"\bBun\.spawn(?:Sync)?\s*\(")),
    ("network", re.compile(r"(?<![\w.])fetch\s*\(")),
    ("exit", re.compile(r"\bprocess\.exit\s*\(")),
    ("argv", re.compile(r"\bprocess\.argv\b")),
    ("env", re.compile(r"\bprocess\.env\b")),
    ("throw", re.compile(r"\bthrow\s+new\b")),
    ("dom-html", re.compile(r"\.innerHTML\s*=(?!=)|\binsertAdjacentHTML\s*\(")),
)
OPERATION_NAMES = tuple(name for name, _ in OPERATIONS)

FUNCTION_RE = re.compile(r"^(?P<indent>(?:  )?)(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(?P<name>[A-Za-z_$][\w$]*)\s*[(<]")
TIER_RE = re.compile(r"\[(FV|FUZZ|TEST)\]((?:\s*`[^`]+`)+)")
PATH_RE = re.compile(r"`([^`]+)`")
ROW_RE = re.compile(
    r"^\|\s*`(?P<file>[^`]+)`\s*\|\s*`(?P<scope>[^`]+)`\s*\|\s*`(?P<sig>[^`]*)`\s*\|(?P<proofs>[^|]*)\|(?P<arg>[^|]*)\|\s*$"
)


def strip_comments_and_strings(src: str) -> str:
    """Blank out comments, the contents of '...' / "..." literals, and the text of
    template literals, preserving line structure. Code inside `${...}` holes of a
    template literal is kept, because it executes."""
    out = []
    n = len(src)

    def code(i: int, in_hole: bool) -> int:
        depth = 0
        while i < n:
            ch = src[i]
            nxt = src[i + 1] if i + 1 < n else ""
            if ch == "/" and nxt == "/":
                while i < n and src[i] != "\n":
                    i += 1
                continue
            if ch == "/" and nxt == "*":
                end = src.find("*/", i + 2)
                end = n if end == -1 else end + 2
                out.append("".join("\n" if c == "\n" else " " for c in src[i:end]))
                i = end
                continue
            if ch in "'\"":
                j = i + 1
                while j < n and src[j] != ch and src[j] != "\n":
                    j += 2 if src[j] == "\\" else 1
                out.append(ch + ch)
                i = min(j + 1, n)
                continue
            if ch == "`":
                i = template(i + 1)
                continue
            if in_hole and ch == "{":
                depth += 1
            elif in_hole and ch == "}":
                if depth == 0:
                    return i + 1
                depth -= 1
            out.append(ch)
            i += 1
        return i

    def template(i: int) -> int:
        out.append("`")
        while i < n:
            ch = src[i]
            if ch == "\\":
                i += 2
                continue
            if ch == "`":
                out.append("`")
                return i + 1
            if ch == "$" and i + 1 < n and src[i + 1] == "{":
                out.append("${")
                i = code(i + 2, True)
                out.append("}")
                continue
            if ch == "\n":
                out.append("\n")
            i += 1
        return i

    code(0, False)
    return "".join(out)


def scan_source(src: str) -> "collections.OrderedDict[str, collections.Counter]":
    """Return scope -> Counter(operation -> count) for one source file.

    A scope is a `function NAME` declaration at column 0 (or at one 2-space indent,
    for functions inside an IIFE) through the first line that is exactly its closing
    brace at the same indent. Everything else is the `<module>` scope."""
    scopes: "collections.OrderedDict[str, collections.Counter]" = collections.OrderedDict()
    current = MODULE_SCOPE
    closing = None
    for line in strip_comments_and_strings(src).split("\n"):
        one_liner = False
        if closing is None:
            m = FUNCTION_RE.match(line)
            if m:
                current = m.group("name")
                closing = m.group("indent") + "}"
                stripped = line.rstrip()
                one_liner = stripped.endswith("}") and stripped.count("{") == stripped.count("}")
        is_import = re.match(r"\s*import\b", line) is not None
        for name, pattern in OPERATIONS:
            if name == "cast" and is_import:
                continue
            hits = len(pattern.findall(line))
            if hits:
                scopes.setdefault(current, collections.Counter())[name] += hits
        if closing is not None and (one_liner or line.rstrip() == closing):
            current, closing = MODULE_SCOPE, None
    return scopes


def signature(counter: collections.Counter) -> str:
    return ", ".join(f"{name}:{counter[name]}" for name in sorted(counter) if counter[name])


def scanned_files(root: pathlib.Path) -> list:
    files = []
    for pattern in SCAN_GLOBS:
        files.extend(
            sorted(p for p in root.glob(pattern) if p.is_file() and p.relative_to(root).as_posix() not in EXCLUDED_FILES)
        )
    return files


def scan_repo(root: pathlib.Path) -> dict:
    """Return {(file, scope): signature} for every scope with at least one operation."""
    entries = {}
    for path in scanned_files(root):
        rel = path.relative_to(root).as_posix()
        for scope, counter in scan_source(path.read_text()).items():
            entries[(rel, scope)] = signature(counter)
    return entries


def section(text: str, start: str, end: str):
    if start not in text or end not in text:
        return None
    return text.split(start, 1)[1].split(end, 1)[0]


def parse_registry(text: str):
    """Return (rows, errors). rows: list of dicts with file, scope, sig, tiers, arg."""
    body = section(text, REGISTRY_START, REGISTRY_END)
    if body is None:
        return [], [f"SAFETY.md is missing {REGISTRY_START} / {REGISTRY_END} markers"]
    rows, errors = [], []
    for line in body.splitlines():
        line = line.strip()
        if not line.startswith("| `"):
            continue
        m = ROW_RE.match(line)
        if not m:
            errors.append(f"malformed registry row: {line[:90]}")
            continue
        tiers = collections.OrderedDict()
        for tier, paths in TIER_RE.findall(m.group("proofs")):
            tiers.setdefault(tier, []).extend(PATH_RE.findall(paths))
        rows.append({
            "file": m.group("file"),
            "scope": m.group("scope"),
            "sig": m.group("sig").strip(),
            "tiers": tiers,
            "arg": m.group("arg").strip(),
        })
    return rows, errors


def compute_stats(entries: dict, rows: list, root: pathlib.Path) -> dict:
    ops = collections.Counter()
    for sig in entries.values():
        for part in sig.split(", "):
            name, count = part.rsplit(":", 1)
            ops[name] += int(count)
    tier_counts = collections.Counter()
    for row in rows:
        for tier in row["tiers"]:
            tier_counts[tier] += 1
    return {
        "files_scanned": len(scanned_files(root)),
        "files_with_operations": len({f for f, _ in entries}),
        "entries": len(entries),
        "operations": sum(ops.values()),
        "by_operation": {name: ops[name] for name in OPERATION_NAMES if ops[name]},
        "tier_fv": tier_counts["FV"],
        "tier_fuzz": tier_counts["FUZZ"],
        "tier_test": tier_counts["TEST"],
        "tier_arg": sum(1 for row in rows if len(row["arg"]) >= MIN_ARGUMENT_CHARS),
    }


SUMMARY_KEYS = (
    ("Production files scanned", "files_scanned"),
    ("Files with trust-boundary operations", "files_with_operations"),
    ("Audited `(file, scope)` entries", "entries"),
    ("Tracked trust-boundary operations", "operations"),
    ("Entries backed by `[FV]`", "tier_fv"),
    ("Entries backed by `[FUZZ]`", "tier_fuzz"),
    ("Entries backed by `[TEST]`", "tier_test"),
    ("Entries with an `[ARG]` safety argument", "tier_arg"),
)


def check(root: pathlib.Path):
    """Return (errors, stats)."""
    safety = root / "SAFETY.md"
    if not safety.exists():
        return ["SAFETY.md is missing"], {}
    text = safety.read_text()
    entries = scan_repo(root)
    rows, errors = parse_registry(text)

    seen = {}
    for row in rows:
        key = (row["file"], row["scope"])
        label = f"{row['file']} :: {row['scope']}"
        if key in seen:
            errors.append(f"{label}: duplicate registry entry")
            continue
        seen[key] = row
        if key not in entries:
            errors.append(f"{label}: stale registry entry (no such scope with trust-boundary operations)")
            continue
        if row["sig"] != entries[key]:
            errors.append(f"{label}: operation signature drift (SAFETY.md `{row['sig']}`, source `{entries[key]}`)")
        if not row["tiers"]:
            errors.append(f"{label}: no machine-checked tier ([FV], [FUZZ], or [TEST])")
        for tier, paths in row["tiers"].items():
            for rel in paths:
                if not (root / rel).exists():
                    errors.append(f"{label}: [{tier}] artifact `{rel}` does not exist")
                elif tier == "FV" and not rel.endswith((".lean", ".smt2")):
                    errors.append(f"{label}: [FV] artifact `{rel}` is not a Lean or SMT-LIB2 proof")
        if len(row["arg"]) < MIN_ARGUMENT_CHARS or PLACEHOLDER_RE.search(row["arg"]):
            errors.append(f"{label}: safety argument is missing or a placeholder")
    for key in entries:
        if key not in seen:
            errors.append(f"{key[0]} :: {key[1]}: unaudited scope (`{entries[key]}`); add it to SAFETY.md")

    stats = compute_stats(entries, rows, root)
    summary = section(text, SUMMARY_START, SUMMARY_END)
    if summary is None:
        errors.append(f"SAFETY.md is missing {SUMMARY_START} / {SUMMARY_END} markers")
    else:
        for label, key in SUMMARY_KEYS:
            m = re.search(r"^\|\s*" + re.escape(label) + r"\s*\|\s*\**(\d+)\**", summary, re.M)
            if not m:
                errors.append(f"summary table is missing the row `{label}`")
            elif int(m.group(1)) != stats[key]:
                errors.append(f"summary row `{label}` says {m.group(1)} but the scan found {stats[key]}")
    return errors, stats


# ---------------------------------------------------------------------------
# Embedded regression tests
# ---------------------------------------------------------------------------


class SelfTest(unittest.TestCase):
    SRC = (
        "// JSON.parse( in a comment is ignored\n"
        "const top = JSON.parse(readFileSync(p, 'utf8')) as Config;\n"
        "export function load(path: string): Config {\n"
        "  const raw = JSON.parse(readFileSync(path, \"JSON.parse(\")) as unknown;\n"
        "  if (!raw) throw new Error(`bad ${String(raw)}`);\n"
        "  return (raw as Config[])[0]!;\n"
        "}\n"
        "process.exit(arr[i]! === 1 ? 0 : 1);\n"
    )

    def test_scanner_scopes_and_counts(self):
        scopes = scan_source(self.SRC)
        self.assertEqual(signature(scopes["load"]), "cast:2, fs-read:1, json-parse:1, non-null:1, throw:1")
        self.assertEqual(signature(scopes[MODULE_SCOPE]), "cast:1, exit:1, fs-read:1, json-parse:1, non-null:1")

    def test_not_equal_and_negation_are_not_non_null(self):
        scopes = scan_source("if (a !== b && !c && x != y) { f(); }\nconst z = import.meta as Meta;\nimport * as fs from 'x';\n")
        self.assertEqual(signature(scopes[MODULE_SCOPE]), "cast:1")

    def test_template_literal_text_is_not_code(self):
        src = "const help = `results/*.json // not a comment ${JSON.parse(x)} process.exit(1)`;\nconst y = readFileSync(p);\n"
        self.assertEqual(signature(scan_source(src)[MODULE_SCOPE]), "fs-read:1, json-parse:1")

    def test_multiline_signature_scope(self):
        src = "export function gate(\n  input: unknown,\n): Report {\n  return input as Report;\n}\nconst z = q as T;\n"
        scopes = scan_source(src)
        self.assertEqual(signature(scopes["gate"]), "cast:1")
        self.assertEqual(signature(scopes[MODULE_SCOPE]), "cast:1")

    def test_as_const_is_not_a_cast(self):
        self.assertNotIn(MODULE_SCOPE, scan_source("const k = ['a', 'b'] as const;\n"))

    def test_indented_function_scope(self):
        scopes = scan_source("(() => {\n  function render(d) {\n    el.innerHTML = d;\n  }\n  el.innerHTML = '';\n})();\n")
        self.assertEqual(signature(scopes["render"]), "dom-html:1")
        self.assertEqual(signature(scopes[MODULE_SCOPE]), "dom-html:1")

    def _repo(self, tmp: str, source: str, registry_rows: str, summary: dict) -> pathlib.Path:
        root = pathlib.Path(tmp)
        (root / "src").mkdir()
        (root / "tests").mkdir()
        (root / "src" / "a.ts").write_text(source)
        (root / "tests" / "a.test.ts").write_text("// test\n")
        rows = "\n".join(f"| {label} | **{summary[key]}** |" for label, key in SUMMARY_KEYS)
        (root / "SAFETY.md").write_text(
            f"{SUMMARY_START}\n{rows}\n{SUMMARY_END}\n{REGISTRY_START}\n{registry_rows}\n{REGISTRY_END}\n"
        )
        return root

    GOOD_ROW = "| `src/a.ts` | `load` | `json-parse:1` | [TEST] `tests/a.test.ts` | The parsed value is validated field by field before any use. |"
    GOOD_SRC = "export function load(t: string) {\n  return JSON.parse(t);\n}\n"
    GOOD_SUMMARY = {
        "files_scanned": 1, "files_with_operations": 1, "entries": 1, "operations": 1,
        "tier_fv": 0, "tier_fuzz": 0, "tier_test": 1, "tier_arg": 1,
    }

    def _errors(self, source=None, row=None, summary=None):
        with tempfile.TemporaryDirectory() as tmp:
            root = self._repo(tmp, source or self.GOOD_SRC, self.GOOD_ROW if row is None else row, summary or self.GOOD_SUMMARY)
            return check(root)[0]

    def test_clean_repo_passes(self):
        self.assertEqual(self._errors(), [])

    def test_one_new_operation_is_signature_drift(self):
        errors = self._errors(source="export function load(t: string) {\n  return JSON.parse(t) as Config;\n}\n")
        self.assertTrue(any("signature drift" in e for e in errors), errors)

    def test_new_scope_is_unaudited(self):
        errors = self._errors(source=self.GOOD_SRC + "export function save() {\n  process.exit(1);\n}\n")
        self.assertTrue(any("unaudited scope" in e for e in errors), errors)

    def test_stale_and_duplicate_entries(self):
        stale = self.GOOD_ROW + "\n| `src/a.ts` | `gone` | `exit:1` | [TEST] `tests/a.test.ts` | This scope was deleted from the source long ago. |"
        self.assertTrue(any("stale registry entry" in e for e in self._errors(row=stale)))
        self.assertTrue(any("duplicate registry entry" in e for e in self._errors(row=self.GOOD_ROW + "\n" + self.GOOD_ROW)))

    def test_missing_artifact_tier_and_argument(self):
        self.assertTrue(any("does not exist" in e for e in self._errors(row=self.GOOD_ROW.replace("tests/a.test.ts", "tests/missing.test.ts"))))
        self.assertTrue(any("no machine-checked tier" in e for e in self._errors(row=self.GOOD_ROW.replace("[TEST] `tests/a.test.ts`", "none"))))
        self.assertTrue(any("placeholder" in e for e in self._errors(row=self.GOOD_ROW.replace("The parsed value is validated field by field before any use.", "TODO write this"))))
        self.assertTrue(any("not a Lean or SMT-LIB2 proof" in e for e in self._errors(row=self.GOOD_ROW.replace("[TEST]", "[FV]"))))

    def test_summary_drift(self):
        errors = self._errors(summary=dict(self.GOOD_SUMMARY, operations=2))
        self.assertTrue(any("summary row" in e for e in errors), errors)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stats", action="store_true", help="print the coverage and proof-tier summary")
    ap.add_argument("--dump-json", action="store_true", help="print the scan as JSON and exit")
    ap.add_argument("--skeleton", action="store_true", help="print registry rows for scopes missing from SAFETY.md")
    ap.add_argument("--self-test", action="store_true", help="run embedded regression tests")
    args = ap.parse_args()

    if args.self_test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(SelfTest)
        result = unittest.TextTestRunner(verbosity=1).run(suite)
        return 0 if result.wasSuccessful() else 1

    entries = scan_repo(REPO_ROOT)
    if args.dump_json:
        print(json.dumps([{"file": f, "scope": s, "signature": sig} for (f, s), sig in entries.items()], indent=2))
        return 0
    if args.skeleton:
        text = (REPO_ROOT / "SAFETY.md").read_text() if (REPO_ROOT / "SAFETY.md").exists() else ""
        known = {(r["file"], r["scope"]) for r in parse_registry(text)[0]}
        for (f, s), sig in entries.items():
            if (f, s) not in known:
                print(f"| `{f}` | `{s}` | `{sig}` |  |  |")
        return 0

    errors, stats = check(REPO_ROOT)
    if args.stats and stats:
        for label, key in SUMMARY_KEYS:
            print(f"{label:44s} {stats[key]}")
        print("Operations by class: " + ", ".join(f"{k}={v}" for k, v in stats["by_operation"].items()))
    if errors:
        print(f"check-safety-audit FAILED ({len(errors)} issue(s)):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print(
        f"check-safety-audit OK: {stats['entries']} audited scopes across {stats['files_with_operations']} files "
        f"({stats['files_scanned']} scanned), {stats['operations']} trust-boundary operations, 0 drift "
        f"[FV={stats['tier_fv']}, FUZZ={stats['tier_fuzz']}, TEST={stats['tier_test']}, ARG={stats['tier_arg']}]"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
