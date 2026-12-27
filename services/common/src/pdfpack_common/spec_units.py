"""
Deterministic Engineering Spec, Unit Conversion & Range Search Engine.
Canonicalizes industrial engineering measurements (pressure, temperature, length,
nominal pipe size DN <-> inches, flow, voltage, current, mass, percent) for O(log N)
SQL B-tree range lookups with zero external dependencies.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

from pdfpack_common.models import PageTextRegion, SpecDimension

# Canonical nominal pipe diameter table: DN (mm) <-> inch label
NOMINAL_PIPE_IN_TO_DN: Dict[str, float] = {
    "1/8": 6.0,
    "1/4": 8.0,
    "3/8": 10.0,
    "1/2": 15.0,
    "3/4": 20.0,
    "1": 25.0,
    "1-1/4": 32.0,
    "1 1/4": 32.0,
    "1.25": 32.0,
    "1-1/2": 40.0,
    "1 1/2": 40.0,
    "1.5": 40.0,
    "2": 50.0,
    "2-1/2": 65.0,
    "2 1/2": 65.0,
    "2.5": 65.0,
    "3": 80.0,
    "4": 100.0,
    "5": 125.0,
    "6": 150.0,
    "8": 200.0,
    "10": 250.0,
    "12": 300.0,
    "14": 350.0,
    "16": 400.0,
    "18": 450.0,
    "20": 500.0,
    "24": 600.0,
    "30": 750.0,
    "36": 900.0,
}

VALID_DN_VALUES = set(NOMINAL_PIPE_IN_TO_DN.values())
DN_TO_PRIMARY_INCH: Dict[int, str] = {
    6: '1/8"',
    8: '1/4"',
    10: '3/8"',
    15: '1/2"',
    20: '3/4"',
    25: '1"',
    32: '1-1/4"',
    40: '1-1/2"',
    50: '2"',
    65: '2-1/2"',
    80: '3"',
    100: '4"',
    125: '5"',
    150: '6"',
    200: '8"',
    250: '10"',
    300: '12"',
    350: '14"',
    400: '16"',
    450: '18"',
    500: '20"',
    600: '24"',
    750: '30"',
    900: '36"',
}

# Multiplicative factors -> canonical unit per dimension
# PRESSURE -> Pa, LENGTH -> mm, FLOW -> L/s, VOLTAGE -> V, CURRENT -> A, MASS -> kg, PERCENT -> %
_UNIT_MAP: Dict[str, Tuple[SpecDimension, float, str]] = {
    # Pressure -> Pa
    "PA": (SpecDimension.PRESSURE, 1.0, "Pa"),
    "KPA": (SpecDimension.PRESSURE, 1_000.0, "kPa"),
    "MPA": (SpecDimension.PRESSURE, 1_000_000.0, "MPa"),
    "MBAR": (SpecDimension.PRESSURE, 100.0, "mbar"),
    "BAR": (SpecDimension.PRESSURE, 100_000.0, "bar"),
    "BARG": (SpecDimension.PRESSURE, 100_000.0, "barg"),
    "BARA": (SpecDimension.PRESSURE, 100_000.0, "bara"),
    "PSI": (SpecDimension.PRESSURE, 6_894.757, "psi"),
    "PSIG": (SpecDimension.PRESSURE, 6_894.757, "psig"),
    "PSIA": (SpecDimension.PRESSURE, 6_894.757, "psia"),
    # Length -> mm
    "MM": (SpecDimension.LENGTH, 1.0, "mm"),
    "CM": (SpecDimension.LENGTH, 10.0, "cm"),
    "M": (SpecDimension.LENGTH, 1_000.0, "m"),
    "IN": (SpecDimension.LENGTH, 25.4, "in"),
    "INCH": (SpecDimension.LENGTH, 25.4, "in"),
    "INCHES": (SpecDimension.LENGTH, 25.4, "in"),
    '"': (SpecDimension.LENGTH, 25.4, '"'),
    "FT": (SpecDimension.LENGTH, 304.8, "ft"),
    "'": (SpecDimension.LENGTH, 304.8, "'"),
    # Flow -> L/s
    "L/S": (SpecDimension.FLOW, 1.0, "L/s"),
    "LPS": (SpecDimension.FLOW, 1.0, "L/s"),
    "L/MIN": (SpecDimension.FLOW, 1.0 / 60.0, "L/min"),
    "LPM": (SpecDimension.FLOW, 1.0 / 60.0, "L/min"),
    "M3/H": (SpecDimension.FLOW, 1_000.0 / 3_600.0, "m3/h"),
    "M3/HR": (SpecDimension.FLOW, 1_000.0 / 3_600.0, "m3/h"),
    "GPM": (SpecDimension.FLOW, 0.0630902, "gpm"),
    # Voltage -> V
    "MV": (SpecDimension.VOLTAGE, 0.001, "mV"),
    "V": (SpecDimension.VOLTAGE, 1.0, "V"),
    "VAC": (SpecDimension.VOLTAGE, 1.0, "VAC"),
    "VDC": (SpecDimension.VOLTAGE, 1.0, "VDC"),
    "KV": (SpecDimension.VOLTAGE, 1_000.0, "kV"),
    # Current -> A
    "MA": (SpecDimension.CURRENT, 0.001, "mA"),
    "A": (SpecDimension.CURRENT, 1.0, "A"),
    "AMP": (SpecDimension.CURRENT, 1.0, "A"),
    "AMPS": (SpecDimension.CURRENT, 1.0, "A"),
    # Mass -> kg
    "G": (SpecDimension.MASS, 0.001, "g"),
    "KG": (SpecDimension.MASS, 1.0, "kg"),
    "T": (SpecDimension.MASS, 1_000.0, "t"),
    "LB": (SpecDimension.MASS, 0.453592, "lb"),
    "LBS": (SpecDimension.MASS, 0.453592, "lbs"),
    # Percent
    "%": (SpecDimension.PERCENT, 1.0, "%"),
}

_TEMP_UNITS = {"C", "°C", "DEGC", "F", "°F", "DEGF", "K"}

# Known units ordered longest-first for greedy matching
_UNIT_ALT = "|".join(
    re.escape(u)
    for u in sorted(list(_UNIT_MAP.keys()) + list(_TEMP_UNITS), key=len, reverse=True)
)

_NUM_FRAC = r"(?:\d+\s*-\s*\d+/\d+|\d+/\d+|\d+(?:\.\d+)?)"
_SIGNED_NUM_FRAC = rf"[+\-]?{_NUM_FRAC}"

_DN_RE = re.compile(r"^DN[\s\-_]?(\d{1,4})$", re.IGNORECASE)
_SINGLE_UNIT_RE = re.compile(rf"^({_SIGNED_NUM_FRAC})\s*({_UNIT_ALT})$", re.IGNORECASE)
_STANDALONE_UNIT_RE = re.compile(rf"^({_UNIT_ALT})$", re.IGNORECASE)
_STANDALONE_NUM_RE = re.compile(rf"^({_SIGNED_NUM_FRAC})$")

_RANGE_DOTS_RE = re.compile(
    rf"^({_SIGNED_NUM_FRAC})\s*\.\.\s*({_SIGNED_NUM_FRAC})(?:\s*({_UNIT_ALT}))?$",
    re.IGNORECASE,
)
_RANGE_DN_RE = re.compile(r"^DN[\s\-_]?(\d{1,4})\s*\.\.\s*DN[\s\-_]?(\d{1,4})$", re.IGNORECASE)
_RANGE_HYPHEN_UNIT_RE = re.compile(
    rf"^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*({_UNIT_ALT})$",
    re.IGNORECASE,
)
_COMPARATOR_RE = re.compile(
    rf"^(>=|<=|>|<|=)\s*(?:(DN[\s\-_]?\d{{1,4}})|({_SIGNED_NUM_FRAC})(?:\s*({_UNIT_ALT}))?)$",
    re.IGNORECASE,
)
_TOLERANCE_RE = re.compile(
    rf"^({_SIGNED_NUM_FRAC})\s*({_UNIT_ALT})?\s*(?:±|\+/-)\s*(\d+(?:\.\d+)?)\s*(%|{_UNIT_ALT})?$",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class SpecRecord:
    dimension: SpecDimension
    canonical_value: float
    raw_unit: str
    raw_text: str
    page_number: int
    region_id: str
    source_type: str


@dataclass(frozen=True)
class SpecQuery:
    dimension: SpecDimension
    min_value: Optional[float]
    max_value: Optional[float]
    inclusive_min: bool = True
    inclusive_max: bool = True
    display_label: str = ""
    raw_unit: str = ""
    is_explicit_syntax: bool = False  # True for .., >=, <=, >, <, =, ±, +/-, range+unit


def _parse_number_or_fraction(raw: str) -> Optional[float]:
    s = raw.strip()
    if not s:
        return None
    sign = 1.0
    if s[0] in "+-":
        if s[0] == "-":
            sign = -1.0
        s = s[1:].strip()
    try:
        if "-" in s and "/" in s:
            whole, frac = s.split("-", 1)
            num, den = frac.split("/", 1)
            if float(den) == 0.0:
                return None
            return sign * (float(whole.strip()) + float(num.strip()) / float(den.strip()))
        if "/" in s:
            num, den = s.split("/", 1)
            if float(den) == 0.0:
                return None
            return sign * (float(num.strip()) / float(den.strip()))
        return sign * float(s)
    except ValueError:
        return None


def _to_canonical(value: float, unit_raw: str) -> Optional[Tuple[SpecDimension, float, str]]:
    u = unit_raw.strip().upper()
    if u in _TEMP_UNITS:
        if u in ("C", "°C", "DEGC"):
            return (SpecDimension.TEMPERATURE, round(value + 273.15, 4), "°C")
        if u in ("F", "°F", "DEGF"):
            return (SpecDimension.TEMPERATURE, round((value - 32.0) * 5.0 / 9.0 + 273.15, 4), "°F")
        return (SpecDimension.TEMPERATURE, round(value, 4), "K")
    entry = _UNIT_MAP.get(u)
    if entry is None:
        return None
    dim, factor, label = entry
    return (dim, round(value * factor, 4), label)


def _pipe_size_from_inch_raw(num_raw: str, unit_raw: str) -> Optional[float]:
    u = unit_raw.strip().upper()
    if u not in ('"', "IN", "INCH", "INCHES"):
        return None
    key = re.sub(r"\s+", "", num_raw.strip()).lstrip("+")
    dn = NOMINAL_PIPE_IN_TO_DN.get(key)
    if dn is not None:
        return dn
    val = _parse_number_or_fraction(num_raw)
    if val is None or val <= 0:
        return None
    key_num = str(int(val)) if val.is_integer() else str(round(val, 2))
    return NOMINAL_PIPE_IN_TO_DN.get(key_num)


def _parse_single_value_unit(text: str) -> Optional[List[Tuple[SpecDimension, float, str]]]:
    s = text.strip().strip(",;:()[]{}")
    if not s:
        return None

    m_dn = _DN_RE.match(s)
    if m_dn:
        dn_val = float(int(m_dn.group(1)))
        if 4.0 <= dn_val <= 3000.0:
            return [(SpecDimension.NOMINAL_PIPE, dn_val, "DN")]
        return None

    m = _SINGLE_UNIT_RE.match(s)
    if not m:
        return None
    num_raw, unit_raw = m.group(1), m.group(2)
    val = _parse_number_or_fraction(num_raw)
    if val is None:
        return None
    canon = _to_canonical(val, unit_raw)
    if canon is None:
        return None
    results = [canon]
    # Index inch pipe callouts under NOMINAL_PIPE as well so DN50 <-> 2" matches seamlessly
    dn_equiv = _pipe_size_from_inch_raw(num_raw, unit_raw)
    if dn_equiv is not None:
        results.append((SpecDimension.NOMINAL_PIPE, dn_equiv, "DN"))
    return results


def parse_spec_query(query: str, allow_implicit_pipe_or_value: bool = False) -> Optional[SpecQuery]:
    """
    Parses engineering spec/range/comparator/tolerance queries.
    When allow_implicit_pipe_or_value=False (AUTO mode), only explicit syntax
    (.., >=, <=, >, <, =, ±, +/-, or hyphen range with explicit unit) triggers SPEC_RANGE
    so tags like PT-001 or DN-50 keep their existing AUTO classification.
    """
    s = (query or "").strip()
    if not s:
        return None

    # 1. DN range: DN50..DN150
    m_dn_range = _RANGE_DN_RE.match(s)
    if m_dn_range:
        lo, hi = sorted((float(int(m_dn_range.group(1))), float(int(m_dn_range.group(2)))))
        return SpecQuery(
            dimension=SpecDimension.NOMINAL_PIPE,
            min_value=lo,
            max_value=hi,
            display_label=f"DN{int(lo)}..DN{int(hi)}",
            raw_unit="DN",
            is_explicit_syntax=True,
        )

    # 2. Explicit dot-dot range: 100..500 or 100..500 PSI
    m_range = _RANGE_DOTS_RE.match(s)
    if m_range:
        v1 = _parse_number_or_fraction(m_range.group(1))
        v2 = _parse_number_or_fraction(m_range.group(2))
        unit_raw = m_range.group(3)
        if v1 is None or v2 is None:
            return None
        if unit_raw:
            c1 = _to_canonical(v1, unit_raw)
            c2 = _to_canonical(v2, unit_raw)
            if not c1 or not c2:
                return None
            lo, hi = sorted((c1[1], c2[1]))
            return SpecQuery(
                dimension=c1[0],
                min_value=lo,
                max_value=hi,
                display_label=f"{m_range.group(1)}..{m_range.group(2)} {c1[2]}",
                raw_unit=c1[2],
                is_explicit_syntax=True,
            )
        lo, hi = sorted((v1, v2))
        return SpecQuery(
            dimension=SpecDimension.UNITLESS,
            min_value=lo,
            max_value=hi,
            display_label=f"{m_range.group(1)}..{m_range.group(2)}",
            is_explicit_syntax=True,
        )

    # 3. Hyphen range ONLY with explicit known unit: 100-500 PSI
    m_hr = _RANGE_HYPHEN_UNIT_RE.match(s)
    if m_hr:
        v1 = _parse_number_or_fraction(m_hr.group(1))
        v2 = _parse_number_or_fraction(m_hr.group(2))
        unit_raw = m_hr.group(3)
        if v1 is not None and v2 is not None:
            c1 = _to_canonical(v1, unit_raw)
            c2 = _to_canonical(v2, unit_raw)
            if c1 and c2:
                lo, hi = sorted((c1[1], c2[1]))
                return SpecQuery(
                    dimension=c1[0],
                    min_value=lo,
                    max_value=hi,
                    display_label=f"{m_hr.group(1)}-{m_hr.group(2)} {c1[2]}",
                    raw_unit=c1[2],
                    is_explicit_syntax=True,
                )

    # 4. Tolerance: 150 PSI ±5%, 150 +/- 5 PSI, 100±2 mm
    m_tol = _TOLERANCE_RE.match(s)
    if m_tol:
        nom_raw, unit_a, tol_raw, unit_b = m_tol.group(1), m_tol.group(2), m_tol.group(3), m_tol.group(4)
        nom_val = _parse_number_or_fraction(nom_raw)
        tol_val = _parse_number_or_fraction(tol_raw)
        if nom_val is None or tol_val is None or tol_val < 0:
            return None
        base_unit = unit_a or (unit_b if unit_b and unit_b != "%" else None)
        is_pct_tol = (unit_b == "%")
        if is_pct_tol:
            delta = abs(nom_val) * (tol_val / 100.0)
        else:
            delta = tol_val
        lo_raw, hi_raw = nom_val - delta, nom_val + delta
        if base_unit:
            c_lo = _to_canonical(lo_raw, base_unit)
            c_hi = _to_canonical(hi_raw, base_unit)
            if c_lo and c_hi:
                lo, hi = sorted((c_lo[1], c_hi[1]))
                return SpecQuery(
                    dimension=c_lo[0],
                    min_value=lo,
                    max_value=hi,
                    display_label=f"{nom_raw} {c_lo[2]} ±{tol_raw}{'%' if is_pct_tol else ''}",
                    raw_unit=c_lo[2],
                    is_explicit_syntax=True,
                )
        return SpecQuery(
            dimension=SpecDimension.UNITLESS,
            min_value=lo_raw,
            max_value=hi_raw,
            display_label=f"{nom_raw} ±{tol_raw}{'%' if is_pct_tol else ''}",
            is_explicit_syntax=True,
        )

    # 5. Comparator: >=150 PSI, >2 bar, <=50 C, <300 mm, =DN50
    m_cmp = _COMPARATOR_RE.match(s)
    if m_cmp:
        op, dn_raw, num_raw, unit_raw = m_cmp.group(1), m_cmp.group(2), m_cmp.group(3), m_cmp.group(4)
        if dn_raw:
            parsed_dn = _parse_single_value_unit(dn_raw)
            if not parsed_dn:
                return None
            dim, cval, label = parsed_dn[0]
        else:
            val = _parse_number_or_fraction(num_raw)
            if val is None:
                return None
            if unit_raw:
                canon = _to_canonical(val, unit_raw)
                if not canon:
                    return None
                dim, cval, label = canon
                # Promote inch pipe equality/comparison to NOMINAL_PIPE if it matches DN table
                dn_eq = _pipe_size_from_inch_raw(num_raw, unit_raw)
                if dn_eq is not None and op == "=":
                    dim, cval, label = SpecDimension.NOMINAL_PIPE, dn_eq, "DN"
            else:
                dim, cval, label = SpecDimension.UNITLESS, val, ""

        if op == ">=":
            return SpecQuery(dim, cval, None, inclusive_min=True, display_label=s, raw_unit=label, is_explicit_syntax=True)
        if op == ">":
            return SpecQuery(dim, cval, None, inclusive_min=False, display_label=s, raw_unit=label, is_explicit_syntax=True)
        if op == "<=":
            return SpecQuery(dim, None, cval, inclusive_max=True, display_label=s, raw_unit=label, is_explicit_syntax=True)
        if op == "<":
            return SpecQuery(dim, None, cval, inclusive_max=False, display_label=s, raw_unit=label, is_explicit_syntax=True)
        # Exact equality with tiny epsilon for float unit conversions (e.g. bar <-> psi)
        eps = max(1e-3, abs(cval) * 0.005)
        return SpecQuery(dim, cval - eps, cval + eps, display_label=s, raw_unit=label, is_explicit_syntax=True)

    # 6. Implicit single spec lookup (only when SPEC_RANGE mode is explicitly selected)
    if allow_implicit_pipe_or_value:
        parsed = _parse_single_value_unit(s)
        if parsed:
            # Prefer NOMINAL_PIPE if present so DN50 <-> 2" resolves cleanly
            preferred = next((p for p in parsed if p[0] == SpecDimension.NOMINAL_PIPE), parsed[0])
            dim, cval, label = preferred
            eps = 0.01 if dim == SpecDimension.NOMINAL_PIPE else max(1e-3, abs(cval) * 0.005)
            display = f"DN{int(cval)} ({DN_TO_PRIMARY_INCH.get(int(cval), '')})" if dim == SpecDimension.NOMINAL_PIPE and int(cval) in DN_TO_PRIMARY_INCH else s
            return SpecQuery(dim, cval - eps, cval + eps, display_label=display, raw_unit=label, is_explicit_syntax=False)
        # Bare number in explicit SPEC_RANGE mode
        m_num = _STANDALONE_NUM_RE.match(s)
        if m_num:
            val = _parse_number_or_fraction(m_num.group(1))
            if val is not None:
                return SpecQuery(SpecDimension.UNITLESS, val - 1e-4, val + 1e-4, display_label=s, is_explicit_syntax=False)

    return None


def extract_spec_records_from_page(
    regions: Sequence[PageTextRegion],
    page_map: Dict[str, int],
) -> List[SpecRecord]:
    """
    Extracts structured canonical specs from single regions and adjacent 2-token pairs
    (e.g. '150' + 'PSI', 'DN' + '50', '3/4' + 'IN') for B-tree range search.
    Skips composite BLOCK/TABLE_ROW regions to avoid duplicate/noisy entries.
    """
    records: List[SpecRecord] = []
    seen: set[Tuple[str, str, float]] = set()

    # Keep atomic regions grouped by page in reading order
    atomic_by_page: Dict[int, List[PageTextRegion]] = {}
    for r in regions:
        if r.region_kind in ("BLOCK", "TABLE_ROW", "ANNOTATION"):
            continue
        p_num = page_map.get(str(r.page_id), 1)
        atomic_by_page.setdefault(p_num, []).append(r)

    def _emit(dim: SpecDimension, cval: float, raw_unit: str, raw_text: str, p_num: int, reg: PageTextRegion) -> None:
        key = (reg.id.hex, dim.value, round(cval, 3))
        if key in seen:
            return
        seen.add(key)
        records.append(
            SpecRecord(
                dimension=dim,
                canonical_value=round(cval, 4),
                raw_unit=raw_unit,
                raw_text=raw_text[:64],
                page_number=p_num,
                region_id=str(reg.id),
                source_type="OCR" if str(reg.source_type).upper() == "OCR" else "NATIVE",
            )
        )

    for p_num, p_regs in atomic_by_page.items():
        ordered = sorted(p_regs, key=lambda reg: (reg.reading_order, -reg.bbox.y, reg.bbox.x))
        n = len(ordered)
        for i, r in enumerate(ordered):
            raw = (r.raw_text or "").strip()
            if not raw:
                continue

            # Single token with embedded unit or DN prefix (e.g. 3/4", 150PSI, DN50, DN-50, 24V, 100%)
            single = _parse_single_value_unit(raw)
            if single:
                for dim, cval, unit_label in single:
                    _emit(dim, cval, unit_label, raw, p_num, r)
                    if dim in (SpecDimension.LENGTH, SpecDimension.PRESSURE, SpecDimension.TEMPERATURE, SpecDimension.FLOW, SpecDimension.VOLTAGE, SpecDimension.CURRENT, SpecDimension.MASS):
                        num_m = re.match(rf"^({_SIGNED_NUM_FRAC})", raw.strip())
                        if num_m:
                            nv = _parse_number_or_fraction(num_m.group(1))
                            if nv is not None:
                                _emit(SpecDimension.UNITLESS, nv, "", raw, p_num, r)
                continue

            # Pure numeric token: index UNITLESS for numeric .. ranges, and check next region for unit
            m_num = _STANDALONE_NUM_RE.match(raw.strip(",;:()[]{}"))
            if m_num:
                nv = _parse_number_or_fraction(m_num.group(1))
                if nv is not None:
                    _emit(SpecDimension.UNITLESS, nv, "", raw, p_num, r)
                    if i + 1 < n:
                        r_next = ordered[i + 1]
                        nxt = (r_next.raw_text or "").strip().strip(",;:()[]{}")
                        if _STANDALONE_UNIT_RE.match(nxt):
                            max_h = max(r.bbox.height, r_next.bbox.height, 4.0)
                            if abs(r.bbox.y - r_next.bbox.y) <= max_h * 0.9 or (r_next.reading_order - r.reading_order) <= 1:
                                pair_parsed = _parse_single_value_unit(f"{m_num.group(1)} {nxt}")
                                if pair_parsed:
                                    for dim, cval, unit_label in pair_parsed:
                                        _emit(dim, cval, unit_label, f"{raw} {nxt}", p_num, r)
                continue

            # Split 'DN' + '50' pair
            if raw.upper() == "DN" and i + 1 < n:
                r_next = ordered[i + 1]
                nxt = (r_next.raw_text or "").strip().strip(",;:()[]{}")
                if nxt.isdigit():
                    pair_parsed = _parse_single_value_unit(f"DN{nxt}")
                    if pair_parsed:
                        for dim, cval, unit_label in pair_parsed:
                            _emit(dim, cval, unit_label, f"{raw} {nxt}", p_num, r)

    return records


def format_spec_badge(dim: SpecDimension, canonical_value: float, raw_unit: str, raw_text: str) -> Dict[str, object]:
    """Builds compact API metadata for matched_spec."""
    equiv: Optional[str] = None
    if dim == SpecDimension.NOMINAL_PIPE:
        dn_int = int(round(canonical_value))
        inch = DN_TO_PRIMARY_INCH.get(dn_int)
        if inch:
            equiv = f"DN{dn_int} = {inch}"
    return {
        "dimension": dim.value,
        "canonical_value": round(canonical_value, 4),
        "raw_unit": raw_unit,
        "raw_text": raw_text,
        **({"equivalence": equiv} if equiv else {}),
    }
