"""Tests for lossless PDF bookmark/outline preservation in LosslessExportEngine."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pymupdf

from pdfpack_common.exporter import LosslessExportEngine, _append_sanitized_toc_entry


def _make_sample_pdf(path: Path, num_pages: int, prefix: str, toc: list | None = None) -> str:
    doc = pymupdf.open()
    for i in range(1, num_pages + 1):
        pg = doc.new_page(width=612, height=792)
        pg.insert_text((72, 100), f"{prefix} Page {i}", fontsize=14)
    if toc:
        doc.set_toc(toc)
    doc.save(str(path))
    doc.close()
    return LosslessExportEngine.calculate_sha256(path)


def test_single_doc_export_generates_bookmarks_and_uses_source_filename(tmp_path: Path):
    vault_file = tmp_path / ("a" * 64 + ".pdf")
    out = tmp_path / "out_pack.pdf"
    src_toc = [
        [1, "Header\nSection", 1],
        [2, "Loop Diagram", 3],
        [1, "Omitted Page Entry", 4],
    ]
    sha = _make_sample_pdf(vault_file, 4, "PID", toc=src_toc)

    res = LosslessExportEngine.slice_and_validate(
        source_pdf_path=vault_file,
        expected_source_sha256=sha,
        selected_pages=[1, 3],
        output_pdf_path=out,
        insert_manifest_cover=True,
        include_bookmarks=True,
        source_filename="Unit_100_PID.pdf",
    )
    assert res["output_pages"] == 3

    with pymupdf.open(str(out)) as doc:
        toc = doc.get_toc(simple=True)
        # Hierarchy invariant: first level == 1 and next <= prev + 1
        assert toc[0][0] == 1
        for prev, cur in zip(toc, toc[1:], strict=False):
            assert cur[0] <= prev[0] + 1

        titles = [entry[1] for entry in toc]
        assert "Work-Pack Provenance Cover" in titles
        assert "Unit_100_PID.pdf (2 sheets)" in titles
        assert ("a" * 64 + ".pdf") not in " ".join(titles)
        assert "Original Bookmarks" in titles
        assert "Header Section" in titles  # newline stripped
        assert "Loop Diagram" in titles
        assert "Omitted Page Entry" not in titles

        page_by_title = {t: p for _l, t, p in toc}
        assert page_by_title["Work-Pack Provenance Cover"] == 1
        assert page_by_title["Header Section"] == 2
        assert page_by_title["Loop Diagram"] == 3


def test_single_doc_export_bookmarks_disabled(tmp_path: Path):
    src = tmp_path / "no_toc.pdf"
    out = tmp_path / "out_no_toc.pdf"
    sha = _make_sample_pdf(src, 2, "DOC")

    LosslessExportEngine.slice_and_validate(
        source_pdf_path=src,
        expected_source_sha256=sha,
        selected_pages=[1, 2],
        output_pdf_path=out,
        insert_manifest_cover=False,
        include_bookmarks=False,
    )
    with pymupdf.open(str(out)) as doc:
        assert doc.get_toc(simple=True) == []


def test_multi_doc_export_groups_bookmarks_duplicates_and_non_string_slice(tmp_path: Path):
    src_a = tmp_path / "drawing_a.pdf"
    src_b = tmp_path / "spec_b.pdf"
    out = tmp_path / "multi_pack.pdf"
    sha_a = _make_sample_pdf(src_a, 3, "DRW", toc=[[1, "Title Block", 2]])
    sha_b = _make_sample_pdf(src_b, 2, "SPEC", toc=[[1, "Pump Spec", 1]])

    doc_a_id = uuid4()
    doc_b_id = uuid4()
    items = [
        {
            "document_id": doc_a_id,
            "page_number": 2,
            "source_pdf_path": src_a,
            "expected_source_sha256": sha_a,
            "filename": "drawing_a.pdf",
            "slice_name": "Main Valve Sheet",
        },
        {
            "document_id": doc_a_id,
            "page_number": 2,
            "source_pdf_path": src_a,
            "expected_source_sha256": sha_a,
            "filename": "drawing_a.pdf",
            "slice_name": 12345,  # non-string truthy value must not abort TOC
        },
        {
            "document_id": doc_b_id,
            "page_number": 1,
            "source_pdf_path": src_b,
            "expected_source_sha256": sha_b,
            "filename": "spec_b.pdf",
            "slice_name": "Data Sheet",
        },
    ]

    res = LosslessExportEngine.slice_and_validate_multi_document(
        items=items,
        output_pdf_path=out,
        insert_manifest_cover=False,
        allow_duplicates=True,
        include_bookmarks=True,
    )
    assert res["output_pages"] == 3

    with pymupdf.open(str(out)) as doc:
        toc = doc.get_toc(simple=True)
        titles = [entry[1] for entry in toc]
        assert "drawing_a.pdf (2 sheets)" in titles
        assert "spec_b.pdf (1 sheet)" in titles
        assert "P.2: Main Valve Sheet" in titles
        assert "P.2: 12345" in titles
        assert "P.1: Data Sheet" in titles
        assert "Original Bookmarks" in titles
        assert "Title Block" in titles
        assert "Pump Spec" in titles


def test_sanitized_toc_entry_enforces_hierarchy_and_strips_controls():
    toc: list = []
    _append_sanitized_toc_entry(toc, 5, "Jump\r\n\x00level", 1, 3)
    _append_sanitized_toc_entry(toc, 9, "Deep jump", 2, 3)
    _append_sanitized_toc_entry(toc, 2, "OOB page", 99, 3)
    _append_sanitized_toc_entry(toc, 2, "   ", 3, 3)
    assert toc == [[1, "Jump level", 1], [2, "Deep jump", 2], [2, "Page 3", 3]]
