#!/usr/bin/env python3
"""
evm-client-benchmarks standalone SMT-LIB2 verification suite.

Generates one self-contained, human-readable `.smt2` file per theorem into
`verify/smt/proofs/` and solves each with Z3. Every theorem file asserts its
hypotheses and the NEGATION of its claim, so the expected answer is `unsat`
(no counterexample exists). Every theorem with hypotheses also gets a vacuity
file in `proofs/vacuity/` that asserts only the hypotheses; its expected
answer is `sat`, which proves the hypotheses are not contradictory.
`proofs/counterexamples/` holds the pre-audit formulas of defects this suite
found; their expected answer is `sat` (the defect is reproducible).

Replay any proof by hand:
    z3 verify/smt/proofs/percentile_lerp_within_bracket.smt2

Model drift guard: the source text of every modelled TypeScript function,
constant, Lean table, and the identity fields of the JSON registry is hashed and compared with
`verify/smt/model_pins.json`. A changed source fails the suite until an agent or maintainer
checks the SMT model against the change and runs `--update-pins`. A missing pin file also
fails; only `--update-pins` creates it. Committed `.smt2` files must be
byte-identical to what this script generates; only `--emit` rewrites them.

Manifest audit: `CLIENT_TARGETS` (TypeScript), `clients/versions.json`, and the
Lean tables in `formal/StateRootParityFormal/Manifest.lean` must describe the
same registry. The manifest theorems are generated from that registry.

Usage:
    python3 verify/smt/run_smt_suite.py                 # pins + drift + audit + solve
    python3 verify/smt/run_smt_suite.py --check         # pins + drift + audit, no solver
    python3 verify/smt/run_smt_suite.py --emit          # rewrite verify/smt/proofs/
    python3 verify/smt/run_smt_suite.py --update-pins   # after review by an agent or maintainer
    python3 verify/smt/run_smt_suite.py --self-test     # prove the suite fails closed
    python3 verify/smt/run_smt_suite.py --list

Dependencies: Python 3 standard library and `z3` on PATH.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import dataclasses
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
PROOFS = HERE / "proofs"
PINS_FILE = HERE / "model_pins.json"

STATS = "src/stats.ts"
SCHEMA = "src/schema.ts"
AGGREGATE = "src/aggregate.ts"
FLOW = "smithers/client-benchmarks.flow.tsx"
FUZZ = "scripts/fuzz.ts"
VERSIONS = "clients/versions.json"
LEAN_MANIFEST = "formal/StateRootParityFormal/Manifest.lean"

# Pseudo-symbol for clients/versions.json: the registry identity fields only, so a routine
# `latestRelease` bump by the versions-drift workflow does not invalidate the pins.
REGISTRY_FIELDS = "<registry>"


@dataclasses.dataclass(frozen=True)
class SourceRef:
    path: str
    symbol: str

    @property
    def key(self) -> str:
        return f"{self.path}::{self.symbol}"


@dataclasses.dataclass(frozen=True)
class Theorem:
    name: str
    claim: str
    logic: str
    decls: str
    hyps: Tuple[str, ...]
    goal: str
    sources: Tuple[SourceRef, ...]
    expect: str = "unsat"  # "sat" for documented pre-audit counterexamples


# ---------------------------------------------------------------------------
# Source extraction and pinning
# ---------------------------------------------------------------------------

_DECL_RE = r"^(?:export )?(?:async )?(?:function|const) {name}\b"
_LEAN_DECL_RE = r"^(?:def|theorem|inductive|structure|abbrev) {name}\b"


def extract_symbol(text: str, ref: SourceRef) -> Tuple[int, str]:
    """Return (1-based line, exact source text) of a top-level declaration.

    TypeScript: `function NAME` / `const NAME` at column 0 through the first
    following line that is exactly `}`, `};`, `];`, or `);` (or the declaration
    line itself when it ends with `;`). Lean: `def NAME` through the last
    non-blank line before the next blank line.
    """
    if ref.symbol == REGISTRY_FIELDS:
        doc = json.loads(text)
        identity = {
            "referenceBaselineId": doc.get("referenceBaselineId"),
            "clients": [
                {k: c.get(k) for k in ("id", "name", "repo", "ownerRepo", "minConfigs")}
                for c in doc.get("clients", [])
            ],
        }
        return 1, json.dumps(identity, indent=1, sort_keys=True)
    lines = text.splitlines()
    is_lean = ref.path.endswith(".lean")
    pattern = (_LEAN_DECL_RE if is_lean else _DECL_RE).format(name=re.escape(ref.symbol))
    starts = [i for i, line in enumerate(lines) if re.match(pattern, line)]
    if not starts:
        raise LookupError(f"{ref.key}: declaration not found (model is stale)")
    if len(starts) > 1:
        raise LookupError(f"{ref.key}: declaration is ambiguous ({len(starts)} matches)")
    start = starts[0]
    if is_lean:
        end = start
        while end + 1 < len(lines) and lines[end + 1].strip() != "":
            end += 1
        return start + 1, "\n".join(lines[start : end + 1])
    if lines[start].rstrip().endswith(";"):
        return start + 1, lines[start]
    for end in range(start + 1, len(lines)):
        if lines[end] in ("}", "};", "];", ");"):
            return start + 1, "\n".join(lines[start : end + 1])
    raise LookupError(f"{ref.key}: could not find the end of the declaration")


def hash_text(body: str) -> str:
    normalized = "\n".join(line.rstrip() for line in body.strip().splitlines())
    return hashlib.sha256(normalized.encode()).hexdigest()[:16]


def source_hash(ref: SourceRef, repo: Path = REPO) -> str:
    _, body = extract_symbol((repo / ref.path).read_text(), ref)
    return hash_text(body)


def current_pins(theorems: List[Theorem], repo: Path = REPO) -> Dict[str, str]:
    refs = {src.key: src for thm in theorems for src in thm.sources}
    return {key: source_hash(refs[key], repo) for key in sorted(refs)}


def diff_pins(current: Dict[str, str], pinned: Optional[Dict[str, str]]) -> List[str]:
    """Fail closed: a missing pin file, a missing pin, a stale pin, or a changed
    source are all errors. Nothing here ever writes the pin file."""
    if pinned is None:
        return ["verify/smt/model_pins.json is missing; review the SMT models and run --update-pins"]
    errs = []
    for key, digest in current.items():
        if key not in pinned:
            errs.append(f"{key}: no pin; review the model and run --update-pins")
        elif pinned[key] != digest:
            errs.append(f"{key}: source changed since the SMT model was reviewed (pin {pinned[key]}, now {digest})")
    for key in pinned:
        if key not in current:
            errs.append(f"{key}: stale pin (no theorem models this source); run --update-pins")
    return errs


def load_pins() -> Optional[Dict[str, str]]:
    if not PINS_FILE.exists():
        return None
    return json.loads(PINS_FILE.read_text())


# ---------------------------------------------------------------------------
# Manifest audit (TypeScript <-> JSON <-> Lean)
# ---------------------------------------------------------------------------

_TARGET_RE = re.compile(
    r'\{\s*id:\s*"([^"]+)",\s*name:\s*"([^"]+)",\s*repo:\s*"([^"]+)",\s*minConfigs:\s*(\d+)\s*\}'
)


def read_manifest(repo: Path = REPO) -> Tuple[List[dict], List[str]]:
    """Parse the three registries and return (CLIENT_TARGETS rows, audit errors)."""
    errs: List[str] = []
    _, targets_src = extract_symbol((repo / FLOW).read_text(), SourceRef(FLOW, "CLIENT_TARGETS"))
    targets = [
        {"id": m[0], "name": m[1], "repo": m[2], "minConfigs": int(m[3])}
        for m in _TARGET_RE.findall(targets_src)
    ]
    if len(targets) != targets_src.count("minConfigs"):
        errs.append("CLIENT_TARGETS: an entry does not match the audited `{ id, name, repo, minConfigs }` shape")
    ids = [t["id"] for t in targets]
    if len(set(ids)) != len(ids):
        errs.append("CLIENT_TARGETS: duplicate client id")

    registry = json.loads((repo / VERSIONS).read_text())
    json_clients = registry.get("clients", [])
    if [c.get("id") for c in json_clients] != ids:
        errs.append(f"{VERSIONS}: client id list/order differs from CLIENT_TARGETS")
    for target, entry in zip(targets, json_clients):
        for field in ("name", "repo", "minConfigs"):
            if entry.get(field) != target[field]:
                errs.append(f"{VERSIONS}: {target['id']}.{field} = {entry.get(field)!r} but CLIENT_TARGETS has {target[field]!r}")
        if f"https://github.com/{entry.get('ownerRepo')}" != entry.get("repo"):
            errs.append(f"{VERSIONS}: {target['id']}.ownerRepo does not match its repo URL")
    baseline = registry.get("referenceBaselineId")
    if baseline != "geth" or "geth" not in ids:
        errs.append(f"{VERSIONS}: referenceBaselineId must be the registered client \"geth\" (got {baseline!r})")
    for target in targets:
        if "github.com/hyperledger/besu" in target["repo"]:
            errs.append("CLIENT_TARGETS: legacy hyperledger/besu URL (use besu-eth/besu)")

    lean = (repo / LEAN_MANIFEST).read_text()
    _, slug_src = extract_symbol(lean, SourceRef(LEAN_MANIFEST, "ClientId.slug"))
    _, min_src = extract_symbol(lean, SourceRef(LEAN_MANIFEST, "ClientId.minConfigs"))
    lean_slugs = re.findall(r'\|\s*\.(\w+)\s*=>\s*"([^"]+)"', slug_src)
    lean_mins = dict((ctor, int(n)) for ctor, n in re.findall(r"\|\s*\.(\w+)\s*=>\s*(\d+)", min_src))
    if [slug for _, slug in lean_slugs] != ids:
        errs.append(f"{LEAN_MANIFEST}: ClientId.slug table differs from CLIENT_TARGETS ids/order")
    for ctor, slug in lean_slugs:
        want = next((t["minConfigs"] for t in targets if t["id"] == slug), None)
        if lean_mins.get(ctor) != want:
            errs.append(f"{LEAN_MANIFEST}: ClientId.minConfigs .{ctor} = {lean_mins.get(ctor)} but CLIENT_TARGETS has {want} for \"{slug}\"")
    if len(lean_mins) != len(lean_slugs):
        errs.append(f"{LEAN_MANIFEST}: ClientId.slug and ClientId.minConfigs cover different constructors")
    if not re.search(r"^def referenceBaseline : ClientId := \.geth$", lean, re.M):
        errs.append(f"{LEAN_MANIFEST}: referenceBaseline must be .geth")
    return targets, errs


# ---------------------------------------------------------------------------
# Theorems
# ---------------------------------------------------------------------------

THEOREMS: List[Theorem] = []


def theorem(**kw) -> None:
    kw["hyps"] = tuple(kw.get("hyps", ()))
    kw["sources"] = tuple(kw["sources"])
    kw["decls"] = kw["decls"].strip()
    kw["goal"] = kw["goal"].strip()
    kw["claim"] = " ".join(kw["claim"].split())
    thm = Theorem(**kw)
    if any(t.name == thm.name for t in THEOREMS):
        raise ValueError(f"duplicate theorem name {thm.name}")
    THEOREMS.append(thm)


PERCENTILE = SourceRef(STATS, "percentileFromSorted")
MGAS = SourceRef(STATS, "computeSustainedMgasPerSec")
OUTLIERS = SourceRef(STATS, "detectLatencyOutliers")
COMPARE = SourceRef(STATS, "compareLatencyRuns")
REGIME = SourceRef(SCHEMA, "validateEngineRegime")
CLIENT_GATE = SourceRef(SCHEMA, "validateClientResult")
SUITE_GATE = SourceRef(SCHEMA, "validateSuiteParity")
SAFE_INT = SourceRef(SCHEMA, "isSafeNonNegativeInteger")
ROOT_RE = SourceRef(SCHEMA, "BYTES32_HEX_RE")
AGG = SourceRef(AGGREGATE, "aggregateResults")
CHANGELOG = SourceRef(AGGREGATE, "computeChangelogDeltas")
CODE_UNITS = SourceRef(AGGREGATE, "compareCodeUnits")
TAMPER = SourceRef(FUZZ, "tamperSingleByte")
TARGETS = SourceRef(FLOW, "CLIENT_TARGETS")
PROMPT = SourceRef(FLOW, "renderClientChampionPrompt")
REGISTRY = SourceRef(VERSIONS, REGISTRY_FIELDS)
LEAN_SLUG = SourceRef(LEAN_MANIFEST, "ClientId.slug")
LEAN_MIN = SourceRef(LEAN_MANIFEST, "ClientId.minConfigs")

LERP = """(declare-const lo Real)
(declare-const hi Real)
(declare-const t Real)
; percentileFromSorted: loVal + (pos - lo) * (hiVal - loVal)
(define-fun lerp ((a Real) (b Real) (f Real)) Real (+ a (* f (- b a))))"""

# ---- latency quantiles (src/stats.ts::percentileFromSorted) ---------------

theorem(
    name="percentile_lerp_within_bracket",
    claim="""Over exact reals, the interpolated quantile lies between the two bracketing order
    statistics: lo <= lo + t*(hi-lo) <= hi whenever lo <= hi and the fractional position t is in [0, 1].
    The Math.min/Math.max clamp in the source enforces the same bound after IEEE-754 rounding.""",
    logic="QF_NRA",
    decls=LERP,
    hyps=["(<= lo hi)", "(<= 0.0 t)", "(<= t 1.0)"],
    goal="(and (<= lo (lerp lo hi t)) (<= (lerp lo hi t) hi))",
    sources=[PERCENTILE],
)

theorem(
    name="percentile_lerp_monotone_in_fraction",
    claim="""Within one bracket the quantile is monotone in the fractional position:
    t1 <= t2 implies lerp(t1) <= lerp(t2) for sorted samples lo <= hi.""",
    logic="QF_NRA",
    decls=LERP + "\n(declare-const t2 Real)",
    hyps=["(<= lo hi)", "(<= 0.0 t)", "(<= t t2)", "(<= t2 1.0)"],
    goal="(<= (lerp lo hi t) (lerp lo hi t2))",
    sources=[PERCENTILE],
)

theorem(
    name="percentile_adjacent_brackets_monotone",
    claim="""Across brackets the quantile is monotone: for sorted samples a <= b <= c, any value
    interpolated in [a, b] is at most any value interpolated in [b, c]. With the within-bracket
    theorem this gives p50 <= p95 <= p99 for every sorted trace.""",
    logic="QF_NRA",
    decls="""(declare-const a Real)
