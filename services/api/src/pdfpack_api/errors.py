"""
Unified error hierarchy and centralized HTTP exception mapping for PDFpack API.
Emits a single canonical error envelope:
    { "error": { "code": "...", "message": "...", "details": {} }, "detail": ... }
The top-level `detail` field is preserved strictly as a transitional alias for
existing clients/tests reading `res.json()["detail"]`.
"""

from __future__ import annotations

from typing import Any, Dict, Optional
from fastapi import HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
import structlog

from pdfpack_api.config import settings

logger = structlog.get_logger("pdfpack_api.errors")


class AppError(Exception):
    """Base domain exception mapped to a consistent HTTP response."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = status.HTTP_400_BAD_REQUEST,
        details: Optional[Dict[str, Any]] = None,
        headers: Optional[Dict[str, str]] = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details or {}
        self.headers = headers


class BadRequestError(AppError):
    def __init__(self, message: str, code: str = "BAD_REQUEST", details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_400_BAD_REQUEST, details=details)


class UnauthorizedError(AppError):
    def __init__(self, message: str = "Authentication required.", code: str = "UNAUTHORIZED") -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_401_UNAUTHORIZED)


class ForbiddenError(AppError):
    def __init__(self, message: str = "Access denied.", code: str = "FORBIDDEN", details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_403_FORBIDDEN, details=details)


class NotFoundError(AppError):
    def __init__(self, message: str = "Resource not found.", code: str = "NOT_FOUND") -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_404_NOT_FOUND)


class ConflictError(AppError):
    def __init__(self, message: str, code: str = "CONFLICT", details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_409_CONFLICT, details=details)


class ValidationAppError(AppError):
    def __init__(self, message: str, code: str = "VALIDATION_ERROR", details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, details=details)


class RateLimitError(AppError):
    def __init__(self, message: str, retry_after: int, code: str = "RATE_LIMIT_EXCEEDED") -> None:
        super().__init__(
            code=code,
            message=message,
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            details={"retry_after_seconds": retry_after},
            headers={"Retry-After": str(retry_after)},
        )


class PayloadTooLargeError(AppError):
    def __init__(self, message: str, code: str = "PAYLOAD_TOO_LARGE") -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)


class InsufficientStorageError(AppError):
    def __init__(self, message: str, code: str = "INSUFFICIENT_STORAGE", details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(code=code, message=message, status_code=507, details=details)


class ServiceUnavailableError(AppError):
    def __init__(self, message: str, code: str = "SERVICE_UNAVAILABLE", details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_503_SERVICE_UNAVAILABLE, details=details)


class GatewayTimeoutError(AppError):
    def __init__(self, message: str, code: str = "GATEWAY_TIMEOUT", details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(code=code, message=message, status_code=status.HTTP_504_GATEWAY_TIMEOUT, details=details)


_STATUS_TO_CODE = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    410: "GONE",
    413: "PAYLOAD_TOO_LARGE",
    422: "VALIDATION_ERROR",
    429: "RATE_LIMIT_EXCEEDED",
    500: "INTERNAL_ERROR",
    503: "SERVICE_UNAVAILABLE",
    504: "GATEWAY_TIMEOUT",
}


def build_error_payload(
    code: str,
    message: str,
    details: Optional[Dict[str, Any]] = None,
    legacy_detail: Any = None,
) -> Dict[str, Any]:
    """Builds the canonical error JSON envelope with transitional `detail` compatibility."""
    return {
        "error": {
            "code": code,
            "message": message,
            "details": details or {},
        },
        "detail": message if legacy_detail is None else legacy_detail,
    }


async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content=build_error_payload(exc.code, exc.message, exc.details),
        headers=exc.headers,
    )


async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
    raw_detail = exc.detail
    default_code = _STATUS_TO_CODE.get(exc.status_code, f"HTTP_{exc.status_code}")

    if isinstance(raw_detail, dict):
        code = str(raw_detail.get("error_code") or raw_detail.get("code") or default_code)
        message = str(raw_detail.get("message") or raw_detail.get("detail") or code)
        details = {k: v for k, v in raw_detail.items() if k not in ("error_code", "code", "message")}
        return JSONResponse(
            status_code=exc.status_code,
            content=build_error_payload(code, message, details, legacy_detail=raw_detail),
            headers=exc.headers,
        )

    message = str(raw_detail) if raw_detail is not None else default_code
    # Prevent leaking raw unexpected 500 internals in production-like environments
    if exc.status_code >= 500 and settings.is_production_like:
        logger.error("http_5xx_sanitized", status_code=exc.status_code, path=request.url.path, raw=message)
        message = "An internal error occurred."
    return JSONResponse(
        status_code=exc.status_code,
        content=build_error_payload(default_code, message, legacy_detail=message),
        headers=exc.headers,
    )


async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    logger.warning("request_validation_error", errors=errors, path=request.url.path)
    if settings.is_production_like:
        sanitized_errors = [{k: v for k, v in err.items() if k != "input"} for err in errors]
    else:
        sanitized_errors = errors
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Request validation failed.",
                "details": {"fields": sanitized_errors},
            },
            "type": "https://pdfpack.internal/errors/validation-error",
            "title": "Unprocessable Entity",
            "detail": sanitized_errors,
            "instance": request.url.path,
        },
    )


async def global_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("unhandled_server_error", error=str(exc), path=request.url.path)
    detail = (
        "An internal error occurred."
        if settings.is_production_like
        else str(exc)
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "error": {
                "code": "INTERNAL_ERROR",
                "message": detail,
                "details": {},
            },
            "type": "https://pdfpack.internal/errors/internal-error",
            "title": "Internal Server Error",
            "detail": detail,
            "instance": request.url.path,
        },
    )
