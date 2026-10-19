"""
Unit tests for PDFpack Lossless Slicing & Two-Phase Verification Gate.
Verifies Docs/Architecture.md Section 3.5.
"""

from pathlib import Path
import pytest
import pymupdf
from pdfpack_common.exporter import LosslessExportEngine


CORPUS_DIR = Path(__file__).parent / "corpus"
DIGITAL_SAMPLE = CORPUS_DIR / "digital_sample.pdf"


def test_lossless_slice_and_validation(tmp_path):
    """
    Slices pages [1, 3] from 3-page digital sample, verifies two-phase validation
    and output SHA-256.
    """
    assert DIGITAL_SAMPLE.exists(), "Golden Corpus digital_sample.pdf must exist"

    source_sha256 = LosslessExportEngine.calculate_sha256(DIGITAL_SAMPLE)
    out_pdf = tmp_path / "work_pack_pages_1_3.pdf"

    result = LosslessExportEngine.slice_and_validate(
        source_pdf_path=DIGITAL_SAMPLE,
        expected_source_sha256=source_sha256,
        selected_pages=[1, 3],
        output_pdf_path=out_pdf,
    )

    assert result["status"] == "VALIDATED_AND_READY"
    assert result["output_pages"] == 2
    assert result["integrity_verified"] is True
    assert result["output_sha256"] is not None

    # Verify physical file
    doc = pymupdf.open(str(out_pdf))
    assert len(doc) == 2
    # Verify vector text is still present in sliced pages (not rasterized!)
    t1 = doc[0].get_text()
    assert "SUCTION LINE TRANSMITTER" in t1
    t2 = doc[1].get_text()
    assert "CALIBRATION CERTIFICATE" in t2
    doc.close()


def test_tampered_source_hash_rejection(tmp_path):
    """Verifies that an altered or incorrect source hash halts export immediately."""
    out_pdf = tmp_path / "invalid.pdf"
    with pytest.raises(ValueError, match="Source hash mismatch"):
        LosslessExportEngine.slice_and_validate(
            source_pdf_path=DIGITAL_SAMPLE,
            expected_source_sha256="0000000000000000000000000000000000000000000000000000000000000000",
            selected_pages=[1],
            output_pdf_path=out_pdf,
        )


def test_out_of_bounds_page_rejection(tmp_path):
    """Verifies that invalid page numbers trigger clean IndexError."""
    source_sha256 = LosslessExportEngine.calculate_sha256(DIGITAL_SAMPLE)
    out_pdf = tmp_path / "out_of_bounds.pdf"

    with pytest.raises(IndexError, match="Page 99 out of bounds"):
        LosslessExportEngine.slice_and_validate(
            source_pdf_path=DIGITAL_SAMPLE,
            expected_source_sha256=source_sha256,
            selected_pages=[1, 99],
            output_pdf_path=out_pdf,
        )


def test_custom_page_sequence_reordering(tmp_path):
    """
    Verifies that pages reordered by user (e.g. [3, 1]) are exported
    in exact requested order with full two-phase verification gate validation.
    """
    source_sha256 = LosslessExportEngine.calculate_sha256(DIGITAL_SAMPLE)
    out_pdf = tmp_path / "work_pack_reordered_3_1.pdf"

    result = LosslessExportEngine.slice_and_validate(
        source_pdf_path=DIGITAL_SAMPLE,
        expected_source_sha256=source_sha256,
        selected_pages=[3, 1],
        output_pdf_path=out_pdf,
    )

    assert result["status"] == "VALIDATED_AND_READY"
    assert result["output_pages"] == 2
    assert result["integrity_verified"] is True

    # Verify physical file page order
    doc = pymupdf.open(str(out_pdf))
    assert len(doc) == 2

    # In reordered output [3, 1], first page must be original page 3, second page must be original page 1
    t1 = doc[0].get_text()
    assert "CALIBRATION CERTIFICATE" in t1, "First page must be original sheet 3"

    t2 = doc[1].get_text()
    assert "SUCTION LINE TRANSMITTER" in t2, "Second page must be original sheet 1"

    doc.close()

