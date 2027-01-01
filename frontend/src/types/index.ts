export type MatchTier =
  | 'EXACT_NATIVE'
  | 'EXACT_OCR'
  | 'NORMALIZED_VARIANT'
  | 'OCR_CONFUSION'
  | 'FUZZY_CANDIDATE';

export type {
  CoverPageConfig,
  CoverPageFieldConfig,
  CoverPageSignoffConfig,
  CoverPageHeaderConfig,
  CoverPageCustomRowConfig,
  AuditTableSortBy,
  AuditTableSortOrder,
  AuditTableRowMode,
  CoverPageTemplate,
} from './coverPage';
export { DEFAULT_COVER_PAGE_CONFIG, COMMON_DOCUMENT_TYPES, inferDocumentType, BUILTIN_PRESET_TEMPLATES } from './coverPage';

export type SearchScope = 'ACTIVE_DOC' | 'ALL_VAULT';

export type SearchType =
  | 'AUTO'
  | 'WORD'
  | 'TAG'
  | 'EXACT'
  | 'PHRASE'
  | 'BOOLEAN'
  | 'PROXIMITY'
  | 'WILDCARD'
  | 'REGEX'
  | 'FUZZY'
  | 'SPEC_RANGE';

export type SearchSortBy = 'PAGE' | 'RELEVANCE' | 'CONFIDENCE';

export type ProximityMetric = 'CENTER' | 'EDGE';

export interface SearchFilters {
  page_numbers?: number[];
  document_ids?: string[];
  source_types?: Array<'NATIVE' | 'OCR'>;
  region_kinds?: string[];
  min_confidence?: number;
}

export interface SearchRequestOptions {
  searchType?: SearchType;
  fuzzyMaxDistance?: 1 | 2;
  proximityDistance?: number | null;
  proximityMetric?: ProximityMetric;
  sortBy?: SearchSortBy;
  filters?: SearchFilters;
  limit?: number;
  offset?: number;
  searchRunId?: string;
  includeAll?: boolean;
  includeFacets?: boolean;
  includeContext?: boolean;
  explain?: boolean;
}

export interface SearchPagination {
  limit: number;
  offset: number;
  total_items: number;
  has_more: boolean;
}

export interface DocumentFacetItem {
  document_id: string;
  filename: string;
  count: number;
}

export interface PageFacetItem {
  document_id: string;
  page_number: number;
  count: number;
}

export interface SearchFacets {
  by_tier: Record<string, number>;
  by_source_type: Record<string, number>;
  by_document: DocumentFacetItem[];
  by_page?: PageFacetItem[];
  top_pages: PageFacetItem[];
}

