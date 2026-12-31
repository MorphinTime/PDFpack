"""
PDFpack Worker Extraction Pipeline Processor.
Self-contained worker logic running inside the air-gapped compute tier.
Durable persistence via shared DurableRepository and live telemetry via Redis Pub/Sub.
"""

from __future__ import annotations

import asyncio
import json
import threading
import time
from pathlib import Path
from typing import List, Dict, Set, Tuple
from uuid import UUID, uuid4
import pymupdf

from pdfpack_common.logger import get_logger
from pdfpack_common.models import (
    DocStatus,
    PageStatus,
    PageRoute,
    PageInventoryRecord,
    PageTextRegion,
)
from pdfpack_common.settings import (
    get_index_batch_size,
    get_ocr_embedded_images_mode,
    get_worker_native_concurrency,
    get_worker_ocr_concurrency,
)
from pdfpack_common.tasks import TaskQueue
from pdfpack_common.redis_pool import get_sync_redis
from pdfpack_common.repository import repo
from pdfpack_worker.tasks.inventory import PageInventoryEngine
from pdfpack_worker.tasks.native import NativeExtractionEngine
from pdfpack_worker.tasks.ocr import TiledOCREngine

logger = get_logger("pdfpack_worker.processor")

_CANCEL_CACHE_TTL_SECONDS = 0.25
_PROGRESS_THROTTLE_SECONDS = 0.12


class _CancelChecker:
    """Caches repository + Redis cancellation lookups briefly to avoid thousands of RTTs."""

    def __init__(self, document_id: UUID, redis_client=None) -> None:
        self._doc_id = document_id
        self._redis = redis_client
        self._last_check = 0.0
        self._cancelled = False

    def is_cancelled(self, force: bool = False) -> bool:
        if self._cancelled:
            return True
        if repo.is_cancelled(self._doc_id):
            self._cancelled = True
            return True
        now = time.monotonic()
        if force or (now - self._last_check) >= _CANCEL_CACHE_TTL_SECONDS:
            self._last_check = now
            if TaskQueue.is_cancelled(self._doc_id, redis_client=self._redis):
                self._cancelled = True
                return True
        return False


class _DocumentHandlePool:
    """Reuses one open PyMuPDF Document handle per worker thread, closing all cleanly on exit."""

    def __init__(self, pdf_path: Path) -> None:
        self._pdf_path = str(pdf_path)
        self._local = threading.local()
        self._lock = threading.Lock()
        self._handles: List[pymupdf.Document] = []

    def get(self) -> pymupdf.Document:
        doc = getattr(self._local, "doc", None)
        if doc is None or doc.is_closed:
            doc = pymupdf.open(self._pdf_path)
            self._local.doc = doc
            with self._lock:
                self._handles.append(doc)
        return doc

    def close_all(self) -> None:
        with self._lock:
            for doc in self._handles:
                try:
                    if not doc.is_closed:
                        doc.close()
                except Exception:
                    pass
            self._handles.clear()


