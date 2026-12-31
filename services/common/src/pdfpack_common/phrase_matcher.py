"""
PDFpack Spatial Phrase, Hyphenated Line-Break & Multi-Part ISA-5.1 Bubble Reassembly Engine.
- Word-boundary token matching (prevents 'BALL VALVE' matching 'BASEBALL VALVES')
- OCR confusion and Damerau-Levenshtein fuzzy phrase tolerance (strict tier ceilings)
- Hyphenated line-break reassembly ('FEED-' + 'WATER' -> 'FEEDWATER')
- O(N) dict-indexed 2/3/4-part stacked instrument bubble matching across 0/90/180/270 deg
"""

from __future__ import annotations

import math
import re
from typing import Dict, List, Optional, Set, Tuple

from pdfpack_common.fuzzy import damerau_levenshtein_distance
from pdfpack_common.matching import is_confusion_match
from pdfpack_common.models import (
    BoundingBox,
    MatchTier,
    MatchTierConfidence,
    PageTextRegion,
    SearchHit,
)
from pdfpack_common.normalizer import TagNormalizer

_COMPOSITE_KINDS = {"BLOCK", "TABLE_ROW"}


def _word_boundary_regex(token: str, case_sensitive: bool) -> re.Pattern[str]:
    prefix = r"(?<![A-Za-z0-9])" if token and token[0].isalnum() else ""
    suffix = r"(?![A-Za-z0-9])" if token and token[-1].isalnum() else ""
    flags = 0 if case_sensitive else re.IGNORECASE
    return re.compile(f"{prefix}{re.escape(token)}{suffix}", flags)


def compile_phrase_patterns(
    tokens: List[str],
    case_sensitive: bool = False,
) -> Tuple[Optional[re.Pattern[str]], List[re.Pattern[str]]]:
    """Pre-compiles full phrase regex and per-token word-boundary regexes once per request."""
    if not tokens:
        return None, []
    folded_tokens = [TagNormalizer.fold_punctuation(t) for t in tokens]
    clean_phrase = " ".join(folded_tokens)
    prefix = r"(?<![A-Za-z0-9])" if clean_phrase and clean_phrase[0].isalnum() else ""
    suffix = r"(?![A-Za-z0-9])" if clean_phrase and clean_phrase[-1].isalnum() else ""
    phrase_re = re.compile(
        f"{prefix}" + r"\s+".join(re.escape(t) for t in folded_tokens) + f"{suffix}",
        0 if case_sensitive else re.IGNORECASE,
    )
    boundary_rxs = [_word_boundary_regex(t, case_sensitive=case_sensitive) for t in tokens]
    return phrase_re, boundary_rxs


def _join_hyphen_pair(r1: PageTextRegion, r2: PageTextRegion) -> Optional[Tuple[str, str, str]]:
    """
    Rejoins a line-break hyphenated or soft-hyphenated pair (e.g. 'FEED-' / 'FEED\u00ad' /
    'FEED\u2010' + 'WATER'). Returns (joined, t1_folded, t2_folded) or None.
    """
    raw_t1 = (r1.raw_text or "").strip()
    is_soft_hyph = raw_t1.endswith("\u00ad")
    t1 = TagNormalizer.fold_punctuation(raw_t1)
    if not is_soft_hyph and not t1.endswith("-"):
        return None
    if len(t1) < (1 if is_soft_hyph else 2):
        return None
    t2 = TagNormalizer.fold_punctuation((r2.raw_text or "").strip()).strip(",;:.)")
    if not t2 or not _pair_is_spatially_adjacent(r1, r2):
        return None
    joined = f"{t1}{t2}" if is_soft_hyph else f"{t1[:-1]}{t2}"
    return joined, t1, t2