(declare-const b Real)
(declare-const c Real)
(declare-const t1 Real)
(declare-const t2 Real)
(define-fun lerp ((x Real) (y Real) (f Real)) Real (+ x (* f (- y x))))""",
    hyps=["(<= a b)", "(<= b c)", "(<= 0.0 t1)", "(<= t1 1.0)", "(<= 0.0 t2)", "(<= t2 1.0)"],
    goal="(<= (lerp a b t1) (lerp b c t2))",
    sources=[PERCENTILE],
)

theorem(
    name="percentile_position_in_bounds",
    claim="""For q in [0, 1] and n >= 1 samples the fractional position pos = q*(n-1) satisfies
    0 <= pos <= n-1, so Math.floor(pos) and Math.ceil(pos) are valid indices of the sorted array.""",
    logic="QF_NRA",
    decls="""(declare-const q Real)
(declare-const n Real)
(define-fun pos () Real (* q (- n 1.0)))""",
    hyps=["(<= 0.0 q)", "(<= q 1.0)", "(>= n 1.0)"],
    goal="(and (<= 0.0 pos) (<= pos (- n 1.0)))",
    sources=[PERCENTILE],
)

theorem(
    name="percentile_convex_fallback_equals_lerp",
    claim="""The overflow fallback loVal*(1-frac) + hiVal*frac is the same real number as
    loVal + frac*(hiVal-loVal), so switching form when hiVal-loVal overflows does not change the quantile.""",
    logic="QF_NRA",
    decls=LERP,
    hyps=[],
    goal="(= (lerp lo hi t) (+ (* lo (- 1.0 t)) (* hi t)))",
    sources=[PERCENTILE],
)

theorem(
    name="percentile_clamp_identity_inside_bracket",
    claim="""Math.min(hiVal, Math.max(loVal, v)) returns v unchanged whenever lo <= v <= hi, and always
    returns a value in [lo, hi]: the clamp cannot move a correctly rounded quantile.""",
    logic="QF_LRA",
    decls="""(declare-const lo Real)
