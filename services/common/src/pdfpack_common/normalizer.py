"""
PDFpack Deterministic Tag Normalization & Regex Boundary Engine.
Strictly implements docs/Architecture.md Section 3.4.
"""

from __future__ import annotations

import re
import unicodedata
from typing import List, Set, Tuple, Optional


# Internal tag delimiters allowed within normalized tags
TAG_DELIMITERS_PATTERN = r"[\s\-_/.]"
TAG_SPLIT_REGEX = re.compile(r"[\s\-_/.]+")

# Typographic / OCR punctuation folding table (not handled by NFKC alone)
_PUNCT_FOLD_TABLE = str.maketrans({
    "\u2010": "-",  # hyphen
    "\u2011": "-",  # non-breaking hyphen
    "\u2012": "-",  # figure dash
    "\u2013": "-",  # en dash
    "\u2014": "-",  # em dash
    "\u2015": "-",  # horizontal bar
    "\u2212": "-",  # minus sign
    "\u2044": "/",  # fraction slash
    "\u2215": "/",  # division slash
    "\uff0f": "/",  # fullwidth solidus
    "\u201c": '"',  # left double quote
    "\u201d": '"',  # right double quote
    "\u201e": '"',  # double low-9 quote
    "\u201f": '"',  # double high-reversed-9 quote
    "\u2018": "'",  # left single quote
    "\u2019": "'",  # right single quote
    "\u201a": "'",  # single low-9 quote
    "\u201b": "'",  # single high-reversed-9 quote
    "\u00a0": " ",  # non-breaking space
    "\u2007": " ",  # figure space
    "\u202f": " ",  # narrow no-break space
    "\u00ad": "",   # soft hyphen
    "\u200b": "",   # zero-width space
    "\u200c": "",   # zero-width non-joiner
    "\u200d": "",   # zero-width joiner
    "\ufeff": "",   # BOM / ZWNBSP
})


