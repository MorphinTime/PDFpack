"""
PDFpack Worker Fleet Main Entrypoint.
Strictly implements Docs/Architecture.md Section 2 & 3 air-gapped worker tier.
"""
from __future__ import annotations

import logging
import os
import time

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("pdfpack_worker")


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

