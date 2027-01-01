"""
PDFpack Document Processing & Orchestration Service.
Strictly implements docs/Architecture.md Section 3 & Section 6.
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
from pdfpack_common.logger import get_logger
from pdfpack_common.settings import get_indexing_pipeline_version
from pdfpack_common.tasks import TaskQueue
from pdfpack_api.events import event_bus
from pdfpack_api.repository import repo

logger = get_logger("pdfpack_api.document_service")


class DocumentService:
    """
    Orchestrates the ingestion, validation, inventory, and concurrent extraction
    pipeline with fail-closed semantics and live SSE event broadcasting.
    """

    _running_tasks: Dict[UUID, asyncio.Task] = {}

    @classmethod
    def cancel_pipeline(cls, document_id: UUID) -> bool:
        """Cancels active in-flight extraction pipeline for the given document."""
        repo.cancel_document(document_id)
        TaskQueue.cancel_document(document_id)
        task = cls._running_tasks.get(document_id)
        stopped = False
        if task and not task.done():
            task.cancel()
            stopped = True
            logger.info("document_pipeline_task_cancelled", document_id=str(document_id))
        return stopped

    @classmethod
    async def process_document_pipeline(
        cls,
        document_id: UUID,
        pdf_path: Path,
        user_orientation: int = 0,
        is_engineering_drawing: bool = False,
        skip_indexing: bool = False,
        page_orientations: Optional[dict[int, int]] = None,
    ) -> None:
        """
        Background pipeline:
        1. Validate PDF header & object tree
        2. Inventory pages & route classification
        3. Dispatch extraction (Native or Tiled OCR) unless skip_indexing is True
        4. Fail-closed status evaluation
        5. Emit SSE events
        """
        current_task = asyncio.current_task()
        if current_task:
            cls._running_tasks[document_id] = current_task

        try:
            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("pipeline_aborted_cancelled_at_start", document_id=str(document_id))
                return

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
            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("pipeline_aborted_cancelled_before_inventory", document_id=str(document_id))
                return

            repo.update_document_status(document_id, DocStatus.INVENTORYING)
            inventory: List[PageInventoryRecord] = await asyncio.to_thread(
                PageInventoryEngine.inventory_document, pdf_path
            )
            total_pages = len(inventory)

            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("pipeline_aborted_cancelled_after_inventory", document_id=str(document_id))
                return

            doc_entry = repo.get_document(document_id)
            repo.update_document_total_pages(document_id, total_pages)

            page_id_map: Dict[int, UUID] = {}
            if skip_indexing:
                for inv in inventory:
                    page_id = repo.add_page(document_id, inv)
                    page_id_map[inv.page_number] = page_id
                    repo.update_page_status(document_id, inv.page_number, PageStatus.SKIPPED)
            elif hasattr(repo, "add_pages_bulk"):
                page_id_map = repo.add_pages_bulk(document_id, inventory)
            else:
                for inv in inventory:
                    page_id = repo.add_page(document_id, inv)
                    page_id_map[inv.page_number] = page_id

            # Fast Path: If indexing is bypassed (Quick View & Split mode)
            if skip_indexing:
                repo.update_document_status(
                    document_id,
                    DocStatus.READY_FOR_SEARCH,
                    details={"indexing_bypassed": True, "unindexed_pages": [], "warnings": []},
                )
                logger.info("pipeline_indexing_bypassed_quick_open", document_id=str(document_id), total_pages=total_pages)

                # Emit ready_for_view and complete SSE events immediately
                await event_bus.publish(
                    str(document_id),
                    "ready_for_view",
                    {
                        "document_id": str(document_id),
                        "total_pages": total_pages,
                        "status": "READY_FOR_SEARCH",
                        "filename": doc_entry.get("original_filename", "") if doc_entry else "",
                        "indexing_bypassed": True,
                    },
                )
                await event_bus.publish(
                    str(document_id),
                    "progress",
                    {
                        "stage": "READY",
                        "pages_total": total_pages,
                        "pages_completed": total_pages,
                        "percent": 100.0,
                    },
                )
                await event_bus.publish(
                    str(document_id),
                    "complete",
                    {
                        "document_id": str(document_id),
                        "status": DocStatus.READY_FOR_SEARCH.value,
                        "search_ready": False,
                        "indexing_bypassed": True,
                        "warnings": [],
                    },
                )
                return

            repo.update_document_status(document_id, DocStatus.EXTRACTING)
            
            # Progressive Unlock: Emit ready_for_view immediately so client can view PDF in seconds
            await event_bus.publish(
                str(document_id),
                "ready_for_view",
                {
                    "document_id": str(document_id),
                    "total_pages": total_pages,
                    "status": "EXTRACTING",
                    "filename": doc_entry.get("original_filename", "") if doc_entry else "",
                },
            )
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

            # Step 3: Concurrent Page Extraction Pipeline with Bounded Semaphore & SymSpell dedup
            unindexed_pages: List[int] = []
            warnings: List[dict] = []
            completed_count = 0
            seen_terms: set[str] = set()
            lock = asyncio.Lock()
            # Bounded concurrency: up to 4 parallel workers (prevents OOM while maximizing CPU throughput)
            import os
            concurrency = min(os.cpu_count() or 4, 4)
            sem = asyncio.Semaphore(concurrency)

            def _extract_worker(p_num: int, inv_rec: PageInventoryRecord, p_id: UUID) -> List[PageTextRegion]:
                native_regions: List[PageTextRegion] = []
                # Vector-first CAD fast path: extract native text when present
                if inv_rec.native_char_count > 0 or inv_rec.route == PageRoute.NATIVE_DIGITAL:
                    native_regions = NativeExtractionEngine.extract_page_text_regions(
                        pdf_path=pdf_path,
                        page_number=p_num,
                        document_id=document_id,
                        page_id=p_id,
                    )

                # Never silently bypass OCR on scanned/hybrid/image-backed large drawings
                # just because a small native stamp or footer (>20 chars) was extracted.
                needs_ocr = (
                    inv_rec.route in (PageRoute.SCANNED_RASTER, PageRoute.LARGE_DRAWING, PageRoute.HYBRID_MIXED)
                    and (
                        not native_regions
                        or (
                            inv_rec.embedded_images_count > 0
                            and inv_rec.native_char_count < 150
                        )
                    )
                )
                if not needs_ocr:
                    return native_regions

                page_orientation = (
                    page_orientations.get(p_num, user_orientation)
                    if page_orientations
                    else user_orientation
                )
                ocr_regions = TiledOCREngine.process_page_ocr(
                    pdf_path=pdf_path,
                    page_number=p_num,
                    document_id=document_id,
                    page_id=p_id,
                    user_orientation=page_orientation,
                    is_engineering_drawing=is_engineering_drawing or inv_rec.is_large_format,
                )
                if not native_regions:
                    return ocr_regions

                # Merge native + OCR regions, dropping OCR words duplicated over native regions
                from pdfpack_common.coordinates import calculate_iou

                merged = list(native_regions)
                base_order = len(merged)
                for o_reg in ocr_regions:
                    if any(
                        n_reg.normalized_text == o_reg.normalized_text
                        and calculate_iou(n_reg.bbox, o_reg.bbox) >= 0.50
                        for n_reg in native_regions
                    ):
                        continue
                    o_reg.reading_order = base_order
                    merged.append(o_reg)
                    base_order += 1
                return merged

            async def _process_page_task(inv: PageInventoryRecord) -> None:
                nonlocal completed_count
                if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                    return

                page_num = inv.page_number
                page_id = page_id_map[page_num]

                try:
                    async with sem:
                        if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                            return
                        regions = await asyncio.to_thread(_extract_worker, page_num, inv, page_id)

                    if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                        return

                    if regions:
                        repo.add_regions(
                            document_id,
                            regions,
                            seen_terms=seen_terms,
                            defer_stats=True,
                        )
                        repo.update_page_status(document_id, page_num, PageStatus.INDEXED)
                    else:
                        repo.update_page_status(document_id, page_num, PageStatus.SKIPPED)

                except Exception as ex:
                    if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                        return
                    # Fail-closed semantics: record page failure, do not abort whole pipeline
                    repo.update_page_status(
                        document_id,
                        page_num,
                        PageStatus.PARTIAL_WARNING,
                        warning=str(ex),
                    )
                    async with lock:
                        unindexed_pages.append(page_num)
                        warnings.append({"page": page_num, "code": "EXTRACTION_FAILED", "detail": str(ex)})

                if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                    return

                async with lock:
                    completed_count += 1
                    pages_done = completed_count
                    percent = round(10.0 + (pages_done / total_pages) * 85.0, 1)

                # Emit page_done & progress SSE events
                await event_bus.publish(
                    str(document_id),
                    "page_done",
                    {
                        "page_number": page_num,
                        "route": inv.route.value,
                        "status": "INDEXED" if page_num not in unindexed_pages else "PARTIAL_WARNING",
                        "pages_completed": pages_done,
                        "pages_total": total_pages,
                        "percent": percent,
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

            # Prioritize native digital pages first for instantaneous search availability
            sorted_inventory = sorted(
                inventory,
                key=lambda x: 0 if x.route == PageRoute.NATIVE_DIGITAL else 1,
            )
            await asyncio.gather(*[_process_page_task(inv) for inv in sorted_inventory])

            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("pipeline_aborted_cancelled_before_finalize", document_id=str(document_id))
                return

            if hasattr(repo, "finalize_document_search_stats"):
                repo.finalize_document_search_stats(document_id)

            # Step 4: Finalize Document State with Fail-Closed Semantics
            final_status = (
                DocStatus.COMPLETED_WITH_WARNINGS if unindexed_pages else DocStatus.READY_FOR_SEARCH
            )
            repo.update_document_status(
                document_id,
                final_status,
                details={
                    "unindexed_pages": unindexed_pages,
                    "warnings": warnings,
                    "pipeline_version": get_indexing_pipeline_version(),
                },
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

        except asyncio.CancelledError:
            logger.info("pipeline_asyncio_task_cancelled", document_id=str(document_id))
            return
        except Exception as err:
            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("pipeline_suppressing_error_after_cancelled", document_id=str(document_id))
                return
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
        finally:
            cls._running_tasks.pop(document_id, None)

