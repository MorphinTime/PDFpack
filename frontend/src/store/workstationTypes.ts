import {
  AttachedMarkupRecord,
  AuditTableRowMode,
  AuditTableSortBy,
  AuditTableSortOrder,
  CanvasToolMode,
  CoverPageConfig,
  DocumentMeta,
  ExportResponse,
  ManualAnnotation,
  MarkupStyle,
  MatchTier,
  ProximityMetric,
  SearchResponse,
  SearchScope,
  SearchSortBy,
  SearchType,
  UnindexedHazardItem,
  VaultStats,
  WorkPackSheetItem,
} from '../types';
import type { ExistingHashDocument, UploadOptions, UploadProgressDetails } from '../lib/api';

export interface DocumentRotationState {
  rotation: number;
  pageOrientations: Record<number, number>;
}

export interface PaneLayoutState {
  isVaultPaneCollapsed: boolean;
  isThumbnailRailCollapsed: boolean;
  isEvidenceMatrixCollapsed: boolean;
  isWorkPackManifestCollapsed: boolean;
}

export type BatchItemStatus =
  | 'pending'
  | 'uploading'
  | 'processing'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface BatchUploadItem {
  id: string;
  name: string;
  size: number;
  status: BatchItemStatus;
  progressPercent: number;
  stage: string;
  speedMBps?: number;
  uploadedBytes?: number;
  totalBytes?: number;
  error?: string;
  documentId?: string;
  totalPages?: number;
  unindexedPagesCount?: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface BatchUploadState {
  isActive: boolean;
  total: number;
  current: number;
  currentFilename: string;
  completedCount: number;
  failedCount: number;
  skippedCount?: number;
  overallPercent: number;
  totalBytes: number;
  uploadedBytes: number;
  speedMBps?: number;
  currentStage?: string;
  items: BatchUploadItem[];
  startedAt: number;
  finishedAt?: number;
}

export interface WorkstationState {
  document: DocumentMeta | null;
  isDocumentLoading: boolean;
  isInitialDocResolved: boolean;
  activePageNumber: number;
  zoom: number;
  rotation: number;
  pageOrientations: Record<number, number>;
  documentRotations: Record<string, DocumentRotationState>;
  previewDpi: number;
  searchQuery: string;
  searchScope: SearchScope;
  isSearching: boolean;
  lastSearchQuery: string;
  exactOnly: boolean;
  includeFuzzy: boolean;
  caseSensitive: boolean;
  searchType: SearchType;
  searchSortBy: SearchSortBy;
  fuzzyMaxDistance: 1 | 2;
  proximityDistance: number | null;
  proximityMetric: ProximityMetric;
  sourceFilter: 'ALL' | 'NATIVE' | 'OCR';
  tierFilter: MatchTier | 'ALL';
  regionKindFilter: string[];
  minConfidence: number | null;
  searchError: string | null;
  loadMoreError: string | null;
  isLoadingMoreHits: boolean;
  searchResponse: SearchResponse;
  activeHitIndex: number;
  selectedPages: number[];
  workpackSheets: WorkPackSheetItem[];
  vaultDocuments: DocumentMeta[];
  isVaultLoading: boolean;
  hasLoadedVault: boolean;
  vaultModalOpen: boolean;
  vaultStats: VaultStats | null;
  batchUploadState: BatchUploadState | null;
  batchModalOpen: boolean;
  warningDrawerOpen: boolean;
  exportCoverageHazards: UnindexedHazardItem[];
  exportBlockedMessage: string | null;
  exportModalOpen: boolean;
  indexingModalOpen: boolean;
  aboutModalOpen: boolean;
  dataPrivacyModalOpen: boolean;
  tutorialModalOpen: boolean;
  tutorialInitialStep: number;
  tutorialOpenSeq: number;
  searchTipsModalOpen: boolean;
  searchTipsOpenSeq: number;
  coverPageModalOpen: boolean;
  isVaultPaneCollapsed: boolean;
  isThumbnailRailCollapsed: boolean;
  isEvidenceMatrixCollapsed: boolean;
  isWorkPackManifestCollapsed: boolean;
  exportResult: ExportResponse | null;
  isExporting: boolean;
  isUploading: boolean;
  uploadProgress: number;
  uploadStage: string;
  uploadError: string | null;
  uploadDetails: UploadProgressDetails | null;
  isBackgroundIndexing: boolean;
  showHighlights: boolean;

  exportMarkupStyle: MarkupStyle;
  exportMarkupScope: 'ALL_HITS' | 'VERIFIED_ONLY';
  excludedHitIndicesForExport: number[];
  attachedMarkups: AttachedMarkupRecord[];
  setExportMarkupStyle: (style: MarkupStyle) => void;
  setExportMarkupScope: (scope: 'ALL_HITS' | 'VERIFIED_ONLY') => void;
  toggleHitExclusionForExport: (hitIndex: number) => void;
  removeAttachedMarkup: (id: string) => void;
  clearAttachedMarkupsForSheet: (documentId: string, pageNumber: number) => void;
  markHitVerified: (hitIndex: number) => void;
  includeAllHitsForExport: (targetIndices?: number[]) => void;
  excludeAllHitsForExport: (targetIndices?: number[]) => void;

  manualAnnotations: ManualAnnotation[];
  selectedAnnotationId: string | null;
  canvasTool: CanvasToolMode;
  activeAnnotationColor: string;
  activeAnnotationStyle: 'BOX' | 'HIGHLIGHT';
  showManualMarkups: boolean;
  setCanvasTool: (tool: CanvasToolMode) => void;
  setSelectedAnnotationId: (id: string | null) => void;
  setActiveAnnotationColor: (color: string) => void;
  setActiveAnnotationStyle: (style: 'BOX' | 'HIGHLIGHT') => void;
  setShowManualMarkups: (show: boolean) => void;
  toggleManualMarkups: () => void;
  addManualAnnotation: (annotation: ManualAnnotation) => void;
  updateManualAnnotation: (id: string, updates: Partial<ManualAnnotation>) => void;
  deleteManualAnnotation: (id: string) => void;
  clearManualAnnotations: (pageNumber?: number) => void;

  coverPageConfig: CoverPageConfig;
  setCoverPageConfig: (config: CoverPageConfig) => void;
  resetCoverPageConfig: () => void;

  pendingUploadFile: File | null;
  isOrientationModalOpen: boolean;
  duplicateUploadPrompt: {
    file: File;
    options: UploadOptions;
    sha256: string;
    existing: ExistingHashDocument;
  } | null;
  highlightedVaultDocId: string | null;
  setHighlightedVaultDocId: (docId: string | null) => void;
  setPendingUploadFile: (file: File | null) => void;
  confirmUploadWithOrientation: (
    orientation: number,
    isEngineeringDrawing: boolean,
    skipIndexing?: boolean,
    pageOrientations?: Record<number, number>
  ) => Promise<void>;
  startIndexingForDocument: () => Promise<void>;
  cancelPendingUpload: () => void;
  resolveDuplicateOpenExisting: () => Promise<void>;
  resolveDuplicateUploadAsCopy: () => Promise<void>;
  cancelDuplicatePrompt: () => void;

  loadDocumentById: (
    docId: string,
    options?: { initialPage?: number; preserveSearch?: boolean }
  ) => Promise<void>;
  setInitialDocResolved: (resolved: boolean) => void;
  refreshVaultDocuments: () => Promise<void>;
  setActivePage: (page: number) => void;
  setZoom: (zoom: number | ((prev: number) => number)) => void;
  setPreviewDpi: (dpi: number) => void;
  rotateClockwise: () => void;
  setSearchQuery: (query: string) => void;
  setSearchScope: (scope: SearchScope) => void;
  clearSearch: () => void;
  setIsSearching: (searching: boolean) => void;
  toggleExactOnly: () => void;
  toggleIncludeFuzzy: () => void;
  toggleCaseSensitive: () => void;
  setSearchType: (mode: SearchType) => void;
  setSearchSortBy: (sortBy: SearchSortBy) => void;
  setFuzzyMaxDistance: (distance: 1 | 2) => void;
  setProximityDistance: (distance: number | null) => void;
  setProximityMetric: (metric: ProximityMetric) => void;
  setSourceFilter: (source: 'ALL' | 'NATIVE' | 'OCR') => void;
  setTierFilter: (tier: MatchTier | 'ALL') => void;
  toggleRegionKindFilter: (kind: string) => void;
  setMinConfidence: (confidence: number | null) => void;
  resetSearchOptions: () => void;
  enableFuzzyAndSearch: (distance?: 1 | 2) => void;
  loadMoreHits: () => Promise<number>;
  loadAllRemainingHits: () => Promise<boolean>;
  toggleHighlights: () => void;
  setShowHighlights: (show: boolean) => void;
  runSearch: (
    scopeOverride?: SearchScope,
    options?: { preserveActiveHit?: boolean }
  ) => Promise<void>;
  uploadFile: (file: File, options?: UploadOptions) => Promise<void>;
  setActiveHit: (index: number) => Promise<void> | void;
  jumpToNextHit: () => void;
  jumpToPrevHit: () => void;
  togglePageSelection: (page: number) => void;
  toggleWorkpackSheetForDoc: (
    docId: string,
    pageNumber: number,
    fallback?: { filename?: string; totalPages?: number; sha256?: string }
  ) => Promise<'added' | 'removed' | null>;
  removeSelectedPage: (page: number) => void;
  removeWorkpackSheet: (id: string) => void;
  updateWorkpackSheet: (id: string, patch: Partial<WorkPackSheetItem>) => void;
  setSliceName: (id: string, sliceName: string) => void;
  setDocumentType: (idOrDocId: string, documentType: string) => void;
  clearSelection: () => void;
  clearWorkpack: () => void;
  reorderSelectedPages: (startIndex: number, endIndex: number) => void;
  moveSelectedPage: (index: number, direction: 'up' | 'down') => void;
  sortSelectedPages: (direction?: 'asc' | 'desc') => void;
  sortWorkpackBy: (
    sortBy: 'idx' | 'doc_type' | 'document_name' | 'slices',
    direction?: 'asc' | 'desc'
  ) => void;
  setAuditTableSort: (sortBy: AuditTableSortBy, order?: AuditTableSortOrder) => void;
  setAuditTableRowMode: (mode: AuditTableRowMode) => void;
  reverseSelectedPages: () => void;
  setSelectedPages: (pages: number[]) => void;
  switchDocumentAndPage: (documentId: string, pageNumber: number) => Promise<void>;
  triggerExport: (overrideOptions?: { reason?: string; authorizedBy?: string }) => Promise<void>;
  setWarningDrawer: (open: boolean) => void;
  setExportModal: (open: boolean) => void;
  updateExportFilename: (filename: string) => void;
  setIndexingModal: (open: boolean) => void;
  setAboutModal: (open: boolean) => void;
  setDataPrivacyModal: (open: boolean) => void;
  setTutorialModal: (open: boolean, step?: number) => void;
  setSearchTipsModal: (open: boolean) => void;
  setVaultModal: (open: boolean) => void;
  setBatchModal: (open: boolean) => void;
  setCoverPageModal: (open: boolean) => void;
  toggleVaultPane: () => void;
  toggleThumbnailRail: () => void;
  toggleEvidenceMatrix: () => void;
  toggleWorkPackManifest: () => void;
  expandSidePane: (pane: 'vault' | 'pages' | 'matches' | 'workpack') => void;
  toggleAllSidePanes: () => void;
  hydratePaneLayout: () => void;
  refreshVaultStats: () => Promise<void>;
  deleteVaultDocument: (docId: string) => Promise<void>;
  bulkDeleteVaultDocuments: (docIds: string[]) => Promise<void>;
  emptyEntireVault: () => Promise<void>;
  resetWorkstationStateAfterWipe: () => void;
  batchUploadFiles: (files: File[]) => Promise<void>;
  cancelBatchItem: (itemId: string) => void;
  cancelBatchUpload: () => void;
  clearBatchUploadState: () => void;
  addAllSheetsToWorkPack: (docId: string) => Promise<void>;
  removeAllSheetsFromWorkPack: (docId: string) => void;
  addMultipleDocsToWorkPack: (docIds: string[]) => Promise<void>;
  removeMultipleDocsFromWorkPack: (docIds: string[]) => void;
  resetDocument: () => void;
  offloadActiveDocument: (purgeVault?: boolean) => Promise<void>;
  cancelIndexing: () => Promise<void>;
}