class TagNormalizer:
    """
    Deterministic normalizer for industrial equipment tags, P&ID instrumentation identifiers,
    and technical drawing callouts.
    """

    @staticmethod
    def fold_punctuation(text: str) -> str:
        """
        Normalizes Unicode compatibility characters (NFKC) and folds typographic dashes,
        slashes, quotes, non-breaking spaces, and invisible characters to ASCII equivalents.
        """
        if not text:
            return ""
        if text.isascii():
            return text
        return unicodedata.normalize("NFKC", text).translate(_PUNCT_FOLD_TABLE)

    @staticmethod
    def fold_diacritics(text: str) -> str:
        """
        Strips Unicode combining diacritical marks (category 'Mn') and returns NFC text
        (e.g., 'café' -> 'cafe', 'e\u0301' -> 'e'). ASCII strings are returned unchanged.
        """
        if not text:
            return ""
        if text.isascii():
            return text
        decomposed = unicodedata.normalize("NFD", text)
        stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
        return unicodedata.normalize("NFC", stripped)

    @staticmethod
    def fold_diacritics_with_offsets(text: str) -> Tuple[str, List[int], List[int]]:
        """
        Returns (folded_text, orig_starts, orig_ends) mapping each character index in
        folded_text back to its inclusive-exclusive span in the original `text`.
        Preserves exact verbatim spans for highlighting when text contains combining marks.
        """
        if not text:
            return "", [], []
        folded_chars: List[str] = []
        orig_starts: List[int] = []
        orig_ends: List[int] = []
        for idx, ch in enumerate(text):
            if unicodedata.category(ch) == "Mn":
                if orig_ends:
                    orig_ends[-1] = idx + 1
                continue
            nfkc_ch = unicodedata.normalize("NFKC", ch).translate(_PUNCT_FOLD_TABLE)
            if not nfkc_ch:
                if orig_ends:
                    orig_ends[-1] = idx + 1
                continue
            decomposed = unicodedata.normalize("NFD", nfkc_ch)
            base_chars = [c for c in decomposed if unicodedata.category(c) != "Mn"]
            if not base_chars:
                if orig_ends:
                    orig_ends[-1] = idx + 1
                continue
            for bc in base_chars:
                folded_chars.append(bc)
                orig_starts.append(idx)
                orig_ends.append(idx + 1)
        return "".join(folded_chars), orig_starts, orig_ends

    @staticmethod
    def normalize_text(text: str) -> str:
        """
        Unicode NFKC + punctuation folding, strip surrounding punctuation, case fold to uppercase.
        Preserves internal hyphens, underscores, slashes, and periods.
        """
        if not text:
            return ""

        # Step 1: Unicode NFKC & typographic punctuation folding
        folded = TagNormalizer.fold_punctuation(text)

        # Step 2: Uppercase folding
        upper = folded.upper().strip()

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
    def build_strict_boundary_regex(tag_query: str, case_sensitive: bool = False) -> re.Pattern:
        """
        Constructs a compiled regex that enforces strict word boundaries against
        unintended prefix/suffix alphanumeric expansion or sub-tag leakage.

        Section 3.4:
        Querying 'PT 001A' strictly rejects 'PT 001AB', 'PT 001A-1', or '10PT 001A'.

        Uses lookaround assertions:
        - Negative lookbehind: not preceded by [A-Z0-9] and not preceded by delimiter + [A-Z0-9]
        - Negative lookahead: not followed by [A-Z0-9] and not followed by delimiter + [A-Z0-9]
        """
        if case_sensitive:
            cleaned = re.sub(r"^[^\w]+|[^\w]+$", "", unicodedata.normalize("NFKC", tag_query).strip())
            parts = [re.escape(p) for p in TAG_SPLIT_REGEX.split(cleaned) if p]
            flags = 0
        else:
            norm = TagNormalizer.normalize_text(tag_query)
            parts = [re.escape(p) for p in TAG_SPLIT_REGEX.split(norm) if p]
            flags = re.IGNORECASE

        if not parts:
            # Fallback for single term
            escaped = re.escape(tag_query.strip())
            pattern = rf"(?<![A-Za-z0-9]){escaped}(?![A-Za-z0-9])"
            return re.compile(pattern, flags)

        # Build separator pattern between parts: allow space, hyphen, underscore, or none
        sep_pattern = r"[\s\-_]?"
        inner_pattern = sep_pattern.join(parts)

        # Boundary assertions:
        # 1. Negative lookbehind: not preceded by alphanumeric directly,
        #    and not preceded by alphanumeric + compound delimiter (e.g., '10-PT')
        # 2. Negative lookahead: not followed by alphanumeric directly (e.g., '001AB'),
        #    and not followed by compound delimiter + alphanumeric (e.g., '001A-1')
        pattern = (
            r"(?<![A-Za-z0-9])"
            r"(?<![A-Za-z0-9][\-_/])"
            rf"(?:{inner_pattern})"
            r"(?![A-Za-z0-9])"
            r"(?![\-_/][A-Za-z0-9])"
        )

        return re.compile(pattern, flags)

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

        # Strict ISA-5.1 sub-tag boundary assertions (matches Section 3.4 & test contract)
        pattern = (
            r"(?<![A-Z0-9])"
            r"(?<![A-Z0-9][\-_/])"
            rf"(?:{inner_pattern})"
            r"(?![A-Z0-9])"
            r"(?![\-_/][A-Z0-9])"
        )
        return re.compile(pattern, re.IGNORECASE)

    @staticmethod
    def build_confusion_universal_regex(tag_query: str) -> re.Pattern:
        """
        Builds a confusion-tolerant regex with alphanumeric-only word boundaries so
        OCR lookalikes embedded inside compound drawing numbers or slash-delimited
        tags (e.g. 'NAO331/U16/001' when querying 'NA0331') are still detected.
        """
        from pdfpack_common.matching import CONFUSION_MAP

        norm = TagNormalizer.normalize_text(tag_query)
        raw_parts = [p for p in TAG_SPLIT_REGEX.split(norm) if p]
        if not raw_parts:
            raw_parts = [TagNormalizer.fold_punctuation(tag_query).strip()]

        expanded_parts = []
        for p in raw_parts:
            part_regex = []
            for ch in p.upper():
                alts = CONFUSION_MAP.get(ch, set())
                if alts:
                    all_chars = sorted({ch, *alts})
                    escaped_chars = "".join(re.escape(c) for c in all_chars)
                    part_regex.append(f"[{escaped_chars}]")
                else:
                    part_regex.append(re.escape(ch))
            expanded_parts.append("".join(part_regex))

        sep_pattern = r"[\s\-_/.=]{0,2}"
        inner_pattern = sep_pattern.join(expanded_parts)
        return re.compile(rf"(?<![A-Z0-9])(?:{inner_pattern})(?![A-Z0-9])", re.IGNORECASE)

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

        # Regex detection (/pattern/, /pattern/i, regex:pattern)
        from pdfpack_common.regex_utils import is_regex_query

        if is_regex_query(s):
            return "REGEX"

        # Explicit quotes
        if (s.startswith('"') and s.endswith('"') and len(s) > 1) or (
            s.startswith("'") and s.endswith("'") and len(s) > 1
        ):
            return "PHRASE"

        # Boolean / Proximity operators (normalize parentheses so AND(A OR B) detects cleanly)
        upper_spaced = s.upper().replace("(", " ").replace(")", " ")
        if any(f" {op} " in f" {upper_spaced} " for op in ("AND", "OR", "NOT")) or re.search(r"\bNEAR(?:/\d+)?\b", upper_spaced):
            return "BOOLEAN"

        # Wildcards
        if "*" in s or "?" in s:
            return "WILDCARD"

        # Explicit engineering spec/range/comparator/tolerance syntax (keeps DN-50 / PT-001A as TAG)
        from pdfpack_common.spec_units import parse_spec_query

        if parse_spec_query(s, allow_implicit_pipe_or_value=False) is not None:
            return "SPEC_RANGE"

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
    def build_wildcard_regex(wildcard_query: str, case_sensitive: bool = False) -> re.Pattern:
        """
        Converts wildcard expressions like 'PT-*', '*001A', 'NA033*', 'NA033*001', 'TI-?001'
        into compiled regex with strict alphanumeric boundary protections.
        Allows '*' and '?' to span internal drawing/tag delimiters ('_', '-', '.', '/')
        and collapses consecutive '*' to avoid redundant backtracking.
        """
        q = re.sub(r"\*{2,}", "*", TagNormalizer.fold_punctuation(wildcard_query).strip())
        parts = []
        for char in q:
            if char == "*":
                parts.append(r"[A-Za-z0-9_\-./=]*")
            elif char == "?":
                parts.append(r"[A-Za-z0-9_\-./=]")
            else:
                parts.append(re.escape(char))

        inner = "".join(parts)
        prefix = r"(?<![A-Za-z0-9])" if q and (q[0].isalnum() or q[0] in "*?") else ""
        suffix = r"(?![A-Za-z0-9])" if q and (q[-1].isalnum() or q[-1] in "*?") else ""
        pattern = f"{prefix}{inner}{suffix}"
        flags = 0 if case_sensitive else re.IGNORECASE
        return re.compile(pattern, flags)

    @staticmethod
    def build_confusion_wildcard_regex(wildcard_query: str) -> re.Pattern:
        """
        Compiles a wildcard regex tolerant of common OCR lookalike characters
        (e.g. '0'<->'O'/'D'/'Q', '1'<->'I'/'L'/'T'/'|', '5'<->'S', '8'<->'B')
        and optional delimiters at letter/digit boundaries (e.g. 'NA033*' matches
        'NAO331/U16/001' and 'NA-0331/U16/001').
        """
        from pdfpack_common.matching import CONFUSION_MAP

        q = re.sub(r"\*{2,}", "*", TagNormalizer.fold_punctuation(wildcard_query).strip())
        parts: List[str] = []
        prev_alnum_type: Optional[str] = None
        for char in q:
            if char == "*":
                parts.append(r"[A-Za-z0-9_\-./=]*")
                prev_alnum_type = None
            elif char == "?":
                parts.append(r"[A-Za-z0-9_\-./=]")
                prev_alnum_type = None
            else:
                cur_type: Optional[str] = None
                if char.isalpha():
                    cur_type = "A"
                elif char.isdigit():
                    cur_type = "D"

                if prev_alnum_type is not None and cur_type is not None and prev_alnum_type != cur_type:
                    parts.append(r"[\s\-_/.]?")

                up = char.upper()
                alts = CONFUSION_MAP.get(up, set())
                if alts:
                    all_chars = sorted({up, *alts})
                    escaped_chars = "".join(re.escape(c) for c in all_chars)
                    parts.append(f"[{escaped_chars}]")
                else:
                    parts.append(re.escape(char))
                prev_alnum_type = cur_type

        inner = "".join(parts)
        prefix = r"(?<![A-Za-z0-9])" if q and (q[0].isalnum() or q[0] in "*?") else ""
        suffix = r"(?![A-Za-z0-9])" if q and (q[-1].isalnum() or q[-1] in "*?") else ""
        return re.compile(f"{prefix}{inner}{suffix}", re.IGNORECASE)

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
        clean_q = TagNormalizer.fold_punctuation(query).strip()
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
    def build_exact_word_regex(query: str, case_sensitive: bool = False) -> re.Pattern:
        """
        Strict boundary-safe regex matching the literal query without separator rewriting
        or OCR lookalikes (used by explicit SearchType.EXACT).
        """
        clean_q = TagNormalizer.fold_punctuation(query).strip()
        tokens = clean_q.split()
        if not tokens:
            return re.compile(re.escape(clean_q), 0 if case_sensitive else re.IGNORECASE)
        inner = r"\s+".join(re.escape(t) for t in tokens)
        prefix = r"(?<![A-Za-z0-9])" if re.match(r"^[A-Za-z0-9]", clean_q) else ""
        suffix = r"(?![A-Za-z0-9])" if re.search(r"[A-Za-z0-9]$", clean_q) else ""
        return re.compile(f"{prefix}{inner}{suffix}", 0 if case_sensitive else re.IGNORECASE)

    @staticmethod
    def classify_query_mode_detail(query: str) -> str:
        """
        Detailed query mode classification that distinguishes PROXIMITY from BOOLEAN
        for UI badges and telemetry while keeping detect_search_type backward-compatible.
        """
        s = query.strip()
        upper_spaced = s.upper().replace("(", " ").replace(")", " ")
        if re.search(r"\bNEAR(?:/\d+)?\b", upper_spaced) and not any(
            f" {op} " in f" {upper_spaced} " for op in ("AND", "OR", "NOT")
        ):
            return "PROXIMITY"
        return TagNormalizer.classify_query_type(query)

    @staticmethod
    def detect_search_type(query: str) -> str:
        """
        Infers the search type based on query syntax:
        - REGEX: enclosed in slashes (/.../) or prefixed with regex:
        - BOOLEAN: contains AND, OR, NOT, or NEAR/N
        - PHRASE: enclosed in quotes or multi-word natural text
        - WILDCARD: contains '*' or '?'
        - SPEC_RANGE: explicit range/comparator/tolerance (100..500, >=150 PSI)
        - TAG: Standard tag / identifier
        - WORD: general word / keyword
        """
        classified = TagNormalizer.classify_query_type(query)
        if classified in ("REGEX", "BOOLEAN", "WILDCARD", "PHRASE", "SPEC_RANGE"):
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

    DANGEROUS_REDOS_PATTERNS = [
        # Nested quantifiers e.g. (a+)+, (a|b+)+, (.*)*, (a+){2,}
        re.compile(r"\([^)]*[\+\*][^)]*\)[\+\*\{]"),
        # Adjacent/repeated quantifiers e.g. a**, a++
        re.compile(r"(\+|\*)\s*(\+|\*)"),
        # Backreferences (\1 .. \9) can trigger NP-complete matching
        re.compile(r"\\[1-9]"),
        # Overlapping/repeated alternation inside a quantified group e.g. (a|aa)+, (foo|fo)+
        re.compile(r"\([^)]*\|[^)]*\)[\+\*\{]"),
        # Quantifier followed by lazy/possessive stacking or braces nested
        re.compile(r"\{[0-9,]+\}\s*[\+\*\{]"),
    ]

    @classmethod
    def build_regex_pattern(cls, regex_query: str, case_sensitive: bool = False) -> re.Pattern:
        """
        Compiles a user regex pattern safely via AST ReDoS validation (pdfpack_common.regex_utils).
        Raises RegexValidationError (subclass of ValueError) on invalid or unsafe patterns.
        """
        from pdfpack_common.regex_utils import compile_safe_regex

        return compile_safe_regex(regex_query, case_sensitive=case_sensitive).pattern

    # --------------------------------------------------------------------------
    # Autocomplete & Lexicon Tokenization (All PDF Types)
    # --------------------------------------------------------------------------

    # Leading/trailing wrapper punctuation stripped during lexicon extraction.
    # Preserves meaningful engineering signs: '#', '+', '-', '"', '%', "'".
    _WRAPPER_LEADING_RE = re.compile(r"^[\(\[\{<\"'\u2018\u2019\u201c\u201d\u00ab\u00bb,:;!?•·—–=|\\`~^*]+")
    _WRAPPER_TRAILING_RE = re.compile(r"[\)\]\}>'\u2018\u2019\u201c\u201d\u00ab\u00bb,:;!?•·—–=|\\`~^*]+$")
    _COMPACT_STRIP_RE = re.compile(r"[\s\-_/.]+")
    _PURE_PUNCT_RE = re.compile(r"^[^0-9A-Za-zÀ-ÖØ-öø-ÿ]+$")
    _STRAY_LEAD_SIGN_RE = re.compile(r"^[+\-](?![0-9])")
    _VALID_TAG_SHAPE_RE = re.compile(
        r"^[A-Za-z0-9]{1,8}(?:[\-_/.][A-Za-z0-9]{1,8}){1,5}$"
    )
    _ENGINEERING_UNIT_OR_SPEC_RE = re.compile(
        r"^(?:#\d+[A-Za-z0-9\-/]*|[+\-]?\d+(?:[./]\d+)*(?:\"|'|%|°[CFK]?|[A-Za-z]{1,4})|[A-Za-z]+&[A-Za-z]+)$"
    )
    _REPEATED_CHAR_RE = re.compile(r"^(.)\1{4,}$")
    # Control / replacement / private-use characters from corrupted PDF CMaps
    _CORRUPT_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd\ue000-\uf8ff]")

    # Region kinds whose whole string is a composite block/sentence rather than an atomic word/tag
    _COMPOSITE_REGION_KINDS = {"BLOCK", "TABLE_ROW", "ANNOTATION", "TABLE_CELL"}

    @classmethod
    def normalize_suggest_term(cls, token: str) -> str:
        """
        Normalizes a single candidate token for lexicon storage & prefix search.
        Preserves engineering signs (#101, 3/4\", 100%, +24V, -25.0, P&ID, PT-001A)
        and Unicode letters (accented European/technical words).
        Returns '' if the token is noise, corrupted, or unusable.
        """
        if not token:
            return ""
        nfkc = unicodedata.normalize("NFKC", token).strip()
        if not nfkc or cls._CORRUPT_CHAR_RE.search(nfkc):
            return ""

        # Strip surrounding wrapper punctuation (parens, commas, colons, quotes)
        # without breaking balanced internal parentheses/brackets like 'NET(M)'.
        cleaned = cls._WRAPPER_LEADING_RE.sub("", nfkc)
        while cleaned:
            m = cls._WRAPPER_TRAILING_RE.search(cleaned)
            if not m:
                break
            tail = m.group(0)
            if tail.endswith(")") and cleaned.count("(") == cleaned.count(")") and "(" in cleaned:
                # Keep balanced closing paren; strip only punctuation after it if any
                break
            if tail.endswith("]") and cleaned.count("[") == cleaned.count("]") and "[" in cleaned:
                break
            cleaned = cleaned[: m.start()].strip()

        # Trim stray leading/trailing hyphens or slashes when not part of a signed number/spec
        cleaned = cls._STRAY_LEAD_SIGN_RE.sub("", cleaned)
        while cleaned.endswith(("-", "_", "/", "\\", "&")) and len(cleaned) > 1:
            cleaned = cleaned[:-1]
        while cleaned.startswith(("_", "/", "\\", "&", ".")) and len(cleaned) > 1:
            cleaned = cleaned[1:]

        # Trim trailing single period (end of sentence) unless it looks like a decimal/version
        if cleaned.endswith(".") and not re.search(r"\d\.$", cleaned):
            cleaned = cleaned.rstrip(".")

        # Balance trailing unmatched inch quote (keep 3/4", strip stray VALVE")
        if cleaned.endswith('"') and not re.match(r"^\d+(?:[./]\d+)?\"$", cleaned):
            cleaned = cleaned.rstrip('"')

        if not cleaned or len(cleaned) < 2:
            return ""

        if cls._PURE_PUNCT_RE.match(cleaned):
            return ""

        if cls._REPEATED_CHAR_RE.match(cleaned):
            return ""

        upper = cleaned.upper()
        # Reject absurdly long unspaced prose/CAD blobs (not valid engineering tags)
        if len(upper) > 40 and not cls._VALID_TAG_SHAPE_RE.match(upper):
            return ""
        if len(upper) > 64:
            return ""

        return upper

    @classmethod
    def compact_suggest_term(cls, term_norm: str) -> str:
        """Strips spaces and internal tag delimiters for separator-agnostic matching (PT001 -> PT-001A)."""
        return cls._COMPACT_STRIP_RE.sub("", term_norm.upper())

    _OCR_SKELETON_TABLE = str.maketrans({
        "O": "0",
        "D": "0",
        "Q": "0",
        "I": "1",
        "L": "1",
        "T": "1",
        "|": "1",
        "Z": "2",
        "E": "3",
        "£": "3",
        "€": "3",
        "S": "5",
        "G": "6",
        "C": "6",
        "¢": "6",
        "B": "8",
        "U": "V",
    })

    _SKELETON_STRIP_RE = re.compile(r"[\s\-_/.='\"+]+")

    @classmethod
    def ocr_skeleton(cls, text: str) -> str:
        """
        Folds visually confusable OCR characters and punctuation/dashes/quotes into a
        canonical skeleton key for O(log V) index lookups (e.g. 'PT-O01A' and 'PT-001A'
        -> 'P1001A'; 'NA0331/01—-03' and 'NA0331/01-03' -> 'NA03310103';
        '+R3=RL13' and '+R3-RL13' -> 'R3R113'; 'F.O’MAHONY' and 'F.O'MAHONY' -> 'F0MAH0NY').
        Exact verification is still performed via confusion regex / ISA-5.1 rules.
        """
        folded = cls.fold_diacritics(cls.fold_punctuation(text or "")).upper()
        compact = cls._SKELETON_STRIP_RE.sub("", folded)
        return compact.translate(cls._OCR_SKELETON_TABLE)

    @classmethod
    def classify_suggest_kind(cls, term_norm: str) -> str:
        """Maps query classifier categories into compact lexicon kinds: TAG | WORD | NUMBER | SPEC."""
        qtype = cls.classify_query_type(term_norm)
        if qtype == "TAG":
            return "TAG"
        if qtype == "NUMBER":
            return "NUMBER"
        if qtype == "SPEC / SYMBOL":
            return "SPEC"
        if cls._VALID_TAG_SHAPE_RE.match(term_norm) and any(c.isdigit() for c in term_norm):
            return "TAG"
        if cls._ENGINEERING_UNIT_OR_SPEC_RE.match(term_norm) and not term_norm.isalpha():
            return "SPEC"
        return "WORD"

    @classmethod
    def _clean_display_term(cls, raw_token: str, term_norm: str, term_kind: str) -> str:
        """Produces a clean, readable display string for the dropdown."""
        if term_kind in ("TAG", "SPEC", "NUMBER"):
            return term_norm
        nfkc = unicodedata.normalize("NFKC", raw_token).strip()
        cleaned = cls._WRAPPER_LEADING_RE.sub("", nfkc)
        cleaned = cls._WRAPPER_TRAILING_RE.sub("", cleaned).strip()
        cleaned = cls._STRAY_LEAD_SIGN_RE.sub("", cleaned)
        while cleaned.endswith(("-", "_", "/", "\\", "&", ".")) and len(cleaned) > 1:
            cleaned = cleaned[:-1]
        while cleaned.startswith(("_", "/", "\\", "&", ".")) and len(cleaned) > 1:
            cleaned = cleaned[1:]
        if not cleaned or len(cleaned) != len(term_norm):
            return term_norm
        # Preserve original mixed/title case, keep ALL-CAPS words clean
        return cleaned

    @classmethod
    def _is_suspect_cad_blob(cls, term_norm: str) -> bool:
        """
        Detects legacy concatenated CAD/prose blobs like 'VALVESCHEDULE', 'DONOTCONFLATE',
        'TRANSMITTERPT_001A', 'TRANSMITTER[PT-001ASPEC', 'CALIBRATIONCERTIFICATE-TRANSMITTER',
        '10-FV-102BFEEDWATERCONTROLVALVEPID-4001', 'FACILITYSPECIFICATION:HYDROCARBONPROCESSINGUNIT4B'.
        """
        # Internal unmatched brackets/braces are always stitched debris
        if (
            term_norm.count("(") != term_norm.count(")")
            or term_norm.count("[") != term_norm.count("]")
            or any(ch in term_norm for ch in "{}")
        ):
            return True
        if len(term_norm) <= 22:
            # Even short stitched blobs containing tag-like suffix glued to long prose (e.g. RANGESUCTION0-25)
            return False
        if cls._VALID_TAG_SHAPE_RE.match(term_norm):
            return False
        # Pure long alpha string without spaces or hyphens (>22 chars) is almost always stitched prose
        if term_norm.isalpha() and len(term_norm) > 22:
            return True
        # Mixed colon/punctuation concatenation inside a long single token
        if ":" in term_norm and len(term_norm) > 20:
            return True
        # Long token (>22 chars) with any segment > 10 chars is glued prose/tag debris
        parts = [p for p in re.split(r"[\-_/.]+", term_norm) if p]
        if any(len(p) > 10 for p in parts):
            return True
        return False

    @classmethod
    def extract_suggest_tokens(
        cls,
        raw_text: str,
        normalized_text: str = "",
        region_kind: Optional[str] = None,
    ) -> List[dict]:
        """
        Extracts clean, ranked-ready lexicon entries from a PageTextRegion.
        Works across all PDF types: native digital prose, scanned OCR, CAD/P&ID tags,
        table cells, annotations, specs, numbers, and Unicode text.

        Returns list of dicts:
          {term_norm, term_compact, display_term, term_kind}
        """
        text = (raw_text or normalized_text or "").strip()
        if not text:
            return []

        results: List[dict] = []
        seen: Set[str] = set()

        # Always skip whole multi-word composite strings as a single lexicon entry;
        # split them into atomic tokens instead (works for legacy DB backfill too).
        has_whitespace = any(ch.isspace() for ch in text)
        is_composite = (region_kind in cls._COMPOSITE_REGION_KINDS) or has_whitespace

        # Legacy safeguard: ignore stitched CAD blobs that aren't genuine tags
        if region_kind == "TAG_STITCHED":
            norm_stitched = cls.normalize_suggest_term(text)
            if not norm_stitched or cls._is_suspect_cad_blob(norm_stitched):
                return []
            if not (cls._VALID_TAG_SHAPE_RE.match(norm_stitched) or (
                any(c.isalpha() for c in norm_stitched)
                and any(c.isdigit() for c in norm_stitched)
                and len(norm_stitched) <= 24
            )):
                return []

        if not is_composite:
            # Strip outer wrapper punctuation (e.g. [PT-001A], (VALVE)) before checking
            # for internal unmatched brackets/debris so valid bracketed tags stay indexed.
            stripped_for_check = cls.normalize_suggest_term(text)
            if not stripped_for_check or cls._is_suspect_cad_blob(stripped_for_check):
                return []
            candidates = [text]
            # For colon/slash-glued prose like 'SPEC:UNIT' or 'PUMP/VALVE' (when NOT a numeric fraction/tag)
            if ":" in text and not re.match(r"^\d+:\d+$", text):
                candidates.extend(part for part in text.split(":") if part.strip())
            elif "/" in text and not re.search(r"\d", text) and len(text) > 5:
                candidates.extend(part for part in text.split("/") if part.strip())
        else:
            # Split composite blocks/rows/annotations into individual whitespace tokens
            candidates = [part for part in re.split(r"[\s,;()\[\]{}]+", text) if part.strip()]

        for cand in candidates:
            term_norm = cls.normalize_suggest_term(cand)
            if not term_norm or term_norm in seen:
                continue
            if cls._is_suspect_cad_blob(term_norm):
                continue
            # Also drop legacy glued '-TRANSMITTER' or 'TRANSMITTERPT_001A' after normalization
            if re.match(r"^[A-Z]{8,}[A-Z0-9]*_[A-Z0-9]+$", term_norm):
                continue
            seen.add(term_norm)
            term_kind = cls.classify_suggest_kind(term_norm)
            term_compact = cls.compact_suggest_term(term_norm)
            display_term = cls._clean_display_term(cand, term_norm, term_kind)
            results.append({
                "term_norm": term_norm,
                "term_compact": term_compact,
                "display_term": display_term,
                "term_kind": term_kind,
            })

        return results

    @classmethod
    def extract_effective_suggest_token(cls, raw_query: str) -> Tuple[str, bool]:
        """
        Determines the effective token to autocomplete from the user's input.
        Supports all search modes:
        - Single term, wildcard (PT-*), or regex (/pattern/ or regex:pattern): match whole query.
        - Two-part tag prefix (e.g. 'PT 001' or 'PT-001'): match whole tag.
        - Multi-word phrase or boolean expression (e.g. 'BALL VA', 'PT-001A AND VA*'):
          match trailing token so selecting a suggestion splices it cleanly in place.

        Returns (effective_token, is_trailing_token_mode).
        """
        s = (raw_query or "").strip()
        if not s:
            return ("", False)

        # Full regex queries (/pattern/ or regex:pattern)
        if s.lower().startswith("regex:") and len(s) > 6:
            return (s, False)
        if s.startswith("/") and len(s) >= 3:
            return (s if s.endswith("/") else f"{s}/", False)

        # Don't suggest while user ends on a trailing space (finished typing that token)
        if raw_query.endswith(" "):
            return ("", False)

        tokens = [t for t in re.split(r"\s+", s) if t]
        if not tokens:
            return ("", False)

        if len(tokens) == 1:
            tok = tokens[0].lstrip("\"'(")
            if tok.upper() in ("AND", "OR", "NOT"):
                return ("", False)
            return (tok, False)

        # Two-token tag prefix like "PT 001" or "FV 10" -> match whole tag
        if (
            len(tokens) == 2
            and re.match(r"^[A-Za-z]{1,4}$", tokens[0])
            and re.match(r"^[0-9][A-Za-z0-9*?]*$", tokens[1])
        ):
            return (s, False)

        # Multi-word phrase or boolean query -> autocomplete trailing token
        last = tokens[-1].lstrip("\"'(")
        if last.upper() in ("AND", "OR", "NOT") or re.match(r"^NEAR/\d+$", last, re.IGNORECASE):
            return ("", False)
        return (last, True)

