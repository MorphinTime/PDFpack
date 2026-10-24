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
    def disambiguate_isa_tag(text: str) -> str:
        """
        Applies ISA-5.1 engineering tag grammar rules to resolve OCR lookalike character ambiguities.
        In the numeric loop number block, characters 'O', 'D', 'Q', 'I', 'L', 'T', 'S', 'B', 'Z' are resolved to digits.
        """
        if not text:
            return ""
        norm = TagNormalizer.normalize_text(text)
        parts = [p for p in TAG_SPLIT_REGEX.split(norm) if p]
        if not parts:
            return norm

        if len(parts) == 1:
            split_sub = re.findall(r"([A-Za-z]+|[0-9OODQILTSBZ]+)", parts[0])
            if len(split_sub) > 1:
                parts = split_sub

        new_parts = []
        for i, part in enumerate(parts):
            # Check if this part is a loop number (following a functional prefix like PT, FV, TIC, etc.)
            is_prev_letters = (i > 0 and bool(re.match(r"^[A-Za-z]+$", parts[i - 1])))
            upper_part = part.upper()
            if is_prev_letters and re.match(r"^[0-9OODQILTSBZ]{2,6}[A-Z]?$", upper_part):
                # Check if the part ends with a standard equipment train suffix letter (A-H, J, K, M, N, P, R, X-Z)
                # preceded by at least 2 loop digits/confusables
                suffix_letters = set("ABCDEFGHJKMNPRXYZ")
                if len(upper_part) >= 3 and upper_part[-1] in suffix_letters:
                    digits_raw = upper_part[:-1]
                    suffix = upper_part[-1]
                else:
                    digits_raw = upper_part
                    suffix = ""

                num_fixed = (
                    digits_raw
                    .replace("O", "0")
                    .replace("D", "0")
                    .replace("Q", "0")
                    .replace("I", "1")
                    .replace("L", "1")
                    .replace("T", "1")
                    .replace("|", "1")
                    .replace("S", "5")
                    .replace("B", "8")
                    .replace("Z", "2")
                )
                new_parts.append(num_fixed + suffix)
                continue
            new_parts.append(part.upper())

        return "-".join(new_parts)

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

    @staticmethod
    def build_confusion_boundary_regex(tag_query: str) -> re.Pattern:
        """
        Builds a boundary regex where alphanumeric characters with known visual OCR confusions
        are replaced by their confusion character classes (e.g. '0' -> '[0ODQ]', '1' -> '[1ILT|]').
        Enables catching damaged or lookalike OCR tag hits embedded inside engineering callout lines.
        """
        from pdfpack_common.matching import CONFUSION_MAP

        norm = TagNormalizer.normalize_text(tag_query)
        raw_parts = [p for p in TAG_SPLIT_REGEX.split(norm) if p]

        if not raw_parts:
            raw_parts = [tag_query.strip()]

        expanded_parts = []
        for p in raw_parts:
            part_regex = []
            for ch in p.upper():
                alts = CONFUSION_MAP.get(ch, set())
                if alts:
                    all_chars = sorted(set([ch] + list(alts)))
                    escaped_chars = "".join(re.escape(c) for c in all_chars)
                    part_regex.append(f"[{escaped_chars}]")
                else:
                    part_regex.append(re.escape(ch))
            expanded_parts.append("".join(part_regex))

        sep_pattern = r"[\s\-_]?"
        inner_pattern = sep_pattern.join(expanded_parts)

        pattern = (
            r"(?<![A-Z0-9])"
            r"(?<![A-Z0-9][\-_/])"
            rf"(?:{inner_pattern})"
            r"(?![A-Z0-9])"
            r"(?![\-_/][A-Z0-9])"
        )
        return re.compile(pattern, re.IGNORECASE)

    @staticmethod
    def classify_query_type(query: str) -> str:
        """
        Classifies query into exact human-readable category:
        - REGEX: /pattern/ or regex:pattern
        - BOOLEAN: contains AND, OR, NOT, NEAR/N
        - WILDCARD: contains * or ?
        - PHRASE: multi-word natural text or quoted phrase
        - TAG: industrial tag format (e.g. PT-001A, 10-FV-102B, PT 001A)
        - NUMBER: pure numeric callout (e.g. 102, 4500)
        - SPEC / SYMBOL: signs and dimensions (e.g. 3/4", #101, 100%, +24V, P&ID)
        - WORD: standard alphabetic keyword (e.g. VALVE, WATER, PUMP, PIPING)
        """
        s = query.strip()
        if not s:
            return "WORD"

        # Regex detection
        if (s.startswith("/") and s.endswith("/") and len(s) > 2) or s.lower().startswith("regex:"):
            return "REGEX"

        # Explicit quotes
        if (s.startswith('"') and s.endswith('"') and len(s) > 1) or (
            s.startswith("'") and s.endswith("'") and len(s) > 1
        ):
            return "PHRASE"

        # Boolean / Proximity operators
        upper = s.upper()
        if any(f" {op} " in f" {upper} " for op in ("AND", "OR", "NOT")) or re.search(r"\bNEAR/\d+\b", upper):
            return "BOOLEAN"

        # Wildcards
        if "*" in s or "?" in s:
            return "WILDCARD"

        tokens = s.split()
        if len(tokens) > 1:
            # Check if 2 tokens forming a standard tag like "PT 001A"
            if len(tokens) == 2 and re.match(r"^[A-Za-z]{1,4}$", tokens[0]) and re.match(r"^\d+[A-Za-z]?$", tokens[1]):
                return "TAG"
            return "PHRASE"

        # Single token inspection
        has_alpha = bool(re.search(r"[A-Za-z]", s))
        has_digit = bool(re.search(r"\d", s))
        has_sym = bool(re.search(r"[^A-Za-z0-9]", s))

        if has_alpha and has_digit and (has_sym or len(s) >= 4):
            return "TAG"
        elif has_digit and not has_alpha:
            return "NUMBER" if not has_sym else "SPEC / SYMBOL"
        elif has_sym and not has_digit:
            return "SPEC / SYMBOL" if has_sym and ("/" in s or "\"" in s or "#" in s or "%" in s or "+" in s or "&" in s) else "WORD"
        else:
            return "WORD"

    @staticmethod
    def build_universal_regex(query: str, case_sensitive: bool = False) -> re.Pattern:
        """
        Builds a high-precision boundary-aware regex that works for:
        - Words (VALVE, WATER, PUMP)
        - Numbers (102, 4500)
        - Symbols & Signs (3/4", #101, 100%, P&ID, +24V, -40C, A/B)
        - Phrases (WATER PUMP, BALL VALVE)
        - Hyphenated / Punctuation-attached terms (CHECK-VALVE, (VALVE), VALVE,)
        Enforces alphanumeric boundary assertions only when tokens begin or end with alphanumeric chars,
        allowing symbols/signs to match without boundary failure.
        """
        clean_q = query.strip()
        tokens = clean_q.split()
        if not tokens:
            return re.compile(re.escape(clean_q))

        escaped_tokens = [re.escape(t) for t in tokens]
        inner = r"\s+".join(escaped_tokens)

        # Lookbehind only if query starts with alphanumeric
        prefix = r"(?<![A-Za-z0-9])" if re.match(r"^[A-Za-z0-9]", clean_q) else ""
        # Lookahead only if query ends with alphanumeric
        suffix = r"(?![A-Za-z0-9])" if re.search(r"[A-Za-z0-9]$", clean_q) else ""

        pattern = f"{prefix}{inner}{suffix}"
        flags = 0 if case_sensitive else re.IGNORECASE
        return re.compile(pattern, flags)

    @staticmethod
    def detect_search_type(query: str) -> str:
        """
        Infers the search type based on query syntax:
        - REGEX: enclosed in slashes (/.../) or prefixed with regex:
        - BOOLEAN: contains AND, OR, NOT, or NEAR/N
        - PHRASE: enclosed in quotes or multi-word natural text
        - WILDCARD: contains '*' or '?'
        - TAG: standard industrial tag / identifier
        - WORD: general word / keyword
        """
        classified = TagNormalizer.classify_query_type(query)
        if classified in ("REGEX", "BOOLEAN", "WILDCARD", "PHRASE"):
            return classified
        elif classified == "TAG":
            return "TAG"
        else:
            return "WORD"

    @staticmethod
    def parse_phrase_tokens(phrase_query: str) -> List[str]:
        """Extracts individual clean tokens from a phrase query."""
        cleaned = phrase_query.strip()
        if (cleaned.startswith('"') and cleaned.endswith('"')) or (
            cleaned.startswith("'") and cleaned.endswith("'")
        ):
            cleaned = cleaned[1:-1].strip()

        tokens = [t.strip() for t in cleaned.split() if t.strip()]
        return tokens

    @staticmethod
    def build_wildcard_regex(wildcard_query: str) -> re.Pattern:
        """
        Converts wildcard expressions like 'PT-*', '*001A', 'TI-?001' into compiled regex
        with strict alphanumeric boundary protections.
        """
        q = wildcard_query.strip()
        # Escape everything except * and ?
        parts = []
        for char in q:
            if char == "*":
                parts.append(r"[A-Z0-9_\-]*")
            elif char == "?":
                parts.append(r"[A-Z0-9_\-]")
            else:
                parts.append(re.escape(char))

        inner = "".join(parts)
        pattern = rf"(?<![A-Z0-9]){inner}(?![A-Z0-9])"
        return re.compile(pattern, re.IGNORECASE)

    DANGEROUS_REDOS_PATTERNS = [
        re.compile(r"\([^)]*[\+\*][^)]*\)[\+\*\{]"),
        re.compile(r"(\+|\*)\s*(\+|\*)"),
    ]

    @classmethod
    def build_regex_pattern(cls, regex_query: str) -> re.Pattern:
        """
        Compiles a user regex pattern safely with case-insensitivity and ReDoS sanitization (SEC-06).
        Enforces 128-character maximum length and blocks dangerous nested quantifiers.
        """
        q = regex_query.strip()
        if q.startswith("/") and q.endswith("/") and len(q) > 2:
            raw_pat = q[1:-1]
        elif q.lower().startswith("regex:"):
            raw_pat = q[6:].strip()
        else:
            raw_pat = q

        if len(raw_pat) > 128:
            raise ValueError(f"Regex pattern exceeds maximum allowed length of 128 characters ({len(raw_pat)} chars).")

        for danger in cls.DANGEROUS_REDOS_PATTERNS:
            if danger.search(raw_pat):
                raise ValueError("Dangerous regular expression rejected: nested quantifiers or potential ReDoS vulnerability detected.")

        return re.compile(raw_pat, re.IGNORECASE)

