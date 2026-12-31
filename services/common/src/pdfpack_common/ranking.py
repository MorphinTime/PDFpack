"""
BM25 relevance scoring, region-kind weighting, and real surrounding-text context snippets.
Preserves PDFpack's strict 5-tier confidence ceilings: consensus and BM25 affect
`relevance_score` only, never inflating `confidence` past the tier baseline.
"""

from __future__ import annotations

from bisect import bisect_left, bisect_right
import math
from typing import Dict, List, Optional, Sequence, Tuple

from pdfpack_common.models import BoundingBox, MatchTier, MatchTierConfidence, PageTextRegion

TIER_BASE_SCORE: Dict[MatchTier, float] = {
    MatchTier.EXACT_NATIVE: 100.0,
    MatchTier.EXACT_OCR: 90.0,
    MatchTier.NORMALIZED_VARIANT: 75.0,
    MatchTier.OCR_CONFUSION: 55.0,
    MatchTier.FUZZY_CANDIDATE: 30.0,
}

TIER_CONFIDENCE_CEILING: Dict[MatchTier, float] = {
    MatchTier.EXACT_NATIVE: MatchTierConfidence.EXACT_NATIVE,
    MatchTier.EXACT_OCR: MatchTierConfidence.EXACT_OCR,
    MatchTier.NORMALIZED_VARIANT: MatchTierConfidence.NORMALIZED_VARIANT,
    MatchTier.OCR_CONFUSION: MatchTierConfidence.OCR_CONFUSION,
    MatchTier.FUZZY_CANDIDATE: 0.50,
}

REGION_KIND_WEIGHTS: Dict[Optional[str], float] = {
    "BUBBLE": 1.25,
    "TAG_STITCHED": 1.20,
    "TABLE_CELL": 1.15,
    "ANNOTATION": 1.05,
    "WORD": 1.00,
    "OCR_WORD": 1.00,
    "BLOCK": 0.80,
    "TABLE_ROW": 0.80,
    None: 1.00,
}


def compute_bm25_term(
    tf: int,
    dl: int,
    avgdl: float,
    df: int,
    total_pages: int,
    k1: float = 1.2,
    b: float = 0.75,
) -> float:
    """Computes Okapi BM25 contribution for a single term on one page."""
    if tf <= 0 or total_pages <= 0:
        return 0.0
    idf = math.log(1.0 + (total_pages - df + 0.5) / (df + 0.5))
    denom = tf + k1 * (1.0 - b + b * (max(dl, 1) / max(avgdl, 1.0)))
    return idf * ((tf * (k1 + 1.0)) / denom)


def score_hit(
    *,
    tier: MatchTier,
    bm25: float = 0.0,
    region_kind: Optional[str] = None,
    is_exact_text: bool = False,
    edit_distance: Optional[int] = None,
    proximity_bonus: float = 0.0,
    consensus_count: int = 1,
) -> Tuple[float, Dict[str, float]]:
    """
    Computes composite relevance score and its component breakdown.
    Strictly preserves tier ordering floor so fuzzy guesses never bury exact matches.
    """
    tier_base = TIER_BASE_SCORE.get(tier, 30.0)
    if tier == MatchTier.FUZZY_CANDIDATE and edit_distance == 2:
        tier_base = 20.0

    kind_weight = REGION_KIND_WEIGHTS.get(region_kind, 1.0)
    exact_bonus = 8.0 if is_exact_text else 0.0
    bm25_scaled = round(bm25 * 6.0 * kind_weight, 3)
    consensus_bonus = min(5.0, max(0, consensus_count - 1) * 1.5)
    prox_scaled = round(max(0.0, min(1.0, proximity_bonus)) * 10.0, 3)

    total = round(tier_base + bm25_scaled + exact_bonus + prox_scaled + consensus_bonus, 3)
    breakdown = {
        "tier_base": round(tier_base, 3),
        "bm25": bm25_scaled,
        "region_kind_weight": round(kind_weight, 3),
        "exact_bonus": round(exact_bonus, 3),
        "proximity_bonus": prox_scaled,
        "consensus_bonus": round(consensus_bonus, 3),
        "total": total,
    }
    return total, breakdown