def _match_token_against_region(
    target_token: str,
    region: PageTextRegion,
    *,
    case_sensitive: bool,
    allow_confusion: bool,
    allow_fuzzy: bool,
    fuzzy_max_distance: int,
    boundary_rx: re.Pattern[str],
) -> Optional[Tuple[str, int]]:
    """
    Returns (match_kind, edit_distance) where match_kind in ('EXACT', 'CONFUSION', 'FUZZY'),
    or None if no boundary-safe match exists.
    """
    raw = region.raw_text or ""
    norm = region.normalized_text or ""
    if boundary_rx.search(raw):
        return ("EXACT", 0)
    if not case_sensitive and norm and boundary_rx.search(norm):
        return ("EXACT", 0)

    # Check single-token comparisons against raw/norm
    clean_r = raw.strip(" ,;:()[]{}\"'")
    t_cmp = target_token if case_sensitive else target_token.upper()
    r_cmp = clean_r if case_sensitive else clean_r.upper()
    if t_cmp == r_cmp:
        return ("EXACT", 0)

    if allow_confusion and not case_sensitive and len(t_cmp) >= 2 and abs(len(r_cmp) - len(t_cmp)) <= 1:
        if is_confusion_match(t_cmp, r_cmp):
            return ("CONFUSION", 0)

    if allow_fuzzy and len(t_cmp) >= 4:
        eff_max = 1 if len(t_cmp) <= 5 else max(1, min(2, fuzzy_max_distance))
        if abs(len(r_cmp) - len(t_cmp)) <= eff_max:
            d = damerau_levenshtein_distance(t_cmp, r_cmp, max_dist=eff_max)
            if d <= eff_max:
                return ("FUZZY", d)

    return None


def _pair_is_spatially_adjacent(prev_reg: PageTextRegion, candidate: PageTextRegion) -> bool:
    """Checks tight directional adjacency along horizontal (0/180) or vertical (90/270) lines."""
    max_h = max(prev_reg.bbox.height, candidate.bbox.height, 4.0)
    max_w = max(prev_reg.bbox.width, candidate.bbox.width, 4.0)

    # Horizontal reading flow (LTR 0° or RTL 180°)
    same_horiz = abs(candidate.bbox.y - prev_reg.bbox.y) <= (max_h * 0.85)
    if same_horiz:
        gap_ltr = candidate.bbox.x - (prev_reg.bbox.x + prev_reg.bbox.width)
        gap_rtl = prev_reg.bbox.x - (candidate.bbox.x + candidate.bbox.width)
        if (-max_h * 0.5 <= gap_ltr <= max_h * 8.0) or (-max_h * 0.5 <= gap_rtl <= max_h * 8.0):
            return True

    # Vertical reading flow (90° / 270°)
    same_vert = abs(candidate.bbox.x - prev_reg.bbox.x) <= (max_w * 0.85)
    if same_vert:
        gap_ttb = prev_reg.bbox.y - (candidate.bbox.y + candidate.bbox.height)
        gap_btt = candidate.bbox.y - (prev_reg.bbox.y + prev_reg.bbox.height)
        if (-max_w * 0.5 <= gap_ttb <= max_w * 8.0) or (-max_w * 0.5 <= gap_btt <= max_w * 8.0):
            return True

    # Allow clean single-line wrap (next baseline down with modest vertical gap)
    y_drop = prev_reg.bbox.y - (candidate.bbox.y + candidate.bbox.height)
    if -max_h * 0.5 <= y_drop <= max_h * 2.2 and (candidate.reading_order - prev_reg.reading_order) <= 2:
        return True

    return False


def _pair_is_bubble_adjacent(r1: PageTextRegion, r2: PageTextRegion) -> bool:
    """Checks 4-angle cardinal alignment or tight circular radial proximity inside an ISA-5.1 bubble."""
    cx1 = r1.bbox.x + r1.bbox.width / 2.0
    cy1 = r1.bbox.y + r1.bbox.height / 2.0
    cx2 = r2.bbox.x + r2.bbox.width / 2.0
    cy2 = r2.bbox.y + r2.bbox.height / 2.0

    max_h = max(r1.bbox.height, r2.bbox.height, 4.0)
    max_w = max(r1.bbox.width, r2.bbox.width, 4.0)
    max_dim = max(max_h, max_w)

    y_gap_std = r1.bbox.y - (r2.bbox.y + r2.bbox.height)
    y_gap_inv = r2.bbox.y - (r1.bbox.y + r1.bbox.height)
    x_gap_ltr = r2.bbox.x - (r1.bbox.x + r1.bbox.width)
    x_gap_rtl = r1.bbox.x - (r2.bbox.x + r2.bbox.width)

    if (-0.5 * max_h <= y_gap_std <= 2.5 * max_h) and abs(cx1 - cx2) <= max_w * 0.9:
        return True
    if (-0.5 * max_h <= y_gap_inv <= 2.5 * max_h) and abs(cx1 - cx2) <= max_w * 0.9:
        return True
    if (-0.5 * max_w <= x_gap_ltr <= 2.5 * max_w) and abs(cy1 - cy2) <= max_h * 0.9:
        return True
    if (-0.5 * max_w <= x_gap_rtl <= 2.5 * max_w) and abs(cy1 - cy2) <= max_h * 0.9:
        return True

    center_dist = math.hypot(cx1 - cx2, cy1 - cy2)
    return center_dist <= (max_dim * 2.2) and (
        abs(cx1 - cx2) <= max_dim * 1.2 or abs(cy1 - cy2) <= max_dim * 1.2
    )


