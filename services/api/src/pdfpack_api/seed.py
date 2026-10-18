"""
Seed initial demo data for instant out-of-the-box workstation interaction.
Strictly matches Docs/Architecture.md Golden Scenario Section 5.2.
"""
from __future__ import annotations

import hashlib
from pathlib import Path
from uuid import UUID
import pymupdf

from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageInventoryRecord,
    PageTextRegion,
    BoundingBox,
)
from pdfpack_api.repository import repo
from pdfpack_api.config import settings

DEMO_DOC_ID = UUID("9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d")
DEMO_FILENAME = "Offshore_Facility_Unit4B_Master_PID_Book.pdf"


def seed_demo_document() -> None:
    """Pre-seeds the industrial demo document and 200-page sheet set on cold boot."""
    if repo.get_document(DEMO_DOC_ID) is not None:
        return

    vault_dir = settings.VAULT_DIR
    vault_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = vault_dir / f"{DEMO_DOC_ID}.pdf"

    # Create dummy master PDF with 200 pages if not already on disk
    if not pdf_path.exists():
        doc = pymupdf.open()
        for i in range(200):
            pageNum = i + 1
            w = 2384.0 if pageNum in (12, 104, 160) else 612.0
            h = 3370.0 if pageNum in (12, 104, 160) else 792.0
            page = doc.new_page(width=w, height=h)
            if pageNum == 12:
                page.insert_text(
                    (142.5, 520.0),
                    "SUCTION LINE TRANSMITTER [PT-001A] SPEC CLASS 300 FLANGED",
                    fontsize=12,
                )
            elif pageNum == 45:
                page.insert_text(
                    (260.0, 400.0),
                    "P&ID 04-B / TAG: PT 001A ELEVATION 14.2M SUCTION NOZZLE",
                    fontsize=12,
                )
            elif pageNum == 88:
                page.insert_text(
                    (190.0, 290.0),
                    "WIRING DIAGRAM CAB-2: PT O01A TO PLC RACK 3 TERMINAL 4",
                    fontsize=12,
                )
            else:
                page.insert_text((50.0, 50.0), f"P&ID Unit 4B Sheet {pageNum}", fontsize=10)
        doc.save(str(pdf_path))
        doc.close()

    h = hashlib.sha256()
    with open(pdf_path, "rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    sha256_hash = h.hexdigest()
    file_size = pdf_path.stat().st_size

    repo.create_document(
        doc_id=DEMO_DOC_ID,
        filename=DEMO_FILENAME,
        storage_path=str(pdf_path),
        sha256=sha256_hash,
        file_size=file_size,
    )
    doc_entry = repo.get_document(DEMO_DOC_ID)
    if doc_entry:
        doc_entry["total_pages"] = 200

    page_id_map = {}
    for i in range(200):
        pageNum = i + 1
        if pageNum in (45, 88):
            route = PageRoute.SCANNED_RASTER
        elif pageNum in (12, 104, 160, 47):
            route = PageRoute.LARGE_DRAWING
        else:
            route = PageRoute.NATIVE_DIGITAL

        rec = PageInventoryRecord(
            page_number=pageNum,
            width_points=2384.0 if pageNum in (12, 104, 160) else 612.0,
            height_points=3370.0 if pageNum in (12, 104, 160) else 792.0,
            rotation_degrees=0,
            route=route,
            native_char_count=120 if route == PageRoute.NATIVE_DIGITAL else 0,
        )
        page_id = repo.add_page(DEMO_DOC_ID, rec)
        page_id_map[pageNum] = page_id

        if pageNum == 47:
            repo.update_page_status(
                DEMO_DOC_ID,
                pageNum,
                PageStatus.PARTIAL_WARNING,
                warning="OCR_TIMEOUT_DENSE_DRAWING_EXCEEDED_45S",
            )
        else:
            repo.update_page_status(DEMO_DOC_ID, pageNum, PageStatus.INDEXED)

    # Seed Text Regions with spatial bounding boxes
    p12_id = page_id_map[12]
    p45_id = page_id_map[45]
    p88_id = page_id_map[88]

    regions = [
        PageTextRegion(
            region_id=UUID("11111111-1111-1111-1111-111111111111"),
            document_id=DEMO_DOC_ID,
            page_id=p12_id,
            page_number=12,
            raw_text="PT-001A",
            normalized_text="PT-001A",
            source_type="NATIVE",
            bbox=BoundingBox(x=142.5, y=512.0, width=78.0, height=22.0),
            confidence=1.0,
        ),
        PageTextRegion(
            region_id=UUID("22222222-2222-2222-2222-222222222222"),
            document_id=DEMO_DOC_ID,
            page_id=p45_id,
            page_number=45,
            raw_text="PT 001A",
            normalized_text="PT-001A",
            source_type="OCR",
            bbox=BoundingBox(x=260.0, y=390.5, width=82.0, height=24.0),
            confidence=0.94,
        ),
        PageTextRegion(
            region_id=UUID("33333333-3333-3333-3333-333333333333"),
            document_id=DEMO_DOC_ID,
            page_id=p88_id,
            page_number=88,
            raw_text="PT O01A",
            normalized_text="PT-001A",
            source_type="OCR",
            bbox=BoundingBox(x=190.0, y=280.0, width=80.0, height=22.0),
            confidence=0.74,
        ),
    ]
    repo.add_regions(DEMO_DOC_ID, regions)
    repo.update_document_status(
        DEMO_DOC_ID,
        DocStatus.COMPLETED_WITH_WARNINGS,
        details={
            "unindexed_pages": [47],
            "warnings": [
                {
                    "page": 47,
                    "code": "OCR_TIMEOUT",
                    "detail": "OCR_TIMEOUT_DENSE_DRAWING_EXCEEDED_45S",
                }
            ],
        },
    )
