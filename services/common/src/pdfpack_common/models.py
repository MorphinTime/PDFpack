"""
PDFpack Common Domain Models and Enums
Strictly aligned with Docs/Architecture.md Section 4 & Section 6.
"""

from __future__ import annotations

import enum
from typing import List, Optional, Dict, Any
from uuid import UUID, uuid4
from pydantic import BaseModel, Field


# ------------------------------------------------------------------------------
# Core Enums
# ------------------------------------------------------------------------------

class DocStatus(str, enum.Enum):
    CREATED = "CREATED"
    UPLOADING = "UPLOADING"
    VALIDATING = "VALIDATING"
    INVENTORYING = "INVENTORYING"
    EXTRACTING = "EXTRACTING"
    INDEXING = "INDEXING"
    READY_FOR_SEARCH = "READY_FOR_SEARCH"
    COMPLETED_WITH_WARNINGS = "COMPLETED_WITH_WARNINGS"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    EXPIRED = "EXPIRED"


class PageRoute(str, enum.Enum):
    NATIVE_DIGITAL = "NATIVE_DIGITAL"
    SCANNED_RASTER = "SCANNED_RASTER"
    HYBRID_MIXED = "HYBRID_MIXED"
    LARGE_DRAWING = "LARGE_DRAWING"
    SKIPPED_BY_POLICY = "SKIPPED_BY_POLICY"


class PageStatus(str, enum.Enum):
    PENDING = "PENDING"
    NATIVE_DONE = "NATIVE_DONE"
    OCR_QUEUED = "OCR_QUEUED"
    OCR_RUNNING = "OCR_RUNNING"
    INDEXED = "INDEXED"
    PARTIAL_WARNING = "PARTIAL_WARNING"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"


class MatchTier(str, enum.Enum):
    EXACT_NATIVE = "EXACT_NATIVE"
    EXACT_OCR = "EXACT_OCR"
    NORMALIZED_VARIANT = "NORMALIZED_VARIANT"
    OCR_CONFUSION = "OCR_CONFUSION"
    FUZZY_CANDIDATE = "FUZZY_CANDIDATE"


class MatchTierConfidence:
    """Fixed confidence baseline weights per Architecture.md Section 3.4."""
    EXACT_NATIVE: float = 1.00
    EXACT_OCR: float = 0.95
    NORMALIZED_VARIANT: float = 0.90
    OCR_CONFUSION: float = 0.75
    FUZZY_CANDIDATE: float = 0.50


class SearchType(str, enum.Enum):
    AUTO = "AUTO"
    TAG = "TAG"
    PHRASE = "PHRASE"
    BOOLEAN = "BOOLEAN"
    WILDCARD = "WILDCARD"
    REGEX = "REGEX"


# ------------------------------------------------------------------------------
# Geometry & Spatial Models
# ------------------------------------------------------------------------------

class BoundingBox(BaseModel):
    """
    Standard PDF coordinate bounding box in 72 DPI points.
    Origin: Bottom-Left (PDF Standard User Space).
    """
    x: float = Field(..., description="Bottom-left X coordinate in 72-DPI PDF points")
    y: float = Field(..., description="Bottom-left Y coordinate in 72-DPI PDF points")
    width: float = Field(..., gt=0, description="Width in points")
    height: float = Field(..., gt=0, description="Height in points")

    def to_rect(self) -> tuple[float, float, float, float]:
        """Returns (x0, y0, x1, y1) in PDF space."""
        return (self.x, self.y, self.x + self.width, self.y + self.height)

    def to_dict(self) -> Dict[str, float]:
        return {
            "x": round(self.x, 2),
            "y": round(self.y, 2),
            "width": round(self.width, 2),
            "height": round(self.height, 2),
        }


# ------------------------------------------------------------------------------
# Text Region & Page Models
# ------------------------------------------------------------------------------

