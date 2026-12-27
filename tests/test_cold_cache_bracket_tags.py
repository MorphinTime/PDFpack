"""Regression test for cold-cache vs warm-cache parity on bracketed tags like [PT-001A]."""

from __future__ import annotations

import asyncio
import hashlib
import shutil
from pathlib import Path
from uuid import uuid4

from pdfpack_api.repository import repo
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.search_service import SearchService
from pdfpack_common.models import DocStatus, SearchQueryRequest, SearchType
from pdfpack_common.normalizer import TagNormalizer

CORPUS_DIGITAL = Path(__file__).parent / "corpus" / "digital_sample.pdf"


def test_extract_suggest_tokens_keeps_bracketed_tags():
    for raw, expected in [
        ("[PT-001A]", "PT-001A"),
        ("[PT-001A-1]", "PT-001A-1"),
        ("[10-PT-001A]", "10-PT-001A"),
        ("(TIC-4001)", "TIC-4001"),
    ]:
        toks = TagNormalizer.extract_suggest_tokens(raw, raw, "WORD")
        assert any(t["term_norm"] == expected for t in toks), f"Missing {expected} from {raw}: {toks}"

    # Internal unmatched bracket debris must still be rejected
    assert TagNormalizer.extract_suggest_tokens("FOO[BAR", "FOO[BAR", "WORD") == []


def test_pt001a_cold_cache_and_cloned_doc_match_warm_cache(tmp_path):
    pdf_copy = tmp_path / "digital.pdf"
    shutil.copyfile(CORPUS_DIGITAL, pdf_copy)
    sha = hashlib.sha256(pdf_copy.read_bytes()).hexdigest()

    d1, d2 = uuid4(), uuid4()
    repo.create_document(d1, "orig.pdf", str(pdf_copy), sha, pdf_copy.stat().st_size, "org_cold_reg", "t", "ws_cold_1")
    asyncio.run(DocumentService.process_document_pipeline(d1, pdf_copy))

    req = SearchQueryRequest(query="PT-001A", search_type=SearchType.TAG)
    warm = SearchService.execute_search(d1, req)
    warm_sig = sorted((h.page_number, h.matched_text, h.match_tier.value) for h in warm.hits)
    assert warm.total_hits == 5

    # Simulate restart / LRU eviction
    repo.doc_word_index.pop(d1, None)
    repo.regions.pop(d1, None)
    repo.regions_by_page_cache.pop(d1, None)
    cold = SearchService.execute_search(d1, req)
    cold_sig = sorted((h.page_number, h.matched_text, h.match_tier.value) for h in cold.hits)
    assert cold_sig == warm_sig

    # Cloned document (cold right after clone) must also match warm identically
    repo.create_document(d2, "copy.pdf", str(pdf_copy), sha, pdf_copy.stat().st_size, "org_cold_reg", "t", "ws_cold_1")
    assert repo.clone_document_index(d1, d2) == 3
    repo.update_document_status(d2, DocStatus.READY_FOR_SEARCH)
    cloned = SearchService.execute_search(d2, req)
    cloned_sig = sorted((h.page_number, h.matched_text, h.match_tier.value) for h in cloned.hits)
    assert cloned_sig == warm_sig
