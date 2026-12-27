"""
Banded Damerau-Levenshtein (Optimal String Alignment) and SymSpell deletion-key helpers.
Enables O(k) fuzzy lookup (edit distance 1-2 including adjacent transpositions) via an
inverted deletion table instead of scanning every vocabulary term in Python.
"""

from __future__ import annotations

from typing import Optional, Set

from pdfpack_common.logger import get_logger
from pdfpack_common.settings import is_rapidfuzz_enabled

logger = get_logger("pdfpack_common.fuzzy")

_RAPIDFUZZ_OSA: Optional[object] = None
_RAPIDFUZZ_TRIED = False


def _get_rapidfuzz_osa():
    global _RAPIDFUZZ_OSA, _RAPIDFUZZ_TRIED
    if not _RAPIDFUZZ_TRIED:
        _RAPIDFUZZ_TRIED = True
        try:
            from rapidfuzz.distance import OSA

            _RAPIDFUZZ_OSA = OSA
        except Exception as exc:
            logger.debug("rapidfuzz_unavailable_using_python", error=str(exc))
            _RAPIDFUZZ_OSA = None
    return _RAPIDFUZZ_OSA


def _damerau_levenshtein_python(s1: str, s2: str, max_dist: int = 2) -> int:
    """
    Computes Optimal String Alignment (restricted Damerau-Levenshtein) distance with
    early-exit band pruning. Returns max_dist + 1 immediately when distance exceeds max_dist.
    Adjacent transpositions (e.g. 'VAVLE' <-> 'VALVE') count as distance 1.
    """
    if s1 == s2:
        return 0
    len1 = len(s1)
    len2 = len(s2)
    if abs(len1 - len2) > max_dist:
        return max_dist + 1
    if len1 == 0:
        return len2 if len2 <= max_dist else max_dist + 1
    if len2 == 0:
        return len1 if len1 <= max_dist else max_dist + 1

    # Maintain only the last 3 rows for O(min(m, n)) space
    prev_prev_row: list[int] = []
    prev_row = list(range(len2 + 1))

    for i in range(1, len1 + 1):
        curr_row = [i] + [max_dist + 1] * len2
        lo = max(1, i - max_dist)
        hi = min(len2, i + max_dist)
        row_min = curr_row[0]
        c1 = s1[i - 1]

        for j in range(lo, hi + 1):
            c2 = s2[j - 1]
            cost = 0 if c1 == c2 else 1
            best = min(
                prev_row[j] + 1,       # deletion
                curr_row[j - 1] + 1,   # insertion
                prev_row[j - 1] + cost,  # substitution
            )
            if (
                i > 1
                and j > 1
                and c1 == s2[j - 2]
                and s1[i - 2] == c2
            ):
                trans = prev_prev_row[j - 2] + 1
                if trans < best:
                    best = trans
            curr_row[j] = best
            if best < row_min:
                row_min = best

        if row_min > max_dist:
            return max_dist + 1
        prev_prev_row = prev_row
        prev_row = curr_row

    result = prev_row[len2]
    return result if result <= max_dist else max_dist + 1


def damerau_levenshtein_distance(s1: str, s2: str, max_dist: int = 2) -> int:
    """
    Dispatches to RapidFuzz OSA (C++/SIMD) when ENABLE_RAPIDFUZZ is on and available,
    falling back silently to the pure-Python implementation on any error.
    Preserves exact return contract: returns max_dist + 1 when distance > max_dist.
    """
    if max_dist < 0:
        return max_dist + 1
    if is_rapidfuzz_enabled():
        osa = _get_rapidfuzz_osa()
        if osa is not None:
            try:
                dist = int(osa.distance(s1, s2, score_cutoff=max_dist))
                return dist if dist <= max_dist else max_dist + 1
            except Exception as exc:
                logger.warning("rapidfuzz_distance_failed_fallback", error=str(exc))
    return _damerau_levenshtein_python(s1, s2, max_dist=max_dist)


def effective_max_delete_depth(term_compact: str, requested_max: int = 2) -> int:
    """Bounds SymSpell delete depth by term length and shape to prevent index blowup."""
    length = len(term_compact)
    if length < 3 or length > 32:
        return 0
    if term_compact.isdigit():
        return min(requested_max, 1) if length >= 4 else 0
    if length <= 4:
        return min(requested_max, 1)
    if length <= 20:
        return min(requested_max, 2)
    return min(requested_max, 1)


def generate_deletes(term_compact: str, max_dist: int = 2) -> Set[str]:
    """
    Generates SymSpell deletion neighborhood keys (length >= 2) for a compact uppercase term.
    For transpositions under OSA, deleting either character from the transposed pair produces
    a shared key at distance 1, so edit-distance-1 deletes capture all transpositions too.
    """
    term = (term_compact or "").upper().strip()
    depth = effective_max_delete_depth(term, requested_max=max(1, min(2, max_dist)))
    if depth <= 0:
        return set()

    deletes: Set[str] = set()
    frontier: Set[str] = {term}
    for _ in range(depth):
        next_frontier: Set[str] = set()
        for word in frontier:
            if len(word) <= 2:
                continue
            for idx in range(len(word)):
                cand = word[:idx] + word[idx + 1 :]
                if len(cand) >= 2 and cand not in deletes:
                    deletes.add(cand)
                    next_frontier.add(cand)
        frontier = next_frontier
        if not frontier:
            break
    return deletes


def symspell_lookup_keys(query_compact: str, max_dist: int = 1) -> Set[str]:
    """
    Returns lookup keys to match against search_term_deletes.delete_key.
    Includes the query itself (catches target insertions/extra chars) and its deletes
    (catches deletions, substitutions, and transpositions).
    """
    q = (query_compact or "").upper().strip()
    if len(q) < 3:
        return set()
    depth = max(1, min(2, int(max_dist)))
    keys = generate_deletes(q, max_dist=depth)
    keys.add(q)
    return keys
