"""
PDFpack Five-Tier Result Hierarchy & Match Classifier Engine.
Strictly implements Docs/Architecture.md Section 3.4.
"""

from __future__ import annotations

from typing import Optional, Tuple, Set, List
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
    "E": {"3"},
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
        for char1, char2 in zip(c1, c2):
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
    def classify(
        query: str,
        matched_text: str,
        source_type: str,  # 'NATIVE' or 'OCR'
    ) -> Optional[Tuple[MatchTier, float]]:
        """
        Classifies a match into one of the 5 tiers:
        - Tier 1: EXACT_NATIVE (1.00)
        - Tier 2: EXACT_OCR (0.95)
        - Tier 3: NORMALIZED_VARIANT (0.90)
        - Tier 4: OCR_CONFUSION (0.75)
        - Tier 5: FUZZY_CANDIDATE (0.50)
        """
        raw_query = query.strip()
        raw_matched = matched_text.strip()
        source_is_native = (source_type.upper() == "NATIVE")

        # 1. Exact raw text match (case-insensitive)
        if raw_query.upper() == raw_matched.upper():
            if source_is_native:
                return (MatchTier.EXACT_NATIVE, MatchTierConfidence.EXACT_NATIVE)
            else:
                return (MatchTier.EXACT_OCR, MatchTierConfidence.EXACT_OCR)

        norm_query = TagNormalizer.canonicalize_tag(query)
        norm_matched = TagNormalizer.canonicalize_tag(matched_text)

        # 2. Canonical variant match across punctuation / spacing
        if norm_query == norm_matched:
            # Different separators/spacing (e.g. 'PT 001A' vs 'PT-001A')
            return (MatchTier.NORMALIZED_VARIANT, MatchTierConfidence.NORMALIZED_VARIANT)

        # 3. OCR Confusion (Lookalike characters '0'<->'O', '1'<->'I')
        if is_confusion_match(norm_query, norm_matched):
            return (MatchTier.OCR_CONFUSION, MatchTierConfidence.OCR_CONFUSION)

        # 4. Fuzzy Levenshtein Distance <= 1 on tag stem
        if levenshtein_distance(norm_query, norm_matched) <= 1:
            return (MatchTier.FUZZY_CANDIDATE, MatchTierConfidence.FUZZY_CANDIDATE)

        return None