(declare-const hi Real)
(declare-const v Real)
(define-fun max2 ((x Real) (y Real)) Real (ite (>= x y) x y))
(define-fun min2 ((x Real) (y Real)) Real (ite (<= x y) x y))
(define-fun clamp () Real (min2 hi (max2 lo v)))""",
    hyps=["(<= lo hi)"],
    goal="(and (<= lo clamp) (<= clamp hi) (=> (and (<= lo v) (<= v hi)) (= clamp v)))",
    sources=[PERCENTILE],
)

# ---- throughput (src/stats.ts::computeSustainedMgasPerSec) ----------------

theorem(
    name="mgas_formula_equivalence",
    claim="""The implemented expression totalGasUsed / (totalElapsedMs * 1000) equals the documented
    definition (totalGasUsed / (totalElapsedMs / 1000)) / 1e6 for every positive duration.""",
    logic="QF_NRA",
    decls="""(declare-const gas Real)
(declare-const ms Real)
(declare-const impl Real)
(declare-const perSecond Real)
(declare-const spec Real)""",
    hyps=[
        "(>= gas 0.0)",
        "(> ms 0.0)",
        "(= (* impl (* ms 1000.0)) gas)",
        "(= (* perSecond (/ ms 1000.0)) gas)",
        "(= (* spec 1000000.0) perSecond)",
    ],
    goal="(= impl spec)",
    sources=[MGAS],
)

theorem(
    name="mgas_nonnegative_and_monotone",
    claim="""MGas/s is non-negative, non-decreasing in gas, and non-increasing in elapsed time:
    a client cannot raise its reported throughput by executing less gas or taking longer.""",
    logic="QF_NRA",
    decls="""(declare-const gas1 Real)
(declare-const gas2 Real)
(declare-const ms1 Real)
(declare-const ms2 Real)
(declare-const r11 Real)
(declare-const r21 Real)
(declare-const r12 Real)""",
    hyps=[
        "(<= 0.0 gas1)",
        "(<= gas1 gas2)",
        "(< 0.0 ms1)",
        "(<= ms1 ms2)",
        "(= (* r11 (* ms1 1000.0)) gas1)",
        "(= (* r21 (* ms1 1000.0)) gas2)",
        "(= (* r12 (* ms2 1000.0)) gas1)",
    ],
    goal="(and (>= r11 0.0) (<= r11 r21) (<= r12 r11))",
    sources=[MGAS],
)

# ---- outliers (src/stats.ts::detectLatencyOutliers) -----------------------

TUKEY = """(declare-const q1 Real)
(declare-const q3 Real)
(declare-const v Real)
(define-fun iqr () Real (- q3 q1))
(define-fun lowerFence () Real (- q1 (* 1.5 iqr)))
(define-fun upperFence () Real (+ q3 (* 1.5 iqr)))"""

theorem(
    name="tukey_fences_bracket_quartiles",
    claim="""For q1 <= q3 the Tukey fences satisfy lowerFence <= q1 <= q3 <= upperFence, so no sample
    inside the interquartile box is ever flagged tukey_low or tukey_high.""",
    logic="QF_LRA",
    decls=TUKEY,
    hyps=["(<= q1 q3)"],
    goal="""(and (<= lowerFence q1) (<= q3 upperFence)
     (=> (and (<= q1 v) (<= v q3)) (not (or (< v lowerFence) (> v upperFence)))))""",
    sources=[OUTLIERS],
)

theorem(
    name="tukey_flags_mutually_exclusive",
    claim="""A sample cannot be below the lower fence and above the upper fence at once, so the
    if / else-if chain assigns each index at most one Tukey reason.""",
    logic="QF_LRA",
    decls=TUKEY,
    hyps=["(> iqr 0.0)"],
    goal="(not (and (< v lowerFence) (> v upperFence)))",
    sources=[OUTLIERS],
)

theorem(
    name="tukey_score_exceeds_fence_multiplier",
    claim="""Every reported Tukey score is strictly greater than 1.5: (v - q3)/iqr for tukey_high and
    (q1 - v)/iqr for tukey_low. Scores are therefore positive and comparable across runs.""",
    logic="QF_NRA",
    decls=TUKEY + "\n(declare-const highScore Real)\n(declare-const lowScore Real)",
    hyps=["(> iqr 0.0)", "(= (* highScore iqr) (- v q3))", "(= (* lowScore iqr) (- q1 v))"],
    goal="(and (=> (> v upperFence) (> highScore 1.5)) (=> (< v lowerFence) (> lowScore 1.5)))",
    sources=[OUTLIERS],
)

# ---- regression comparison (src/stats.ts::compareLatencyRuns) -------------

theorem(
    name="mann_whitney_u_partition",
    claim="""With rank sums R1 + R2 = n(n+1)/2 over n = n1 + n2 pooled samples, the implemented
    u2 = n1*n2 - u1 equals the textbook U2 = R2 - n2(n2+1)/2, so u1 + u2 = n1*n2 is the true
    partition of all sample pairs.""",
    logic="QF_NRA",
    decls="""(declare-const n1 Real)
