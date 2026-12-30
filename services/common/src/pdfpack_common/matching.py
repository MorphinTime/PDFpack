"""
PDFpack Five-Tier Result Hierarchy & Match Classifier Engine.
Strictly implements Docs/Architecture.md Section 3.4.
"""

from __future__ import annotations

from typing import Optional, Tuple
from pdfpack_common.fuzzy import damerau_levenshtein_distance
from pdfpack_common.models import MatchTier, MatchTierConfidence
from pdfpack_common.normalizer import TagNormalizer


# Common OCR visual confusion equivalence classes for engineering drawings
CONFUSION_MAP = {
    "0": {"O", "D", "Q"},
    "O": {"0", "D", "Q"},
    "D": {"0", "O"},
    "Q": {"0", "O"},
    "1": {"I", "L", "T", "|"},
    "I": {"1", "L", "T", "|"},
    "L": {"1", "I"},
    "T": {"1", "I"},
    "|": {"1", "I"},
    "8": {"B"},
    "B": {"8"},
    "5": {"S"},
    "S": {"5"},
    "2": {"Z"},
    "Z": {"2"},
    "6": {"G"},
    "G": {"6", "C"},
    "C": {"G"},
    "V": {"U"},
    "U": {"V"},
    "3": {"E"},
    "E": {"3", "£", "€"},
    "£": {"E"},
    "€": {"E"},
    "¢": {"C"},
    "C": {"G", "¢"},
}


def levenshtein_distance(s1: str, s2: str) -> int:
    """Computes standard Levenshtein edit distance."""
    if len(s1) < len(s2):
        return levenshtein_distance(s2, s1)

    if len(s2) == 0:
        return len(s1)

    previous_row = list(range(len(s2) + 1))
    for i, c1 in enumerate(s1):
        current_row = [i + 1]
        for j, c2 in enumerate(s2):
            insertions = previous_row[j + 1] + 1
            deletions = current_row[j] + 1
            substitutions = previous_row[j] + (c1 != c2)
            current_row.append(min(insertions, deletions, substitutions))
        previous_row = current_row

    return previous_row[-1]


def is_confusion_match(str1: str, str2: str) -> bool:
    """
    Checks if str1 and str2 are identical except for known OCR lookalike confusion characters
    (e.g., '0' vs 'O', '1' vs 'I') or ISA-5.1 engineering tag grammar disambiguation.
    """
    c1 = TagNormalizer.canonicalize_tag(str1)
    c2 = TagNormalizer.canonicalize_tag(str2)

    if len(c1) == len(c2):
        has_confusion = False
        all_valid = True
        for char1, char2 in zip(c1, c2, strict=True):
            if char1 == char2:
                continue
            valid_alts = CONFUSION_MAP.get(char1, set())
            if char2 in valid_alts:
                has_confusion = True
            else:
                all_valid = False
                break
        if has_confusion and all_valid:
            return True

    # Check ISA-5.1 tag grammar disambiguation (e.g. PT-O1O1A vs PT-0101A)
    d1 = TagNormalizer.disambiguate_isa_tag(str1)
    d2 = TagNormalizer.disambiguate_isa_tag(str2)
    if d1 and d2 and d1 == d2 and (c1 != c2):
        return True

    return False


