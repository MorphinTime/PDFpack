"""
PDFpack Structured Logging System.
Provides high-performance, structured JSON logging equivalent to Pino in Node.js.
Supports contextual metadata (request IDs, document IDs, durations, and exceptions).
"""

from __future__ import annotations

import logging
import sys
from typing import Any
import structlog


from pdfpack_common.settings import env_str, get_log_level


def configure_logging(
    service_name: str = "pdfpack",
    log_json: bool | None = None,
    log_level: str | None = None,
) -> None:
    """
    Configures structlog and standard Python logging.
    Honors PDFPACK_LOG_FORMAT=json|console and LOG_LEVEL env var, and attaches `service`.
    """
    if log_json is None:
        log_format = env_str("PDFPACK_LOG_FORMAT", "json").lower()
        log_json = log_format == "json"

    resolved_level_name = (log_level or get_log_level("INFO")).upper()
    resolved_level = getattr(logging, resolved_level_name, logging.INFO)

    def _inject_service(_logger, _method_name, event_dict):
        event_dict.setdefault("service", service_name)
        return event_dict

    shared_processors: list[Any] = [
        structlog.contextvars.merge_contextvars,
        _inject_service,
        structlog.stdlib.add_logger_name,
        structlog.stdlib.add_log_level,
        structlog.stdlib.PositionalArgumentsFormatter(),
        structlog.processors.TimeStamper(fmt="iso"),
        structlog.processors.StackInfoRenderer(),
        structlog.processors.format_exc_info,
    ]

    if log_json:
        renderer = structlog.processors.JSONRenderer()
    else:
        renderer = structlog.dev.ConsoleRenderer(colors=True)

    structlog.configure(
        processors=shared_processors + [
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=True,
    )

    formatter = structlog.stdlib.ProcessorFormatter(
        foreign_pre_chain=shared_processors,
        processors=[
            structlog.stdlib.ProcessorFormatter.remove_processors_meta,
            renderer,
        ],
    )

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(formatter)

    root_logger = logging.getLogger()
    root_logger.handlers.clear()
    root_logger.addHandler(handler)
    root_logger.setLevel(resolved_level)

    # Silence noisy third-party loggers if needed
    for noisy in ("uvicorn.access", "multipart"):
        logging.getLogger(noisy).handlers.clear()
        logging.getLogger(noisy).propagate = False


def get_logger(name: str = "pdfpack") -> structlog.stdlib.BoundLogger:
    """Returns a structured bound logger instance."""
    return structlog.get_logger(name)
