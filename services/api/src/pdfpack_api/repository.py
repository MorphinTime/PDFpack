"""
PDFpack Storage Repository Layer.
Re-exports the shared DurableRepository from pdfpack_common.repository
ensuring identical schema, WAL settings, and unified access across API and Worker fleet.
"""

from __future__ import annotations

from pdfpack_common.repository import DurableRepository, repo

__all__ = ["DurableRepository", "repo"]