class PageTextRegion(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    page_id: UUID
    document_id: UUID
    source_type: str = Field(..., pattern="^(NATIVE|OCR)$")
    raw_text: str
    normalized_text: str
    bbox: BoundingBox
    confidence: Optional[float] = None
    reading_order: int = 0
    region_kind: Optional[str] = None  # WORD | TAG_STITCHED | BUBBLE | TABLE_CELL | TABLE_ROW | BLOCK | ANNOTATION | OCR_WORD


class PageInventoryRecord(BaseModel):
    page_number: int  # 1-indexed
    width_points: float
    height_points: float
    rotation_degrees: int = 0
    detected_content_rotation: int = 0
    route: PageRoute
    native_char_count: int = 0
    embedded_images_count: int = 0
    embedded_fonts_count: int = 0
    is_large_format: bool = False


# ------------------------------------------------------------------------------
# Search Contracts
# ------------------------------------------------------------------------------

class SearchQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=255)
    modes: List[MatchTier] = Field(
        default=[
            MatchTier.EXACT_NATIVE,
            MatchTier.EXACT_OCR,
            MatchTier.NORMALIZED_VARIANT,
            MatchTier.OCR_CONFUSION,
        ]
    )
    include_fuzzy: bool = False
    case_sensitive: bool = False
    search_type: SearchType = SearchType.AUTO
    proximity_distance: Optional[float] = None


class SearchHit(BaseModel):
    page_number: int
    match_tier: MatchTier
    matched_text: str
    confidence: float
    bbox: BoundingBox
    context_snippet: str
    matched_tokens: Optional[List[str]] = None
    is_phrase: bool = False
    requires_verification: bool = False
    verification_status: Optional[str] = "UNVERIFIED"
    color: Optional[str] = None
    style: Optional[str] = None
    document_id: Optional[UUID] = None
    filename: Optional[str] = None


class SearchResponse(BaseModel):
    search_run_id: UUID
    query_normalized: str
    total_hits: int
    coverage_status: str  # e.g., 'FULL_COVERAGE' | 'PARTIAL_WARNING'
    unindexed_pages: List[int] = []
    hits: List[SearchHit]
    search_type_applied: str = "TAG"
    execution_time_ms: float = 0.0
    # Zero-result diagnostic fields (populated only when total_hits == 0)
    zero_result_reason: Optional[str] = None  # e.g. 'NO_MATCH', 'PARTIAL_COVERAGE', 'TIMEOUT'
    pages_scanned: Optional[int] = None       # total pages that were actively evaluated
    regions_scanned: Optional[int] = None     # total text regions evaluated during search
    documents_scanned: Optional[int] = None   # total documents evaluated during vault search
    total_documents: Optional[int] = None     # total documents available in vault scope


class SuggestItem(BaseModel):
    term: str
    display_term: str
    term_kind: str  # TAG | WORD | NUMBER | SPEC
    match_type: str  # EXACT | PREFIX | COMPACT_PREFIX | CONTAINS
    hit_count: int
    page_count: int
    doc_count: int = 1
    source_types: List[str] = Field(default_factory=list)


class SearchSuggestResponse(BaseModel):
    query: str
    effective_token: str
    scope: str  # ACTIVE_DOC | ALL_VAULT
    suggestions: List[SuggestItem] = Field(default_factory=list)
    total_candidates: int = 0
    execution_time_ms: float = 0.0


# ------------------------------------------------------------------------------
# Cover Page Customization Models
# ------------------------------------------------------------------------------

class CoverPageFieldConfig(BaseModel):
    """
    Configuration for a single field row in the provenance table.
    value=None means auto-compute the value from context.
    """
    label: str
    value: Optional[str] = None  # None = use auto-computed default
    visible: bool = True
    font_size: float = 8.5


class CoverPageSignoffConfig(BaseModel):
    """Configuration for a single sign-off approval box."""
    role_label: str
    name: Optional[str] = None  # None = use auto-computed default
    visible: bool = True
    include_signature_line: bool = True
    include_date: bool = True


class CoverPageHeaderConfig(BaseModel):
    """Configuration for the cover page header block."""
    title: str = "Enter Cover Page Title Here"
    subtitle: str = "Enter Cover Page Subtitle Here"
    title_font_size: float = 13.0
    subtitle_font_size: float = 9.0


