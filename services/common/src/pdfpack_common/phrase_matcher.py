"""
PDFpack Spatial Phrase & Multi-Word Line Reassembly Engine.
Locates multi-word phrases across spatially adjacent and reading-order word bounding boxes,
synthesizing exact union bounding boxes for sub-millimeter highlight rendering.
"""

from __future__ import annotations

import re
import math
from typing import List, Optional, Tuple, Set
from uuid import uuid4

from pdfpack_common.models import (
    PageTextRegion,
    BoundingBox,
    SearchHit,
    MatchTier,
    MatchTierConfidence,
)
from pdfpack_common.normalizer import TagNormalizer


class PhraseMatcher:
    """
    Finds multi-word phrases across word regions on a document page.
    Handles:
    1. Single region containing full phrase
    2. Multi-region sequences ordered by reading flow and spatial baseline alignment
    """

    @classmethod
    def find_phrase_hits_on_page(
        cls,
        page_number: int,
        regions: List[PageTextRegion],
        phrase_query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
    ) -> List[SearchHit]:
        hits: List[SearchHit] = []
        tokens = TagNormalizer.parse_phrase_tokens(phrase_query)
        if not tokens:
            return hits

        clean_phrase = " ".join(tokens)
        norm_phrase = " ".join(TagNormalizer.normalize_text(t) or t for t in tokens)

        # Build flexible whitespace pattern for single region containment
        escaped_tokens = [re.escape(t) for t in tokens]
        phrase_re = re.compile(r"\s+".join(escaped_tokens), 0 if case_sensitive else re.IGNORECASE)

        # 1. Check if full phrase is embedded within any single region
        for r in regions:
            target_raw = r.raw_text if case_sensitive else r.raw_text.upper()
            target_norm = r.normalized_text if case_sensitive else r.normalized_text.upper()
            check_phrase = clean_phrase if case_sensitive else clean_phrase.upper()
            check_norm = norm_phrase if case_sensitive else norm_phrase.upper()

            if (
                phrase_re.search(r.raw_text)
                or (r.normalized_text and phrase_re.search(r.normalized_text))
                or check_phrase in target_raw
                or check_norm in target_norm
            ):
                source_is_native = (r.source_type.upper() == "NATIVE")
                tier = MatchTier.EXACT_NATIVE if source_is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    tier = MatchTier.NORMALIZED_VARIANT
                if tier in allowed_modes:
                    conf = (
                        MatchTierConfidence.EXACT_NATIVE
                        if tier == MatchTier.EXACT_NATIVE
                        else MatchTierConfidence.EXACT_OCR
                    )
                    hits.append(
                        SearchHit(
                            page_number=page_number,
                            match_tier=tier,
                            matched_text=r.raw_text,
                            confidence=round(conf, 2),
                            bbox=r.bbox,
                            context_snippet=f"PHRASE [{r.raw_text}] FOUND ON PAGE {page_number}",
                            matched_tokens=tokens,
                            is_phrase=True,
                        )
                    )

        # If phrase has only 1 token and we already searched single regions, return
        if len(tokens) <= 1:
            return hits

        # 2. Multi-region spatial / reading-order sequence matching
        # Sort regions by reading order
        sorted_regions = sorted(regions, key=lambda reg: reg.reading_order)
        num_tokens = len(tokens)
        norm_tokens = [
            t if case_sensitive else (TagNormalizer.normalize_text(t).upper() or t.upper())
            for t in tokens
        ]

        def token_matches_region(token: str, region: PageTextRegion) -> bool:
            r_norm = region.normalized_text if case_sensitive else region.normalized_text.upper()
            r_raw = region.raw_text if case_sensitive else region.raw_text.upper()
            return (
                token == r_norm
                or token == r_raw
                or (token and token in r_raw)
                or (token and token in r_norm)
            )

        n_reg = len(sorted_regions)
        for i in range(n_reg):
            # Check if region i matches the first token
            if not token_matches_region(norm_tokens[0], sorted_regions[i]):
                continue

            matched_regions = [sorted_regions[i]]
            current_idx = i

            # Try to match consecutive tokens
            match_success = True
            for t_idx in range(1, num_tokens):
                target_token = norm_tokens[t_idx]
                next_found = False

                # Look in the next few regions (allow up to 2 intervening noise characters or layout gaps)
                for lookahead in range(current_idx + 1, min(current_idx + 4, n_reg)):
                    candidate = sorted_regions[lookahead]
                    if token_matches_region(target_token, candidate):
                        # Spatial check: verify vertical alignment (same line) or reading flow
                        prev_reg = matched_regions[-1]
                        y_diff = abs(candidate.bbox.y - prev_reg.bbox.y)
                        x_diff = abs(candidate.bbox.x - prev_reg.bbox.x)
                        line_height = max(candidate.bbox.height, prev_reg.bbox.height)
                        line_width = max(candidate.bbox.width, prev_reg.bbox.width)

                        # Check horizontal line alignment, vertical line alignment (for 90°/270°),
                        # consecutive reading order, or proximate Euclidean cluster
                        is_same_line_horiz = y_diff <= (line_height * 0.8)
                        is_same_line_vert = x_diff <= (line_width * 0.8)
                        is_consecutive_flow = (candidate.reading_order - prev_reg.reading_order) <= 2
                        center_dist = math.hypot(
                            (candidate.bbox.x + candidate.bbox.width / 2.0) - (prev_reg.bbox.x + prev_reg.bbox.width / 2.0),
                            (candidate.bbox.y + candidate.bbox.height / 2.0) - (prev_reg.bbox.y + prev_reg.bbox.height / 2.0),
                        )
                        is_proximate = center_dist <= max(line_width, line_height) * 4.0

                        if is_same_line_horiz or is_same_line_vert or is_consecutive_flow or is_proximate:
                            matched_regions.append(candidate)
                            current_idx = lookahead
                            next_found = True
                            break

                if not next_found:
                    match_success = False
                    break

            if match_success and len(matched_regions) == num_tokens:
                # Union the bounding boxes
                min_x = min(r.bbox.x for r in matched_regions)
                min_y = min(r.bbox.y for r in matched_regions)
                max_x = max(r.bbox.x + r.bbox.width for r in matched_regions)
                max_y = max(r.bbox.y + r.bbox.height for r in matched_regions)

                union_bbox = BoundingBox(
                    x=round(min_x, 2),
                    y=round(min_y, 2),
                    width=round(max_x - min_x, 2),
                    height=round(max_y - min_y, 2),
                )

                all_native = all(r.source_type.upper() == "NATIVE" for r in matched_regions)
                tier = MatchTier.EXACT_NATIVE if all_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    tier = MatchTier.NORMALIZED_VARIANT

                if tier in allowed_modes:
                    matched_str = " ".join(r.raw_text for r in matched_regions)
                    conf = (
                        MatchTierConfidence.EXACT_NATIVE
                        if tier == MatchTier.EXACT_NATIVE
                        else MatchTierConfidence.EXACT_OCR
                    )
                    snippet = f"PHRASE [{matched_str}] FOUND ON PAGE {page_number}"
                    hits.append(
                        SearchHit(
                            page_number=page_number,
                            match_tier=tier,
                            matched_text=matched_str,
                            confidence=round(conf, 2),
                            bbox=union_bbox,
                            context_snippet=snippet,
                            matched_tokens=tokens,
                            is_phrase=True,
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
        Detects vertically stacked or rotated instrument balloon / bubble tags (e.g. top: 'PT', bottom: '001A')
        common in P&ID drawings and synthesizes union bounding box hits across any page rotation (0°, 90°, 180°, 270°).
        """
        import re
        hits: List[SearchHit] = []
        norm_query = TagNormalizer.normalize_text(tag_query)
        parts = [p for p in re.split(r"[\s\-_/.]+", norm_query) if p]
        if len(parts) != 2:
            return hits

        top_target = parts[0] if case_sensitive else parts[0].upper()
        bottom_target = parts[1] if case_sensitive else parts[1].upper()

        for r_top in regions:
            t_norm = r_top.normalized_text if case_sensitive else r_top.normalized_text.upper()
            t_raw = r_top.raw_text if case_sensitive else r_top.raw_text.upper()
            if top_target != t_norm and top_target != t_raw:
                continue

            top_cx = r_top.bbox.x + r_top.bbox.width / 2.0
            top_cy = r_top.bbox.y + r_top.bbox.height / 2.0

            for r_bot in regions:
                if r_top.id == r_bot.id:
                    continue
                b_norm = r_bot.normalized_text if case_sensitive else r_bot.normalized_text.upper()
                b_raw = r_bot.raw_text if case_sensitive else r_bot.raw_text.upper()
                if bottom_target != b_norm and bottom_target != b_raw:
                    continue

                bot_cx = r_bot.bbox.x + r_bot.bbox.width / 2.0
                bot_cy = r_bot.bbox.y + r_bot.bbox.height / 2.0

                max_h = max(r_top.bbox.height, r_bot.bbox.height)
                max_w = max(r_top.bbox.width, r_bot.bbox.width)
                max_dim = max(max_h, max_w)

                # Check 4 cardinal orientations and circular bubble proximity:
                # 1. Vertical standard (0°: r_top is higher on page than r_bot)
                y_gap_std = r_top.bbox.y - (r_bot.bbox.y + r_bot.bbox.height)
                is_vert_std = (-0.5 * max_h <= y_gap_std <= 2.5 * max_h) and (abs(top_cx - bot_cx) <= max_w * 0.9)

                # 2. Inverted vertical (180°: r_bot is higher than r_top)
                y_gap_inv = r_bot.bbox.y - (r_top.bbox.y + r_top.bbox.height)
                is_vert_inv = (-0.5 * max_h <= y_gap_inv <= 2.5 * max_h) and (abs(top_cx - bot_cx) <= max_w * 0.9)

                # 3. Horizontal adjacent LTR (90°: r_top is to the left of r_bot)
                x_gap_ltr = r_bot.bbox.x - (r_top.bbox.x + r_top.bbox.width)
                is_horiz_ltr = (-0.5 * max_w <= x_gap_ltr <= 2.5 * max_w) and (abs(top_cy - bot_cy) <= max_h * 0.9)

                # 4. Horizontal adjacent RTL (270°: r_bot is to the left of r_top)
                x_gap_rtl = r_top.bbox.x - (r_bot.bbox.x + r_bot.bbox.width)
                is_horiz_rtl = (-0.5 * max_w <= x_gap_rtl <= 2.5 * max_w) and (abs(top_cy - bot_cy) <= max_h * 0.9)

                # 5. General circular radial proximity inside bubble
                center_dist = math.hypot(top_cx - bot_cx, top_cy - bot_cy)
                is_bubble_rad = center_dist <= (max_dim * 2.2) and (
                    abs(top_cx - bot_cx) <= max_dim * 1.2 or abs(top_cy - bot_cy) <= max_dim * 1.2
                )

                if is_vert_std or is_vert_inv or is_horiz_ltr or is_horiz_rtl or is_bubble_rad:
                        # Stacked bubble tag matched!
                        min_x = min(r_top.bbox.x, r_bot.bbox.x)
                        min_y = min(r_bot.bbox.y, r_top.bbox.y)
                        max_x = max(r_top.bbox.x + r_top.bbox.width, r_bot.bbox.x + r_bot.bbox.width)
                        max_y = max(r_top.bbox.y + r_top.bbox.height, r_bot.bbox.y + r_bot.bbox.height)
                        union_bbox = BoundingBox(
                            x=round(min_x, 2),
                            y=round(min_y, 2),
                            width=round(max_x - min_x, 2),
                            height=round(max_y - min_y, 2),
                        )
                        combined_text = f"{r_top.raw_text}-{r_bot.raw_text}"
                        all_native = (
                            r_top.source_type.upper() == "NATIVE"
                            and r_bot.source_type.upper() == "NATIVE"
                        )
                        tier = MatchTier.EXACT_NATIVE if all_native else MatchTier.EXACT_OCR
                        if tier in allowed_modes:
                            hits.append(
                                SearchHit(
                                    page_number=page_number,
                                    match_tier=tier,
                                    matched_text=combined_text,
                                    confidence=0.98 if all_native else 0.92,
                                    bbox=union_bbox,
                                    context_snippet=f"BUBBLE TAG [{combined_text}] RECORDED ON PAGE {page_number}",
                                    is_phrase=True,
                                    matched_tokens=parts,
                                )
                            )
        return hits