class WorkerPipelineProcessor:
    """Processes document inventory and extraction tasks within worker fleet."""

    _background_tasks: Set[asyncio.Task] = set()

    @classmethod
    async def drain_background_tasks(cls) -> None:
        """Waits for any pending background embedded-OCR tasks to complete."""
        if cls._background_tasks:
            results = await asyncio.gather(*list(cls._background_tasks), return_exceptions=True)
            for res in results:
                if isinstance(res, Exception):
                    logger.warning("deferred_background_task_failed", error=str(res))

    @classmethod
    async def _run_deferred_post_ready(
        cls,
        document_id: UUID,
        pdf_path: Path,
        deferred_lexicon_regions: List[PageTextRegion],
        deferred_lexicon_pages: List[int],
        pages_with_images: List[PageInventoryRecord],
        page_id_map: Dict[int, UUID],
        seen_terms: Set[str],
        ocr_conc: int,
        batch_size: int,
    ) -> None:
        """Background Lane C: upserts deferred search_terms lexicon (streaming per 50 pages) and embedded OCR."""
        doc_str = str(document_id)
        t0 = time.perf_counter()
        emb_doc_pool = _DocumentHandlePool(pdf_path)
        emb_canceller = _CancelChecker(document_id)
        emb_sem = asyncio.Semaphore(max(1, min(ocr_conc, 2)))
        total_merged = 0
        lexicon_upserted = 0

        def _run_emb_ocr(inv_rec: PageInventoryRecord) -> List[PageTextRegion]:
            return NativeExtractionEngine.extract_embedded_image_ocr(
                pdf_path=pdf_path,
                page_number=inv_rec.page_number,
                document_id=document_id,
                page_id=page_id_map[inv_rec.page_number],
                doc=emb_doc_pool.get(),
            )

        async def _process_emb(inv: PageInventoryRecord) -> List[PageTextRegion]:
            if emb_canceller.is_cancelled():
                return []
            try:
                async with emb_sem:
                    if emb_canceller.is_cancelled():
                        return []
                    return await asyncio.to_thread(_run_emb_ocr, inv)
            except Exception as ex:
                logger.debug("deferred_embedded_ocr_failed", page=inv.page_number, error=str(ex))
                return []

        try:
            if deferred_lexicon_regions and not emb_canceller.is_cancelled():
                if hasattr(repo, "upsert_search_terms"):
                    await asyncio.to_thread(
                        repo.upsert_search_terms,
                        document_id,
                        deferred_lexicon_regions,
                        seen_terms=seen_terms,
                        defer_stats=False,
                    )
                    lexicon_upserted = len(deferred_lexicon_regions)
            elif deferred_lexicon_pages and hasattr(repo, "upsert_search_terms") and hasattr(repo, "get_regions_for_pages"):
                for p_start in range(0, len(deferred_lexicon_pages), 50):
                    if emb_canceller.is_cancelled():
                        return
                    p_chunk = deferred_lexicon_pages[p_start : p_start + 50]
                    regs_map = await asyncio.to_thread(repo.get_regions_for_pages, document_id, set(p_chunk))
                    chunk_regs = [r for p_num in p_chunk for r in regs_map.get(p_num, ())]
                    if chunk_regs:
                        await asyncio.to_thread(
                            repo.upsert_search_terms,
                            document_id,
                            chunk_regs,
                            seen_terms=seen_terms,
                            defer_stats=False,
                        )
                        lexicon_upserted += len(chunk_regs)

            for start_idx in range(0, len(pages_with_images), batch_size):
                if emb_canceller.is_cancelled():
                    return
                chunk = pages_with_images[start_idx : start_idx + batch_size]
                emb_results = await asyncio.gather(*[_process_emb(inv) for inv in chunk])
                merged_emb: List[PageTextRegion] = []
                for regs in emb_results:
                    if regs:
                        merged_emb.extend(regs)
                if merged_emb and not emb_canceller.is_cancelled():
                    await asyncio.to_thread(
                        repo.add_regions,
                        document_id,
                        merged_emb,
                        seen_terms=seen_terms,
                        defer_stats=True,
                        update_memory_cache=True,
                    )
                    total_merged += len(merged_emb)

            if (lexicon_upserted > 0 or total_merged > 0) and not emb_canceller.is_cancelled():
                if hasattr(repo, "finalize_document_search_stats"):
                    await asyncio.to_thread(repo.finalize_document_search_stats, document_id)

            logger.info(
                "deferred_post_ready_completed",
                document_id=doc_str,
                lexicon_regions=lexicon_upserted,
                emb_pages=len(pages_with_images),
                regions_merged=total_merged,
                elapsed_ms=round((time.perf_counter() - t0) * 1000.0, 2),
            )
        except Exception as exc:
            logger.warning("deferred_post_ready_background_error", document_id=doc_str, error=str(exc))
        finally:
            emb_doc_pool.close_all()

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
        canceller = _CancelChecker(document_id, redis_client=redis_client)
        doc_pool = _DocumentHandlePool(pdf_path)
        t_start = time.perf_counter()

        logger.info(
            "worker_pipeline_starting",
            document_id=doc_str,
            pdf_path=str(pdf_path),
            user_orientation=user_orientation,
            is_engineering_drawing=is_engineering_drawing,
        )
        try:
            if canceller.is_cancelled(force=True):
                logger.info("worker_pipeline_aborted_cancelled_at_start", document_id=doc_str)
                return

            repo.update_document_status(document_id, DocStatus.VALIDATING, persist=False)
            await cls.emit_event(doc_str, "progress", {"stage": "VALIDATING", "percent": 5.0}, redis_client)

            # Step 1: Magic bytes validation & encryption check (open handle once)
            with open(pdf_path, "rb") as f:
                header = f.read(5)
                if header != b"%PDF-":
                    raise ValueError("Security Violation: File lacks valid %PDF- magic header.")

            doc_entry = repo.get_document(document_id)
            doc_inspect = pymupdf.open(str(pdf_path))
            try:
                if doc_inspect.is_encrypted:
                    raise ValueError("Encrypted PDFs requiring passwords are not supported.")

                if canceller.is_cancelled(force=True):
                    logger.info("worker_pipeline_aborted_cancelled_before_inventory", document_id=doc_str)
                    return

                # Fast Path: Same-scope SHA-256 index reuse (<20ms on re-upload, strictly isolated)
                if doc_entry and doc_entry.get("sha256_hash") and hasattr(repo, "find_indexed_document_by_sha256"):
                    existing_id = repo.find_indexed_document_by_sha256(
                        sha256_hash=doc_entry["sha256_hash"],
                        organization_id=doc_entry.get("organization_id", "org_default"),
                        workstation_id=doc_entry.get("workstation_id"),
                        exclude_doc_id=document_id,
                    )
                    if existing_id is not None:
                        cloned_pages = repo.clone_document_index(existing_id, document_id)
                        if cloned_pages and cloned_pages > 0:
                            repo.update_document_status(
                                document_id,
                                DocStatus.READY_FOR_SEARCH,
                                details={
                                    "unindexed_pages": [],
                                    "warnings": [],
                                    "index_reused": True,
                                },
                            )
                            await cls.emit_event(
                                doc_str,
                                "ready_for_view",
                                {
                                    "document_id": doc_str,
                                    "total_pages": cloned_pages,
                                    "status": "READY_FOR_SEARCH",
                                    "filename": doc_entry.get("original_filename", ""),
                                },
                                redis_client,
                            )
                            await cls.emit_event(
                                doc_str,
                                "complete",
                                {
                                    "document_id": doc_str,
                                    "status": DocStatus.READY_FOR_SEARCH.value,
                                    "search_ready": True,
                                    "warnings": [],
                                    "index_reused": True,
                                },
                                redis_client,
                            )
                            logger.info(
                                "worker_pipeline_reused_index",
                                document_id=doc_str,
                                source_document_id=str(existing_id),
                                total_pages=cloned_pages,
                                elapsed_ms=round((time.perf_counter() - t_start) * 1000.0, 2),
                            )
                            return

                # Step 2: Fast Page Inventory reusing already-open Document handle
                t_inv0 = time.perf_counter()
                repo.update_document_status(document_id, DocStatus.INVENTORYING, persist=False)
                await cls.emit_event(doc_str, "progress", {"stage": "INVENTORYING", "percent": 8.0}, redis_client)
                inventory: List[PageInventoryRecord] = await asyncio.to_thread(
                    PageInventoryEngine.inventory_document,
                    pdf_path,
                    doc=doc_inspect,
                    detect_rotation=False,
                )
                inv_ms = round((time.perf_counter() - t_inv0) * 1000.0, 2)
            finally:
                doc_inspect.close()

            total_pages = len(inventory)

            if canceller.is_cancelled(force=True):
                logger.info("worker_pipeline_aborted_cancelled_after_inventory", document_id=doc_str)
                return

            has_ocr_pages = any(inv.route != PageRoute.NATIVE_DIGITAL for inv in inventory)
            use_single_commit = (not has_ocr_pages) and (total_pages <= 50) and hasattr(repo, "commit_document_ready")
            if use_single_commit:
                page_id_map = {
                    inv.page_number: repo._deterministic_page_id(document_id, inv.page_number)
                    if hasattr(repo, "_deterministic_page_id")
                    else uuid4()
                    for inv in inventory
                }
            else:
                repo.update_document_total_pages(document_id, total_pages)
                if hasattr(repo, "add_pages_bulk"):
                    page_id_map = repo.add_pages_bulk(document_id, inventory)
                else:
                    page_id_map = {}
                    for inv in inventory:
                        page_id_map[inv.page_number] = repo.add_page(document_id, inv)

            repo.update_document_status(document_id, DocStatus.EXTRACTING, persist=False)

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

            # Step 3: Dual-lane bounded extraction (Digital batch lane first, then OCR lane)
            native_pages = [inv for inv in inventory if inv.route == PageRoute.NATIVE_DIGITAL]
            ocr_pages = [inv for inv in inventory if inv.route != PageRoute.NATIVE_DIGITAL]
            embedded_mode = get_ocr_embedded_images_mode()
            batch_size = get_index_batch_size()
            native_conc = get_worker_native_concurrency()
            ocr_conc = get_worker_ocr_concurrency()

            seen_terms: Set[str] = set()
            orientation_hint_store: Dict[str, int] = {}
            completed_count = 0
            last_progress_emit = 0.0
            unindexed_pages: List[int] = []
            warnings: List[dict] = []
            lock = asyncio.Lock()

            async def _report_page_progress(page_num: int, route_val: str, status_str: str, force: bool = False) -> None:
                nonlocal completed_count, last_progress_emit
                async with lock:
                    completed_count += 1
                    done = completed_count
                    pct = round(10.0 + (done / max(1, total_pages)) * 85.0, 1)
                    now = time.monotonic()
                    should_emit = (
                        force
                        or total_pages <= 50
                        or done == total_pages
                        or (now - last_progress_emit) >= _PROGRESS_THROTTLE_SECONDS
                    )
                    if should_emit:
                        last_progress_emit = now
                if not should_emit:
                    return
                await cls.emit_event(
                    doc_str,
                    "page_done",
                    {
                        "page_number": page_num,
                        "route": route_val,
                        "status": status_str,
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

            def _extract_native_only(inv_rec: PageInventoryRecord, p_id: UUID) -> List[PageTextRegion]:
                return NativeExtractionEngine.extract_page_text_regions(
                    pdf_path=pdf_path,
                    page_number=inv_rec.page_number,
                    document_id=document_id,
                    page_id=p_id,
                    doc=doc_pool.get(),
                    run_embedded_ocr=(embedded_mode == "inline"),
                )

            def _extract_ocr_or_hybrid(inv_rec: PageInventoryRecord, p_id: UUID) -> List[PageTextRegion]:
                doc_handle = doc_pool.get()
                native_regions: List[PageTextRegion] = []
                if inv_rec.native_char_count > 0:
                    native_regions = NativeExtractionEngine.extract_page_text_regions(
                        pdf_path=pdf_path,
                        page_number=inv_rec.page_number,
                        document_id=document_id,
                        page_id=p_id,
                        doc=doc_handle,
                        run_embedded_ocr=False,
                    )

                needs_ocr = (
                    inv_rec.route in (PageRoute.SCANNED_RASTER, PageRoute.LARGE_DRAWING, PageRoute.HYBRID_MIXED)
                    and (
                        not native_regions
                        or inv_rec.route == PageRoute.HYBRID_MIXED
                        or inv_rec.native_char_count < 150
                    )
                )
                if not needs_ocr:
                    return native_regions

                page_orientation = (
                    page_orientations.get(inv_rec.page_number, user_orientation)
                    if page_orientations
                    else user_orientation
                )
                ocr_regions = TiledOCREngine.process_page_ocr(
                    pdf_path=pdf_path,
                    page_number=inv_rec.page_number,
                    document_id=document_id,
                    page_id=p_id,
                    user_orientation=page_orientation,
                    is_engineering_drawing=is_engineering_drawing or inv_rec.is_large_format,
                    doc=doc_handle,
                    orientation_hint_store=orientation_hint_store,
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

            # Lane A & Lane B: Overlap native batch extraction + async DB flush with bounded OCR lane
            # Small native docs (<=50p) commit once via commit_document_ready; larger docs stream per 50 pages to bound RAM.
            deferred_lexicon_regions: List[PageTextRegion] = []
            deferred_lexicon_pages: List[int] = []
            all_native_regions: List[PageTextRegion] = []
            all_native_statuses: List[Tuple[int, PageStatus, str | None]] = []
            lane_a_ms = 0.0
            lane_a_extract_ms = 0.0
            lane_a_db_ms = 0.0
            lane_b_ms = 0.0

            async def _run_lane_a() -> None:
                nonlocal lane_a_ms, lane_a_extract_ms, lane_a_db_ms, deferred_lexicon_regions
                t_lane_a0 = time.perf_counter()
                lane_a_extract_s = 0.0
                lane_a_db_s = 0.0
                if native_pages:
                    native_sem = asyncio.Semaphore(native_conc)
                    lane_a_batch = len(native_pages) if use_single_commit else max(batch_size, 50)
                    pending_db_task: asyncio.Task[float] | None = None

                    def _flush_native_batch(
                        regs_buf: List[PageTextRegion],
                        stat_buf: List[Tuple[int, PageStatus, str | None]],
                    ) -> float:
                        tb0 = time.perf_counter()
                        if hasattr(repo, "add_regions_and_statuses_batch"):
                            repo.add_regions_and_statuses_batch(
                                document_id,
                                regs_buf,
                                stat_buf,
                                seen_terms=seen_terms,
                                defer_stats=True,
                                update_memory_cache=False,
                                include_lexicon=False,
                            )
                        else:
                            if regs_buf:
                                repo.add_regions(document_id, regs_buf)
                            for p_num, st, warn in stat_buf:
                                repo.update_page_status(document_id, p_num, st, warning=warn)
                        return time.perf_counter() - tb0

                    try:
                        for start_idx in range(0, len(native_pages), lane_a_batch):
                            if canceller.is_cancelled():
                                logger.info("worker_pipeline_aborted_cancelled_native_batch", document_id=doc_str)
                                return
                            chunk = native_pages[start_idx : start_idx + lane_a_batch]

                            async def _run_native(inv: PageInventoryRecord) -> Tuple[PageInventoryRecord, List[PageTextRegion] | None, str | None]:
                                if canceller.is_cancelled():
                                    return inv, None, "__CANCELLED__"
                                try:
                                    async with native_sem:
                                        if canceller.is_cancelled():
                                            return inv, None, "__CANCELLED__"
                                        regs = await asyncio.to_thread(_extract_native_only, inv, page_id_map[inv.page_number])
                                        return inv, regs, None
                                except Exception as ex:
                                    return inv, None, str(ex)

                            te0 = time.perf_counter()
                            results = await asyncio.gather(*[_run_native(inv) for inv in chunk])
                            lane_a_extract_s += (time.perf_counter() - te0)
                            if canceller.is_cancelled():
                                return

                            batch_regions: List[PageTextRegion] = []
                            batch_statuses: List[Tuple[int, PageStatus, str | None]] = []
                            for inv, regs, err in results:
                                if err == "__CANCELLED__":
                                    return
                                if err is not None:
                                    batch_statuses.append((inv.page_number, PageStatus.PARTIAL_WARNING, err))
                                    unindexed_pages.append(inv.page_number)
                                    warnings.append({"page": inv.page_number, "code": "EXTRACTION_FAILED", "detail": err})
                                elif regs:
                                    batch_regions.extend(regs)
                                    batch_statuses.append((inv.page_number, PageStatus.INDEXED, None))
                                    deferred_lexicon_pages.append(inv.page_number)
                                else:
                                    batch_statuses.append((inv.page_number, PageStatus.SKIPPED, None))

                            for inv, _regs, err in results[:-1]:
                                await _report_page_progress(
                                    inv.page_number,
                                    inv.route.value,
                                    "PARTIAL_WARNING" if err else "INDEXED",
                                )
                            if results:
                                last_inv, _last_regs, last_err = results[-1]
                                await _report_page_progress(
                                    last_inv.page_number,
                                    last_inv.route.value,
                                    "PARTIAL_WARNING" if last_err else "INDEXED",
                                    force=True,
                                )

                            if use_single_commit:
                                all_native_regions.extend(batch_regions)
                                all_native_statuses.extend(batch_statuses)
                                deferred_lexicon_regions = all_native_regions
                            else:
                                if pending_db_task is not None:
                                    lane_a_db_s += await pending_db_task
                                    pending_db_task = None
                                pending_db_task = asyncio.create_task(
                                    asyncio.to_thread(_flush_native_batch, batch_regions, batch_statuses)
                                )
                                pymupdf.TOOLS.store_shrink(100)
                        if pending_db_task is not None:
                            lane_a_db_s += await pending_db_task
                            pending_db_task = None
                    finally:
                        if pending_db_task is not None and not pending_db_task.done():
                            pending_db_task.cancel()
                            try:
                                await pending_db_task
                            except BaseException:
                                pass

                import gc
                gc.collect()
                lane_a_ms = round((time.perf_counter() - t_lane_a0) * 1000.0, 2)
                lane_a_extract_ms = round(lane_a_extract_s * 1000.0, 2)
                lane_a_db_ms = round(lane_a_db_s * 1000.0, 2)

            async def _run_lane_b() -> None:
                nonlocal lane_b_ms
                t_lane_b0 = time.perf_counter()
                if ocr_pages:
                    ocr_sem = asyncio.Semaphore(ocr_conc)
                    ocr_flush_size = max(ocr_conc * 3, 12)

                    async def _run_ocr(inv: PageInventoryRecord) -> Tuple[PageInventoryRecord, List[PageTextRegion] | None, str | None]:
                        if canceller.is_cancelled():
                            return inv, None, "__CANCELLED__"
                        page_num = inv.page_number
                        page_id = page_id_map[page_num]
                        try:
                            async with ocr_sem:
                                if canceller.is_cancelled():
                                    return inv, None, "__CANCELLED__"
                                regions = await asyncio.to_thread(_extract_ocr_or_hybrid, inv, page_id)
                            return inv, regions, None
                        except Exception as ex:
                            return inv, None, str(ex)

                    def _flush_ocr_batch(
                        regs_buf: List[PageTextRegion],
                        stat_buf: List[Tuple[int, PageStatus, str | None]],
                    ) -> None:
                        if not regs_buf and not stat_buf:
                            return
                        if hasattr(repo, "add_regions_and_statuses_batch"):
                            repo.add_regions_and_statuses_batch(
                                document_id,
                                regs_buf,
                                stat_buf,
                                seen_terms=seen_terms,
                                defer_stats=True,
                                update_memory_cache=False,
                                include_lexicon=False,
                            )
                        else:
                            if regs_buf:
                                repo.add_regions(document_id, regs_buf)
                            for p_num, st, warn in stat_buf:
                                repo.update_page_status(document_id, p_num, st, warning=warn)

                    ocr_tasks = [asyncio.create_task(_run_ocr(inv)) for inv in ocr_pages]
                    ocr_batch_regions: List[PageTextRegion] = []
                    ocr_batch_statuses: List[Tuple[int, PageStatus, str | None]] = []
                    completed_in_buf = 0
                    try:
                        for fut in asyncio.as_completed(ocr_tasks):
                            inv, regs, err = await fut
                            if err == "__CANCELLED__" or canceller.is_cancelled():
                                for t in ocr_tasks:
                                    t.cancel()
                                return
                            if err is not None:
                                ocr_batch_statuses.append((inv.page_number, PageStatus.PARTIAL_WARNING, err))
                                unindexed_pages.append(inv.page_number)
                                warnings.append({"page": inv.page_number, "code": "EXTRACTION_FAILED", "detail": err})
                            elif regs:
                                ocr_batch_regions.extend(regs)
                                ocr_batch_statuses.append((inv.page_number, PageStatus.INDEXED, None))
                                deferred_lexicon_pages.append(inv.page_number)
                            else:
                                ocr_batch_statuses.append((inv.page_number, PageStatus.SKIPPED, None))

                            completed_in_buf += 1
                            if completed_in_buf >= ocr_flush_size:
                                await asyncio.to_thread(_flush_ocr_batch, list(ocr_batch_regions), list(ocr_batch_statuses))
                                ocr_batch_regions.clear()
                                ocr_batch_statuses.clear()
                                completed_in_buf = 0
                                pymupdf.TOOLS.store_shrink(100)

                            await _report_page_progress(
                                inv.page_number,
                                inv.route.value,
                                "PARTIAL_WARNING" if err else "INDEXED",
                                force=(total_pages <= 50),
                            )

                        if ocr_batch_regions or ocr_batch_statuses:
                            await asyncio.to_thread(_flush_ocr_batch, ocr_batch_regions, ocr_batch_statuses)
                    finally:
                        for t in ocr_tasks:
                            if not t.done():
                                t.cancel()
                lane_b_ms = round((time.perf_counter() - t_lane_b0) * 1000.0, 2)

            await asyncio.gather(_run_lane_a(), _run_lane_b())

            if canceller.is_cancelled(force=True):
                logger.info("worker_pipeline_aborted_cancelled_before_finalize", document_id=doc_str)
                return

            final_status = DocStatus.COMPLETED_WITH_WARNINGS if unindexed_pages else DocStatus.READY_FOR_SEARCH
            final_details = {"unindexed_pages": unindexed_pages, "warnings": warnings}

            # Step 4: Persist everything in one single transaction (native-only) or finalize stats + status
            if use_single_commit:
                repo.commit_document_ready(
                    document_id,
                    inventory,
                    page_id_map,
                    all_native_regions,
                    all_native_statuses,
                    final_status,
                    details=final_details,
                    seen_terms=seen_terms,
                    defer_stats=True,
                    update_memory_cache=False,
                    include_lexicon=False,
                )
            else:
                if hasattr(repo, "finalize_document_search_stats"):
                    repo.finalize_document_search_stats(document_id)
                repo.update_document_status(
                    document_id,
                    final_status,
                    details=final_details,
                )

            # Optional isolated semantic embeddings (non-fatal, strictly flag-gated, default OFF).
            from pdfpack_common.settings import is_semantic_search_enabled
            if is_semantic_search_enabled():
                try:
                    from pdfpack_common.semantic_store import index_document_pages

                    doc_meta = repo.get_document(document_id) or {}
                    index_document_pages(
                        repo,
                        document_id,
                        doc_meta.get("organization_id", "org_default"),
                        doc_meta.get("workstation_id"),
                    )
                except Exception as sem_exc:
                    logger.warning("worker_semantic_index_failed_nonfatal", document_id=doc_str, error=str(sem_exc))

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

            # Lane C: Truly deferred background lexicon upsert + embedded-image OCR on NATIVE_DIGITAL pages
            # Runs after READY_FOR_SEARCH so native text is searchable immediately with zero loss.
            pages_with_images = (
                [inv for inv in native_pages if inv.embedded_images_count > 0]
                if (embedded_mode == "deferred" and native_pages)
                else []
            )
            if (deferred_lexicon_regions or deferred_lexicon_pages or pages_with_images) and not canceller.is_cancelled():
                bg_task = asyncio.create_task(
                    cls._run_deferred_post_ready(
                        document_id=document_id,
                        pdf_path=pdf_path,
                        deferred_lexicon_regions=deferred_lexicon_regions,
                        deferred_lexicon_pages=deferred_lexicon_pages,
                        pages_with_images=pages_with_images,
                        page_id_map=page_id_map,
                        seen_terms=seen_terms,
                        ocr_conc=ocr_conc,
                        batch_size=batch_size,
                    )
                )
                cls._background_tasks.add(bg_task)
                bg_task.add_done_callback(cls._background_tasks.discard)
            logger.info(
                "worker_pipeline_finished",
                document_id=doc_str,
                final_status=final_status.value,
                total_pages=total_pages,
                native_pages=len(native_pages),
                ocr_pages=len(ocr_pages),
                warnings_count=len(warnings),
                inv_ms=inv_ms,
                lane_a_ms=lane_a_ms,
                lane_a_extract_ms=lane_a_extract_ms,
                lane_a_db_ms=lane_a_db_ms,
                lane_b_ms=lane_b_ms,
                elapsed_ms=round((time.perf_counter() - t_start) * 1000.0, 2),
            )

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
        finally:
            doc_pool.close_all()
