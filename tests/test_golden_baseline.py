"""Golden baseline regression tests for PDFpack search and OCR extraction.

Locks current v2.5.0 (daeb473) behaviour so later pipeline upgrades can prove
zero accuracy regression. Indexes the corpus once per pytest session into an
isolated temporary directory — never modifies tests/corpus/ or data/.
"""

from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path
from typing import Dict, List
from uuid import UUID, uuid4

import pytest

from pdfpack_api.repository import repo
from pdfpack_api.services.document_service import DocumentService
from pdfpack_api.services.search_service import SearchService
from pdfpack_common.models import (
    MatchTier,
    SearchQueryRequest,
    SearchType,
)
from pdfpack_worker.tasks.ocr import TiledOCREngine

GOLDEN_DIR = Path(__file__).parent / "golden"
CORPUS_DIR = Path(__file__).parent / "corpus"
QUERIES_PATH = GOLDEN_DIR / "queries.json"
OCR_TAGS_PATH = GOLDEN_DIR / "ocr_tags.json"

_BASE_MODES = [
    MatchTier.EXACT_NATIVE,
    MatchTier.EXACT_OCR,
    MatchTier.NORMALIZED_VARIANT,
    MatchTier.OCR_CONFUSION,
]


def _load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def golden_queries() -> dict:
    return _load_json(QUERIES_PATH)


@pytest.fixture(scope="session")
def golden_ocr_tags() -> dict:
    return _load_json(OCR_TAGS_PATH)


@pytest.fixture(scope="session")
def golden_indexed_corpus(monkeypatch_session, golden_queries: dict) -> Dict[str, dict]:
    """Indexes each corpus PDF once per test session using explicit dpi=300 for OCR coverage."""
    org_id = f"org_golden_{uuid4().hex[:8]}"
    # Force explicit OCR_DEFAULT_DPI=300 only for the golden OCR-search fixture so scanned_sample.pdf
    # yields OCR regions (default 200 DPI baseline is tested separately in test_golden_scanned_default_dpi_200_baseline).
    monkeypatch_session.setenv("OCR_DEFAULT_DPI", "300")

    indexed: Dict[str, dict] = {}
    for key, fname in golden_queries["corpus_documents"].items():
        pdf_path = CORPUS_DIR / fname
        assert pdf_path.exists(), f"Missing corpus file: {pdf_path}"
        doc_id = uuid4()
        repo.create_document(
            doc_id=doc_id,
            filename=fname,
            storage_path=str(pdf_path),
            sha256=uuid4().hex,
            file_size=pdf_path.stat().st_size,
            organization_id=org_id,
            uploaded_by="golden_baseline",
        )
        t0 = time.perf_counter()
        asyncio.run(DocumentService.process_document_pipeline(doc_id, pdf_path))
        elapsed = time.perf_counter() - t0
        doc = repo.get_document(doc_id)
        assert doc is not None, f"Document record missing after indexing {fname}"
        indexed[key] = {
            "doc_id": doc_id,
            "filename": fname,
            "doc": doc,
            "regions": repo.get_regions(doc_id),
            "index_seconds": elapsed,
        }
    return indexed


@pytest.fixture(scope="session")
def monkeypatch_session():
    from _pytest.monkeypatch import MonkeyPatch

    mp = MonkeyPatch()
    yield mp
    mp.undo()


def _build_request(entry: dict) -> SearchQueryRequest:
    include_fuzzy = bool(entry.get("include_fuzzy", False))
    modes = list(_BASE_MODES)
    if include_fuzzy:
        modes.append(MatchTier.FUZZY_CANDIDATE)
    return SearchQueryRequest(
        query=entry["query"],
        search_type=SearchType(entry["search_type"]),
        include_fuzzy=include_fuzzy,
        fuzzy_max_distance=int(entry.get("fuzzy_max_distance", 1)),
        modes=modes,
    )


def _query_ids() -> List[str]:
    return [q["id"] for q in _load_json(QUERIES_PATH)["queries"]]


