"""Tests for banded Damerau-Levenshtein, SymSpell delete index, and fuzzy confidence caps."""

from uuid import uuid4

from pdfpack_common.fuzzy import (
    damerau_levenshtein_distance,
    generate_deletes,
    symspell_lookup_keys,
)
from pdfpack_common.matching import MatchClassifier
from pdfpack_common.models import (
    BoundingBox,
    DocStatus,
    MatchTier,
    MatchTierConfidence,
    PageInventoryRecord,
    PageRoute,
    PageStatus,
    PageTextRegion,
    SearchQueryRequest,
    SearchType,
)
from pdfpack_api.repository import repo
from pdfpack_api.services.search_service import SearchService


def _seed_doc(tmp_path, pages_texts):
    doc_id = uuid4()
    pdf_file = tmp_path / f"{doc_id}.pdf"
    pdf_file.write_bytes(b"%PDF-1.4 fuzzy")
    repo.create_document(
        doc_id=doc_id,
        filename=f"fuzzy_{doc_id.hex[:6]}.pdf",
        storage_path=str(pdf_file),
        sha256=uuid4().hex,
        file_size=64,
        organization_id="org_fuzzy",
        uploaded_by="tester",
    )
    repo.update_document_status(doc_id, DocStatus.READY_FOR_SEARCH)
    for p_num, texts in enumerate(pages_texts, start=1):
        p_id = repo.add_page(
            doc_id,
            PageInventoryRecord(
                page_number=p_num,
                width_points=612.0,
                height_points=792.0,
                route=PageRoute.NATIVE_DIGITAL,
            ),
        )
        repo.update_page_status(doc_id, p_num, PageStatus.INDEXED)
        regs = [
            PageTextRegion(
                page_id=p_id,
                document_id=doc_id,
                source_type="NATIVE",
                raw_text=t,
                normalized_text=t.upper(),
                bbox=BoundingBox(x=20.0 + i * 70.0, y=500.0, width=60.0, height=12.0),
                confidence=1.0,
                reading_order=i,
                region_kind="WORD",
            )
            for i, t in enumerate(texts)
        ]
        repo.add_regions(doc_id, regs)
    return doc_id


def test_damerau_levenshtein_transpositions_and_early_exit():
    assert damerau_levenshtein_distance("VALVE", "VAVLE", max_dist=1) == 1
    assert damerau_levenshtein_distance("COMPRESSOR", "COMPRESER", max_dist=2) == 2
    assert damerau_levenshtein_distance("COMPRESSOR", "COMPXRSZR", max_dist=2) == 3
    assert damerau_levenshtein_distance("PT-001A", "PT-001A", max_dist=1) == 0


def test_symspell_delete_caps():
    assert generate_deletes("AB", max_dist=2) == set()
    d1 = generate_deletes("VALV", max_dist=2)
    assert all(len(k) >= 3 for k in d1)  # capped to depth 1 for len <= 4
    keys = symspell_lookup_keys("VAVLE", max_dist=1)
    assert "VAVLE" in keys
    assert "VAVE" in keys or "VALE" in keys


def test_match_classifier_detailed_transposition_and_distance_2():
    res1 = MatchClassifier.classify_detailed("VAVLE", "VALVE", "NATIVE", max_fuzzy_distance=1)
    assert res1 is not None
    tier, conf, dist = res1
    assert tier == MatchTier.FUZZY_CANDIDATE
    assert conf == MatchTierConfidence.FUZZY_CANDIDATE == 0.50
    assert dist == 1

    res2 = MatchClassifier.classify_detailed("COMPRESER", "COMPRESSOR", "OCR", max_fuzzy_distance=2)
    assert res2 is not None
    assert res2[0] == MatchTier.FUZZY_CANDIDATE
    assert res2[1] == MatchTierConfidence.FUZZY_DISTANCE_2 == 0.40
    assert res2[2] == 2


def test_symspell_pruned_fuzzy_search_distance_1_and_2(tmp_path):
    doc_id = _seed_doc(
        tmp_path,
        [
            ["HEADER", "DRAWING", "INDEX"],
            ["ISOLATION", "VALVE", "SPEC"],
            ["CENTRIFUGAL", "COMPRESSOR", "UNIT"],
        ],
    )
    # Transposition d=1 hits page 2 only via SymSpell
    res_d1 = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="VAVLE", search_type=SearchType.FUZZY, fuzzy_max_distance=1),
    )
    assert res_d1.pruning_strategy == "SYMSPELL"
    assert res_d1.total_hits == 1
    assert res_d1.hits[0].matched_text == "VALVE"
    assert res_d1.hits[0].page_number == 2
    assert res_d1.hits[0].confidence == 0.50
    assert res_d1.hits[0].edit_distance == 1

    # d=1 misses d=2 typo COMPRESER
    res_miss = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="COMPRESER", search_type=SearchType.FUZZY, fuzzy_max_distance=1),
    )
    assert res_miss.total_hits == 0

    # d=2 finds COMPRESSOR on page 3 with confidence 0.40
    res_d2 = SearchService.execute_search(
        doc_id,
        SearchQueryRequest(query="COMPRESER", search_type=SearchType.FUZZY, fuzzy_max_distance=2),
    )
    assert res_d2.pruning_strategy == "SYMSPELL"
    assert res_d2.total_hits == 1
    assert res_d2.hits[0].matched_text == "COMPRESSOR"
    assert res_d2.hits[0].confidence == 0.40
    assert res_d2.hits[0].edit_distance == 2
