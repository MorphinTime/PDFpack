from __future__ import annotations

from pdfpack_api.services.search.common import *  # noqa: F401,F403


class SearchExecutorsMixin:

    @classmethod
    def _execute_exact_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
    ) -> List[SearchHit]:
        clean_q = TagNormalizer.fold_punctuation(query).strip()
        exact_rx = TagNormalizer.build_exact_word_regex(clean_q, case_sensitive=case_sensitive)
        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            for region in regions:
                raw_folded = TagNormalizer.fold_punctuation(region.raw_text or "")
                matches = list(exact_rx.finditer(raw_folded))
                if not matches:
                    continue
                is_native = region.source_type.upper() == "NATIVE"
                tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    continue
                conf = MatchTierConfidence.EXACT_NATIVE if is_native else MatchTierConfidence.EXACT_OCR
                is_composite = region.region_kind in ("BLOCK", "TABLE_ROW", "TABLE_CELL")
                for match in matches:
                    span = match.group(0)
                    display_match = (
                        region.raw_text
                        if (len(matches) == 1 and not is_composite and len(region.raw_text) <= len(span) + 8)
                        else span
                    )
                    hits.append(
                        SearchHit(
                            page_number=p_num,
                            match_tier=tier,
                            matched_text=display_match,
                            confidence=conf,
                            bbox=region.bbox,
                            context_snippet="",
                            source_type="NATIVE" if is_native else "OCR",
                            region_kind=region.region_kind,
                            edit_distance=0,
                        )
                    )
        return hits

    @classmethod
    def _execute_spec_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        spec_query: SpecQuery,
        allowed_modes: Set[MatchTier],
    ) -> List[SearchHit]:
        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            reg_by_id = {str(r.id): r for r in regions}
            records = extract_spec_records_from_page(regions, {str(r.page_id): p_num for r in regions})
            for rec in records:
                if rec.dimension != spec_query.dimension:
                    continue
                val = rec.canonical_value
                if spec_query.min_value is not None:
                    if spec_query.inclusive_min and val < spec_query.min_value:
                        continue
                    if not spec_query.inclusive_min and val <= spec_query.min_value:
                        continue
                if spec_query.max_value is not None:
                    if spec_query.inclusive_max and val > spec_query.max_value:
                        continue
                    if not spec_query.inclusive_max and val >= spec_query.max_value:
                        continue
                reg = reg_by_id.get(rec.region_id)
                if reg is None:
                    continue
                is_native = reg.source_type.upper() == "NATIVE"
                tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    continue
                conf = (
                    MatchTierConfidence.EXACT_NATIVE
                    if tier == MatchTier.EXACT_NATIVE
                    else MatchTierConfidence.EXACT_OCR
                )
                hits.append(
                    SearchHit(
                        page_number=p_num,
                        match_tier=tier,
                        matched_text=rec.raw_text,
                        confidence=conf,
                        bbox=reg.bbox,
                        context_snippet="",
                        source_type="NATIVE" if is_native else "OCR",
                        region_kind=reg.region_kind,
                        matched_spec=format_spec_badge(
                            SpecDimension(rec.dimension.value), rec.canonical_value, rec.raw_unit, rec.raw_text
                        ),
                    )
                )
        return hits

    @classmethod
    def _execute_universal_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        query: str,
        allowed_modes: Set[MatchTier],
        include_fuzzy: bool,
        case_sensitive: bool = False,
        fuzzy_max_distance: int = 1,
        source_types_filter: Optional[Set[str]] = None,
        region_kinds_filter: Optional[Set[str]] = None,
    ) -> List[SearchHit]:
        clean_q = query.strip()
        tokens = clean_q.split()
        eff_fuzzy_max = max(1, min(2, fuzzy_max_distance))

        universal_regex = TagNormalizer.build_universal_regex(clean_q, case_sensitive=case_sensitive)
        strict_tag_regex = TagNormalizer.build_strict_boundary_regex(clean_q, case_sensitive=case_sensitive)
        confusion_regex = None
        if not case_sensitive and (MatchTier.OCR_CONFUSION in allowed_modes or include_fuzzy):
            confusion_regex = TagNormalizer.build_confusion_universal_regex(clean_q)
        diacritic_regex = None
        query_has_diacritics = False
        if not case_sensitive and MatchTier.NORMALIZED_VARIANT in allowed_modes:
            q_folded_punct = TagNormalizer.fold_punctuation(clean_q)
            q_folded_diac = TagNormalizer.fold_diacritics(q_folded_punct)
            query_has_diacritics = (q_folded_diac != q_folded_punct)
            if q_folded_diac:
                diacritic_regex = TagNormalizer.build_universal_regex(q_folded_diac, case_sensitive=False)

        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            page_hits: List[SearchHit] = []

            # 1. Spatial Phrase matching across adjacent word regions
            if len(tokens) > 1:
                page_hits.extend(
                    PhraseMatcher.find_phrase_hits_on_page(
                        page_number=p_num,
                        regions=regions,
                        phrase_query=clean_q,
                        allowed_modes=allowed_modes,
                        case_sensitive=case_sensitive,
                        include_fuzzy=include_fuzzy,
                        fuzzy_max_distance=eff_fuzzy_max,
                    )
                )
            elif len(clean_q) >= 5 and any(
                (r.raw_text or "").rstrip().endswith(("-", "\u2010", "\u2011"))
                for r in regions
            ):
                # Single-word hyphenated line-break check only (e.g. FEED- / WATER)
                page_hits.extend(
                    PhraseMatcher.find_phrase_hits_on_page(
                        page_number=p_num,
                        regions=regions,
                        phrase_query=clean_q,
                        allowed_modes=allowed_modes,
                        case_sensitive=case_sensitive,
                        single_word_hyphen_only=True,
                    )
                )

            # 2. Multi-part (2-4) ISA-5.1 stacked/rotated bubble tag matching
            page_hits.extend(
                PhraseMatcher.find_stacked_bubble_hits_on_page(
                    page_number=p_num,
                    regions=regions,
                    tag_query=clean_q,
                    allowed_modes=allowed_modes,
                    case_sensitive=case_sensitive,
                )
            )

            # 3. Single-region matching (finditer ensures multiple hits in one region are never dropped)
            q_cmp = clean_q if case_sensitive else clean_q.upper()
            q_min_len = len(re.sub(r"[\s\-_/.]+", "", clean_q))
            is_pure_ascii_alnum = clean_q.isascii() and clean_q.isalnum()
            q_compact = (
                re.sub(r"[\s\-_/.]+", "", q_cmp)
                if case_sensitive
                else TagNormalizer.compact_suggest_term(q_cmp)
            )
            for region in regions:
                target_str = region.raw_text or ""
                target_folded = target_str if target_str.isascii() else TagNormalizer.fold_punctuation(target_str)
                raw_norm = region.normalized_text or ""
                target_norm = (
                    (raw_norm if raw_norm.isascii() else TagNormalizer.fold_punctuation(raw_norm))
                    if (not case_sensitive and raw_norm and raw_norm != target_str)
                    else (target_folded if not case_sensitive and raw_norm == target_str else "")
                )
                is_native = region.source_type.upper() == "NATIVE"
                source_label = "NATIVE" if is_native else "OCR"
                is_composite = region.region_kind in ("BLOCK", "TABLE_ROW", "TABLE_CELL")

                region_matches: List[Tuple[int, int, str, bool]] = []
                matched_spans: Set[Tuple[int, int]] = set()

                skip_exact_rx = False
                if is_pure_ascii_alnum and not case_sensitive:
                    t_upper = target_folded.upper()
                    tn_upper = target_norm.upper() if target_norm else ""
                    if q_cmp not in t_upper and q_cmp not in tn_upper:
                        skip_exact_rx = True

                if not skip_exact_rx:
                    for rx in (universal_regex, strict_tag_regex):
                        found = list(rx.finditer(target_folded))
                        if not found and not case_sensitive and target_norm:
                            found = list(rx.finditer(target_norm))
                        if found:
                            for m in found:
                                span_key = (m.start(), m.end())
                                if span_key not in matched_spans:
                                    matched_spans.add(span_key)
                                    region_matches.append((m.start(), m.end(), m.group(0), False))
                            break

                # For composite regions, also catch OCR lookalike hits at distinct spans
                if confusion_regex and (not region_matches or is_composite) and (
                    len(target_folded) >= q_min_len or len(target_norm) >= q_min_len
                ):
                    c_found = list(confusion_regex.finditer(target_folded))
                    if not c_found and not case_sensitive and target_norm:
                        c_found = list(confusion_regex.finditer(target_norm))
                    for m in c_found:
                        span_key = (m.start(), m.end())
                        overlaps_exact = any(
                            not (span_key[1] <= s0 or span_key[0] >= s1)
                            for s0, s1, _, is_c in region_matches
                            if not is_c
                        )
                        if not overlaps_exact and span_key not in matched_spans:
                            matched_spans.add(span_key)
                            region_matches.append((m.start(), m.end(), m.group(0), True))

                if not region_matches and not skip_exact_rx:
                    t_cmp = target_folded if case_sensitive else target_folded.upper()
                    if q_cmp and q_cmp in t_cmp:
                        start_pos = 0
                        while True:
                            idx = t_cmp.find(q_cmp, start_pos)
                            if idx < 0:
                                break
                            end_idx = idx + len(q_cmp)
                            valid_before = idx == 0 or not t_cmp[idx - 1].isalnum()
                            valid_after = end_idx == len(t_cmp) or not t_cmp[end_idx].isalnum()
                            if valid_before and valid_after:
                                region_matches.append((idx, end_idx, target_folded[idx:end_idx], False))
                            start_pos = end_idx

                if not region_matches and diacritic_regex is not None and (query_has_diacritics or not target_folded.isascii()):
                    t_diac, orig_starts, orig_ends = TagNormalizer.fold_diacritics_with_offsets(target_str)
                    if t_diac and orig_starts:
                        for m in diacritic_regex.finditer(t_diac):
                            ms, me = m.start(), m.end()
                            if ms < len(orig_starts) and me > 0 and me - 1 < len(orig_ends):
                                os0 = orig_starts[ms]
                                oe0 = orig_ends[me - 1]
                                span_key = (os0, oe0)
                                if span_key not in matched_spans:
                                    matched_spans.add(span_key)
                                    region_matches.append((os0, oe0, target_str[os0:oe0], False))

                if region_matches:
                    single_atomic = len(region_matches) == 1 and not is_composite
                    for _s0, _s1, matched_text, is_confusion in region_matches:
                        if is_confusion:
                            tier = MatchTier.OCR_CONFUSION
                            conf = MatchTierConfidence.OCR_CONFUSION
                            edit_d = 0
                        else:
                            detailed = MatchClassifier.classify_detailed(
                                query=clean_q,
                                matched_text=matched_text,
                                source_type=source_label,
                                max_fuzzy_distance=eff_fuzzy_max,
                                case_sensitive=case_sensitive,
                            )
                            if detailed:
                                tier, conf, edit_d = detailed
                            else:
                                m_cmp = matched_text if case_sensitive else matched_text.upper()
                                if q_cmp == m_cmp:
                                    tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                                    conf = MatchTierConfidence.EXACT_NATIVE if is_native else MatchTierConfidence.EXACT_OCR
                                else:
                                    tier = MatchTier.NORMALIZED_VARIANT
                                    conf = MatchTierConfidence.NORMALIZED_VARIANT
                                edit_d = 0

                        if tier in allowed_modes:
                            page_hits.append(
                                SearchHit(
                                    page_number=p_num,
                                    match_tier=tier,
                                    matched_text=(
                                        target_str
                                        if (single_atomic and len(target_str) <= len(matched_text) + 12)
                                        else matched_text
                                    ),
                                    confidence=round(conf, 2),
                                    bbox=region.bbox,
                                    context_snippet="",
                                    source_type=source_label,
                                    region_kind=region.region_kind,
                                    edit_distance=edit_d,
                                )
                            )
                elif include_fuzzy and MatchTier.FUZZY_CANDIDATE in allowed_modes:
                    best_d: Optional[int] = None
                    t_cmp = target_str if case_sensitive else target_str.upper()
                    t_compact = (
                        re.sub(r"[\s\-_/.]+", "", t_cmp)
                        if case_sensitive
                        else TagNormalizer.compact_suggest_term(t_cmp)
                    )
                    if len(q_compact) >= 3:
                        token_max = 1 if len(q_compact) <= 4 else eff_fuzzy_max
                        if abs(len(t_compact) - len(q_compact)) <= token_max:
                            d = damerau_levenshtein_distance(q_compact, t_compact, max_dist=token_max)
                            if d <= token_max:
                                best_d = d
                        if best_d is None and any(ch in t_cmp for ch in (" ", "\t", "-", "_", "/", "=")):
                            for tok in re.split(r"[\s,;()\[\]{}\-_/=]+", t_cmp):
                                tc = (
                                    re.sub(r"[\s\-_/.]+", "", tok)
                                    if case_sensitive
                                    else TagNormalizer.compact_suggest_term(tok)
                                )
                                if not tc or abs(len(tc) - len(q_compact)) > token_max:
                                    continue
                                d = damerau_levenshtein_distance(q_compact, tc, max_dist=token_max)
                                if d <= token_max and (best_d is None or d < best_d):
                                    best_d = d
                    if best_d is not None:
                        conf = (
                            MatchTierConfidence.FUZZY_CANDIDATE
                            if best_d <= 1
                            else MatchTierConfidence.FUZZY_DISTANCE_2
                        )
                        page_hits.append(
                            SearchHit(
                                page_number=p_num,
                                match_tier=MatchTier.FUZZY_CANDIDATE,
                                matched_text=target_str,
                                confidence=conf,
                                bbox=region.bbox,
                                context_snippet="",
                                source_type=source_label,
                                region_kind=region.region_kind,
                                edit_distance=best_d,
                            )
                        )

            # 4. Split-token horizontal reassembly for OCR/CAD-split tags (e.g. 'NA0331' + '/U16/001')
            # Only queries containing delimiters can match across a delimiter-boundary token split.
            if len(tokens) == 1 and any(ch in clean_q for ch in "-_/."):
                page_hits.extend(
                    cls._find_split_token_pattern_hits(
                        page_number=p_num,
                        regions=regions,
                        primary_rx=universal_regex,
                        confusion_rx=confusion_regex,
                        allowed_modes=allowed_modes,
                        is_wildcard=False,
                    )
                )

            if source_types_filter is not None or region_kinds_filter is not None:
                page_hits = cls._filter_by_source_and_kind(
                    page_hits, source_types_filter, region_kinds_filter
                )
            deduped, _counts = cls._fuse_and_deduplicate_hits_with_consensus(page_hits, query=clean_q)
            hits.extend(deduped)

        return hits

    @classmethod

    def _execute_phrase_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        phrase: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
        include_fuzzy: bool = False,
        fuzzy_max_distance: int = 1,
        phrase_re: Optional[re.Pattern[str]] = None,
        boundary_rxs: Optional[List[re.Pattern[str]]] = None,
    ) -> List[SearchHit]:
        hits: List[SearchHit] = []
        for p_num, regions in regions_by_page.items():
            hits.extend(
                PhraseMatcher.find_phrase_hits_on_page(
                    page_number=p_num,
                    regions=regions,
                    phrase_query=phrase,
                    allowed_modes=allowed_modes,
                    case_sensitive=case_sensitive,
                    include_fuzzy=include_fuzzy,
                    fuzzy_max_distance=fuzzy_max_distance,
                    phrase_re=phrase_re,
                    boundary_rxs=boundary_rxs,
                )
            )
        return hits

    @classmethod
    def _find_split_token_pattern_hits(
        cls,
        *,
        page_number: int,
        regions: List[PageTextRegion],
        primary_rx: re.Pattern[str],
        confusion_rx: Optional[re.Pattern[str]],
        allowed_modes: Set[MatchTier],
        is_wildcard: bool = False,
    ) -> List[SearchHit]:
        """
        Reassembles tightly adjacent horizontal atomic tokens (2-4 tokens) on the same
        baseline so OCR/CAD-split drawing numbers (e.g. 'NA0331' + '/U16/001',
        'NAO331/' + 'U16/001', 'NA0331' + '/' + 'U16' + '/' + '001') still match.
        Only emits hits whose match genuinely crosses a token boundary.
        """
        from pdfpack_common.models import BoundingBox

        atomic = [
            r
            for r in regions
            if r.region_kind not in ("BLOCK", "TABLE_ROW", "TABLE_CELL", "BUBBLE")
            and (r.raw_text or "").strip()
        ]
        if len(atomic) < 2:
            return []
        has_delim_edge = False
        for r in atomic:
            st = (r.raw_text or "").strip()
            if st and (st[0] in "-_/.\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u2044\u2215\uff0f" or st[-1] in "-_/.\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u2044\u2215\uff0f"):
                has_delim_edge = True
                break
        if not has_delim_edge:
            return []

        # Group into horizontal baselines
        ordered = sorted(atomic, key=lambda r: (-(r.bbox.y + r.bbox.height / 2.0), r.bbox.x))
        lines: List[List[PageTextRegion]] = []
        for reg in ordered:
            cy = reg.bbox.y + reg.bbox.height / 2.0
            placed = False
            if lines:
                last = lines[-1][-1]
                last_cy = last.bbox.y + last.bbox.height / 2.0
                max_h = max(reg.bbox.height, last.bbox.height, 4.0)
                if abs(cy - last_cy) <= max_h * 0.65:
                    lines[-1].append(reg)
                    placed = True
            if not placed:
                lines.append([reg])

        hits: List[SearchHit] = []
        seen_keys: Set[Tuple[str, float, float]] = set()
        for line in lines:
            if len(line) < 2:
                continue
            line.sort(key=lambda r: r.bbox.x)
            n = len(line)
            line_folded = [TagNormalizer.fold_punctuation((r.raw_text or "").strip()) for r in line]
            for i in range(n - 1):
                p0 = line_folded[i]
                p1 = line_folded[i + 1]
                if not p0 or not p1 or (p0[-1] not in "-_/." and p1[0] not in "-_/."):
                    continue
                chain = [line[i]]
                parts_folded = [p0]
                offsets: List[Tuple[int, int]] = [(0, len(p0))]
                joined = p0
                for j in range(i + 1, min(i + 4, n)):
                    prev = chain[-1]
                    curr = line[j]
                    max_h = max(prev.bbox.height, curr.bbox.height, 4.0)
                    gap_x = curr.bbox.x - (prev.bbox.x + prev.bbox.width)
                    if not (-max_h * 0.4 <= gap_x <= max_h * 1.4):
                        break
                    prev_txt = parts_folded[-1]
                    curr_txt = line_folded[j]
                    if not curr_txt:
                        break
                    # Require a true delimiter-boundary split so two distinct adjacent tags
                    # (e.g. 'VALVE-1-0' and 'VALVE-1-1') are NEVER merged together.
                    is_delimiter_split = (
                        prev_txt[-1] in "-_/."
                        or curr_txt[0] in "-_/."
                    )
                    if not is_delimiter_split:
                        break
                    chain.append(curr)
                    parts_folded.append(curr_txt)
                    start_off = len(joined)
                    joined += curr_txt
                    offsets.append((start_off, len(joined)))
                    if len(joined) > 64:
                        break

                    # Only accept when joined form contains a tag delimiter or crosses into a continuation
                    if not any(ch in joined for ch in "-_/."):
                        continue

                    m = primary_rx.search(joined)
                    is_conf = False
                    if not m and confusion_rx is not None:
                        m = confusion_rx.search(joined)
                        if m:
                            is_conf = True
                    if not m:
                        continue

                    # Require match to span at least 2 distinct tokens (avoid duplicating single-token hits)
                    ms, me = m.start(), m.end()
                    touched_tokens = sum(1 for os0, oe0 in offsets if oe0 > ms and os0 < me)
                    if touched_tokens < 2:
                        continue

                    used_regs = [chain[k] for k, (os0, oe0) in enumerate(offsets) if oe0 > ms and os0 < me]
                    all_native = all(r.source_type.upper() == "NATIVE" for r in used_regs)
                    if is_conf:
                        tier = MatchTier.OCR_CONFUSION
                        conf = MatchTierConfidence.OCR_CONFUSION
                    else:
                        tier = MatchTier.EXACT_NATIVE if all_native else MatchTier.EXACT_OCR
                        conf = (
                            0.95
                            if (is_wildcard and all_native)
                            else (0.90 if is_wildcard else (MatchTierConfidence.EXACT_NATIVE if all_native else MatchTierConfidence.EXACT_OCR))
                        )
                    if tier not in allowed_modes:
                        continue

                    min_x = min(r.bbox.x for r in used_regs)
                    min_y = min(r.bbox.y for r in used_regs)
                    max_x = max(r.bbox.x + r.bbox.width for r in used_regs)
                    max_y = max(r.bbox.y + r.bbox.height for r in used_regs)
                    span = m.group(0)
                    dedup_key = (span.upper(), round(min_x, 1), round(min_y, 1))
                    if dedup_key in seen_keys:
                        continue
                    seen_keys.add(dedup_key)

                    hits.append(
                        SearchHit(
                            page_number=page_number,
                            match_tier=tier,
                            matched_text=span,
                            confidence=round(conf, 2),
                            bbox=BoundingBox(
                                x=round(min_x, 2),
                                y=round(min_y, 2),
                                width=round(max(0.1, max_x - min_x), 2),
                                height=round(max(0.1, max_y - min_y), 2),
                            ),
                            context_snippet="",
                            source_type="NATIVE" if all_native else "OCR",
                            region_kind="TAG_STITCHED",
                        )
                    )
        return hits

    @classmethod
    def _execute_wildcard_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        wildcard_query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
        compiled_wildcard: Optional[re.Pattern[str]] = None,
        confusion_wildcard: Optional[re.Pattern[str]] = None,
    ) -> List[SearchHit]:
        folded_q = TagNormalizer.fold_punctuation(wildcard_query).strip()
        wildcard_regex = compiled_wildcard or TagNormalizer.build_wildcard_regex(
            folded_q, case_sensitive=case_sensitive
        )
        eff_confusion_rx = confusion_wildcard
        if eff_confusion_rx is None and not case_sensitive and MatchTier.OCR_CONFUSION in allowed_modes:
            eff_confusion_rx = TagNormalizer.build_confusion_wildcard_regex(folded_q)

        hits: List[SearchHit] = []

        for p_num, regions in regions_by_page.items():
            for region in regions:
                target_str = region.raw_text or ""
                target_folded = TagNormalizer.fold_punctuation(target_str)
                target_norm = TagNormalizer.fold_punctuation(region.normalized_text or "")
                is_native = region.source_type.upper() == "NATIVE"
                is_composite = region.region_kind in ("BLOCK", "TABLE_ROW", "TABLE_CELL")

                exact_matches = list(wildcard_regex.finditer(target_folded))
                if not exact_matches and not case_sensitive and target_norm:
                    exact_matches = list(wildcard_regex.finditer(target_norm))

                emitted: List[Tuple[int, int, str, bool]] = [
                    (m.start(), m.end(), m.group(0), False) for m in exact_matches
                ]

                if eff_confusion_rx is not None and (not emitted or is_composite):
                    conf_matches = list(eff_confusion_rx.finditer(target_folded))
                    if not conf_matches and not case_sensitive and target_norm:
                        conf_matches = list(eff_confusion_rx.finditer(target_norm))
                    for m in conf_matches:
                        ms, me = m.start(), m.end()
                        overlaps_exact = any(
                            not (me <= s0 or ms >= s1) for s0, s1, _, is_c in emitted if not is_c
                        )
                        if not overlaps_exact:
                            emitted.append((ms, me, m.group(0), True))

                if not emitted:
                    continue

                single_atomic = len(emitted) == 1 and not is_composite
                for _s0, _s1, span, is_conf in emitted:
                    if is_conf:
                        tier = MatchTier.OCR_CONFUSION
                        conf = MatchTierConfidence.OCR_CONFUSION
                    else:
                        tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                        conf = 0.95 if is_native else 0.90
                    if tier not in allowed_modes:
                        continue

                    hits.append(
                        SearchHit(
                            page_number=p_num,
                            match_tier=tier,
                            matched_text=(
                                target_str
                                if (single_atomic and len(target_str) <= len(span) + 12)
                                else span
                            ),
                            confidence=round(conf, 2),
                            bbox=region.bbox,
                            context_snippet="",
                            source_type="NATIVE" if is_native else "OCR",
                            region_kind=region.region_kind,
                        )
                    )

            # Reassemble OCR/CAD-split compound drawing numbers & tags across adjacent tokens
            hits.extend(
                cls._find_split_token_pattern_hits(
                    page_number=p_num,
                    regions=regions,
                    primary_rx=wildcard_regex,
                    confusion_rx=eff_confusion_rx,
                    allowed_modes=allowed_modes,
                    is_wildcard=True,
                )
            )
        return hits

    @classmethod
    def _execute_regex_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        regex_query: str,
        allowed_modes: Set[MatchTier],
        case_sensitive: bool = False,
        compiled_safe: Optional[CompiledSafeRegex] = None,
        deadline: Optional[float] = None,
    ) -> Tuple[List[SearchHit], bool]:
        if compiled_safe is not None:
            pattern = compiled_safe.pattern
        else:
            # Propagates RegexValidationError (never swallows invalid/ReDoS syntax)
            pattern = TagNormalizer.build_regex_pattern(regex_query, case_sensitive=case_sensitive)

        hits: List[SearchHit] = []
        eff_deadline = deadline if deadline is not None else (time.perf_counter() + _SINGLE_DOC_REGEX_BUDGET_S)
        timed_out = False

        for p_num, regions in regions_by_page.items():
            if time.perf_counter() > eff_deadline:
                timed_out = True
                logger.warning("regex_search_budget_exceeded", page=p_num)
                break

            for region in regions:
                if time.perf_counter() > eff_deadline:
                    timed_out = True
                    logger.warning("regex_search_budget_exceeded", page=p_num)
                    break

                raw_slice = TagNormalizer.fold_punctuation(region.raw_text or "")[:MAX_REGEX_REGION_CHARS]
                matches = list(pattern.finditer(raw_slice))
                if not matches and not case_sensitive and region.normalized_text:
                    norm_slice = TagNormalizer.fold_punctuation(region.normalized_text)[:MAX_REGEX_REGION_CHARS]
                    matches = list(pattern.finditer(norm_slice))
                if not matches:
                    continue

                is_native = region.source_type.upper() == "NATIVE"
                tier = MatchTier.EXACT_NATIVE if is_native else MatchTier.EXACT_OCR
                if tier not in allowed_modes:
                    continue

                is_composite = region.region_kind in ("BLOCK", "TABLE_ROW", "TABLE_CELL")
                single_atomic = len(matches) == 1 and not is_composite
                conf = 0.95 if is_native else 0.90
                for match in matches:
                    span = match.group(0)
                    hits.append(
                        SearchHit(
                            page_number=p_num,
                            match_tier=tier,
                            matched_text=(
                                raw_slice
                                if (single_atomic and len(raw_slice) <= len(span) + 12)
                                else span
                            ),
                            confidence=round(conf, 2),
                            bbox=region.bbox,
                            context_snippet="",
                            source_type="NATIVE" if is_native else "OCR",
                            region_kind=region.region_kind,
                        )
                    )

        return hits, timed_out

    @classmethod
    def _execute_boolean_ast_search(
        cls,
        regions_by_page: Dict[int, List[PageTextRegion]],
        plan: SearchPlan,
        deadline: float,
    ) -> Tuple[List[SearchHit], bool]:
        assert plan.boolean_ast is not None
        all_hits: List[SearchHit] = []
        timed_out = False

        for p_num, regions in regions_by_page.items():
            if time.perf_counter() > deadline:
                timed_out = True
                break

            def leaf_getter(
                leaf: LeafNode,
                page_n: int,
                page_regions: List[PageTextRegion] = regions,
            ) -> List[SearchHit]:
                nonlocal timed_out
                if isinstance(leaf, PhraseNode):
                    return PhraseMatcher.find_phrase_hits_on_page(
                        page_number=page_n,
                        regions=page_regions,
                        phrase_query=leaf.text,
                        allowed_modes=plan.allowed_modes,
                        case_sensitive=plan.case_sensitive,
                        include_fuzzy=plan.include_fuzzy,
                        fuzzy_max_distance=plan.fuzzy_max_distance,
                    )
                if isinstance(leaf, WildcardNode):
                    return cls._execute_wildcard_search(
                        regions_by_page={page_n: page_regions},
                        wildcard_query=leaf.pattern,
                        allowed_modes=plan.allowed_modes,
                        case_sensitive=plan.case_sensitive,
                        compiled_wildcard=plan.leaf_wildcards.get(leaf.pattern),
                        confusion_wildcard=plan.leaf_confusion_wildcards.get(leaf.pattern),
                    )
                if isinstance(leaf, RegexNode):
                    r_hits, r_to = cls._execute_regex_search(
                        regions_by_page={page_n: page_regions},
                        regex_query=leaf.pattern,
                        allowed_modes=plan.allowed_modes,
                        case_sensitive=plan.case_sensitive,
                        compiled_safe=plan.leaf_regexes.get(leaf.pattern),
                        deadline=deadline,
                    )
                    if r_to:
                        timed_out = True
                    return r_hits
                if isinstance(leaf, SpecNode):
                    return cls._execute_spec_search(
                        regions_by_page={page_n: page_regions},
                        spec_query=leaf.spec,
                        allowed_modes=plan.allowed_modes,
                    )
                if isinstance(leaf, TermNode):
                    return cls._execute_universal_search(
                        regions_by_page={page_n: page_regions},
                        query=leaf.text,
                        allowed_modes=plan.allowed_modes,
                        include_fuzzy=plan.include_fuzzy,
                        case_sensitive=plan.case_sensitive,
                        fuzzy_max_distance=plan.fuzzy_max_distance,
                    )
                return []

            page_hits = BooleanQueryEvaluator.evaluate_ast_on_page(
                page_number=p_num,
                node=plan.boolean_ast,
                leaf_hit_getter=leaf_getter,
                proximity_metric="EDGE" if plan.proximity_metric == "EDGE" else "CENTER",
            )
            all_hits.extend(page_hits)

        return all_hits, timed_out


    _execute_tag_search = _execute_universal_search