(declare-const n2 Real)
(declare-const r1 Real)
(declare-const r2 Real)
(define-fun n () Real (+ n1 n2))
(define-fun u1 () Real (- r1 (/ (* n1 (+ n1 1.0)) 2.0)))
(define-fun u2 () Real (- (* n1 n2) u1))""",
    hyps=["(>= n1 1.0)", "(>= n2 1.0)", "(= (+ r1 r2) (/ (* n (+ n 1.0)) 2.0))"],
    goal="(= u2 (- r2 (/ (* n2 (+ n2 1.0)) 2.0)))",
    sources=[COMPARE],
)

theorem(
    name="mann_whitney_variance_nonnegative",
    claim="""The tie-corrected variance (n1*n2/12) * (n + 1 - T/(n(n-1))) is never negative, because the
    tie correction T = sum(t^3 - t) is at most n^3 - n. Math.sqrt(varianceU) is therefore never NaN.""",
    logic="QF_NRA",
    decls="""(declare-const n1 Real)
(declare-const n2 Real)
(declare-const tie Real)
(declare-const tieFactor Real)
(define-fun n () Real (+ n1 n2))
(define-fun varianceU () Real (* (/ (* n1 n2) 12.0) (- (+ n 1.0) tieFactor)))""",
    hyps=[
        "(>= n1 1.0)",
        "(>= n2 1.0)",
        "(>= tie 0.0)",
        "(<= tie (- (* n n n) n))",
        "(= (* tieFactor (* n (- n 1.0))) tie)",
    ],
    goal="(>= varianceU 0.0)",
    sources=[COMPARE],
)

theorem(
    name="continuity_correction_and_pvalue_clamp_in_range",
    claim="""The continuity-corrected distance is in [0, |U1 - mean|], and the clamped p-value
    Math.min(1, Math.max(0, x)) is in [0, 1] for every real x.""",
    logic="QF_LRA",
    decls="""(declare-const absDiff Real)
(declare-const x Real)
(define-fun corrected () Real (ite (> absDiff 0.5) (- absDiff 0.5) 0.0))
(define-fun max2 ((a Real) (b Real)) Real (ite (>= a b) a b))
(define-fun min2 ((a Real) (b Real)) Real (ite (<= a b) a b))
(define-fun pValue () Real (min2 1.0 (max2 0.0 x)))""",
    hyps=["(>= absDiff 0.0)"],
    goal="(and (>= corrected 0.0) (<= corrected absDiff) (>= pValue 0.0) (<= pValue 1.0))",
    sources=[COMPARE],
)

theorem(
    name="cliffs_delta_bounded",
    claim="""Cliff's delta (greater - less)/(n1*n2) is in [-1, 1] because the greater and less pair counts
    are disjoint subsets of the n1*n2 sample pairs.""",
    logic="QF_NRA",
    decls="""(declare-const n1 Real)
(declare-const n2 Real)
(declare-const greater Real)
(declare-const less Real)
(declare-const delta Real)""",
    hyps=[
        "(>= n1 1.0)",
        "(>= n2 1.0)",
        "(>= greater 0.0)",
        "(>= less 0.0)",
        "(<= (+ greater less) (* n1 n2))",
        "(= (* delta (* n1 n2)) (- greater less))",
    ],
    goal="(and (>= delta (- 1.0)) (<= delta 1.0))",
    sources=[COMPARE],
)

theorem(
    name="effect_magnitude_partition",
    claim="""The thresholds 0.147 / 0.33 / 0.474 split |delta| in [0, 1] into exactly one of
    negligible, small, medium, large, and a larger |delta| never maps to a smaller class.""",
    logic="QF_LRA",
    decls="""(declare-const d Real)
(declare-const e Real)
; 0 = negligible, 1 = small, 2 = medium, 3 = large
(define-fun class ((x Real)) Real (ite (< x 0.147) 0.0 (ite (< x 0.33) 1.0 (ite (< x 0.474) 2.0 3.0))))""",
    hyps=["(<= 0.0 d)", "(<= d e)", "(<= e 1.0)"],
    goal="(and (<= 0.0 (class d)) (<= (class d) (class e)) (<= (class e) 3.0))",
    sources=[COMPARE],
)

VERDICT_DECLS = """(declare-const baselineMedian Real)
(declare-const candidateMedian Real)
(declare-const speedupRatio Real)
(declare-const minPracticalPercent Real)
(declare-const significant Bool)
(define-fun percentChange () Real (* (- speedupRatio 1.0) 100.0))
(define-fun absChange () Real (ite (>= percentChange 0.0) percentChange (- percentChange)))
(define-fun gate () Bool (and significant (>= absChange minPracticalPercent)))"""
VERDICT_HYPS = [
    "(> baselineMedian 0.0)",
    "(> candidateMedian 0.0)",
    "(= (* speedupRatio candidateMedian) baselineMedian)",
    "(>= minPracticalPercent 0.0)",
]

theorem(
    name="verdict_direction_sound",
    claim="""The verdict never contradicts the medians: "faster" implies the candidate median is strictly
    lower than the baseline median, and "slower" implies it is strictly higher, for every
    minPracticalPercent >= 0 (including 0).""",
    logic="QF_NRA",
    decls=VERDICT_DECLS
    + """
; 0 = no_significant_change, 1 = faster, 2 = slower (audited if / else-if chain)
(define-fun verdict () Real (ite gate (ite (> speedupRatio 1.0) 1.0 (ite (< speedupRatio 1.0) 2.0 0.0)) 0.0))""",
    hyps=VERDICT_HYPS,
    goal="""(and (=> (= verdict 1.0) (< candidateMedian baselineMedian))
     (=> (= verdict 2.0) (> candidateMedian baselineMedian)))""",
    sources=[COMPARE],
)

theorem(
    name="pre_audit_verdict_labels_equal_medians_slower",
    claim="""Counterexample kept as a regression witness: the pre-audit ternary
    `speedupRatio > 1 ? "faster" : "slower"` returns "slower" for equal medians when
    minPracticalPercent is 0 and the rank test is significant (tests/regressions.test.ts).""",
    logic="QF_NRA",
    decls=VERDICT_DECLS
    + """
