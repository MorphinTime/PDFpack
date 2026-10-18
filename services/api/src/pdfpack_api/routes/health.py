"""
PDFpack Health Check Route.
"""

from fastapi import APIRouter

router = APIRouter(tags=["Health"])


@router.get("/health")
async def health_check():
    return {
        "status": "healthy",
        "service": "pdfpack-api",
        "airgap_mode": True,
    }
