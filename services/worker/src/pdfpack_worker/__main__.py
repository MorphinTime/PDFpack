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
import time
from pathlib import Path
from uuid import UUID

from pdfpack_common.logger import configure_logging, get_logger
from pdfpack_common.redis_pool import reset_sync_pools
from pdfpack_common.tasks import TaskQueue, get_redis_client
from pdfpack_worker.processor import WorkerPipelineProcessor

configure_logging(service_name="pdfpack-worker")
logger = get_logger("pdfpack_worker")

running = True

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


async def run_worker() -> None:
    global running
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)

    redis_url = os.getenv("REDIS_URL")
    consumer_name = f"{socket.gethostname()}-{os.getpid()}"
    logger.info(
        "PDFpack Worker Fleet active in air-gapped compute tier",
        consumer=consumer_name,
    )

    client = None
    while running and not client:
        client = get_redis_client(redis_url)
        if not client:
            logger.info("Waiting for Redis broker connection...")
            await asyncio.sleep(3)

    if client:
        TaskQueue.ensure_consumer_group(client)

    logger.info("Worker fleet connected to Redis Streams. Ready for task polling.")
    last_heartbeat = 0.0

    while running:
        now = time.time()
        if now - last_heartbeat > 20.0 and client:
            TaskQueue.record_heartbeat(client)
            last_heartbeat = now

        try:
            item = await asyncio.to_thread(TaskQueue.pop_stream_task, client, consumer_name, 2000)
            if item and running:
                msg_id, task = item
                doc_id_str = task.get("document_id")
                pdf_path_str = task.get("pdf_path")
                if not doc_id_str or not pdf_path_str:
                    TaskQueue.retry_or_dlq(client, msg_id, task, "Malformed task envelope", retryable=False)
                    continue

                logger.info(
                    "worker_executing_task",
                    document_id=doc_id_str,
                    job_id=task.get("job_id"),
                    attempt=task.get("attempt", 1),
                    message_id=msg_id,
                )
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
                    TaskQueue.ack_task(client, msg_id)
                    logger.info("worker_task_completed", document_id=doc_id_str, message_id=msg_id)
                except Exception as task_err:
                    err_text = str(task_err)
                    is_retryable = not any(m in err_text for m in NON_RETRYABLE_MARKERS)
                    outcome = TaskQueue.retry_or_dlq(
                        client,
                        msg_id,
                        task,
                        err_text,
                        retryable=is_retryable,
                    )
                    logger.warning(
                        "worker_task_failed_handled",
                        document_id=doc_id_str,
                        outcome=outcome,
                        retryable=is_retryable,
                        error=err_text[:300],
                    )
        except Exception as e:
            logger.error("worker_loop_error", error=str(e))
            await asyncio.sleep(1)

    reset_sync_pools()
    logger.info("PDFpack Worker Fleet shutdown cleanly.")


def main() -> None:
    asyncio.run(run_worker())


if __name__ == "__main__":
    main()
