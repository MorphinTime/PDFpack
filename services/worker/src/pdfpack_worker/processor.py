"""
PDFpack Worker Extraction Pipeline Processor.
Self-contained worker logic running inside the air-gapped compute tier.
Durable persistence via shared DurableRepository and live telemetry via Redis Pub/Sub.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import List, Dict, Any, Optional
from uuid import UUID
import pymupdf

from pdfpack_common.logger import get_logger
from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageInventoryRecord,
    PageTextRegion,
)
from pdfpack_common.settings import get_worker_ocr_concurrency
from pdfpack_common.tasks import TaskQueue
from pdfpack_common.redis_pool import get_sync_redis
from pdfpack_common.repository import repo
from pdfpack_worker.tasks.inventory import PageInventoryEngine
from pdfpack_worker.tasks.native import NativeExtractionEngine
from pdfpack_worker.tasks.ocr import TiledOCREngine

logger = get_logger("pdfpack_worker.processor")


class WorkerPipelineProcessor:
    """Processes document inventory and extraction tasks within worker fleet."""

    @classmethod
    async def emit_event(cls, document_id: str, event_type: str, data: dict, redis_client=None) -> None:
        """Publishes progress and page events to Redis Pub/Sub channel for API SSE broadcast."""
        client = redis_client or get_sync_redis(socket_timeout=1.5)
        if client:
            try:
                payload = json.dumps({"event": event_type, "data": data})
                client.publish(f"pdfpack:events:{document_id}", payload)
            except Exception as e:
                logger.debug("redis_event_emit_failed", error=str(e))

    @classmethod
    async def process_document(
        cls,
        document_id: UUID,
        pdf_path: Path,
        user_orientation: int = 0,
        is_engineering_drawing: bool = False,
        page_orientations: dict[int, int] | None = None,
    ) -> None:
        doc_str = str(document_id)
        redis_client = get_sync_redis(socket_timeout=2.0)

        logger.info(
            "worker_pipeline_starting",
            document_id=doc_str,
            pdf_path=str(pdf_path),
            user_orientation=user_orientation,
            is_engineering_drawing=is_engineering_drawing,
        )
        try:
            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("worker_pipeline_aborted_cancelled_at_start", document_id=doc_str)
                return

            repo.update_document_status(document_id, DocStatus.VALIDATING)
            await cls.emit_event(doc_str, "progress", {"stage": "VALIDATING", "percent": 5.0}, redis_client)

            # Step 1: Magic bytes validation & encryption check
            with open(pdf_path, "rb") as f:
                header = f.read(5)
                if header != b"%PDF-":
                    raise ValueError("Security Violation: File lacks valid %PDF- magic header.")

            doc_inspect = pymupdf.open(str(pdf_path))
            if doc_inspect.is_encrypted:
                doc_inspect.close()
                raise ValueError("Encrypted PDFs requiring passwords are not supported.")
            doc_inspect.close()

            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("worker_pipeline_aborted_cancelled_before_inventory", document_id=doc_str)
                return

            # Step 2: Page Inventory
            repo.update_document_status(document_id, DocStatus.INVENTORYING)
            await cls.emit_event(doc_str, "progress", {"stage": "INVENTORYING", "percent": 8.0}, redis_client)
            inventory: List[PageInventoryRecord] = PageInventoryEngine.inventory_document(pdf_path)
            total_pages = len(inventory)

            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("worker_pipeline_aborted_cancelled_after_inventory", document_id=doc_str)
                return

            doc_entry = repo.get_document(document_id)
            repo.update_document_total_pages(document_id, total_pages)

            page_id_map: Dict[int, UUID] = {}
            for inv in inventory:
                page_id = repo.add_page(document_id, inv)
                page_id_map[inv.page_number] = page_id

            repo.update_document_status(document_id, DocStatus.EXTRACTING)

            # Emit ready for view event for immediate progressive unlock
            await cls.emit_event(
                doc_str,
                "ready_for_view",
                {
                    "document_id": doc_str,
                    "total_pages": total_pages,
                    "status": "EXTRACTING",
                    "filename": doc_entry.get("original_filename", "") if doc_entry else "",
                },
                redis_client,
            )

            # Step 3: Concurrent Page Extraction with bounded concurrency (Pillar 2: M1 Performance core alignment)
            concurrency = get_worker_ocr_concurrency()
            sem = asyncio.Semaphore(concurrency)
            lock = asyncio.Lock()
            completed_count = 0
            unindexed_pages: List[int] = []
            warnings: List[dict] = []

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
                        repo.add_regions(document_id, regions)
                        repo.update_page_status(document_id, page_num, PageStatus.INDEXED)
                    else:
                        repo.update_page_status(document_id, page_num, PageStatus.SKIPPED)

                except Exception as ex:
                    if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                        return
                    # Fail-closed semantics: mark page with warning, don't abort entire job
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
                    done = completed_count
                    pct = round(10.0 + (done / total_pages) * 85.0, 1)

                await cls.emit_event(
                    doc_str,
                    "page_done",
                    {
                        "page_number": page_num,
                        "route": inv.route.value,
                        "status": "INDEXED" if page_num not in unindexed_pages else "PARTIAL_WARNING",
                        "pages_completed": done,
                        "pages_total": total_pages,
                        "percent": pct,
                    },
                    redis_client,
                )
                await cls.emit_event(
                    doc_str,
                    "progress",
                    {
                        "stage": "EXTRACTING",
                        "pages_total": total_pages,
                        "pages_completed": done,
                        "pages_warning": len(unindexed_pages),
                        "percent": pct,
                    },
                    redis_client,
                )

            # Prioritize native digital pages first for instantaneous search availability
            sorted_inventory = sorted(
                inventory,
                key=lambda x: 0 if x.route == PageRoute.NATIVE_DIGITAL else 1,
            )
            tasks = [_process_page_task(inv) for inv in sorted_inventory]
            await asyncio.gather(*tasks)

            if repo.is_cancelled(document_id) or TaskQueue.is_cancelled(document_id):
                logger.info("worker_pipeline_aborted_cancelled_before_finalize", document_id=doc_str)
                return

            # Step 4: Finalize
            final_status = DocStatus.COMPLETED_WITH_WARNINGS if unindexed_pages else DocStatus.READY_FOR_SEARCH
            repo.update_document_status(
                document_id,
                final_status,
                details={"unindexed_pages": unindexed_pages, "warnings": warnings},
            )


            await cls.emit_event(
                doc_str,
                "complete",
                {
                    "document_id": doc_str,
                    "status": final_status.value,
                    "search_ready": True,
                    "warnings": warnings,
                },
                redis_client,
            )
            logger.info("worker_pipeline_finished", document_id=doc_str, final_status=final_status.value)

        except asyncio.CancelledError:
            logger.info("worker_pipeline_cancelled", document_id=doc_str)
            raise
        except Exception as err:
            logger.error("worker_pipeline_failed", document_id=doc_str, error=str(err))
            repo.update_document_status(
                document_id,
                DocStatus.FAILED,
                details={"error": str(err)},
            )
            await cls.emit_event(doc_str, "error", {"document_id": doc_str, "error": str(err)}, redis_client)
            raise
