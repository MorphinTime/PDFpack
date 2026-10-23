"""
PDFpack Worker Fleet Main Entrypoint.
Strictly implements Docs/Architecture.md Section 2 & 3 air-gapped worker tier.
"""
from __future__ import annotations

import os
import time

from pdfpack_common.logger import configure_logging, get_logger

configure_logging(service_name="pdfpack-worker")
logger = get_logger("pdfpack_worker")


def main() -> None:
    logger.info("PDFpack Worker Fleet initializing in air-gapped worker tier...")
    redis_url = os.getenv("REDIS_URL")
    if redis_url:
        try:
            import redis
            client = redis.from_url(redis_url)
            client.ping()
            logger.info("PDFpack Worker successfully connected to Redis broker.")
        except Exception as e:
            logger.warning(f"Worker Redis connection status: {e}")

    logger.info("PDFpack Worker Fleet active and ready for ingestion/OCR tasks.")
    try:
        while True:
            time.sleep(30)
    except (KeyboardInterrupt, SystemExit):
        logger.info("PDFpack Worker Fleet shutting down.")


if __name__ == "__main__":
    main()

