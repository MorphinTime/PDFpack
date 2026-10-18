"""
Unit tests for PDFpack Five-Tier Result Hierarchy & Match Classifier.
Verifies Docs/Architecture.md Section 3.4.
"""

import pytest
from pdfpack_common.matching import MatchClassifier, is_confusion_match
from pdfpack_common.models import MatchTier


def test_tier_1_exact_native():
    """Tier 1: Native digital text exact match."""
    result = MatchClassifier.classify(
        query="PT 001A",
        matched_text="PT 001A",
        source_type="NATIVE",
    )
    assert result is not None
    tier, conf = result
    assert tier == MatchTier.EXACT_NATIVE
    assert conf == 1.00


def test_tier_2_exact_ocr():
    """Tier 2: OCR text exact match."""
    result = MatchClassifier.classify(
        query="PT 001A",
        matched_text="PT 001A",
        source_type="OCR",
    )
    assert result is not None
    tier, conf = result
    assert tier == MatchTier.EXACT_OCR
    assert conf == 0.95


def test_tier_3_normalized_variant():
    """Tier 3: Match across punctuation and spacing."""
    result = MatchClassifier.classify(
        query="PT 001A",
        matched_text="PT-001A",
        source_type="OCR",
    )
    assert result is not None
    tier, conf = result
    assert tier == MatchTier.NORMALIZED_VARIANT
    assert conf == 0.90


def test_tier_4_ocr_confusion():
    """Tier 4: Visual lookalike confusion character matching ('O' vs '0', 'I' vs '1')."""
    # 'PT O01A' instead of 'PT 001A' (letter O instead of digit 0)
    assert is_confusion_match("PT-001A", "PT-O01A") is True
    assert is_confusion_match("PT-001A", "PT-0O1A") is True
    assert is_confusion_match("PT-001A", "PT-00IA") is True

    result = MatchClassifier.classify(
        query="PT 001A",
        matched_text="PT O01A",
        source_type="OCR",
    )
    assert result is not None
    tier, conf = result
    assert tier == MatchTier.OCR_CONFUSION
    assert conf == 0.75


def test_tier_5_fuzzy_candidate():
    """Tier 5: Levenshtein distance <= 1 on tag stem."""
    result = MatchClassifier.classify(
        query="PT-001A",
        matched_text="PT-002A",  # Single digit substitution not in confusion set
        source_type="OCR",
    )
    assert result is not None
    tier, conf = result
    assert tier == MatchTier.FUZZY_CANDIDATE
    assert conf == 0.50


def test_no_match():
    """Dissimilar text produces no match."""
    result = MatchClassifier.classify(
        query="PT-001A",
        matched_text="XV-9042",
        source_type="NATIVE",
    )
    assert result is None
