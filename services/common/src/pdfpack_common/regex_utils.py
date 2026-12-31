"""
AST-validated ReDoS protection and required-literal extraction for regex queries.
Uses Python stdlib re._parser to block nested variable quantifiers (including ((a+)|b)+
and (a{1,5})+) and extracts required literal runs (>= 3 chars) for FTS5 / pg_trgm pruning.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, List, Optional, Tuple

from pdfpack_common.logger import get_logger
from pdfpack_common.search_errors import RegexValidationError
from pdfpack_common.settings import is_re2_regex_enabled

logger = get_logger("pdfpack_common.regex_utils")

_RE2_MOD: Any = None
_RE2_TRIED = False
_RE2_UNSUPPORTED_RE = re.compile(
    r"(\(\?=|\(\?!|\(\?<=|\(\?<!|\(\?>|\\\d|\\Z|\*\+|\+\+|\?\+|\}\+)"
)


def _get_re2_module() -> Any:
    global _RE2_MOD, _RE2_TRIED
    if not _RE2_TRIED:
        _RE2_TRIED = True
        try:
            import re2 as _re2

            _RE2_MOD = _re2
        except Exception as exc:
            logger.debug("re2_unavailable_using_stdlib_re", error=str(exc))
            _RE2_MOD = None
    return _RE2_MOD


def _try_compile_re2(raw_pat: str, case_sensitive: bool) -> Any:
    """Attempts linear-time RE2 compile; returns None to fall back to stdlib re."""
    if not is_re2_regex_enabled():
        return None
    if _RE2_UNSUPPORTED_RE.search(raw_pat):
        logger.debug("re2_skip_unsupported_construct", pattern=raw_pat)
        return None
    re2_mod = _get_re2_module()
    if re2_mod is None:
        return None
    try:
        opts = re2_mod.Options()
        opts.case_sensitive = bool(case_sensitive)
        opts.log_errors = False
        return re2_mod.compile(raw_pat, options=opts)
    except Exception as exc:
        logger.debug("re2_compile_failed_fallback", pattern=raw_pat, error=str(exc))
        return None

try:
    import re._parser as _sre_parser
    _MAXREPEAT = _sre_parser.MAXREPEAT
except Exception:  # pragma: no cover - fallback for non-CPython / future stdlib rename
    _sre_parser = None
    _MAXREPEAT = 4294967295

MAX_REGEX_LENGTH = 128
MAX_GROUP_DEPTH = 3
MAX_QUANTIFIER_COUNT = 6
MAX_REGEX_REGION_CHARS = 4096

_STATIC_DANGER_PATTERNS = [
    re.compile(r"\([^)]*[\+\*][^)]*\)[\+\*\{]"),
    re.compile(r"(\+|\*)\s*(\+|\*)"),
    re.compile(r"\\[1-9]"),
    re.compile(r"\([^)]*\|[^)]*\)[\+\*\{]"),
    re.compile(r"\{[0-9,]+\}\s*[\+\*\{]"),
]


@dataclass(frozen=True)
class CompiledSafeRegex:
    pattern: re.Pattern[str]
    raw_pattern: str
    required_literals: Tuple[str, ...]
    literals_match_any: bool = False


_SLASH_REGEX_RE = re.compile(r"^/(.*)/([i]?)$", re.DOTALL)


def is_regex_query(regex_query: str) -> bool:
    """Returns True when a query uses /pattern/, /pattern/i, or regex:pattern syntax."""
    q = (regex_query or "").strip()
    if q.lower().startswith("regex:"):
        return True
    if q.startswith("/") and len(q) > 2:
        if q.endswith("/"):
            return True
        if q.endswith("/i") and len(q) > 3:
            return True
    return False


def strip_regex_delimiters(regex_query: str) -> str:
    q = (regex_query or "").strip()
    if q.lower().startswith("regex:"):
        return q[6:].strip()
    m = _SLASH_REGEX_RE.match(q)
    if m is not None:
        return m.group(1)
    return q


def _has_inline_ignorecase_flag(regex_query: str) -> bool:
    q = (regex_query or "").strip()
    if q.lower().startswith("regex:"):
        return False
    m = _SLASH_REGEX_RE.match(q)
    return bool(m and m.group(2) == "i")


def _validate_ast_node(
    parsed: Any,
    in_repeat: bool = False,
    depth: int = 0,
    quantifiers: Optional[List[int]] = None,
) -> None:
    if quantifiers is None:
        quantifiers = [0]

    for op, av in parsed:
        op_name = str(op).split(".")[-1]

        if op_name == "GROUPREF":
            raise RegexValidationError(
                "REGEX_REJECTED",
                "Dangerous regular expression rejected: backreferences like \\1 are not allowed.",
            )

        if op_name in ("MAX_REPEAT", "MIN_REPEAT"):
            min_r, max_r, sub = av
            quantifiers[0] += 1
            if quantifiers[0] > MAX_QUANTIFIER_COUNT:
                raise RegexValidationError(
                    "REGEX_REJECTED",
                    f"Dangerous regular expression rejected: too many quantifiers (max {MAX_QUANTIFIER_COUNT}).",
                )
            is_variable = (max_r == _MAXREPEAT) or (max_r > min_r)
            if in_repeat and is_variable:
                raise RegexValidationError(
                    "REGEX_REJECTED",
                    "Dangerous regular expression rejected: nested quantifiers are blocked to prevent slow backtracking.",
                )
            _validate_ast_node(
                sub,
                in_repeat=(in_repeat or max_r == _MAXREPEAT or max_r > 1),
                depth=depth,
                quantifiers=quantifiers,
            )

        elif op_name == "SUBPATTERN":
            _group_id, _add_flags, _del_flags, sub = av
            next_depth = depth + 1
            if next_depth > MAX_GROUP_DEPTH:
                raise RegexValidationError(
                    "REGEX_REJECTED",
                    f"Dangerous regular expression rejected: excessive group nesting depth (max {MAX_GROUP_DEPTH}).",
                )
            _validate_ast_node(sub, in_repeat=in_repeat, depth=next_depth, quantifiers=quantifiers)

        elif op_name == "BRANCH":
            _none, branches = av
            if in_repeat and len(branches) > 1:
                raise RegexValidationError(
                    "REGEX_REJECTED",
                    "Dangerous regular expression rejected: repeated alternation groups like (a|aa)+ are blocked.",
                )
            for branch in branches:
                _validate_ast_node(branch, in_repeat=in_repeat, depth=depth, quantifiers=quantifiers)

        elif op_name in ("ASSERT", "ASSERT_NOT"):
            _dir, sub = av
            next_depth = depth + 1
            if next_depth > MAX_GROUP_DEPTH:
                raise RegexValidationError(
                    "REGEX_REJECTED",
                    f"Dangerous regular expression rejected: excessive group nesting depth (max {MAX_GROUP_DEPTH}).",
                )
            _validate_ast_node(sub, in_repeat=in_repeat, depth=next_depth, quantifiers=quantifiers)


def _extract_branch_literals(parsed: Any) -> Tuple[List[str], bool]:
    """
    Returns (literals >= 3 chars, match_any).
    For sequential AST nodes, collects mandatory literal runs (AND semantics).
    For a top-level alternation where every branch has a literal >= 3, returns (branch_lits, True).
    """
    seq_literals: List[str] = []
    cur: List[str] = []
    alt_candidates: Optional[Tuple[List[str], bool]] = None

    def _flush() -> None:
        if len(cur) >= 3:
            seq_literals.append("".join(cur))
        cur.clear()

    for op, av in parsed:
        op_name = str(op).split(".")[-1]
        if op_name == "LITERAL":
            cur.append(chr(av))
        elif op_name == "SUBPATTERN":
            _flush()
            sub_lits, sub_any = _extract_branch_literals(av[3])
            if sub_lits:
                if not sub_any:
                    seq_literals.extend(sub_lits)
                elif alt_candidates is None:
                    alt_candidates = (sub_lits, True)
        elif op_name in ("MAX_REPEAT", "MIN_REPEAT"):
            min_r, _max_r, sub = av
            _flush()
            if min_r >= 1:
                sub_lits, sub_any = _extract_branch_literals(sub)
                if sub_lits and not sub_any:
                    seq_literals.extend(sub_lits)
        elif op_name == "BRANCH":
            _flush()
            _none, branches = av
            branch_reps: List[str] = []
            all_have = True
            for b in branches:
                b_lits, b_any = _extract_branch_literals(b)
                if b_lits and not b_any:
                    branch_reps.append(max(b_lits, key=len))
                elif b_lits and b_any:
                    branch_reps.extend(b_lits)
                else:
                    all_have = False
                    break
            if all_have and branch_reps and alt_candidates is None:
                alt_candidates = (list(dict.fromkeys(branch_reps)), True)
        else:
            _flush()

    _flush()
    if seq_literals:
        return (list(dict.fromkeys(seq_literals)), False)
    if alt_candidates:
        return alt_candidates
    return ([], False)


def compile_safe_regex(regex_query: str, case_sensitive: bool = False) -> CompiledSafeRegex:
    """
    Validates, guards against catastrophic backtracking (ReDoS), extracts trigram-pruning
    literals, and compiles a user regex pattern. Raises RegexValidationError on failure.
    """
    raw_pat = strip_regex_delimiters(regex_query)
    if not raw_pat:
        raise RegexValidationError("INVALID_REGEX", "Regex pattern cannot be empty.")

    if len(raw_pat) > MAX_REGEX_LENGTH:
        raise RegexValidationError(
            "REGEX_REJECTED",
            f"Regex pattern exceeds maximum allowed length of {MAX_REGEX_LENGTH} characters ({len(raw_pat)} chars).",
            {"max_length": MAX_REGEX_LENGTH, "actual_length": len(raw_pat)},
        )

    for stacked_rx in (_STATIC_DANGER_PATTERNS[1], _STATIC_DANGER_PATTERNS[4]):
        if stacked_rx.search(raw_pat):
            raise RegexValidationError(
                "REGEX_REJECTED",
                "Dangerous regular expression rejected: stacked quantifiers are not allowed.",
            )

    if _has_inline_ignorecase_flag(regex_query):
        case_sensitive = False
    flags = 0 if case_sensitive else re.IGNORECASE
    required_literals: List[str] = []
    match_any = False

    if _sre_parser is not None:
        try:
            parsed = _sre_parser.parse(raw_pat, flags)
        except re.error as exc:
            raise RegexValidationError(
                "INVALID_REGEX",
                f"Invalid regex syntax: {exc}",
                {"pattern": raw_pat},
            ) from exc

        _validate_ast_node(parsed)
        required_literals, match_any = _extract_branch_literals(parsed)
    else:  # pragma: no cover
        for danger in _STATIC_DANGER_PATTERNS:
            if danger.search(raw_pat):
                raise RegexValidationError(
                    "REGEX_REJECTED",
                    "Regex pattern rejected due to potential backtracking risk.",
                )

    try:
        compiled_py = re.compile(raw_pat, flags)
    except re.error as exc:
        raise RegexValidationError(
            "INVALID_REGEX",
            f"Invalid regex syntax: {exc}",
            {"pattern": raw_pat},
        ) from exc

    compiled_re2 = _try_compile_re2(raw_pat, case_sensitive=case_sensitive)
    compiled: Any = compiled_re2 if compiled_re2 is not None else compiled_py

    return CompiledSafeRegex(
        pattern=compiled,
        raw_pattern=raw_pat,
        required_literals=tuple(required_literals),
        literals_match_any=match_any,
    )
