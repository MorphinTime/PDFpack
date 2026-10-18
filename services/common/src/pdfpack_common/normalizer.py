"""
PDFpack Deterministic Tag Normalization & Regex Boundary Engine.
Strictly implements Docs/Architecture.md Section 3.4.
"""

from __future__ import annotations

import re
import unicodedata
from typing import List, Set, Tuple, Optional


# Internal tag delimiters allowed within normalized tags
TAG_DELIMITERS_PATTERN = r"[\s\-_/.]"
TAG_SPLIT_REGEX = re.compile(r"[\s\-_/.]+")


class TagNormalizer:
    """
    Deterministic normalizer for industrial equipment tags, P&ID instrumentation identifiers,
    and technical drawing callouts.
    """

    @staticmethod
    def normalize_text(text: str) -> str:
        """
        Unicode NFKC normalization, strip surrounding punctuation, case fold to uppercase.
        Preserves internal hyphens, underscores, slashes, and periods.
        """
        if not text:
            return ""

        # Step 1: Unicode NFKC normalization
        nfkc = unicodedata.normalize("NFKC", text)

        # Step 2: Uppercase folding
        upper = nfkc.upper().strip()

        # Step 3: Strip leading and trailing punctuation except alphanumeric
        cleaned = re.sub(r"^[^\w]+|[^\w]+$", "", upper)

        return cleaned

    @staticmethod
    def canonicalize_tag(tag: str) -> str:
        """
        Produces canonical standard representation using hyphens between tag components.
        Example: 'PT 001A' -> 'PT-001A', '10_FV_102B' -> '10-FV-102B'
        """
        norm = TagNormalizer.normalize_text(tag)
        parts = [p for p in TAG_SPLIT_REGEX.split(norm) if p]
        return "-".join(parts)

    @staticmethod
    def generate_tag_permutations(tag: str) -> List[str]:
        """
        Generates canonical and separator-variant permutations for industrial tag lookups:
        e.g., 'PT-001A' -> ['PT-001A', 'PT 001A', 'PT_001A', 'PT001A']
        """
        norm = TagNormalizer.normalize_text(tag)
        parts = [p for p in TAG_SPLIT_REGEX.split(norm) if p]

        if not parts:
            return [norm] if norm else []

        if len(parts) == 1:
            # Check if there is a split between letters and digits (e.g. PT001A)
            split_sub = re.findall(r"([A-Z]+|\d+)", parts[0])
            if len(split_sub) > 1:
                parts = split_sub
            else:
                return [parts[0]]

        canonical = "-".join(parts)
        space_var = " ".join(parts)
        underscore_var = "_".join(parts)
        joined_var = "".join(parts)

        # Return unique ordered list with canonical first
        seen = set()
        results = []
        for v in [canonical, space_var, underscore_var, joined_var]:
            if v and v not in seen:
                seen.add(v)
                results.append(v)

        return results

    @staticmethod
    def build_strict_boundary_regex(tag_query: str) -> re.Pattern:
        """
        Constructs a compiled regex that enforces strict word boundaries against
        unintended prefix/suffix alphanumeric expansion or sub-tag leakage.

        Section 3.4:
        Querying 'PT 001A' strictly rejects 'PT 001AB', 'PT 001A-1', or '10PT 001A'.

        Uses lookaround assertions:
        - Negative lookbehind: not preceded by [A-Z0-9] and not preceded by delimiter + [A-Z0-9]
        - Negative lookahead: not followed by [A-Z0-9] and not followed by delimiter + [A-Z0-9]
        """
        norm = TagNormalizer.normalize_text(tag_query)
        parts = [re.escape(p) for p in TAG_SPLIT_REGEX.split(norm) if p]

        if not parts:
            # Fallback for single term
            escaped = re.escape(tag_query.strip())
            pattern = rf"(?<![A-Z0-9]){escaped}(?![A-Z0-9])"
            return re.compile(pattern, re.IGNORECASE)

        # Build separator pattern between parts: allow space, hyphen, underscore, or none
        sep_pattern = r"[\s\-_]?"
        inner_pattern = sep_pattern.join(parts)

        # Boundary assertions:
        # 1. Negative lookbehind: not preceded by alphanumeric directly,
        #    and not preceded by alphanumeric + compound delimiter (e.g., '10-PT')
        # 2. Negative lookahead: not followed by alphanumeric directly (e.g., '001AB'),
        #    and not followed by compound delimiter + alphanumeric (e.g., '001A-1')
        pattern = (
            r"(?<![A-Z0-9])"
            r"(?<![A-Z0-9][\-_/])"
            rf"(?:{inner_pattern})"
            r"(?![A-Z0-9])"
            r"(?![\-_/][A-Z0-9])"
        )

        return re.compile(pattern, re.IGNORECASE)