def _extract_atomic_regions(page_regions: Sequence[PageTextRegion]) -> List[PageTextRegion]:
    """Extracts atomic regions for context snippet generation (cached per page by caller)."""
    if not page_regions:
        return []
    atomic = [
        r
        for r in page_regions
        if r.region_kind not in ("BLOCK", "TABLE_ROW", "BUBBLE", "TAG_STITCHED")
        and (r.raw_text or "").strip()
    ]
    if not atomic:
        atomic = [
            r
            for r in page_regions
            if r.region_kind not in ("BLOCK", "TABLE_ROW") and (r.raw_text or "").strip()
        ]
    if not atomic:
        atomic = [r for r in page_regions if (r.raw_text or "").strip()]
    return atomic


def prepare_page_snippet_index(page_regions: Sequence[PageTextRegion]) -> Optional[Tuple[List[PageTextRegion], List[float], float, List[PageTextRegion], List[float], float]]:
    """Pre-indexes atomic regions by center Y and center X for O(log N) snippet lookups."""
    atomic = _extract_atomic_regions(page_regions)
    if not atomic:
        return None
    y_pairs = sorted(((r.bbox.y + r.bbox.height / 2.0, r) for r in atomic), key=lambda p: p[0])
    y_keys = [p[0] for p in y_pairs]
    y_regs = [p[1] for p in y_pairs]
    max_h = max((r.bbox.height for r in atomic), default=4.0)

    x_pairs = sorted(((r.bbox.x + r.bbox.width / 2.0, r) for r in atomic), key=lambda p: p[0])
    x_keys = [p[0] for p in x_pairs]
    x_regs = [p[1] for p in x_pairs]
    max_w = max((r.bbox.width for r in atomic), default=4.0)
    return (y_regs, y_keys, max_h, x_regs, x_keys, max_w)


