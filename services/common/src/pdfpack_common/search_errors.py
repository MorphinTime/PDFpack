"""Typed search validation and lookup exceptions shared across common, API, and repositories."""

from __future__ import annotations

from typing import Any, Dict, Optional


class SearchQueryError(ValueError):
    """Raised when a user search query fails syntax or safety validation (maps to HTTP 422)."""

    def __init__(self, code: str, message: str, details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


class RegexValidationError(SearchQueryError):
    """Raised when a regex query is malformed or rejected by ReDoS safety checks."""


class QuerySyntaxError(SearchQueryError):
    """Raised when a Boolean, proximity, or spec-range expression cannot be parsed."""


class DocumentNotFoundError(LookupError):
    """Raised when a requested document does not exist in the repository."""
