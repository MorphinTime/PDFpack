"""
Unit tests for PDFpack Tag Normalization & Regex Boundary Engine.
Verifies docs/Architecture.md Section 3.4.
"""

import pytest
from pdfpack_common.normalizer import TagNormalizer


def test_tag_normalization():
    """Verify NFKC normalization, uppercase folding, and clean strip."""
    assert TagNormalizer.normalize_text(" pt 001a ") == "PT 001A"
    assert TagNormalizer.normalize_text("10-fv-102b.") == "10-FV-102B"
    assert TagNormalizer.normalize_text('"TIC-4001"') == "TIC-4001"


def test_canonicalize_tag():
    """Verify conversion to hyphen-delimited canonical form."""
    assert TagNormalizer.canonicalize_tag("PT 001A") == "PT-001A"
    assert TagNormalizer.canonicalize_tag("PT_001A") == "PT-001A"
    assert TagNormalizer.canonicalize_tag("PT-001A") == "PT-001A"
    assert TagNormalizer.canonicalize_tag("10 FV 102B") == "10-FV-102B"


def test_tag_permutations():
    """Verify all valid separator variants are generated."""
    perms = TagNormalizer.generate_tag_permutations("PT-001A")
    assert "PT-001A" in perms
    assert "PT 001A" in perms
    assert "PT_001A" in perms
    assert "PT001A" in perms


def test_strict_boundary_regex_positive_matches():
    """
    Architecture Section 3.4:
    Query 'PT 001A' must match valid tag occurrences with standard delimiters.
    """
    regex = TagNormalizer.build_strict_boundary_regex("PT 001A")

    # Exact matches and variants in typical engineering contexts
    assert regex.search("SUCTION LINE TRANSMITTER PT-001A SPEC CLASS 300") is not None
    assert regex.search("TAG: PT 001A ELEVATION 14.2M") is not None
    assert regex.search("WIRING PT_001A TO PLC") is not None
    assert regex.search("INSPECTION SHEET [PT-001A]") is not None
    assert regex.search("DEVICE (PT 001A) INSTALLED") is not None


def test_strict_boundary_regex_rejections():
    """
    Architecture Section 3.4 Axiom 3 & Step 4:
    Querying 'PT 001A' must strictly reject:
    - 'PT 001AB' (suffix alphanumeric expansion)
    - '10PT 001A' (prefix alphanumeric expansion)
    - 'PT 001A-1' (sub-tag expansion)
    """
    regex = TagNormalizer.build_strict_boundary_regex("PT 001A")

    # Suffix alphanumeric expansion
    assert regex.search("SUCTION LINE PT 001AB SPEC") is None
    assert regex.search("SUCTION LINE PT-001AB SPEC") is None

    # Prefix alphanumeric expansion
    assert regex.search("SUCTION LINE 10PT 001A SPEC") is None
    assert regex.search("SUCTION LINE 1PT-001A SPEC") is None
    assert regex.search("SUCTION LINE 10-PT-001A SPEC") is None

    # Sub-tag suffix expansion

    assert regex.search("SUCTION LINE PT-001A-1 SPEC") is None
    assert regex.search("SUCTION LINE PT 001A-B SPEC") is None


def test_normalize_suggest_term_preserves_balanced_internal_parens():
    """Tokens like 'NET(M)' keep balanced parens while outer wrappers like '(PT-101)' still strip."""
    assert TagNormalizer.normalize_suggest_term("NET(M)") == "NET(M)"
    assert TagNormalizer.normalize_suggest_term("(PT-101)") == "PT-101"
    tokens = TagNormalizer.extract_suggest_tokens("NET(M)", "NET(M)", "OCR_WORD")
    assert [t["term_norm"] for t in tokens] == ["NET(M)"]