(define-fun preAuditVerdict () Real (ite gate (ite (> speedupRatio 1.0) 1.0 2.0) 0.0))""",
    hyps=VERDICT_HYPS,
    goal="(=> (= preAuditVerdict 2.0) (> candidateMedian baselineMedian))",
    sources=[COMPARE],
    expect="sat",
)

# ---- latency quantile gate (src/schema.ts::validateEngineRegime) ----------

GATE = """(declare-const minMs Real)
(declare-const p50Ms Real)
(declare-const p95Ms Real)
(declare-const p99Ms Real)
(declare-const maxMs Real)
(define-fun positive () Bool (and (> minMs 0.0) (> p50Ms 0.0) (> p95Ms 0.0) (> p99Ms 0.0) (> maxMs 0.0)))
(define-fun chain ((a Real) (b Real) (c Real) (d Real) (e Real)) Bool (and (<= a b) (<= b c) (<= c d) (<= d e)))"""

theorem(
    name="quantile_gate_implies_global_bounds",
    claim="""A regime accepted by the quantile gate has every quantile inside [minMs, maxMs] and
    minMs <= maxMs: the four adjacent comparisons in the source are sufficient for all ten pairs.""",
    logic="QF_LRA",
    decls=GATE,
    hyps=["positive", "(chain minMs p50Ms p95Ms p99Ms maxMs)"],
    goal="""(and (<= minMs maxMs) (<= minMs p95Ms) (<= minMs p99Ms) (<= p50Ms p99Ms) (<= p50Ms maxMs)
     (<= p95Ms maxMs) (> maxMs 0.0))""",
    sources=[REGIME],
)

theorem(
    name="quantile_gate_rejects_single_inversion",
    claim="""Raising any one quantile strictly above its upper neighbour breaks the gate, whatever the
    other four values are: a single inverted pair can never be accepted.""",
    logic="QF_LRA",
    decls=GATE + "\n(declare-const delta Real)",
    hyps=["positive", "(chain minMs p50Ms p95Ms p99Ms maxMs)", "(> delta 0.0)"],
    goal="""(and (not (chain (+ p50Ms delta) p50Ms p95Ms p99Ms maxMs))
     (not (chain minMs (+ p95Ms delta) p95Ms p99Ms maxMs))
     (not (chain minMs p50Ms (+ p99Ms delta) p99Ms maxMs))
     (not (chain minMs p50Ms p95Ms (+ maxMs delta) maxMs)))""",
    sources=[REGIME],
)

# ---- state-root tamper detection ------------------------------------------

theorem(
    name="root_single_byte_xor_tamper_changes_digest",
    claim="""XORing any one of the 32 bytes of a 256-bit root with any non-zero 8-bit mask yields a
    different 256-bit value, so the single-byte tamper injected by the fuzzers always changes the digest.""",
    logic="QF_BV",
    decls="""(declare-const root (_ BitVec 256))