export interface MatchedSpec {
  dimension: string;
  canonical_value: number;
  raw_unit: string;
  raw_text: string;
  equivalence?: string;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SearchHit {
  document_id?: string;
  filename?: string;
  page_number: number;
  match_tier: MatchTier;
  matched_text: string;
  confidence: number;
  bbox: BoundingBox;
  context_snippet: string;
  matched_tokens?: string[];
  is_phrase?: boolean;
  requires_verification?: boolean;
  verification_status?: string;
  color?: string;
  style?: string;
  source_type?: 'NATIVE' | 'OCR' | string;
  region_kind?: string | null;
  relevance_score?: number | null;
  highlight_offsets?: Array<[number, number]> | null;
  edit_distance?: number | null;
  matched_spec?: MatchedSpec | null;
  score_breakdown?: Record<string, number> | null;
}

export interface SearchResponse {
  search_run_id: string;
  query_normalized: string;
  total_hits: number;
  coverage_status: 'FULL_COVERAGE' | 'PARTIAL_WARNING' | 'TIMEOUT_WARNING';
  unindexed_pages: number[];
  hits: SearchHit[];
  search_type_applied?: string;
  execution_time_ms?: number;
  // Zero-result diagnostics
  zero_result_reason?: 'NO_MATCH' | 'PARTIAL_COVERAGE' | 'TIMEOUT' | 'NO_INDEXED_CONTENT' | null;
  pages_scanned?: number;
  regions_scanned?: number;
  documents_scanned?: number;
  total_documents?: number;
  pagination?: SearchPagination | null;
  facets?: SearchFacets | null;
  truncated?: boolean;
  pruning_strategy?: string | null;
  unindexed_pages_by_doc?: Record<string, number[]> | null;
  warning_codes?: string[];
}

export type SuggestTermKind = 'TAG' | 'WORD' | 'NUMBER' | 'SPEC' | 'PHRASE';
export type SuggestMatchType =
  | 'EXACT'
  | 'PREFIX'
  | 'COMPACT_PREFIX'
  | 'CONTAINS'
  | 'WILDCARD'
  | 'REGEX'
  | 'OCR_CONFUSION'
  | 'FUZZY';

export interface SuggestItem {
  term: string;
  display_term: string;
  term_kind: SuggestTermKind;
  match_type: SuggestMatchType;
  hit_count: number;
  page_count: number;
  doc_count: number;
  source_types: string[];
}

export interface SearchSuggestResponse {
  query: string;
  effective_token: string;
  scope: SearchScope;
  suggestions: SuggestItem[];
  total_candidates: number;
  execution_time_ms: number;
}

export type PageRoute =
  | 'NATIVE_DIGITAL'
  | 'SCANNED_RASTER'
  | 'LARGE_DRAWING'
  | 'HYBRID_MIXED'
  | 'SKIPPED_BY_POLICY';
export type PageStatus =
  | 'PENDING'
  | 'NATIVE_DONE'
  | 'OCR_QUEUED'
  | 'OCR_RUNNING'
  | 'INDEXED'
  | 'PARTIAL_WARNING'
  | 'FAILED'
  | 'SKIPPED';

export interface DocumentPage {
  id?: string;
  page_number: number;
  width_points: number;
  height_points: number;
  rotation_degrees: number;
  route: PageRoute;
  status: PageStatus;
  native_char_count?: number;
  warning_details?: string | null;
}

export interface DocumentMeta {
  document_id: string;
  filename: string;
  status: string;
  sha256: string;
  total_pages: number;
  file_size_bytes?: number;
  pages: DocumentPage[];
  unindexed_pages: number[];
  indexing_bypassed?: boolean;
  created_at?: string | null;
  duplicate_count?: number;
  is_duplicate?: boolean;
}


export type MarkupStyle = 'NONE' | 'CALLOUT_BOX' | 'HIGHLIGHT';

export type CanvasToolMode = 'select' | 'pan' | 'box';

export interface ManualAnnotation {
  id: string;
  document_id?: string;
  page_number: number;
  bbox: BoundingBox;
  color: string;
  style: 'BOX' | 'HIGHLIGHT';
  label?: string;
  created_at: number;
}

/**
 * Durable markup record attached by the user to a specific document page.
 * Persists independently of the active search query, active PDF, and search scope.
 */
export interface PageWord {
  id: string;
  text: string;
  bbox: BoundingBox;
  source_type: string;
  reading_order: number;
}

export interface PageWordsResponse {
  document_id: string;
  page_number: number;
  words: PageWord[];
}

export interface AttachedMarkupRecord {
  id: string;
  documentId: string;
  documentName?: string;
  pageNumber: number;
  matchedText: string;
  matchTier: MatchTier;
  confidence: number;
  bbox: BoundingBox;
  style: 'CALLOUT_BOX' | 'HIGHLIGHT';
  query?: string;
  createdAt: number;
  hit: SearchHit;
}

export interface UnindexedHazardItem {
  document_id: string;
  filename: string;
  page_number: number;
  reason: string;
}

export interface ExportRequestPayload {
  selected_pages: number[];
  preserve_order?: boolean;
  insert_manifest_cover?: boolean;
  allow_duplicates?: boolean;
  override_unindexed_warning?: boolean;
  override_reason?: string;
  authorized_by?: string;
  markup_style?: MarkupStyle;
  highlight_hits?: SearchHit[];
}

export interface WorkPackSheetItem {
  id: string;
  documentId: string;
  documentName: string;
  pageNumber: number;
  totalDocumentPages: number;
  sha256?: string;
  addedAt: number;
  highlightHits?: SearchHit[];
  sliceName?: string;
  documentType?: string;
}

export interface MultiDocumentExportPayload {
  items: {
    document_id: string;
    page_number: number;
    slice_name?: string;
    document_type?: string;
    highlight_hits?: SearchHit[];
  }[];
  title?: string;
  insert_manifest_cover?: boolean;
  allow_duplicates?: boolean;
  override_unindexed_warning?: boolean;
  override_reason?: string;
  authorized_by?: string;
  markup_style?: MarkupStyle;
  cover_page_config?: import('./coverPage').CoverPageConfig | null;
}

export interface ExportResponse {
  export_id: string;
  status: string;
  output_pages: number;
  source_sha256: string;
  output_sha256: string;
  integrity_verified: boolean;
  download_url: string;
  filename?: string;
  expires_at?: string;
  warning_watermark_applied?: boolean;
  markup_style_applied?: MarkupStyle;
  annotations_count?: number;
  source_documents_count?: number;
  source_manifest_details?: {
    document_id: string;
    filename: string;
    sha256: string;
    pages: number[];
  }[];
}

export interface VaultStats {
  total_documents: number;
  total_pages: number;
  total_bytes: number;
  audited_documents: number;
  warning_documents: number;
  coverage_percent: number;
  airgap_mode: boolean;
  organization_id: string;
}

export * from './coverPage';