@pytest.mark.ocr_heavy
@pytest.mark.parametrize("query_id", _query_ids())
def test_golden_search_query(golden_indexed_corpus: Dict[str, dict], golden_queries: dict, query_id: str):
    """Verifies exact hit count, pages, and matched texts match v2.5.0 baseline."""
    entry = next(q for q in golden_queries["queries"] if q["id"] == query_id)
    req = _build_request(entry)

    if entry["target"] == "VAULT":
        docs = [meta["doc"] for meta in golden_indexed_corpus.values()]
        resp = SearchService.execute_vault_search(documents=docs, request=req)
    else:
        doc_id: UUID = golden_indexed_corpus[entry["target"]]["doc_id"]
        resp = SearchService.execute_search(doc_id, req)

    assert resp.total_hits == entry["expected_hit_count"], (
        f"[{query_id}] total_hits drift: expected {entry['expected_hit_count']}, got {resp.total_hits}; "
        f"hits={[(h.filename, h.page_number, h.matched_text) for h in resp.hits]}"
    )

    if entry["target"] == "VAULT":
        actual_pages = sorted(h.page_number for h in resp.hits)
        actual_filenames = sorted(h.filename or "" for h in resp.hits)
        assert actual_filenames == sorted(entry["expected_filenames"]), (
            f"[{query_id}] filenames drift: expected {entry['expected_filenames']}, got {actual_filenames}"
        )
    else:
        actual_pages = sorted({h.page_number for h in resp.hits})

    assert actual_pages == sorted(entry["expected_pages"]), (
        f"[{query_id}] pages drift: expected {entry['expected_pages']}, got {actual_pages}"
    )

    actual_texts = sorted(h.matched_text for h in resp.hits)
    assert actual_texts == sorted(entry["expected_matched_texts"]), (
        f"[{query_id}] matched_text drift: expected {sorted(entry['expected_matched_texts'])}, got {actual_texts}"
    )


@pytest.mark.ocr_heavy
def test_golden_ocr_tags_dpi300_baseline(golden_indexed_corpus: Dict[str, dict], golden_ocr_tags: dict):
    """Confirms extracted raw texts on scanned (dpi=300) and A0 corpus files match baseline."""
    scanned_meta = golden_ocr_tags["documents"]["scanned_sample.pdf"]
    scanned_regions = golden_indexed_corpus["scanned"]["regions"]
    assert len(scanned_regions) == scanned_meta["dpi_300_baseline_region_count"]
    scanned_raw_texts = {r.raw_text for r in scanned_regions if r.bbox is not None}

    for tag_entry in scanned_meta["tags"]:
        raw = tag_entry["baseline_dpi300_raw_text"]
        assert raw in scanned_raw_texts, f"Expected baseline OCR token {raw!r} for {tag_entry['tag']!r} not found"
        if tag_entry["baseline_dpi300_exact"]:
            assert tag_entry["tag"] in scanned_raw_texts

    a0_meta = golden_ocr_tags["documents"]["a0_drawing_sample.pdf"]
    a0_regions = golden_indexed_corpus["a0"]["regions"]
    assert len(a0_regions) == a0_meta["baseline_region_count"]
    a0_raw_texts = {r.raw_text for r in a0_regions}
    for tag_entry in a0_meta["tags"]:
        assert tag_entry["tag"] in a0_raw_texts


@pytest.mark.ocr_heavy
def test_golden_scanned_default_dpi_200_baseline(golden_ocr_tags: dict):
    """Locks current pre-existing behaviour: scanned_sample.pdf produces 0 regions at dpi=200."""
    scanned_path = CORPUS_DIR / "scanned_sample.pdf"
    expected_count = golden_ocr_tags["documents"]["scanned_sample.pdf"]["dpi_200_baseline_region_count"]
    regions = TiledOCREngine.process_page_ocr(
        pdf_path=scanned_path,
        page_number=1,
        document_id=uuid4(),
        page_id=uuid4(),
        dpi=200,
    )
    assert len(regions) == expected_count
