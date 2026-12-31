from __future__ import annotations

from pdfpack_api.services.search.common import *  # noqa: F401,F403


class SearchPruningMixin:

    @classmethod
    def _resolve_wildcard_candidate_map(
        cls,
        doc_ids: List[UUID],
        raw_pattern: str,
        wildcard_rx: Optional[re.Pattern[str]],
        confusion_wildcard_rx: Optional[re.Pattern[str]],
        wildcard_literals: Optional[List[str]] = None,
    ) -> Tuple[Optional[Dict[UUID, Set[int]]], str]:
        """
        Shared multi-doc wildcard pruning used by standalone WILDCARD (single-doc + vault)
        and WildcardNode leaves inside BOOLEAN/PROXIMITY ASTs.
        Never prunes away OCR lookalikes or split tokens across delimiters.
        """
        if not doc_ids:
            return {}, "SKELETON"
        if any(ch in raw_pattern for ch in " \t-_/.+="):
            return None, "FULL_SCAN"

        from pdfpack_common.search_lexicon import extract_wildcard_literals

        lits = wildcard_literals if wildcard_literals is not None else extract_wildcard_literals(
            TagNormalizer.fold_punctuation(raw_pattern).strip()
        )
        if confusion_wildcard_rx is not None:
            if len(lits) >= 2 and hasattr(repo, "get_skeleton_candidate_pages"):
                if not (hasattr(repo, "has_complete_lexicon") and repo.has_complete_lexicon(doc_ids)):
                    return None, "FULL_SCAN"
                merged_map: Optional[Dict[UUID, Set[int]]] = None
                for lit in lits:
                    sk = TagNormalizer.ocr_skeleton(lit)
                    if len(sk) < 2:
                        return None, "FULL_SCAN"
                    sr = repo.get_skeleton_candidate_pages(doc_ids, {sk})
                    if sr is None:
                        return None, "FULL_SCAN"
                    if merged_map is None:
                        merged_map = {d_u: set(ps) for d_u, ps in sr.items() if ps}
                    else:
                        for d_u in list(merged_map.keys()):
                            if d_u not in sr:
                                del merged_map[d_u]
                            else:
                                merged_map[d_u].intersection_update(sr[d_u])
                                if not merged_map[d_u]:
                                    del merged_map[d_u]
                    if not merged_map:
                        break
                return (merged_map or {}), "SKELETON"
            if hasattr(repo, "get_regex_term_candidate_pages") and wildcard_rx is not None:
                res = repo.get_regex_term_candidate_pages(doc_ids, [wildcard_rx, confusion_wildcard_rx])
                if res is not None:
                    return res, "SKELETON"
            return None, "FULL_SCAN"

        if hasattr(repo, "search_fts_literal_pages") and lits:
            res = repo.search_fts_literal_pages(doc_ids, lits, match_any=False)
            if res is not None:
                return res, "TRIGRAM"
        return None, "FULL_SCAN"

    @classmethod
    def _resolve_boolean_leaf_map(
        cls,
        doc_ids: List[UUID],
        plan: SearchPlan,
        leaf: LeafNode,
    ) -> Optional[Dict[UUID, Set[int]]]:
        """Shared multi-doc AST leaf candidate-page resolver (zero false negatives)."""
        if not doc_ids:
            return {}
        if isinstance(leaf, SpecNode) and hasattr(repo, "get_spec_candidate_pages"):
            sq = leaf.spec
            return repo.get_spec_candidate_pages(
                doc_ids, sq.dimension.value, sq.min_value, sq.max_value, sq.inclusive_min, sq.inclusive_max
            )
        if isinstance(leaf, RegexNode) and hasattr(repo, "search_fts_literal_pages"):
            comp = plan.leaf_regexes.get(leaf.pattern)
            if comp and comp.required_literals:
                return repo.search_fts_literal_pages(
                    doc_ids, list(comp.required_literals), match_any=comp.literals_match_any
                )
            return None
        if isinstance(leaf, WildcardNode):
            wc_map, _ = cls._resolve_wildcard_candidate_map(
                doc_ids=doc_ids,
                raw_pattern=leaf.pattern,
                wildcard_rx=plan.leaf_wildcards.get(leaf.pattern),
                confusion_wildcard_rx=plan.leaf_confusion_wildcards.get(leaf.pattern),
            )
            return wc_map
        if isinstance(leaf, PhraseNode):
            toks_list = TagNormalizer.parse_phrase_tokens(leaf.text)
            toks = {t.upper() for t in toks_list}
            has_hyphen_risk = (
                MatchTier.NORMALIZED_VARIANT in plan.allowed_modes
                and any(len(t) >= 5 for t in toks_list)
            )
            if (
                not toks
                or plan.include_fuzzy
                or has_hyphen_risk
                or (not plan.case_sensitive and MatchTier.OCR_CONFUSION in plan.allowed_modes)
                or any(re.search(r'["#%+/&°\'±]', t) for t in toks)
            ):
                return None
            if len(doc_ids) == 1:
                pages = repo.get_candidate_pages(doc_ids[0], toks, match_any=False)
                return None if pages is None else ({doc_ids[0]: pages} if pages else {})
            if hasattr(repo, "get_vault_candidate_pages"):
                return repo.get_vault_candidate_pages(doc_ids, toks, match_any=False)
            return None
        if isinstance(leaf, TermNode):
            has_leaf_sym = bool(re.search(r'["#%+/&°\'±]', leaf.text))
            has_foldable_punct = bool(re.search(r"[-/'\"+\u2013\u2014\u2018\u2019\u201c\u201d\u2044]", leaf.text))
            if has_leaf_sym and plan.case_sensitive and not has_foldable_punct and not plan.include_fuzzy:
                if len(leaf.text) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                    return repo.search_fts_literal_pages(doc_ids, [leaf.text], match_any=True)
                return None
            toks = _leaf_lookup_tokens(leaf.text)
            sk_set: Optional[Set[str]] = None
            if not plan.case_sensitive and MatchTier.OCR_CONFUSION in plan.allowed_modes:
                sk = TagNormalizer.ocr_skeleton(leaf.text)
                if len(sk) >= 2:
                    sk_set = {sk}

            merged: Optional[Dict[UUID, Set[int]]] = None
            if len(doc_ids) == 1:
                base = repo.get_candidate_pages(doc_ids[0], toks, match_any=True)
                if base is None:
                    return None
                acc: Set[int] = set(base)
                if sk_set and hasattr(repo, "get_skeleton_candidate_pages"):
                    sr = repo.get_skeleton_candidate_pages(doc_ids, sk_set)
                    if sr is not None:
                        acc.update(sr.get(doc_ids[0], set()))
                merged = {doc_ids[0]: acc} if acc else {}
            elif hasattr(repo, "get_vault_candidate_pages"):
                merged = repo.get_vault_candidate_pages(
                    doc_ids,
                    toks,
                    skeleton_tokens=sk_set,
                    match_any=True,
                )
                if merged is None:
                    return None
            else:
                return None

            if has_leaf_sym and len(leaf.text) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                fts = repo.search_fts_literal_pages(doc_ids, [leaf.text], match_any=True)
                if fts is not None:
                    for d_u, pages in fts.items():
                        if pages:
                            merged.setdefault(d_u, set()).update(pages)

            if plan.include_fuzzy:
                compact_leaf = TagNormalizer.compact_suggest_term(leaf.text)
                if len(compact_leaf) >= 3:
                    if hasattr(repo, "get_fuzzy_candidate_pages"):
                        fr = repo.get_fuzzy_candidate_pages(doc_ids, {compact_leaf}, plan.fuzzy_max_distance)
                    elif hasattr(repo, "get_symspell_candidate_pages"):
                        fr = repo.get_symspell_candidate_pages(
                            doc_ids, symspell_lookup_keys(compact_leaf, plan.fuzzy_max_distance)
                        )
                    else:
                        fr = None
                    if fr is None:
                        return None
                    for d_u, pages in fr.items():
                        if pages:
                            merged.setdefault(d_u, set()).update(pages)
                else:
                    return None
            return merged
        return None

    @classmethod
    def _resolve_phrase_candidate_map(
        cls,
        doc_ids: List[UUID],
        plan: SearchPlan,
    ) -> Tuple[Optional[Dict[UUID, Set[int]]], str]:
        """
        Shared candidate-page pruning for standalone PHRASE searches (single-doc + vault).
        Preserves zero false negatives:
        - Falls back to FULL_SCAN for special symbols, fuzzy mode, or hyphen-split risk (len >= 5 with NORMALIZED_VARIANT).
        - Uses PHRASE_SKELETON intersection when OCR_CONFUSION is enabled so OCR lookalike phrases prune via DB indexes
          instead of hydrating every page. Only intersects tokens with skeleton length >= 3 (matching repo LIKE semantics).
        """
        if not doc_ids:
            return {}, "POSTINGS"
        if plan.has_special_symbols or plan.include_fuzzy:
            return None, "FULL_SCAN"
        if MatchTier.NORMALIZED_VARIANT in plan.allowed_modes and any(len(t) >= 5 for t in plan.phrase_tokens):
            return None, "FULL_SCAN"

        if not plan.case_sensitive and MatchTier.OCR_CONFUSION in plan.allowed_modes:
            if not (hasattr(repo, "get_skeleton_candidate_pages") and hasattr(repo, "has_complete_lexicon")):
                return None, "FULL_SCAN"
            indexable_tokens: List[Tuple[Set[str], Set[str]]] = []
            for raw_tok in plan.phrase_tokens:
                norm_tok = TagNormalizer.normalize_suggest_term(raw_tok)
                if len(norm_tok) < 2:
                    continue
                sk = TagNormalizer.ocr_skeleton(norm_tok)
                if len(sk) < 3:
                    continue
                tok_set: Set[str] = {raw_tok.upper(), norm_tok}
                sk_set: Set[str] = {sk}
                if not norm_tok.isascii():
                    folded = TagNormalizer.fold_diacritics(norm_tok)
                    if folded != norm_tok:
                        tok_set.add(folded)
                        f_sk = TagNormalizer.ocr_skeleton(folded)
                        if len(f_sk) >= 3:
                            sk_set.add(f_sk)
                indexable_tokens.append((tok_set, sk_set))
            if not indexable_tokens or not repo.has_complete_lexicon(doc_ids):
                return None, "FULL_SCAN"

            merged_map: Optional[Dict[UUID, Set[int]]] = None
            for tok_set, sk_set in indexable_tokens:
                tok_pages: Dict[UUID, Set[int]] = {}
                if len(doc_ids) == 1:
                    base = repo.get_candidate_pages(doc_ids[0], tok_set, match_any=True)
                    if base is None:
                        return None, "FULL_SCAN"
                    if base:
                        tok_pages[doc_ids[0]] = set(base)
                elif hasattr(repo, "get_vault_candidate_pages"):
                    base_map = repo.get_vault_candidate_pages(doc_ids, tok_set, match_any=True)
                    if base_map is None:
                        return None, "FULL_SCAN"
                    for d_u, ps in base_map.items():
                        if ps:
                            tok_pages[d_u] = set(ps)
                else:
                    return None, "FULL_SCAN"

                sk_map = repo.get_skeleton_candidate_pages(doc_ids, sk_set)
                if sk_map is None:
                    return None, "FULL_SCAN"
                for d_u, ps in sk_map.items():
                    if ps:
                        tok_pages.setdefault(d_u, set()).update(ps)

                if merged_map is None:
                    merged_map = tok_pages
                else:
                    for d_u in list(merged_map.keys()):
                        if d_u not in tok_pages:
                            del merged_map[d_u]
                        else:
                            merged_map[d_u].intersection_update(tok_pages[d_u])
                            if not merged_map[d_u]:
                                del merged_map[d_u]
                if not merged_map:
                    return {}, "PHRASE_SKELETON"
            return (merged_map or {}), "PHRASE_SKELETON"

        if plan.phrase_bigrams and hasattr(repo, "get_bigram_candidate_pages"):
            res = repo.get_bigram_candidate_pages(doc_ids, plan.phrase_bigrams)
            if res is not None:
                return res, "BIGRAM"
        if plan.lookup_tokens:
            if len(doc_ids) == 1:
                pages = repo.get_candidate_pages(doc_ids[0], plan.lookup_tokens, match_any=False)
                if pages is not None:
                    return ({doc_ids[0]: pages} if pages else {}), "POSTINGS"
            elif hasattr(repo, "get_vault_candidate_pages"):
                res = repo.get_vault_candidate_pages(doc_ids, plan.lookup_tokens, match_any=False)
                if res is not None:
                    return res, "POSTINGS"
        return None, "FULL_SCAN"

    @classmethod
    def _prune_single_doc_pages(cls, doc_id: UUID, plan: SearchPlan) -> Tuple[Optional[Set[int]], str]:
        mode = plan.effective_mode

        if mode == "SPEC_RANGE" and plan.spec_query is not None and hasattr(repo, "get_spec_candidate_pages"):
            sq = plan.spec_query
            res = repo.get_spec_candidate_pages(
                [doc_id], sq.dimension.value, sq.min_value, sq.max_value, sq.inclusive_min, sq.inclusive_max
            )
            if res is not None:
                return res.get(doc_id, set()), "SPEC_BTREE"

        if mode == "REGEX" and plan.compiled_regex is not None and hasattr(repo, "search_fts_literal_pages"):
            lits = list(plan.compiled_regex.required_literals)
            if lits:
                res = repo.search_fts_literal_pages(
                    [doc_id], lits, match_any=plan.compiled_regex.literals_match_any
                )
                if res is not None:
                    return res.get(doc_id, set()), "TRIGRAM"
            return None, "FULL_SCAN"

        if mode == "WILDCARD":
            wc_map, strat = cls._resolve_wildcard_candidate_map(
                doc_ids=[doc_id],
                raw_pattern=plan.raw_query,
                wildcard_rx=plan.wildcard_regex,
                confusion_wildcard_rx=plan.confusion_wildcard_regex,
                wildcard_literals=plan.wildcard_literals,
            )
            return (wc_map.get(doc_id, set()), strat) if wc_map is not None else (None, strat)

        if mode == "PHRASE":
            ph_map, strat = cls._resolve_phrase_candidate_map([doc_id], plan)
            return (ph_map.get(doc_id, set()), strat) if ph_map is not None else (None, strat)

        if mode in ("BOOLEAN", "PROXIMITY") and plan.boolean_ast is not None:
            pruned_map = BooleanQueryEvaluator.extract_vault_candidate_pages(
                plan.boolean_ast,
                lambda leaf: cls._resolve_boolean_leaf_map([doc_id], plan, leaf),
            )
            if pruned_map is None:
                return None, "FULL_SCAN"
            return pruned_map.get(doc_id, set()), "AST_POSTINGS"

        # Symbol queries containing +, /, ', ", -, etc. can still match OCR lookalikes or
        # foldable typographic punctuation in search_terms; keep TRIGRAM strictly for exact
        # literal-only symbol searches (no OCR confusion, no fuzzy, no foldable punctuation).
        has_foldable_punct = bool(re.search(r"[-/'\"+\u2013\u2014\u2018\u2019\u201c\u201d\u2044]", plan.raw_query))
        if plan.has_special_symbols and (
            plan.effective_mode == "EXACT"
            and not has_foldable_punct
            and not plan.include_fuzzy
        ):
            if len(plan.raw_query) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                fts = repo.search_fts_literal_pages([doc_id], [plan.raw_query], match_any=True)
                if fts is not None:
                    return fts.get(doc_id, set()), "TRIGRAM"
            return None, "FULL_SCAN"

        pages_union: Set[int] = set()
        strategy = "POSTINGS"

        # When fuzzy is enabled on short tokens (< 3 chars), skip strict pruning
        if plan.include_fuzzy and not plan.symspell_keys:
            return None, "FULL_SCAN"

        # Include FTS5 trigram hits as a supplemental union for raw symbol queries (e.g. 3/4", P&ID, +24V)
        if plan.has_special_symbols and len(plan.raw_query) >= 3 and hasattr(repo, "search_fts_literal_pages"):
            fts = repo.search_fts_literal_pages([doc_id], [plan.raw_query], match_any=True)
            if fts is not None:
                pages_union.update(fts.get(doc_id, set()))
                strategy = "TRIGRAM"

        has_lex = True
        base_pages = repo.get_candidate_pages(doc_id, plan.lookup_tokens, match_any=True)
        if base_pages is not None:
            pages_union.update(base_pages)
        else:
            has_lex = hasattr(repo, "has_complete_lexicon") and repo.has_complete_lexicon([doc_id])
            if not has_lex:
                return None, "FULL_SCAN"

        # O(log V) OCR visual confusion pruning via term_skeleton B-tree (replaces O(V) dict scan)
        if plan.skeleton_tokens and hasattr(repo, "get_skeleton_candidate_pages"):
            # Wait: avoid full-table skeleton join if base_pages already ran against cold/warm index AND only skip?
            # Query directly (uses idx_st_doc_skeleton COLLATE BINARY index -> <1ms)
            sk_res = repo.get_skeleton_candidate_pages([doc_id], plan.skeleton_tokens)
            if sk_res is not None:
                pages_union.update(sk_res.get(doc_id, set()))
                strategy = "SKELETON"

        # RapidFuzz in-memory pruning for fuzzy search (distance 1-2 + transpositions)
        if plan.include_fuzzy:
            if plan.fuzzy_compact_terms and hasattr(repo, "get_fuzzy_candidate_pages"):
                sym_res = repo.get_fuzzy_candidate_pages([doc_id], plan.fuzzy_compact_terms, plan.fuzzy_max_distance)
                if sym_res is None:
                    return None, "FULL_SCAN"
                pages_union.update(sym_res.get(doc_id, set()))
                strategy = "SYMSPELL"
            elif plan.symspell_keys and hasattr(repo, "get_symspell_candidate_pages"):
                sym_res = repo.get_symspell_candidate_pages([doc_id], plan.symspell_keys)
                if sym_res is None:
                    return None, "FULL_SCAN"
                pages_union.update(sym_res.get(doc_id, set()))
                strategy = "SYMSPELL"

        # Preserve single-word hyphenated line-break candidates (e.g. 'FEED-' + 'WATER' -> 'FEEDWATER')
        if (
            MatchTier.NORMALIZED_VARIANT in plan.allowed_modes
            and len(plan.raw_query) >= 5
            and plan.raw_query.isalpha()
            and hasattr(repo, "get_hyphen_break_candidate_pages")
        ):
            hy_res = repo.get_hyphen_break_candidate_pages([doc_id], plan.raw_query)
            if hy_res is not None:
                pages_union.update(hy_res.get(doc_id, set()))

        return pages_union, strategy

    @classmethod
    def _build_lookup_tokens(cls, raw_query: str) -> Set[str]:
        return _leaf_lookup_tokens(raw_query)

    @classmethod

    def _prune_vault_pages(
        cls,
        doc_ids: List[UUID],
        plan: SearchPlan,
    ) -> Tuple[Optional[Dict[UUID, Set[int]]], str]:
        if not doc_ids:
            return {}, "POSTINGS"
        mode = plan.effective_mode

        if mode == "SPEC_RANGE" and plan.spec_query is not None and hasattr(repo, "get_spec_candidate_pages"):
            sq = plan.spec_query
            res = repo.get_spec_candidate_pages(
                doc_ids, sq.dimension.value, sq.min_value, sq.max_value, sq.inclusive_min, sq.inclusive_max
            )
            if res is not None:
                return res, "SPEC_BTREE"

        if mode == "REGEX" and plan.compiled_regex is not None and hasattr(repo, "search_fts_literal_pages"):
            if plan.compiled_regex.required_literals:
                res = repo.search_fts_literal_pages(
                    doc_ids, list(plan.compiled_regex.required_literals), match_any=plan.compiled_regex.literals_match_any
                )
                if res is not None:
                    return res, "TRIGRAM"
            return None, "FULL_SCAN"

        if mode == "WILDCARD":
            return cls._resolve_wildcard_candidate_map(
                doc_ids=doc_ids,
                raw_pattern=plan.raw_query,
                wildcard_rx=plan.wildcard_regex,
                confusion_wildcard_rx=plan.confusion_wildcard_regex,
                wildcard_literals=plan.wildcard_literals,
            )

        if mode == "PHRASE":
            return cls._resolve_phrase_candidate_map(doc_ids, plan)

        if mode in ("BOOLEAN", "PROXIMITY") and plan.boolean_ast is not None:
            pruned_map = BooleanQueryEvaluator.extract_vault_candidate_pages(
                plan.boolean_ast,
                lambda leaf: cls._resolve_boolean_leaf_map(doc_ids, plan, leaf),
            )
            if pruned_map is None:
                return None, "PER_DOC_AST"
            return pruned_map, "AST_POSTINGS"

        has_foldable_punct = bool(re.search(r"[-/'\"+\u2013\u2014\u2018\u2019\u201c\u201d\u2044]", plan.raw_query))
        if plan.has_special_symbols and (
            plan.effective_mode == "EXACT"
            and not has_foldable_punct
            and not plan.include_fuzzy
        ):
            if len(plan.raw_query) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                fts = repo.search_fts_literal_pages(doc_ids, [plan.raw_query], match_any=True)
                if fts is not None:
                    return fts, "TRIGRAM"
            return None, "FULL_SCAN"

        if plan.include_fuzzy and not plan.symspell_keys:
            return None, "FULL_SCAN"

        if hasattr(repo, "get_vault_candidate_pages"):
            merged: Optional[Dict[UUID, Set[int]]] = repo.get_vault_candidate_pages(
                doc_ids,
                plan.lookup_tokens,
                skeleton_tokens=(plan.skeleton_tokens or None),
                match_any=True,
            )
            if merged is None:
                return None, "FULL_SCAN"
            strategy = "SKELETON" if plan.skeleton_tokens else "POSTINGS"
            if plan.has_special_symbols and len(plan.raw_query) >= 3 and hasattr(repo, "search_fts_literal_pages"):
                fts = repo.search_fts_literal_pages(doc_ids, [plan.raw_query], match_any=True)
                if fts is not None:
                    for d_u, pages in fts.items():
                        merged.setdefault(d_u, set()).update(pages)
            if plan.include_fuzzy:
                if plan.fuzzy_compact_terms and hasattr(repo, "get_fuzzy_candidate_pages"):
                    sym = repo.get_fuzzy_candidate_pages(doc_ids, plan.fuzzy_compact_terms, plan.fuzzy_max_distance)
                    if sym is None:
                        return None, "FULL_SCAN"
                    for d_u, pages in sym.items():
                        merged.setdefault(d_u, set()).update(pages)
                    strategy = "SYMSPELL"
                elif plan.symspell_keys and hasattr(repo, "get_symspell_candidate_pages"):
                    sym = repo.get_symspell_candidate_pages(doc_ids, plan.symspell_keys)
                    if sym is None:
                        return None, "FULL_SCAN"
                    for d_u, pages in sym.items():
                        merged.setdefault(d_u, set()).update(pages)
                    strategy = "SYMSPELL"
            if (
                MatchTier.NORMALIZED_VARIANT in plan.allowed_modes
                and len(plan.raw_query) >= 5
                and plan.raw_query.isalpha()
                and hasattr(repo, "get_hyphen_break_candidate_pages")
            ):
                hy = repo.get_hyphen_break_candidate_pages(doc_ids, plan.raw_query)
                if hy is not None:
                    for d_u, pages in hy.items():
                        merged.setdefault(d_u, set()).update(pages)
            return merged, strategy

        return None, "FULL_SCAN"

