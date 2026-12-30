"""
PDFpack Worker Fleet Main Entrypoint.
Reliable Redis Streams consumer with XAUTOCLAIM crash recovery, XACK,
bounded exponential backoff retries, DLQ routing, and clean shutdown.
"""
from __future__ import annotations

import asyncio
import os
import signal
import socket
from pathlib import Path
from uuid import UUID

from pdfpack_common.logger import configure_logging, get_logger
from pdfpack_common.redis_pool import reset_sync_pools
from pdfpack_common.settings import get_redis_url, get_worker_max_concurrent_docs
from pdfpack_common.tasks import MAX_TASK_ATTEMPTS, TaskQueue, get_redis_client
from pdfpack_worker.processor import WorkerPipelineProcessor

configure_logging(service_name="pdfpack-worker")
logger = get_logger("pdfpack_worker")

running = True
HEARTBEAT_INTERVAL_SECONDS = 15.0

NON_RETRYABLE_MARKERS = (
    "magic header",
    "Encrypted PDFs",
    "FileNotFoundError",
    "Security Violation",
)


def signal_handler(sig, frame):
    global running
    logger.info("worker_shutdown_signal_received", signal=sig)
    running = False


async def _heartbeat_loop(client) -> None:
    """Keeps worker heartbeat alive independently of long-running OCR jobs."""
    while running:
        try:
            await asyncio.to_thread(TaskQueue.record_heartbeat, client)
        except Exception as e:
            logger.debug("worker_heartbeat_failed", error=str(e))
        await asyncio.sleep(HEARTBEAT_INTERVAL_SECONDS)


async def _execute_stream_item(client, msg_id: str, task: dict, sem: asyncio.Semaphore) -> None:
    async with sem:
        doc_id_str = task.get("document_id")
        pdf_path_str = task.get("pdf_path")
        if not doc_id_str or not pdf_path_str:
            await asyncio.to_thread(
                TaskQueue.retry_or_dlq, client, msg_id, task, "Malformed task envelope", False
            )
            return

        deliveries = await asyncio.to_thread(TaskQueue.count_message_deliveries, client, msg_id)
        if deliveries > MAX_TASK_ATTEMPTS:
            await asyncio.to_thread(
                TaskQueue.retry_or_dlq,
                client,
                msg_id,
                {**task, "attempt": MAX_TASK_ATTEMPTS},
                f"Poison-pill task exceeded {MAX_TASK_ATTEMPTS} deliveries",
                False,
            )
            return

        logger.info(
            "worker_executing_task",
            document_id=doc_id_str,
            job_id=task.get("job_id"),
            attempt=task.get("attempt", 1),
            deliveries=deliveries,
            message_id=msg_id,
        )
        consumer_tag = f"{socket.gethostname()}-{os.getpid()}"
        lease_stop = False

        async def _lease_keeper() -> None:
            while not lease_stop:
                await asyncio.to_thread(TaskQueue.refresh_task_lease, client, msg_id, consumer_tag)
                await asyncio.sleep(HEARTBEAT_INTERVAL_SECONDS)

        lease_task = asyncio.create_task(_lease_keeper())
        try:
            doc_id = UUID(doc_id_str)
            pdf_path = Path(pdf_path_str)
            raw_overrides = task.get("page_orientations") or {}
            page_overrides = {
                int(k): int(v) % 360
                for k, v in raw_overrides.items()
                if str(k).isdigit() and int(v) % 360 in (0, 90, 180, 270)
            }
            await WorkerPipelineProcessor.process_document(
                document_id=doc_id,
                pdf_path=pdf_path,
                user_orientation=task.get("orientation", 0),
                is_engineering_drawing=task.get("is_engineering_drawing", False),
                page_orientations=page_overrides,
            )
            await asyncio.to_thread(TaskQueue.ack_task, client, msg_id)
            logger.info("worker_task_completed", document_id=doc_id_str, message_id=msg_id)
        except Exception as task_err:
            err_text = str(task_err)
            is_retryable = not any(m in err_text for m in NON_RETRYABLE_MARKERS)
            outcome = await asyncio.to_thread(
                TaskQueue.retry_or_dlq,
                client,
                msg_id,
                task,
                err_text,
                is_retryable,
            )
            logger.warning(
                "worker_task_failed_handled",
                document_id=doc_id_str,
                outcome=outcome,
                retryable=is_retryable,
                error=err_text[:300],
            )
        finally:
            lease_stop = True
            lease_task.cancel()
            try:
                await lease_task
            except asyncio.CancelledError:
                pass
            await asyncio.to_thread(TaskQueue.release_task_lease, client, msg_id)


async def run_worker() -> None:
    global running
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)

    redis_url = get_redis_url()
    consumer_name = f"{socket.gethostname()}-{os.getpid()}"
    max_concurrent_docs = get_worker_max_concurrent_docs()
    logger.info(
        "PDFpack Worker Fleet active in air-gapped compute tier",
        consumer=consumer_name,
        max_concurrent_docs=max_concurrent_docs,
    )

    client = None
    while running and not client:
        client = get_redis_client(redis_url)
        if not client:
            logger.info("Waiting for Redis broker connection...")
            await asyncio.sleep(3)

    if not client:
        reset_sync_pools()
        return

    TaskQueue.ensure_consumer_group(client)
    heartbeat_task = asyncio.create_task(_heartbeat_loop(client))
    sem = asyncio.Semaphore(max_concurrent_docs)
    active_tasks: set[asyncio.Task] = set()

    logger.info("Worker fleet connected to Redis Streams. Ready for task polling.")

    while running:
        try:
            # Wait for a free concurrency slot before claiming new stream messages
            if len(active_tasks) >= max_concurrent_docs:
                done, active_tasks = await asyncio.wait(
                    active_tasks, return_when=asyncio.FIRST_COMPLETED, timeout=1.0
                )
                continue

            item = await asyncio.to_thread(TaskQueue.pop_stream_task, client, consumer_name, 2000)
            if item and running:
                msg_id, task = item
                t = asyncio.create_task(_execute_stream_item(client, msg_id, task, sem))
                active_tasks.add(t)
                t.add_done_callback(active_tasks.discard)
        except Exception as e:
            logger.error("worker_loop_error", error=str(e))
            await asyncio.sleep(1)

    if active_tasks:
        logger.info("worker_draining_active_tasks", count=len(active_tasks))
        await asyncio.gather(*active_tasks, return_exceptions=True)

    heartbeat_task.cancel()
    try:
        await heartbeat_task
    except asyncio.CancelledError:
        pass

    reset_sync_pools()
    logger.info("PDFpack Worker Fleet shutdown cleanly.")


def main() -> None:
    asyncio.run(run_worker())


if __name__ == "__main__":
    main()
