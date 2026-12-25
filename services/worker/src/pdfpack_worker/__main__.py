"""
PDFpack Worker Fleet Main Entrypoint.
Active task consumer processing OCR and inventory tasks from Redis queue.
"""
from __future__ import annotations

import asyncio
import os
import signal
import sys
import time
from pathlib import Path
from uuid import UUID

from pdfpack_common.logger import configure_logging, get_logger
from pdfpack_common.tasks import TaskQueue, get_redis_client, QUEUE_NAME
from pdfpack_worker.processor import WorkerPipelineProcessor

configure_logging(service_name="pdfpack-worker")
logger = get_logger("pdfpack_worker")

running = True


def signal_handler(sig, frame):
    global running
    logger.info("worker_shutdown_signal_received", signal=sig)
    running = False


async def run_worker() -> None:
    global running
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)

    redis_url = os.getenv("REDIS_URL")
    logger.info("PDFpack Worker Fleet active in air-gapped compute tier", redis_url=redis_url)

    client = None
    while running and not client:
        client = get_redis_client(redis_url)
        if not client:
            logger.info("Waiting for Redis broker connection...")
            await asyncio.sleep(3)

    logger.info("Worker fleet connected to Redis broker. Ready for task queue polling.")
    last_heartbeat = 0.0

    while running:
        # 1. Maintain worker fleet heartbeat
        now = time.time()
        if now - last_heartbeat > 20.0:
            if client:
                TaskQueue.record_heartbeat(client)
            last_heartbeat = now

        # 2. Poll for pipeline tasks from Redis queue
        try:
            task = await asyncio.to_thread(TaskQueue.pop_task, client, timeout=2)
            if task and running:
                doc_id_str = task.get("document_id")
                pdf_path_str = task.get("pdf_path")
                if doc_id_str and pdf_path_str:
                    logger.info("worker_executing_task", document_id=doc_id_str, pdf_path=pdf_path_str)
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
                    logger.info("worker_task_completed", document_id=doc_id_str)
        except Exception as e:
            logger.error("worker_task_error", error=str(e))
            await asyncio.sleep(1)

    logger.info("PDFpack Worker Fleet shutdown cleanly.")


def main() -> None:
    asyncio.run(run_worker())


if __name__ == "__main__":
    main()