class CoverPageCustomRowConfig(BaseModel):
    """
    Configuration for a user-added custom row in the Document Summary / Audit table.
    Enables users to add external reference documents, specifications, or auxiliary sheets.
    """
    id: Optional[str] = None
    doc_type: str = "Technical Document"
    document_name: str = "Additional Reference Document"
    pages: str = "Ref"
    visible: bool = True


class CoverPageConfig(BaseModel):
    """
    Full cover page customization configuration.
    All fields are optional — if not provided, the exporter falls back to
    the original hardcoded defaults so existing exports are pixel-identical.
    """
    enabled: bool = True
    header: Optional[CoverPageHeaderConfig] = None
    provenance_fields: Optional[List[CoverPageFieldConfig]] = None
    signoff_boxes: Optional[List[CoverPageSignoffConfig]] = None
    show_status_banner: bool = True
    show_audit_table: bool = True      # multi-doc only: show the source documents audit table
    show_signoff_grid: bool = True
    frame_color: Optional[List[float]] = None  # RGB 0.0–1.0, e.g. [0.15, 0.23, 0.36]
    margin: float = 36.0
    audit_table_sort_by: Optional[str] = "idx"  # "idx", "doc_type", "document_name", "slices"
    audit_table_sort_order: Optional[str] = "asc"  # "asc" or "desc"
    audit_table_row_mode: Optional[str] = "by_document"  # "by_document" or "by_slice"
    custom_audit_rows: Optional[List[CoverPageCustomRowConfig]] = None


# ------------------------------------------------------------------------------
# Export & Verification Contracts
# ------------------------------------------------------------------------------

class MarkupStyle(str, enum.Enum):
    NONE = "NONE"
    CALLOUT_BOX = "CALLOUT_BOX"
    HIGHLIGHT = "HIGHLIGHT"


class ExportRequest(BaseModel):
    selected_pages: List[int] = Field(..., min_length=1, max_length=500)
    preserve_order: bool = True
    insert_manifest_cover: bool = True
    allow_duplicates: bool = False
    override_unindexed_warning: bool = False
    override_reason: Optional[str] = None
    authorized_by: Optional[str] = None
    markup_style: MarkupStyle = MarkupStyle.NONE
    highlight_hits: Optional[List[SearchHit]] = None
    cover_page_config: Optional[CoverPageConfig] = None


class ExportResponse(BaseModel):
    export_id: UUID
    status: str
    output_pages: int
    source_sha256: str
    output_sha256: Optional[str] = None
    integrity_verified: bool
    download_url: Optional[str] = None
    filename: Optional[str] = None
    expires_at: Optional[str] = None
    warning_watermark_applied: bool = False
    markup_style_applied: Optional[MarkupStyle] = None
    annotations_count: int = 0
    source_documents_count: int = 1
    source_manifest_details: Optional[List[Dict[str, Any]]] = None


class WorkPackSheetExportItem(BaseModel):
    document_id: UUID
    page_number: int  # 1-indexed
    slice_name: Optional[str] = None
    document_type: Optional[str] = None
    highlight_hits: Optional[List[SearchHit]] = None


class MultiDocumentExportRequest(BaseModel):
    items: List[WorkPackSheetExportItem] = Field(..., min_length=1, max_length=500)
    title: Optional[str] = "PDFpack Industrial Work Pack"
    preserve_order: bool = True
    insert_manifest_cover: bool = True
    allow_duplicates: bool = False
    override_unindexed_warning: bool = False
    override_reason: Optional[str] = None
    authorized_by: Optional[str] = None
    markup_style: MarkupStyle = MarkupStyle.NONE
    cover_page_config: Optional[CoverPageConfig] = None


class HitVerificationRequest(BaseModel):
    hit_text: str
    page_number: int
    user_decision: str = "ACCEPTED"  # 'ACCEPTED' or 'REJECTED'
    reviewer: str = "Lead Engineer"
    notes: Optional[str] = None


