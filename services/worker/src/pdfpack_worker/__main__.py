"""
PDFpack Worker Fleet Main Entrypoint.
"""
from __future__ import annotations

import logging
import time

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("pdfpack_worker")


def main() -> None:
    logger.info("PDFpack Worker Fleet initialized and active in air-gapped worker tier.")
    try:
        while True:
            time.sleep(3600)
    except (KeyboardInterrupt, SystemExit):
        logger.info("PDFpack Worker Fleet shutting down.")


if __name__ == "__main__":
    main()
