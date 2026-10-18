"""
PDFpack Document Processing & Orchestration Service.
Strictly implements Docs/Architecture.md Section 3 & Section 6.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import List, Dict, Any, Optional
from uuid import UUID
import pymupdf

from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageInventoryRecord,
    PageTextRegion,
)
from pdfpack_worker.tasks.inventory import PageInventoryEngine
from pdfpack_worker.tasks.native import NativeExtractionEngine
from pdfpack_worker.tasks.ocr import TiledOCREngine
from pdfpack_api.events import event_bus
from pdfpack_api.repository import repo


class DocumentService:
    """
    Orchestrates the ingestion, validation, inventory, and concurrent extraction
    pipeline with fail-closed semantics and live SSE event broadcasting.
    """

    @classmethod
    async def process_document_pipeline(
        cls,
        document_id: UUID,
        pdf_path: Path,
    ) -> None:
        """
        Background pipeline:
        1. Validate PDF header & object tree
        2. Inventory pages & route classification
        3. Dispatch extraction (Native or Tiled OCR)
        4. Fail-closed status evaluation
        5. Emit SSE events
        """
        try:
            repo.update_document_status(document_id, DocStatus.VALIDATING)
            await event_bus.publish(
                str(document_id),
                "progress",
                {"stage": "VALIDATING", "percent": 5.0},
            )

            # Step 1: Validate Magic Bytes (%PDF-) & encryption
            with open(pdf_path, "rb") as f:
                header = f.read(5)
                if header != b"%PDF-":
                    raise ValueError("Security Violation: File lacks valid %PDF- magic header.")

            doc_inspect = pymupdf.open(str(pdf_path))
            if doc_inspect.is_encrypted:
                doc_inspect.close()
                raise ValueError("Encrypted PDFs requiring passwords are not supported.")
            doc_inspect.close()

            # Step 2: Page Inventory
            repo.update_document_status(document_id, DocStatus.INVENTORYING)
            inventory: List[PageInventoryRecord] = PageInventoryEngine.inventory_document(pdf_path)
            total_pages = len(inventory)

            doc_entry = repo.get_document(document_id)
            if doc_entry:
                doc_entry["total_pages"] = total_pages

            page_id_map: Dict[int, UUID] = {}
            for inv in inventory:
                page_id = repo.add_page(document_id, inv)
                page_id_map[inv.page_number] = page_id

            repo.update_document_status(document_id, DocStatus.EXTRACTING)
            await event_bus.publish(
                str(document_id),
                "progress",
                {
                    "stage": "EXTRACTING",
                    "pages_total": total_pages,
                    "pages_completed": 0,
                    "percent": 10.0,
                },
            )

            # Step 3: Page Extraction Pipeline
            unindexed_pages: List[int] = []
            warnings: List[dict] = []

            for idx, inv in enumerate(inventory):
                page_num = inv.page_number
                page_id = page_id_map[page_num]

                try:
                    if inv.route == PageRoute.NATIVE_DIGITAL:
                        regions = NativeExtractionEngine.extract_page_text_regions(
                            pdf_path=pdf_path,
                            page_number=page_num,
                            document_id=document_id,
                            page_id=page_id,
                        )
                        repo.add_regions(document_id, regions)
                        repo.update_page_status(document_id, page_num, PageStatus.INDEXED)

                    elif inv.route in (PageRoute.SCANNED_RASTER, PageRoute.LARGE_DRAWING, PageRoute.HYBRID_MIXED):
                        # Run OCR task
                        regions = TiledOCREngine.process_page_ocr(
                            pdf_path=pdf_path,
                            page_number=page_num,
                            document_id=document_id,
                            page_id=page_id,
                        )
                        repo.add_regions(document_id, regions)
                        repo.update_page_status(document_id, page_num, PageStatus.INDEXED)
                    else:
                        repo.update_page_status(document_id, page_num, PageStatus.SKIPPED)

                except Exception as ex:
                    # Fail-closed semantics: record page failure, do not abort whole pipeline
                    repo.update_page_status(
                        document_id,
                        page_num,
                        PageStatus.PARTIAL_WARNING,
                        warning=str(ex),
                    )
                    unindexed_pages.append(page_num)
                    warnings.append({"page": page_num, "code": "EXTRACTION_FAILED", "detail": str(ex)})

                # Emit page_done SSE event
                pages_done = idx + 1
                percent = round(10.0 + (pages_done / total_pages) * 85.0, 1)

                await event_bus.publish(
                    str(document_id),
                    "page_done",
                    {
                        "page_number": page_num,
                        "route": inv.route.value,
                        "status": "INDEXED" if page_num not in unindexed_pages else "PARTIAL_WARNING",
                    },
                )
                await event_bus.publish(
                    str(document_id),
                    "progress",
                    {
                        "stage": "EXTRACTING",
                        "pages_total": total_pages,
                        "pages_completed": pages_done,
                        "pages_warning": len(unindexed_pages),
                        "percent": percent,
                    },
                )

            # Step 4: Finalize Document State with Fail-Closed Semantics
            final_status = (
                DocStatus.COMPLETED_WITH_WARNINGS if unindexed_pages else DocStatus.READY_FOR_SEARCH
            )
            repo.update_document_status(
                document_id,
                final_status,
                details={"unindexed_pages": unindexed_pages, "warnings": warnings},
            )

            # Emit complete SSE event
            await event_bus.publish(
                str(document_id),
                "complete",
                {
                    "document_id": str(document_id),
                    "status": final_status.value,
                    "search_ready": True,
                    "warnings": warnings,
                },
            )

        except Exception as err:
            repo.update_document_status(
                document_id,
                DocStatus.FAILED,
                details={"error": str(err)},
            )
            await event_bus.publish(
                str(document_id),
                "error",
                {"document_id": str(document_id), "error": str(err)},
            )