(declare-const byteIdx (_ BitVec 256))
(declare-const mask (_ BitVec 8))
(define-fun tampered () (_ BitVec 256)
  (bvxor root (bvshl ((_ zero_extend 248) mask) (bvmul byteIdx #x0000000000000000000000000000000000000000000000000000000000000008))))""",
    hyps=["(bvult byteIdx #x0000000000000000000000000000000000000000000000000000000000000020)", "(not (= mask #x00))"],
    goal="(not (= tampered root))",
    sources=[TAMPER, SUITE_GATE],
)

theorem(
    name="tamper_mask_always_nonzero_byte",
    claim="""((xorMask % 255) + 255) % 255 + 1 is in [1, 255] for every integer xorMask. JavaScript `%`
    truncates toward zero, so xorMask % 255 is in [-254, 254]; the model covers that whole range.""",
    logic="QF_LIA",
    decls="""(declare-const jsRemainder Int)
(define-fun mask () Int (+ (mod (+ jsRemainder 255) 255) 1))""",
    hyps=["(<= (- 254) jsRemainder)", "(<= jsRemainder 254)"],
    goal="(and (<= 1 mask) (<= mask 255))",
    sources=[TAMPER],
)

HEXCHAR = """(define-fun isDigit ((c (_ BitVec 8))) Bool (and (bvuge c #x30) (bvule c #x39)))
(define-fun isLowerHex ((c (_ BitVec 8))) Bool (and (bvuge c #x61) (bvule c #x66)))
(define-fun isUpperHex ((c (_ BitVec 8))) Bool (and (bvuge c #x41) (bvule c #x46)))
; BYTES32_HEX_RE is /^0x[0-9a-f]{64}$/i
(define-fun isHex ((c (_ BitVec 8))) Bool (or (isDigit c) (isLowerHex c) (isUpperHex c)))
; String.prototype.toLowerCase on ASCII
(define-fun lower ((c (_ BitVec 8))) (_ BitVec 8) (ite (and (bvuge c #x41) (bvule c #x5a)) (bvadd c #x20) c))
(define-fun nibble ((c (_ BitVec 8))) (_ BitVec 8)
  (ite (isDigit c) (bvsub c #x30) (ite (isLowerHex c) (bvsub c #x57) (bvsub c #x37))))"""

theorem(
    name="hex_case_fold_preserves_nibble_value",
    claim="""Lowercasing a character accepted by BYTES32_HEX_RE keeps its 4-bit value and yields a
    lowercase hex character, so .toLowerCase() never alters the digest a root string encodes.""",
    logic="QF_BV",
    decls="(declare-const c (_ BitVec 8))\n" + HEXCHAR,
    hyps=["(isHex c)"],
    goal="(and (= (nibble (lower c)) (nibble c)) (bvult (nibble c) #x10) (or (isDigit (lower c)) (isLowerHex (lower c))))",
    sources=[ROOT_RE, SUITE_GATE],
)

theorem(
    name="hex_case_fold_equality_iff_digest_equality",
    claim="""Two characters accepted by BYTES32_HEX_RE are equal after .toLowerCase() exactly when they
    encode the same nibble. The case-insensitive string comparison in the consensus loop is therefore
    exact digest equality: it hides no single-nibble tamper and rejects no equal digest.""",
    logic="QF_BV",
    decls="(declare-const c1 (_ BitVec 8))\n(declare-const c2 (_ BitVec 8))\n" + HEXCHAR,
    hyps=["(isHex c1)", "(isHex c2)"],
    goal="(= (= (lower c1) (lower c2)) (= (nibble c1) (nibble c2)))",
    sources=[ROOT_RE, SUITE_GATE],
)

FP_DECLS = """(declare-const a (_ BitVec 64))
(declare-const b (_ BitVec 64))
; JSON.parse / Number: nearest IEEE-754 binary64, ties to even
(define-fun toDouble ((x (_ BitVec 64))) (_ FloatingPoint 11 53) ((_ to_fp_unsigned 11 53) RNE x))
(define-fun twoPow53 () (_ BitVec 64) #x0020000000000000)"""

theorem(
    name="safe_integer_gas_comparison_is_exact",
    claim="""For gas totals below 2^53 (Number.isSafeInteger), two different integers always parse to
    two different doubles, so the cross-client `!==` on gasUsed detects every gas difference.""",
    logic="QF_BVFP",
    decls=FP_DECLS,
    hyps=["(bvult a twoPow53)", "(bvult b twoPow53)", "(not (= a b))"],
    goal="(not (fp.eq (toDouble a) (toDouble b)))",
    sources=[SAFE_INT, CLIENT_GATE, SUITE_GATE],
)

theorem(
    name="pre_audit_unsafe_gas_comparison_is_lossy",
    claim="""Counterexample kept as a regression witness: without the safe-integer bound two different
    gas totals parse to the same double (2^53 and 2^53 + 1), so the pre-audit gate could not see a
    +1 gas tamper on such values (tests/regressions.test.ts).""",
    logic="QF_BVFP",
    decls=FP_DECLS,
    hyps=["(not (= a b))"],
    goal="(not (fp.eq (toDouble a) (toDouble b)))",
    sources=[SAFE_INT],
    expect="sat",
)

# ---- multi-config gate (src/schema.ts::validateClientResult) --------------

theorem(
    name="multi_config_gate_implies_floor",
    claim="""A client whose every config has role default or tuned, with at least one of each and at
    least minConfigs configs, ran at least max(2, minConfigs) configurations. In particular the gate
    can never accept a single-configuration result, whatever minConfigs is.""",
    logic="QF_LIA",
    decls="""(declare-const defaults Int)
(declare-const tuned Int)
(declare-const minConfigs Int)
(define-fun configs () Int (+ defaults tuned))""",
    hyps=["(>= defaults 0)", "(>= tuned 0)", "(>= configs minConfigs)", "(>= defaults 1)", "(>= tuned 1)"],
    goal="(and (>= configs 2) (>= configs minConfigs))",
    sources=[CLIENT_GATE],
)

# ---- aggregation (src/aggregate.ts) ---------------------------------------

theorem(
    name="geth_speedup_ratio_is_order_preserving",
    claim="""vsGethSpeedup = mgas / gethMgas is exactly 1 for the geth baseline row, greater than 1
    exactly for rows faster than geth, and preserves the throughput order of any two rows.""",
    logic="QF_NRA",
    decls="""(declare-const geth Real)
(declare-const a Real)
(declare-const b Real)
(declare-const ra Real)
(declare-const rb Real)
(declare-const rg Real)""",
    hyps=["(> geth 0.0)", "(> a 0.0)", "(> b 0.0)", "(= (* ra geth) a)", "(= (* rb geth) b)", "(= (* rg geth) geth)"],
    goal="(and (= rg 1.0) (= (> a geth) (> ra 1.0)) (= (<= a b) (<= ra rb)) (> ra 0.0))",
    sources=[AGG],
)

RANK = """(declare-const ma Real)
(declare-const mb Real)
(declare-const mc Real)
(declare-const ca Int)
(declare-const cb Int)
(declare-const cc Int)
(declare-const ka Int)
(declare-const kb Int)
(declare-const kc Int)
; row x is listed before row y: throughput descending, then clientId, then configId
(define-fun before ((mx Real) (cx Int) (kx Int) (my Real) (cy Int) (ky Int)) Bool
  (or (> mx my) (and (= mx my) (or (< cx cy) (and (= cx cy) (< kx ky))))))"""

theorem(
    name="rank_comparator_strict_total_order",
    claim="""The ranking order (MGas/s descending, then clientId, then configId, ids abstracted to their
    code-unit rank) is irreflexive, asymmetric, transitive, and total on rows with distinct
    (clientId, configId). A suite therefore has exactly one valid ranking, independent of file order.""",
    logic="QF_LIRA",
    decls=RANK,
    hyps=[],
    goal="""(and (not (before ma ca ka ma ca ka))
     (=> (before ma ca ka mb cb kb) (not (before mb cb kb ma ca ka)))
     (=> (and (before ma ca ka mb cb kb) (before mb cb kb mc cc kc)) (before ma ca ka mc cc kc))
     (=> (or (not (= ca cb)) (not (= ka kb))) (or (before ma ca ka mb cb kb) (before mb cb kb ma ca ka))))""",
    sources=[AGG, CODE_UNITS],
)

theorem(
    name="sort_callback_sign_matches_rank_order",
    claim="""The Array.prototype.sort callback `b.mgas - a.mgas || cmp(clientId) || cmp(configId)` is
    negative exactly when row a ranks before row b and zero exactly when all three keys are equal,
    given compareCodeUnits returns the sign of the id comparison.""",
    logic="QF_LIRA",
    decls=RANK
    + """
(define-fun sign ((x Int) (y Int)) Real (ite (< x y) (- 1.0) (ite (> x y) 1.0 0.0)))
; JavaScript `x || y || z` on numbers: the first non-zero operand, else the last
(define-fun callback () Real
  (ite (not (= (- mb ma) 0.0)) (- mb ma) (ite (not (= (sign ca cb) 0.0)) (sign ca cb) (sign ka kb))))""",
    hyps=[],
    goal="""(and (= (< callback 0.0) (before ma ca ka mb cb kb))
     (= (= callback 0.0) (and (= ma mb) (= ca cb) (= ka kb))))""",
    sources=[AGG, CODE_UNITS],
)

theorem(
    name="changelog_delta_sign_is_exact",
    claim="""For positive previous and current throughput the changelog percentage
    (after - before)/before*100 is zero exactly when nothing changed, positive exactly on an
    improvement, and always greater than -100.""",
    logic="QF_NRA",
    decls="""(declare-const before Real)
(declare-const after Real)
(declare-const ratio Real)
(define-fun deltaPct () Real (* ratio 100.0))""",
    hyps=["(> before 0.0)", "(> after 0.0)", "(= (* ratio before) (- after before))"],
    goal="(and (= (= deltaPct 0.0) (= after before)) (= (> deltaPct 0.0) (> after before)) (> deltaPct (- 100.0)))",
    sources=[CHANGELOG],
)


def register_manifest_theorems(targets: List[dict]) -> None:
    """Theorems generated from the audited registry itself."""
    n = len(targets)
    table = "0"
    for idx in range(n - 1, -1, -1):
        table = f"(ite (= idx {idx}) {targets[idx]['minConfigs']} {table})"
    rows = "\n".join(f";   {i}: {t['id']} (minConfigs {t['minConfigs']})" for i, t in enumerate(targets))
    decls = f"""(declare-const idx Int)
; CLIENT_TARGETS, in registry order:
{rows}
(define-fun minConfigs () Int {table})"""
    in_range = ["(<= 0 idx)", f"(< idx {n})"]
    manifest_sources = [TARGETS, PROMPT, REGISTRY, LEAN_SLUG, LEAN_MIN]
    theorem(
        name="manifest_min_config_floor",
        claim=f"""Every one of the {n} registered clients requires at least 2 configurations, so
        renderClientChampionPrompt never throws its minConfigs < 2 RangeError for a registry entry.""",
        logic="QF_LIA",
        decls=decls,
        hyps=in_range,
        goal="(>= minConfigs 2)",
        sources=manifest_sources,
    )
    guillotine = [i for i, t in enumerate(targets) if t["id"] == "reth-guillotine"]
    guard = f"(= idx {guillotine[0]})" if guillotine else "false"
    theorem(
        name="manifest_guillotine_three_config_floor",
        claim="""reth-guillotine requires at least 3 configurations, and it is the only registered
        client with a floor above 2.""",
        logic="QF_LIA",
        decls=decls,
        hyps=in_range,
        goal=f"(and (=> {guard} (>= minConfigs 3)) (=> (> minConfigs 2) {guard}))",
        sources=manifest_sources,
    )
    geth = [i for i, t in enumerate(targets) if t["id"] == "geth"]
    theorem(
        name="manifest_geth_baseline_registered_once",
        claim="""The canonical geth reference baseline occupies exactly one registry slot.""",
        logic="QF_LIA",
        decls=f"""(declare-const idx Int)
(define-fun isGeth () Bool {"(or " + " ".join(f"(= idx {i})" for i in geth) + ")" if geth else "false"})""",
        hyps=in_range + ["isGeth"],
        goal=f"(= idx {geth[0] if geth else -1})" if len(geth) == 1 else "false",
        sources=manifest_sources,
    )


# ---------------------------------------------------------------------------
# Emission
# ---------------------------------------------------------------------------


def wrap_comment(prefix: str, text: str, width: int = 96) -> str:
    words, lines, cur = text.split(), [], prefix
    for word in words:
        if len(cur) + 1 + len(word) > width and cur.strip("; ") != prefix.strip("; "):
            lines.append(cur)
            cur = ";   " + word
        else:
            cur = f"{cur} {word}" if cur.strip() != ";" else f"{cur} {word}"
    lines.append(cur)
    return "\n".join(lines)


def render(thm: Theorem, vacuity: bool = False) -> str:
    out = [f"; Theorem: {thm.name}{' (vacuity check: hypotheses only)' if vacuity else ''}"]
    out.append(wrap_comment("; Claim:", thm.claim))
    for src in thm.sources:
        out.append(f"; Source: {src.key}")
    if vacuity:
        out.append("; Expected: sat (the hypotheses are jointly satisfiable)")
    elif thm.expect == "sat":
        out.append("; Expected: sat (documented pre-audit counterexample)")
    else:
        out.append("; Expected: unsat (no counterexample exists)")
    out.append(f"(set-logic {thm.logic})")
    out.append(thm.decls)
    for hyp in thm.hyps:
        out.append(f"(assert {hyp})")
    if not vacuity:
        out.append(f"(assert (not {thm.goal}))")
    out.append("(check-sat)")
    return "\n".join(out) + "\n"


def expected_files() -> Dict[Path, Tuple[str, str]]:
    """Relative proof path -> (content, expected solver answer)."""
    files: Dict[Path, Tuple[str, str]] = {}
    for thm in THEOREMS:
        if thm.expect == "sat":
            files[Path("counterexamples") / f"{thm.name}.smt2"] = (render(thm), "sat")
            continue
        files[Path(f"{thm.name}.smt2")] = (render(thm), "unsat")
        if thm.hyps:
            files[Path("vacuity") / f"{thm.name}.smt2"] = (render(thm, vacuity=True), "sat")
    return files


def proof_drift(files: Dict[Path, Tuple[str, str]], proofs: Path = PROOFS) -> List[str]:
    errs = []
    for rel, (content, _) in files.items():
        path = proofs / rel
        if not path.exists():
            errs.append(f"verify/smt/proofs/{rel}: missing; run --emit and commit")
        elif path.read_text() != content:
            errs.append(f"verify/smt/proofs/{rel}: differs from the generated proof; run --emit and commit")
    if proofs.exists():
        known = {proofs / rel for rel in files}
        for path in sorted(proofs.rglob("*.smt2")):
            if path not in known:
                errs.append(f"{path.relative_to(REPO) if path.is_relative_to(REPO) else path}: orphan proof file with no theorem")
    return errs


def emit(files: Dict[Path, Tuple[str, str]]) -> None:
    if PROOFS.exists():
        shutil.rmtree(PROOFS)
    for rel, (content, _) in files.items():
        path = PROOFS / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)


# ---------------------------------------------------------------------------
# Solving
# ---------------------------------------------------------------------------


def solve(content: str, timeout: int) -> str:
    """Run Z3 on SMT-LIB2 text; return its first output line (sat/unsat/unknown/error)."""
    with tempfile.NamedTemporaryFile("w", suffix=".smt2", delete=False) as fh:
        fh.write(content)
        tmp = fh.name
    try:
        proc = subprocess.run(["z3", f"-T:{timeout}", tmp], capture_output=True, text=True, timeout=timeout + 30)
    except subprocess.TimeoutExpired:
        return "timeout"
    finally:
        os.unlink(tmp)
    lines = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    return lines[0] if lines else f"error: {proc.stderr.strip() or 'no output'}"


def verdict(answer: str, expected: str) -> bool:
    """Fail closed: only the exact expected answer passes. `unknown`, `timeout`, a solver
    error, or the opposite answer are all failures."""
    return answer == expected


def run_solver(files: Dict[Path, Tuple[str, str]], timeout: int, jobs: int) -> List[str]:
    failures: List[str] = []
    items = sorted(files.items())
    started = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        answers = list(pool.map(lambda item: solve(item[1][0], timeout), items))
    for (rel, (_, expected)), answer in zip(items, answers):
        ok = verdict(answer, expected)
        print(f"  [{'ok' if ok else 'FAIL'}] {str(rel):68s} {answer} (expected {expected})")
        if not ok:
            failures.append(f"verify/smt/proofs/{rel}: solver answered {answer!r}, expected {expected!r}")
    print(f"  solved {len(items)} queries in {time.time() - started:.1f}s")
    return failures


# ---------------------------------------------------------------------------
# Self-test: the suite must fail closed
# ---------------------------------------------------------------------------


def self_test(timeout: int) -> List[str]:
    errs: List[str] = []
    pins = current_pins(THEOREMS)

    if diff_pins(pins, dict(pins)):
        errs.append("self-test: identical pins reported drift")
    if not diff_pins(pins, None):
        errs.append("self-test: a missing pin file was accepted")
    key = sorted(pins)[0]
    mutated = dict(pins)
    mutated[key] = "0" * 16
    if not any(key in e for e in diff_pins(pins, mutated)):
        errs.append("self-test: a mutated pin was accepted")
    missing = dict(pins)
    del missing[key]
    if not any("no pin" in e for e in diff_pins(pins, missing)):
        errs.append("self-test: a missing pin entry was accepted")
    stale = dict(pins)
    stale["src/gone.ts::removed"] = "0" * 16
    if not any("stale pin" in e for e in diff_pins(pins, stale)):
        errs.append("self-test: a stale pin entry was accepted")

    # Mutating one character of every pinned source must change its hash.
    for src_key in sorted(pins):
        path, symbol = src_key.split("::")
        ref = SourceRef(path, symbol)
        text = (REPO / path).read_text()
        _, body = extract_symbol(text, ref)
        probe = body.replace("2", "3", 1) if "2" in body else body + " "
        if probe == body or hash_text(probe) == pins[src_key]:
            # Trailing whitespace is normalized away on purpose; use a visible edit instead.
            probe = body + "\n// drift"
        if hash_text(probe) == pins[src_key]:
            errs.append(f"self-test: editing {src_key} did not change its pin hash")

    # Source drift on a copy of the repository must be reported by the real pin check.
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp)
        for src_key in pins:
            rel = src_key.split("::")[0]
            (repo / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(REPO / rel, repo / rel)
        stats = repo / STATS
        stats.write_text(stats.read_text().replace("totalGasUsed / (totalElapsedMs * 1000)", "totalGasUsed / (totalElapsedMs * 100)"))
        drift = diff_pins(current_pins(THEOREMS, repo), pins)
        if not any(MGAS.key in e for e in drift):
            errs.append("self-test: a changed production formula was not reported as pin drift")
        if len(drift) != 1:
            errs.append(f"self-test: one edited function produced {len(drift)} drift reports")
        flow = repo / FLOW
        flow.write_text(flow.read_text().replace('id: "reth-guillotine", name: "Reth + Guillotine", repo: "https://github.com/evmts/guillotine", minConfigs: 3', 'id: "reth-guillotine", name: "Reth + Guillotine", repo: "https://github.com/evmts/guillotine", minConfigs: 2'))
        _, audit = read_manifest(repo)
        if not audit:
            errs.append("self-test: weakening reth-guillotine minConfigs was not reported by the manifest audit")

    # Proof-file drift must be reported.
    files = expected_files()
    with tempfile.TemporaryDirectory() as tmp:
        proofs = Path(tmp)
        for rel, (content, _) in files.items():
            (proofs / rel).parent.mkdir(parents=True, exist_ok=True)
            (proofs / rel).write_text(content)
        if proof_drift(files, proofs):
            errs.append("self-test: freshly generated proofs reported drift")
        first = sorted(files)[0]
        (proofs / first).write_text(files[first][0].replace("(assert (not ", "(assert ((", 1) + "; edited\n")
        if not proof_drift(files, proofs):
            errs.append("self-test: an edited proof file was accepted")
        (proofs / first).write_text(files[first][0])
        (proofs / "orphan.smt2").write_text("(check-sat)\n")
        if not proof_drift(files, proofs):
            errs.append("self-test: an orphan proof file was accepted")

    # The solver must discriminate: a false claim is `sat`, and anything but the
    # exact expected answer is a failure.
    false_claim = "(set-logic QF_LRA)\n(declare-const x Real)\n(assert (> x 0.0))\n(assert (not (> x 1.0)))\n(check-sat)\n"
    answer = solve(false_claim, timeout)
    if answer != "sat":
        errs.append(f"self-test: solver answered {answer!r} for a false claim (expected sat)")
    if verdict(answer, "unsat"):
        errs.append("self-test: a false claim was accepted as proved")
    for bad in ("unknown", "timeout", "error: no output", ""):
        if verdict(bad, "unsat") or verdict(bad, "sat"):
            errs.append(f"self-test: solver answer {bad!r} was accepted")
    weakened = next(t for t in THEOREMS if t.name == "safe_integer_gas_comparison_is_exact")
    broken = dataclasses.replace(weakened, hyps=tuple(h for h in weakened.hyps if "twoPow53" not in h))
    if solve(render(broken), timeout) != "sat":
        errs.append("self-test: dropping the 2^53 hypothesis did not produce a counterexample")
    return errs


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", "--check-pins", dest="check", action="store_true",
                    help="verify pins, proof-file drift, and the manifest audit without invoking a solver or writing files")
    ap.add_argument("--emit", action="store_true", help="rewrite verify/smt/proofs/ from the theorem definitions")
    ap.add_argument("--update-pins", action="store_true", help="re-pin modelled sources after model review by an agent or maintainer")
    ap.add_argument("--self-test", action="store_true", help="prove that pin, proof, manifest, and solver checks fail closed")
    ap.add_argument("--list", action="store_true", help="list theorems and exit")
    ap.add_argument("--only", default="", help="regex; solve only matching proof files")
    ap.add_argument("--timeout", type=int, default=120, help="per-query solver timeout in seconds")
    ap.add_argument("--jobs", type=int, default=0, help="parallel solver processes (default: CPU count)")
    args = ap.parse_args()

    targets, manifest_errs = read_manifest()
    register_manifest_theorems(targets)
    files = expected_files()
    proved = [t for t in THEOREMS if t.expect == "unsat"]
    counterexamples = [t for t in THEOREMS if t.expect == "sat"]
    vacuity = sum(1 for rel in files if rel.parts[0] == "vacuity")

    if args.list:
        for thm in THEOREMS:
            print(f"{thm.name:52s} {thm.logic:8s} {thm.expect:6s} {', '.join(s.key for s in thm.sources)}")
        return 0

    if args.update_pins:
        PINS_FILE.write_text(json.dumps(current_pins(THEOREMS), indent=2, sort_keys=True) + "\n")
        print(f"pinned {len(current_pins(THEOREMS))} sources into {PINS_FILE.relative_to(REPO)}")
    if args.emit:
        emit(files)
        print(f"wrote {len(files)} SMT-LIB2 files into {PROOFS.relative_to(REPO)}/")
    if args.update_pins or args.emit:
        return 0

    if not shutil.which("z3") and not args.check:
        print("FAILED: z3 not found on PATH", file=sys.stderr)
        return 1

    if args.self_test:
        errs = self_test(args.timeout)
        for err in errs:
            print(f"  - {err}", file=sys.stderr)
        if errs:
            print(f"smt self-test FAILED ({len(errs)} issue(s))", file=sys.stderr)
            return 1
        print("smt self-test OK: mutated, missing, and stale pins, edited sources, edited and orphan proof files, "
              "a weakened manifest, a false claim, and unknown/timeout solver answers are all rejected")
        return 0

    pins = current_pins(THEOREMS)
    errors = [f"pin: {e}" for e in diff_pins(pins, load_pins())]
    errors += [f"manifest: {e}" for e in manifest_errs]
    errors += [f"proof: {e}" for e in proof_drift(files)]
    print(f"model pins: {len(pins)} sources hashed, {sum(1 for e in errors if e.startswith('pin:'))} drift")
    print(f"manifest audit: {len(targets)} clients across {FLOW}, {VERSIONS}, {LEAN_MANIFEST}; "
          f"{len(manifest_errs)} mismatch(es)")
    print(f"proof files: {len(files)} generated ({len(proved)} theorems, {vacuity} vacuity checks, "
          f"{len(counterexamples)} regression counterexamples)")

    if not args.check and not errors:
        selected = {rel: v for rel, v in files.items() if not args.only or re.search(args.only, str(rel))}
        errors += run_solver(selected, args.timeout, args.jobs or (os.cpu_count() or 2))

    if errors:
        print(f"smt suite FAILED ({len(errors)} issue(s)):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    mode = "check (no solver)" if args.check else "solved with z3"
    print(f"smt suite OK [{mode}]: {len(proved)} theorems, {vacuity} vacuity checks, "
          f"{len(counterexamples)} regression counterexamples, {len(pins)} source pins, 0 drift")
    return 0


if __name__ == "__main__":
    sys.exit(main())