def build_context_snippet(
    target_bbox: BoundingBox,
    matched_text: str,
    page_regions: Sequence[PageTextRegion],
    *,
    max_chars: int = 160,
    window_words: int = 6,
    precomputed_atomic: Optional[Sequence[PageTextRegion]] = None,
    snippet_index: Optional[Tuple[List[PageTextRegion], List[float], float, List[PageTextRegion], List[float], float]] = None,
) -> Tuple[str, List[Tuple[int, int]]]:
    """
    Builds a readable surrounding-text snippet from atomic regions sharing the same line
    baseline (horizontal or rotated vertical). Returns (snippet, highlight_offsets).
    """
    if snippet_index is not None:
        y_regs, y_keys, max_h, x_regs, x_keys, max_w = snippet_index
        atomic = y_regs
        t_cx = target_bbox.x + target_bbox.width / 2.0
        t_cy = target_bbox.y + target_bbox.height / 2.0
        t_h = max(target_bbox.height, 4.0)
        t_w = max(target_bbox.width, 4.0)
        y_tol = max(max_h, t_h) * 0.75
        x_tol = max(max_w, t_w) * 0.75
        yi0 = bisect_left(y_keys, t_cy - y_tol)
        yi1 = bisect_right(y_keys, t_cy + y_tol)
        horiz_line = [
            r for r in y_regs[yi0:yi1]
            if abs((r.bbox.y + r.bbox.height / 2.0) - t_cy) <= max(r.bbox.height, t_h) * 0.75
        ]
        xi0 = bisect_left(x_keys, t_cx - x_tol)
        xi1 = bisect_right(x_keys, t_cx + x_tol)
        vert_line = [
            r for r in x_regs[xi0:xi1]
            if abs((r.bbox.x + r.bbox.width / 2.0) - t_cx) <= max(r.bbox.width, t_w) * 0.75
        ]
    else:
        atomic = precomputed_atomic if precomputed_atomic is not None else _extract_atomic_regions(page_regions)
        if not atomic:
            return matched_text, [(0, len(matched_text))] if matched_text else []

        t_cx = target_bbox.x + target_bbox.width / 2.0
        t_cy = target_bbox.y + target_bbox.height / 2.0
        t_h = max(target_bbox.height, 4.0)
        t_w = max(target_bbox.width, 4.0)

        # Identify regions on the same horizontal line (0/180 deg) or vertical line (90/270 deg)
        horiz_line = [
            r
            for r in atomic
            if abs((r.bbox.y + r.bbox.height / 2.0) - t_cy) <= max(r.bbox.height, t_h) * 0.75
        ]
        vert_line = [
            r
            for r in atomic
            if abs((r.bbox.x + r.bbox.width / 2.0) - t_cx) <= max(r.bbox.width, t_w) * 0.75
        ]

    if len(horiz_line) >= len(vert_line) and len(horiz_line) >= 2:
        sorted_horiz = sorted(horiz_line, key=lambda r: (r.bbox.x, r.reading_order))
        # Split into contiguous column runs so multi-column layouts never interleave across gaps
        runs: List[List[PageTextRegion]] = [[sorted_horiz[0]]]
        for reg in sorted_horiz[1:]:
            prev = runs[-1][-1]
            max_h = max(prev.bbox.height, reg.bbox.height, 6.0)
            gap_x = reg.bbox.x - (prev.bbox.x + prev.bbox.width)
            if gap_x > max_h * 3.0:
                runs.append([reg])
            else:
                runs[-1].append(reg)
        tx0, ty0, tx1, ty1 = target_bbox.to_rect()
        best_run = runs[0]
        best_run_dist = float("inf")
        found_overlap = False
        for run in runs:
            overlaps_run = any(
                max(0.0, min(tx1, r.bbox.x + r.bbox.width) - max(tx0, r.bbox.x)) > 0.0
                and max(0.0, min(ty1, r.bbox.y + r.bbox.height) - max(ty0, r.bbox.y)) > 0.0
                for r in run
            )
            if overlaps_run:
                best_run = run
                found_overlap = True
                break
            min_d = min(
                math.hypot((r.bbox.x + r.bbox.width / 2.0) - t_cx, (r.bbox.y + r.bbox.height / 2.0) - t_cy)
                for r in run
            )
            if min_d < best_run_dist:
                best_run_dist = min_d
                best_run = run
        line_regs = best_run if (found_overlap or len(runs) > 1) else sorted_horiz
    elif len(vert_line) >= 2:
        # Respect reading_order direction for 270° rotated vertical lines (bottom-to-top)
        by_ord = sorted(vert_line, key=lambda r: r.reading_order)
        up_steps = sum(1 for a, b in zip(by_ord, by_ord[1:]) if b.bbox.y > a.bbox.y)
        down_steps = sum(1 for a, b in zip(by_ord, by_ord[1:]) if b.bbox.y < a.bbox.y)
        reads_btt = up_steps > down_steps
        sorted_vert = sorted(
            vert_line,
            key=lambda r: (r.bbox.y if reads_btt else -r.bbox.y, r.reading_order),
        )
        runs = [[sorted_vert[0]]]
        for reg in sorted_vert[1:]:
            prev = runs[-1][-1]
            max_w = max(prev.bbox.width, reg.bbox.width, 6.0)
            gap_y = (
                reg.bbox.y - (prev.bbox.y + prev.bbox.height)
                if reads_btt
                else prev.bbox.y - (reg.bbox.y + reg.bbox.height)
            )
            if gap_y > max_w * 3.0:
                runs.append([reg])
            else:
                runs[-1].append(reg)
        tx0, ty0, tx1, ty1 = target_bbox.to_rect()
        best_run = runs[0]
        best_run_dist = float("inf")
        for run in runs:
            if any(
                max(0.0, min(tx1, r.bbox.x + r.bbox.width) - max(tx0, r.bbox.x)) > 0.0
                and max(0.0, min(ty1, r.bbox.y + r.bbox.height) - max(ty0, r.bbox.y)) > 0.0
                for r in run
            ):
                best_run = run
                break
            min_d = min(
                math.hypot((r.bbox.x + r.bbox.width / 2.0) - t_cx, (r.bbox.y + r.bbox.height / 2.0) - t_cy)
                for r in run
            )
            if min_d < best_run_dist:
                best_run_dist = min_d
                best_run = run
        line_regs = best_run
    else:
        line_regs = sorted(atomic, key=lambda r: r.reading_order)

    # Find region(s) overlapping the target bounding box
    tx0, ty0, tx1, ty1 = target_bbox.to_rect()
    overlapping_indices: List[int] = []
    best_dist = float("inf")
    best_idx = 0
    for idx, r in enumerate(line_regs):
        rx0, ry0, rx1, ry1 = r.bbox.to_rect()
        inter_w = max(0.0, min(tx1, rx1) - max(tx0, rx0))
        inter_h = max(0.0, min(ty1, ry1) - max(ty0, ry0))
        if inter_w > 0.0 and inter_h > 0.0:
            overlapping_indices.append(idx)
        cx = r.bbox.x + r.bbox.width / 2.0
        cy = r.bbox.y + r.bbox.height / 2.0
        dist = math.hypot(cx - t_cx, cy - t_cy)
        if dist < best_dist:
            best_dist = dist
            best_idx = idx

    anchor_start = overlapping_indices[0] if overlapping_indices else best_idx
    anchor_end = overlapping_indices[-1] if overlapping_indices else best_idx

    win_start = max(0, anchor_start - window_words)
    win_end = min(len(line_regs), anchor_end + window_words + 1)

    tokens = [r.raw_text.strip() for r in line_regs[win_start:win_end]]
    rel_start = anchor_start - win_start
    rel_end = anchor_end - win_start

    # Assemble snippet tracking exact character offsets for overlapping match tokens
    prefix_ellipsis = "…" if win_start > 0 else ""
    suffix_ellipsis = "…" if win_end < len(line_regs) else ""

    parts: List[str] = []
    cursor = len(prefix_ellipsis)
    span_start: Optional[int] = None
    span_end: Optional[int] = None
    for i, tok in enumerate(tokens):
        if i > 0:
            cursor += 1
        if i == rel_start:
            span_start = cursor
        parts.append(tok)
        cursor += len(tok)
        if i == rel_end:
            span_end = cursor

    snippet = f"{prefix_ellipsis}{' '.join(parts)}{suffix_ellipsis}"

    # If the matched_text appears verbatim inside snippet, highlight that exact substring
    offsets: List[Tuple[int, int]] = []
    needle = (matched_text or "").strip()
    if needle:
        found = snippet.lower().find(needle.lower())
        if found >= 0:
            offsets.append((found, found + len(needle)))
    if not offsets and span_start is not None and span_end is not None and span_end > span_start:
        offsets.append((span_start, span_end))

    # Clamp snippet length around the highlighted span while preserving fallback offsets
    if len(snippet) > max_chars and offsets:
        h0, h1 = offsets[0]
        half = max(10, (max_chars - (h1 - h0)) // 2)
        cut_start = max(0, h0 - half)
        cut_end = min(len(snippet), h1 + half)
        raw_slice = snippet[cut_start:cut_end]
        trimmed_left = len(raw_slice) - len(raw_slice.lstrip())
        core = raw_slice.strip()
        lead = "…" if cut_start > 0 else ""
        tail = "…" if cut_end < len(snippet) else ""
        snippet = f"{lead}{core}{tail}"
        if needle:
            re_found = snippet.lower().find(needle.lower())
        else:
            re_found = -1
        if re_found >= 0:
            offsets = [(re_found, re_found + len(needle))]
        else:
            shift = len(lead) - cut_start - trimmed_left
            new_h0 = max(0, h0 + shift)
            new_h1 = min(len(snippet), h1 + shift)
            offsets = [(new_h0, new_h1)] if new_h1 > new_h0 else []

    return snippet, offsets