class PhraseMatcher:
    """
    Finds multi-word phrases, hyphenated line-breaks, and stacked ISA-5.1 bubble tags
    across word regions on a document page.
    """

    @classmethod
    def find_phrase_hits_on_page(
        cls,
        page_number: int,
        regions: List[PageTextRegion],
        phrase_query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
        include_fuzzy: bool = False,
        fuzzy_max_distance: int = 1,
        single_word_hyphen_only: bool = False,
        phrase_re: Optional[re.Pattern[str]] = None,
        boundary_rxs: Optional[List[re.Pattern[str]]] = None,
    ) -> List[SearchHit]:
        hits: List[SearchHit] = []
        tokens = TagNormalizer.parse_phrase_tokens(phrase_query)
        if not tokens:
            return hits

        is_multi_token = len(tokens) > 1
        if phrase_re is None:
            phrase_re, compiled_bounds = compile_phrase_patterns(tokens, case_sensitive=case_sensitive)
            if boundary_rxs is None:
                boundary_rxs = compiled_bounds
        assert phrase_re is not None

        # 1. Single-region full phrase match (boundary-safe; stores exact span for composites)
        if not single_word_hyphen_only:
            for r in regions:
                raw_text = r.raw_text or ""
                match = phrase_re.search(raw_text)
                if not match and raw_text:
                    folded_raw = TagNormalizer.fold_punctuation(raw_text)
                    if folded_raw != raw_text:
                        match = phrase_re.search(folded_raw)
                if not match and not case_sensitive and r.normalized_text:
                    match = phrase_re.search(r.normalized_text)
                if not match:
                    continue

                source_is_native = (r.source_type.upper() == "NATIVE")
                tier = MatchTier.EXACT_NATIVE if source_is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    continue

                matched_span = match.group(0)
                conf = (
                    MatchTierConfidence.EXACT_NATIVE
                    if tier == MatchTier.EXACT_NATIVE
                    else MatchTierConfidence.EXACT_OCR
                )
                hits.append(
                    SearchHit(
                        page_number=page_number,
                        match_tier=tier,
                        matched_text=r.raw_text if r.region_kind not in _COMPOSITE_KINDS else matched_span,
                        confidence=round(conf, 2),
                        bbox=r.bbox,
                        context_snippet=f"PHRASE [{matched_span}] FOUND ON PAGE {page_number}",
                        matched_tokens=tokens,
                        is_phrase=is_multi_token,
                        source_type="NATIVE" if source_is_native else "OCR",
                        region_kind=r.region_kind,
                    )
                )

        # 2. Hyphenated line-break reassembly for single-word queries (e.g. 'FEED-' + 'WATER')
        atomic_sorted = sorted(
            [r for r in regions if r.region_kind not in _COMPOSITE_KINDS and (r.raw_text or "").strip()],
            key=lambda reg: reg.reading_order,
        )
        if len(tokens) == 1 and len(tokens[0]) >= 5:
            target_cmp = tokens[0] if case_sensitive else tokens[0].upper()
            for i in range(len(atomic_sorted) - 1):
                r1 = atomic_sorted[i]
                r2 = atomic_sorted[i + 1]
                pair = _join_hyphen_pair(r1, r2)
                if pair is None:
                    continue
                joined, t1, t2 = pair
                joined_cmp = joined if case_sensitive else joined.upper()
                if joined_cmp == target_cmp:
                    all_native = (r1.source_type.upper() == "NATIVE" and r2.source_type.upper() == "NATIVE")
                    tier = MatchTier.NORMALIZED_VARIANT if MatchTier.NORMALIZED_VARIANT in allowed_modes else (
                        MatchTier.EXACT_NATIVE if all_native else MatchTier.EXACT_OCR
                    )
                    if tier in allowed_modes:
                        union_bbox = _union_bbox([r1, r2])
                        hits.append(
                            SearchHit(
                                page_number=page_number,
                                match_tier=tier,
                                matched_text=f"{t1}{t2}",
                                confidence=round(
                                    MatchTierConfidence.NORMALIZED_VARIANT if tier == MatchTier.NORMALIZED_VARIANT else MatchTierConfidence.EXACT_OCR,
                                    2,
                                ),
                                bbox=union_bbox,
                                context_snippet=f"HYPHENATED [{t1}{t2}] ON PAGE {page_number}",
                                matched_tokens=[t1, t2],
                                is_phrase=False,
                                source_type="NATIVE" if all_native else "OCR",
                                region_kind=r1.region_kind,
                            )
                        )
            return hits

        if len(tokens) <= 1:
            return hits

        # 3. Multi-region atomic sequence matching (boundary-safe + OCR confusion + fuzzy + hyphen-aware)
        allow_confusion = (MatchTier.OCR_CONFUSION in allowed_modes) and not case_sensitive
        allow_fuzzy = include_fuzzy and (MatchTier.FUZZY_CANDIDATE in allowed_modes)
        allow_hyphen_stitch = MatchTier.NORMALIZED_VARIANT in allowed_modes
        norm_tokens = [
            t if case_sensitive else (TagNormalizer.normalize_text(t).upper() or t.upper())
            for t in tokens
        ]
        eff_boundary_rxs = (
            boundary_rxs
            if (boundary_rxs is not None and len(boundary_rxs) == len(tokens))
            else [_word_boundary_regex(t, case_sensitive=case_sensitive) for t in tokens]
        )

        def _match_hyphen_pair(
            target_token: str,
            idx_pos: int,
            regs_sorted: List[PageTextRegion],
        ) -> Optional[Tuple[PageTextRegion, PageTextRegion, str]]:
            if not allow_hyphen_stitch or len(target_token) < 5 or idx_pos + 1 >= len(regs_sorted):
                return None
            r1 = regs_sorted[idx_pos]
            r2 = regs_sorted[idx_pos + 1]
            pair = _join_hyphen_pair(r1, r2)
            if pair is None:
                return None
            joined, _t1, _t2 = pair
            j_cmp = joined if case_sensitive else joined.upper()
            t_cmp = target_token if case_sensitive else target_token.upper()
            if j_cmp == t_cmp:
                return (r1, r2, "NORMALIZED")
            if allow_confusion and not case_sensitive and is_confusion_match(t_cmp, j_cmp):
                return (r1, r2, "CONFUSION")
            return None

        n_reg = len(atomic_sorted)
        num_tokens = len(norm_tokens)
        for i in range(n_reg):
            used_hyphen = False
            used_confusion = False
            used_fuzzy = False
            max_edit = 0
            first_match = _match_token_against_region(
                norm_tokens[0],
                atomic_sorted[i],
                case_sensitive=case_sensitive,
                allow_confusion=allow_confusion,
                allow_fuzzy=allow_fuzzy,
                fuzzy_max_distance=fuzzy_max_distance,
                boundary_rx=eff_boundary_rxs[0],
            )
            if first_match is not None:
                matched_regions = [atomic_sorted[i]]
                used_confusion = (first_match[0] == "CONFUSION")
                used_fuzzy = (first_match[0] == "FUZZY")
                max_edit = first_match[1]
                current_idx = i
                matched_tok_count = 1
            else:
                h_pair = _match_hyphen_pair(norm_tokens[0], i, atomic_sorted)
                if h_pair is None:
                    continue
                matched_regions = [h_pair[0], h_pair[1]]
                used_hyphen = True
                used_confusion = (h_pair[2] == "CONFUSION")
                current_idx = i + 1
                matched_tok_count = 1

            match_success = True

            for t_idx in range(1, num_tokens):
                next_found = False
                for lookahead in range(current_idx + 1, min(current_idx + 4, n_reg)):
                    candidate = atomic_sorted[lookahead]
                    if not _pair_is_spatially_adjacent(matched_regions[-1], candidate):
                        continue
                    res = _match_token_against_region(
                        norm_tokens[t_idx],
                        candidate,
                        case_sensitive=case_sensitive,
                        allow_confusion=allow_confusion,
                        allow_fuzzy=allow_fuzzy,
                        fuzzy_max_distance=fuzzy_max_distance,
                        boundary_rx=eff_boundary_rxs[t_idx],
                    )
                    if res is not None:
                        matched_regions.append(candidate)
                        if res[0] == "CONFUSION":
                            used_confusion = True
                        elif res[0] == "FUZZY":
                            used_fuzzy = True
                            max_edit = max(max_edit, res[1])
                        current_idx = lookahead
                        matched_tok_count += 1
                        next_found = True
                        break
                    h_pair = _match_hyphen_pair(norm_tokens[t_idx], lookahead, atomic_sorted)
                    if h_pair is not None:
                        matched_regions.extend([h_pair[0], h_pair[1]])
                        used_hyphen = True
                        if h_pair[2] == "CONFUSION":
                            used_confusion = True
                        current_idx = lookahead + 1
                        matched_tok_count += 1
                        next_found = True
                        break
                    # Never skip over an intervening alphanumeric word in a phrase.
                    # Only step past pure punctuation separators or overlapping duplicate regions.
                    cand_raw = (candidate.raw_text or "").strip()
                    prev_reg = matched_regions[-1]
                    is_overlapping_dup = (
                        abs(candidate.bbox.x - prev_reg.bbox.x) <= max(2.0, prev_reg.bbox.height * 0.35)
                        and abs(candidate.bbox.y - prev_reg.bbox.y) <= max(2.0, prev_reg.bbox.height * 0.35)
                    )
                    if any(ch.isalnum() for ch in cand_raw) and not is_overlapping_dup:
                        break
                if not next_found:
                    match_success = False
                    break

            if not (match_success and matched_tok_count == num_tokens):
                continue

            union_bbox = _union_bbox(matched_regions)
            all_native = all(r.source_type.upper() == "NATIVE" for r in matched_regions)
            if used_fuzzy:
                tier = MatchTier.FUZZY_CANDIDATE
                conf = MatchTierConfidence.FUZZY_CANDIDATE if max_edit <= 1 else MatchTierConfidence.FUZZY_DISTANCE_2
            elif used_confusion:
                tier = MatchTier.OCR_CONFUSION
                conf = MatchTierConfidence.OCR_CONFUSION
            elif used_hyphen:
                tier = MatchTier.NORMALIZED_VARIANT
                conf = MatchTierConfidence.NORMALIZED_VARIANT
            else:
                tier = MatchTier.EXACT_NATIVE if all_native else MatchTier.EXACT_OCR
                conf = MatchTierConfidence.EXACT_NATIVE if all_native else MatchTierConfidence.EXACT_OCR

            if tier in allowed_modes:
                matched_str = " ".join(r.raw_text for r in matched_regions)
                hits.append(
                    SearchHit(
                        page_number=page_number,
                        match_tier=tier,
                        matched_text=matched_str,
                        confidence=round(conf, 2),
                        bbox=union_bbox,
                        context_snippet=f"PHRASE [{matched_str}] FOUND ON PAGE {page_number}",
                        matched_tokens=tokens,
                        is_phrase=True,
                        source_type="NATIVE" if all_native else "OCR",
                        region_kind=matched_regions[0].region_kind,
                        edit_distance=max_edit if used_fuzzy else 0,
                        requires_verification=False,
                    )
                )

        return hits

    @classmethod
    def find_stacked_bubble_hits_on_page(
        cls,
        page_number: int,
        regions: List[PageTextRegion],
        tag_query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
    ) -> List[SearchHit]:
        """
        O(N) dict-indexed detection of 2, 3, or 4-part vertically stacked or rotated
        ISA-5.1 instrument balloon tags (e.g. 'PT / 001A', '10 / FV / 102B') across
        0°, 90°, 180°, and 270°, with optional OCR lookalike tolerance (e.g. 'PT / O01A').
        """
        hits: List[SearchHit] = []
        norm_query = TagNormalizer.normalize_text(tag_query)
        parts = [p for p in re.split(r"[\s\-_/.]+", norm_query) if p]
        if not (2 <= len(parts) <= 4):
            return hits
        # Require at least one numeric component so hyphenated prose (e.g. 'Fluke-root')
        # never matches adjacent words as a stacked ISA-5.1 instrument bubble.
        if not any(any(ch.isdigit() for ch in p) for p in parts):
            return hits

        allow_confusion = (MatchTier.OCR_CONFUSION in allowed_modes) and not case_sensitive

        # Index atomic regions by normalized text and OCR skeleton for O(1) part lookup
        exact_index: Dict[str, List[PageTextRegion]] = {}
        skel_index: Dict[str, List[PageTextRegion]] = {}
        for r in regions:
            if r.region_kind in _COMPOSITE_KINDS:
                continue
            raw_tok = (r.raw_text or "").strip()
            # Skip mixed-case or lowercase alphabetic prose words (e.g. 'Page', 'in', 'root')
            if raw_tok.isalpha() and any(ch.islower() for ch in raw_tok):
                continue
            r_norm = r.normalized_text if case_sensitive else (r.normalized_text or "").upper()
            r_raw = r.raw_text if case_sensitive else (r.raw_text or "").upper()
            if r_norm:
                exact_index.setdefault(r_norm, []).append(r)
            if r_raw and r_raw != r_norm:
                exact_index.setdefault(r_raw, []).append(r)
            if allow_confusion and r_norm:
                sk = TagNormalizer.ocr_skeleton(r_norm)
                if sk:
                    skel_index.setdefault(sk, []).append(r)

        def _candidates_for(part: str) -> List[Tuple[PageTextRegion, bool]]:
            key = part if case_sensitive else part.upper()
            exact_regs = exact_index.get(key, [])
            seen_ids = {r.id for r in exact_regs}
            out: List[Tuple[PageTextRegion, bool]] = [(r, False) for r in exact_regs]
            if allow_confusion:
                sk = TagNormalizer.ocr_skeleton(part)
                for r in skel_index.get(sk, []):
                    if r.id in seen_ids:
                        continue
                    if is_confusion_match(part, r.normalized_text or r.raw_text):
                        seen_ids.add(r.id)
                        out.append((r, True))
            return out

        part_candidates = [_candidates_for(p) for p in parts]
        if any(not cands for cands in part_candidates):
            return hits

        # DFS over short chains (depth <= 4) with tight spatial bubble adjacency
        seen_chains: Set[Tuple[str, ...]] = set()

        def _dfs(idx: int, chain: List[PageTextRegion], used_ids: Set, has_confusion: bool) -> None:
            if idx == len(parts):
                sig = tuple(sorted(str(r.id) for r in chain))
                if sig in seen_chains:
                    return
                seen_chains.add(sig)
                all_native = all(r.source_type.upper() == "NATIVE" for r in chain)
                if has_confusion:
                    tier = MatchTier.OCR_CONFUSION
                    conf = MatchTierConfidence.OCR_CONFUSION
                else:
                    tier = MatchTier.EXACT_NATIVE if all_native else MatchTier.EXACT_OCR
                    conf = 0.98 if all_native else 0.92
                if tier not in allowed_modes:
                    return
                union_bbox = _union_bbox(chain)
                combined_text = "-".join(r.raw_text for r in chain)
                hits.append(
                    SearchHit(
                        page_number=page_number,
                        match_tier=tier,
                        matched_text=combined_text,
                        confidence=round(conf, 2),
                        bbox=union_bbox,
                        context_snippet=f"BUBBLE TAG [{combined_text}] RECORDED ON PAGE {page_number}",
                        is_phrase=False,
                        matched_tokens=parts,
                        source_type="NATIVE" if all_native else "OCR",
                        region_kind="BUBBLE",
                        requires_verification=False,
                    )
                )
                return

            prev = chain[-1]
            for cand_reg, is_conf in part_candidates[idx]:
                if cand_reg.id in used_ids:
                    continue
                if _pair_is_bubble_adjacent(prev, cand_reg):
                    used_ids.add(cand_reg.id)
                    chain.append(cand_reg)
                    _dfs(idx + 1, chain, used_ids, has_confusion or is_conf)
                    chain.pop()
                    used_ids.remove(cand_reg.id)

        for start_reg, is_conf in part_candidates[0]:
            _dfs(1, [start_reg], {start_reg.id}, is_conf)

        return hits


def _union_bbox(regions: List[PageTextRegion]) -> BoundingBox:
    min_x = min(r.bbox.x for r in regions)
    min_y = min(r.bbox.y for r in regions)
    max_x = max(r.bbox.x + r.bbox.width for r in regions)
    max_y = max(r.bbox.y + r.bbox.height for r in regions)
    return BoundingBox(
        x=round(min_x, 2),
        y=round(min_y, 2),
        width=round(max(0.1, max_x - min_x), 2),
        height=round(max(0.1, max_y - min_y), 2),
    )