class MatchClassifier:
    """
    Evaluates a candidate text region against a user query and assigns it to
    the appropriate Five-Tier Result Hierarchy with exact confidence scoring.
    """

    @staticmethod
    def classify_detailed(
        query: str,
        matched_text: str,
        source_type: str,  # 'NATIVE' or 'OCR'
        *,
        max_fuzzy_distance: int = 1,
        case_sensitive: bool = False,
    ) -> Optional[Tuple[MatchTier, float, int]]:
        """
        Classifies a match into one of the 5 tiers with edit distance:
        - Tier 1: EXACT_NATIVE (1.00, d=0)
        - Tier 2: EXACT_OCR (0.95, d=0)
        - Tier 3: NORMALIZED_VARIANT (0.90, d=0)
        - Tier 4: OCR_CONFUSION (0.75, d=0)
        - Tier 5: FUZZY_CANDIDATE (0.50 for d=1, 0.40 for d=2)
        Uses banded Damerau-Levenshtein so transpositions (e.g. VAVLE <-> VALVE) count as 1 edit.
        """
        raw_query = query.strip()
        raw_matched = matched_text.strip()
        source_is_native = (source_type.upper() == "NATIVE")

        # 1. Exact raw text match
        q_exact = raw_query if case_sensitive else raw_query.upper()
        m_exact = raw_matched if case_sensitive else raw_matched.upper()
        if q_exact == m_exact:
            if source_is_native:
                return (MatchTier.EXACT_NATIVE, MatchTierConfidence.EXACT_NATIVE, 0)
            return (MatchTier.EXACT_OCR, MatchTierConfidence.EXACT_OCR, 0)

        norm_query = TagNormalizer.canonicalize_tag(query)
        norm_matched = TagNormalizer.canonicalize_tag(matched_text)

        # 2. Canonical variant match across punctuation / spacing / missing tag delimiter
        #    (e.g. 'PT 001A' <-> 'PT-001A', '525-451' <-> '525451', 'R3-RL11' <-> 'R3RL11')
        if norm_query == norm_matched:
            return (MatchTier.NORMALIZED_VARIANT, MatchTierConfidence.NORMALIZED_VARIANT, 0)

        compact_query = TagNormalizer.compact_suggest_term(norm_query)
        compact_matched = TagNormalizer.compact_suggest_term(norm_matched)
        if compact_query and len(compact_query) >= 2 and compact_query == compact_matched:
            return (MatchTier.NORMALIZED_VARIANT, MatchTierConfidence.NORMALIZED_VARIANT, 0)

        # 2b. Diacritic-insensitive variant (e.g., 'cafe' <-> 'café', 'cafe\u0301' <-> 'café')
        if not case_sensitive:
            folded_query = TagNormalizer.fold_diacritics(norm_query)
            folded_matched = TagNormalizer.fold_diacritics(norm_matched)
            if (folded_query != norm_query or folded_matched != norm_matched) and folded_query == folded_matched:
                return (MatchTier.NORMALIZED_VARIANT, MatchTierConfidence.NORMALIZED_VARIANT, 0)

        # 3. OCR Confusion (Lookalike characters '0'<->'O', '1'<->'I', ISA-5.1 loop disambiguation)
        if not case_sensitive and is_confusion_match(norm_query, norm_matched):
            return (MatchTier.OCR_CONFUSION, MatchTierConfidence.OCR_CONFUSION, 0)

        # 4. Fuzzy Damerau-Levenshtein Distance <= max_fuzzy_distance
        eff_max = max(1, min(2, int(max_fuzzy_distance)))
        # Avoid noisy d=2 matches on short strings; allow d=3 on long OCR-garbled words (>=8 chars)
        if min(len(norm_query), len(norm_matched)) <= 4:
            eff_max = 1
        elif min(len(norm_query), len(norm_matched)) >= 8 and int(max_fuzzy_distance) >= 2:
            eff_max = 3
        dist = damerau_levenshtein_distance(norm_query, norm_matched, max_dist=eff_max)
        if dist <= eff_max:
            conf = (
                MatchTierConfidence.FUZZY_CANDIDATE
                if dist <= 1
                else MatchTierConfidence.FUZZY_DISTANCE_2
            )
            return (MatchTier.FUZZY_CANDIDATE, conf, dist)

        return None

    @staticmethod
    def classify(
        query: str,
        matched_text: str,
        source_type: str,  # 'NATIVE' or 'OCR'
    ) -> Optional[Tuple[MatchTier, float]]:
        """Backward-compatible wrapper returning (MatchTier, confidence)."""
        res = MatchClassifier.classify_detailed(query, matched_text, source_type, max_fuzzy_distance=1)
        if res is None:
            return None
        return (res[0], res[1])
