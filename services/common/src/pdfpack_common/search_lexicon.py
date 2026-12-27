"""
Shared lexicon, SymSpell delete, bigram, spec aggregation, and autocomplete ranking helpers.
Reused verbatim by both SQLite (DurableRepository) and PostgreSQL (AsyncPostgresRepository).
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from pdfpack_common.fuzzy import generate_deletes
from pdfpack_common.models import PageTextRegion
from pdfpack_common.normalizer import TagNormalizer
from pdfpack_common.spec_units import SpecRecord, extract_spec_records_from_page


def prefix_upper_bound(prefix: str) -> str:
    """Computes the exclusive upper bound string for a binary B-tree prefix range scan."""
    if not prefix:
        return "\uffff"
    return prefix[:-1] + chr(ord(prefix[-1]) + 1)


def format_source_types(mask: int) -> List[str]:
    sources: List[str] = []
    if mask & 1:
        sources.append("NATIVE")
    if mask & 2:
        sources.append("OCR")
    return sources or ["NATIVE"]


def resolve_source_mask(source_types: Optional[Sequence[str]]) -> int:
    """
    Converts optional source type filter values ('NATIVE', 'OCR') into a bitmask:
    1 = NATIVE, 2 = OCR, 3 = ALL. Raises ValueError on unknown source names.
    """
    if not source_types:
        return 3
    mask = 0
    for raw in source_types:
        val = (raw or "").strip().upper()
        if not val:
            continue
        if val == "NATIVE":
            mask |= 1
        elif val == "OCR":
            mask |= 2
        else:
            raise ValueError(f"Invalid source type '{raw}'. Expected NATIVE or OCR.")
    return mask or 3


def extract_wildcard_literals(wildcard_query: str) -> List[str]:
    """Extracts literal substrings (>= 3 chars) from a wildcard query for FTS5/pg_trgm pruning."""
    parts = re.split(r"[*?]+", (wildcard_query or "").strip())
    return list(dict.fromkeys(p for p in parts if len(p) >= 3))


def aggregate_lexicon_from_regions(
    regions: Sequence[PageTextRegion],
    page_map: Dict[str, int],
) -> Tuple[Dict[Tuple[str, int], Dict[str, Any]], Dict[str, Dict[str, Any]], Dict[int, int]]:
    """
    Extracts deduplicated per-(term, page) counts, term metadata (including ocr_skeleton),
    and per-page atomic token counts for BM25 length normalization.
    """
    per_term_page: Dict[Tuple[str, int], Dict[str, Any]] = {}
    term_meta: Dict[str, Dict[str, Any]] = {}
    atomic_terms_on_page: Dict[int, Set[str]] = {}
    page_token_counts: Dict[int, int] = {}

    def _kind_priority(r: PageTextRegion) -> int:
        if r.region_kind in ("WORD", "OCR_WORD", "BUBBLE", None):
            return 0
        if r.region_kind in ("TAG_STITCHED", "TABLE_CELL"):
            return 1
        return 2

    for r in sorted(regions, key=_kind_priority):
        p_num = page_map.get(str(r.page_id), 1)
        src_bit = 2 if str(r.source_type).upper() == "OCR" or r.region_kind == "OCR_WORD" else 1
        tokens = TagNormalizer.extract_suggest_tokens(
            raw_text=r.raw_text,
            normalized_text=r.normalized_text,
            region_kind=r.region_kind,
        )
        if not tokens:
            continue

        is_composite = r.region_kind in ("BLOCK", "TABLE_ROW", "ANNOTATION")
        page_atomic = atomic_terms_on_page.setdefault(p_num, set())

        for tok in tokens:
            t_norm = tok["term_norm"]
            if is_composite and t_norm in page_atomic:
                continue
            if not is_composite:
                page_atomic.add(t_norm)

            key = (t_norm, p_num)
            entry = per_term_page.get(key)
            if entry is None:
                per_term_page[key] = {"hit_count": 1, "source_mask": src_bit}
            else:
                entry["hit_count"] += 1
                entry["source_mask"] |= src_bit

            page_token_counts[p_num] = page_token_counts.get(p_num, 0) + 1

            if t_norm not in term_meta:
                term_meta[t_norm] = {
                    "term_compact": tok["term_compact"],
                    "term_skeleton": TagNormalizer.ocr_skeleton(t_norm),
                    "display_term": tok["display_term"],
                    "term_kind": tok["term_kind"],
                }

    return per_term_page, term_meta, page_token_counts


def build_symspell_delete_rows(
    doc_id_str: str,
    term_meta: Dict[str, Dict[str, Any]],
    max_dist: int = 2,
) -> List[Tuple[str, str, str]]:
    """
    Produces unique (document_id, delete_key, term_norm) tuples for search_term_deletes.
    Always indexes term_compact itself as a delete_key (distance 0) so query deletions
    find shorter target words directly. Also indexes compound tag sub-tokens split on
    '-', '_', '/', '=' so fuzzy queries match wire/device/location IDs inside compounds
    (e.g. 'L0200A' inside 'L02004/15.07¢', 'JB83' inside 'L7100B/=JB3/1.03E').
    """
    rows: List[Tuple[str, str, str]] = []
    seen: Set[Tuple[str, str]] = set()
    for t_norm, meta in term_meta.items():
        compact_variants: List[str] = []
        compact = meta.get("term_compact") or ""
        if 3 <= len(compact) <= 32:
            compact_variants.append(compact)
        if any(sep in t_norm for sep in ("-", "_", "/", "=")):
            for part in re.split(r"[\s\-_/=]+", t_norm):
                p_comp = TagNormalizer.compact_suggest_term(part)
                if 3 <= len(p_comp) <= 24 and p_comp != compact and any(ch.isalnum() for ch in p_comp):
                    compact_variants.append(p_comp)
        for cand in compact_variants:
            keys = generate_deletes(cand, max_dist=max_dist)
            keys.add(cand)
            for dk in keys:
                pair = (dk, t_norm)
                if pair not in seen:
                    seen.add(pair)
                    rows.append((doc_id_str, dk, t_norm))
    return rows


def aggregate_bigrams_from_regions(
    regions: Sequence[PageTextRegion],
    page_map: Dict[str, int],
) -> Tuple[Dict[Tuple[str, int], Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """Extracts adjacent two-word phrase pairs (bigrams) per page."""
    per_phrase_page: Dict[Tuple[str, int], Dict[str, Any]] = {}
    phrase_meta: Dict[str, Dict[str, Any]] = {}
    atomic_phrases_on_page: Dict[int, Set[str]] = {}

    def _record_pair(p_num: int, t1: dict, t2: dict, src_bit: int, is_composite: bool) -> None:
        p_norm = f"{t1['term_norm']} {t2['term_norm']}"
        if len(p_norm) > 64 or t1["term_norm"] == t2["term_norm"]:
            return
        p_set = atomic_phrases_on_page.setdefault(p_num, set())
        if is_composite and p_norm in p_set:
            return
        if not is_composite:
            p_set.add(p_norm)

        key = (p_norm, p_num)
        entry = per_phrase_page.get(key)
        if entry is None:
            per_phrase_page[key] = {"hit_count": 1, "source_mask": src_bit}
        else:
            entry["hit_count"] += 1
            entry["source_mask"] |= src_bit

        if p_norm not in phrase_meta:
            phrase_meta[p_norm] = {
                "phrase_compact": f"{t1['term_compact']}{t2['term_compact']}",
                "display_phrase": f"{t1['display_term']} {t2['display_term']}",
                "first_term": t1["term_norm"],
                "second_term": t2["term_norm"],
            }

    atomic_by_page: Dict[int, List[PageTextRegion]] = {}
    composites: List[PageTextRegion] = []
    for r in regions:
        if r.region_kind in ("TAG_STITCHED", "BUBBLE"):
            continue
        if r.region_kind in ("BLOCK", "TABLE_ROW", "ANNOTATION") or (
            r.raw_text and any(c.isspace() for c in r.raw_text.strip())
        ):
            composites.append(r)
        else:
            p_num = page_map.get(str(r.page_id), 1)
            atomic_by_page.setdefault(p_num, []).append(r)

    for p_num, p_regs in atomic_by_page.items():
        if len(p_regs) < 2:
            continue
        ordered = sorted(p_regs, key=lambda reg: (reg.reading_order, -reg.bbox.y, reg.bbox.x))
        extracted = []
        for r in ordered:
            toks = TagNormalizer.extract_suggest_tokens(r.raw_text, r.normalized_text, r.region_kind)
            if len(toks) == 1:
                src_bit = 2 if str(r.source_type).upper() == "OCR" or r.region_kind == "OCR_WORD" else 1
                extracted.append((r, toks[0], src_bit))

        for i in range(len(extracted) - 1):
            r1, t1, s1 = extracted[i]
            r2, t2, s2 = extracted[i + 1]
            has_real_bbox = (r1.bbox.width > 1.5 or r1.bbox.height > 1.5) and (
                r2.bbox.width > 1.5 or r2.bbox.height > 1.5
            )
            if has_real_bbox:
                max_h = max(r1.bbox.height, r2.bbox.height, 4.0)
                max_w = max(r1.bbox.width, r2.bbox.width, 4.0)
                gap_x = r2.bbox.x - (r1.bbox.x + r1.bbox.width)
                gap_y = r1.bbox.y - (r2.bbox.y + r2.bbox.height)
                same_horiz = abs(r1.bbox.y - r2.bbox.y) <= max_h * 0.9 and (-max_h <= gap_x <= max_h * 4.5)
                same_vert = abs(r1.bbox.x - r2.bbox.x) <= max_w * 0.9 and (-max_w <= gap_y <= max_w * 4.5)
                if not (same_horiz or same_vert):
                    continue
            elif r2.reading_order - r1.reading_order > 1:
                continue
            _record_pair(p_num, t1, t2, s1 | s2, is_composite=False)

    for r in composites:
        p_num = page_map.get(str(r.page_id), 1)
        src_bit = 2 if str(r.source_type).upper() == "OCR" or r.region_kind == "OCR_WORD" else 1
        toks = TagNormalizer.extract_suggest_tokens(r.raw_text, r.normalized_text, r.region_kind)
        for i in range(len(toks) - 1):
            _record_pair(p_num, toks[i], toks[i + 1], src_bit, is_composite=True)

    return per_phrase_page, phrase_meta


def aggregate_specs_from_regions(
    regions: Sequence[PageTextRegion],
    page_map: Dict[str, int],
) -> List[SpecRecord]:
    return extract_spec_records_from_page(regions, page_map)


def merge_suggest_rows(
    candidates: Dict[str, Dict[str, Any]],
    rows: Sequence[Any],
    match_type: str,
    match_rank: int,
    exact_norm: str = "",
    exact_compact: str = "",
    allowed_source_mask: int = 3,
) -> None:
    """Merges SQL rows across documents into a deduplicated suggestion map."""
    for row in rows:
        mask = int(row["source_mask"])
        if (mask & allowed_source_mask) == 0:
            continue
        t_norm = row["term_norm"]
        is_exact = bool(exact_norm and (t_norm == exact_norm or row["term_compact"] == exact_compact))
        m_type = "EXACT" if is_exact else match_type
        m_rank = 6 if is_exact else match_rank
        hits = int(row["hit_count"])
        pages = int(row["page_count"])
        doc_val = str(row["document_id"])
        existing = candidates.get(t_norm)
        if existing is None:
            candidates[t_norm] = {
                "term": t_norm,
                "display_term": row["display_term"],
                "term_kind": row["term_kind"],
                "match_type": m_type,
                "match_rank": m_rank,
                "hit_count": hits,
                "page_count": pages,
                "doc_ids": {doc_val},
                "source_mask": mask,
            }
        else:
            if m_rank > existing["match_rank"]:
                existing["match_rank"] = m_rank
                existing["match_type"] = m_type
            if doc_val not in existing["doc_ids"]:
                existing["doc_ids"].add(doc_val)
                existing["hit_count"] += hits
                existing["page_count"] += pages
                existing["source_mask"] |= mask


def rank_suggest_candidates(
    candidates: Dict[str, Dict[str, Any]],
    is_tag_like: bool,
    limit: Optional[int],
) -> Tuple[List[dict], int]:
    """Ranks merged autocomplete candidates and returns formatted API dicts + total count."""
    ranked = sorted(
        candidates.values(),
        key=lambda item: (
            -item["match_rank"],
            -(1 if (is_tag_like and item["term_kind"] == "TAG") else 0),
            -len(item["doc_ids"]),
            -item["page_count"],
            -item["hit_count"],
            len(item["term"]),
            item["term"],
        ),
    )
    total = len(ranked)
    sliced = ranked if (limit is None or int(limit) <= 0) else ranked[: int(limit)]
    items = [
        {
            "term": entry["term"],
            "display_term": entry["display_term"],
            "term_kind": entry["term_kind"],
            "match_type": entry["match_type"],
            "hit_count": entry["hit_count"],
            "page_count": entry["page_count"],
            "doc_count": len(entry["doc_ids"]),
            "source_types": format_source_types(entry["source_mask"]),
        }
        for entry in sliced
    ]
    return items, total
