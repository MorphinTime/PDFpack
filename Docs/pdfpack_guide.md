# PDFpack — Architecture, Algorithms & Codebase Logic

> **AI Context**: Compact, dense specification for AI agents. Documents the operational logics, algorithms, coordinate mathematics, matching rules, multi-document compilation, vault lifecycle, and error handling patterns of PDFpack.

---

## 1. System Overview, Ingestion & Vault Lifecycle

PDFpack is an air-gapped, deterministic PDF search and work-pack export system for engineering drawings (P&IDs, schematics, spec sheets). No external LLMs, cloud OCR, or third-party SaaS are permitted in the data plane.

### Content-Addressable Storage (CAS) & Infrastructure Foundation
* Source PDFs and exported work packs are identified and stored strictly by their **SHA-256 digest**:
  `vault/{sha256[0:2]}/{sha256[2:4]}/{sha256}.pdf`
* Files are immutable once committed. Duplicates resolve to the existing hash with $O(1)$ deduplication.
* Read-only permissions (`0400`) are applied upon storage to guarantee audit immutability.
* **Storage & Ingress Architecture**:
  - **Local/Air-Gapped Core**: Primary persistence utilizes Content-Addressable Storage on the filesystem combined with a Write-Ahead Logging SQLite engine (`pdfpack_store.db`) featuring FTS5 trigram indexes and 30-second busy timeouts.
  - **Enterprise Multi-Container Stack**: Docker Compose orchestrates Nginx (`reverse-proxy`), Next.js 16 (`frontend`), FastAPI (`api`), background workers (`worker`), Redis 7 (`redis`), PostgreSQL 16 (`postgres` with `pg_trgm`), MinIO private S3 vault (`minio`), and persistent edge ingress via Cloudflare Tunnel (`cloudflared`).

### Dual-Ingestion Intake Protocol
1. **Visual Orientation Confirmation & Quick Preview**:
   - `POST /api/v1/documents/quick-preview`: Accepts the raw PDF stream and instantly renders Page 1 at 72 DPI in < 50ms with zero OCR overhead.
   - Frontend displays Page 1 in an interactive glassmorphic modal with instant CSS rotation (`Left 90°`, `Right 90°`, `Flip 180°`, `Reset`) and an optional "Engineering Blueprint" dual-angle toggle (`is_engineering_drawing`).
   - Confirmed orientation $\theta_{\text{user}} \in \{0^\circ, 90^\circ, 180^\circ, 270^\circ\}$ and `is_engineering_drawing` flag are dispatched with the upload payload.
2. **Direct Stream & Chunked Multipart Session**:
   - Single-file upload via `POST /api/v1/documents/upload` or chunked multipart upload via `/upload/init`, `/upload/chunk`, `/upload/complete`.
   - Supports `orientation`, `is_engineering_drawing`, and `skip_indexing` parameters.
3. **Dual Ingestion Paths (Full Indexing vs Quick Open)**:
   - **Full Ingestion (`Confirm & Index`)**: Runs `VALIDATING` → `INVENTORYING` → `EXTRACTING` with native vector extraction and Tiled OCR, making drawing tags and text fully searchable with Evidence Matrix audit coverage.
   - **Quick Open Mode (`Quick Open`)**: Dispatches with `skip_indexing=True`. Runs header validation and sub-second page inventory (< 150ms) to detect page count and geometry, bypassing heavy OCR and text indexing. Unlocks instantaneous viewing, manual markups/redlines, and WorkPack page compilation and export. Search input is disabled in this mode.
   - **Export Exemption**: Documents in Quick Mode are exempt from `UNINDEXED_COVERAGE_HAZARD` blocks during WorkPack compilation since unindexed state was explicitly intended by the operator.
   - **On-Demand Indexing (`Index Now`)**: An operator who opened a document in Quick Mode sees an interactive amber `Index Now` status pill in the top header. Clicking it triggers background OCR and text extraction (`POST /api/v1/documents/{document_id}/index`) without re-uploading the file, transitioning the status to `Indexed` and unlocking search.
4. **Pipeline Stages & Progressive Unlock**:
   - `VALIDATING` → `INVENTORYING` → `EXTRACTING` → `READY_FOR_SEARCH`.
   - **Progressive Unlock**: Emits `ready_for_view` via SSE immediately after page inventory (< 1.0s) with known `total_pages`, unlocking immediate workstation navigation while concurrent worker extraction completes in the background.

### Comprehensive Vault Management Protocol
* **Vault Telemetry (`GET /api/v1/vault/stats`)**:
  - Aggregates tenant storage metrics: total master PDFs, total audited sheets, total physical bytes on disk, and OSHA 1910 audit compliance ratio. Documents in `READY_FOR_SEARCH` status with zero unindexed sheets count toward full audit compliance.
* **Pristine Master PDF Download (`GET /api/v1/documents/{id}/download`)**:
  - Streams unaltered master PDFs directly from CAS vault storage to the client machine with RFC 5987 / 6266 attachment headers (`Content-Disposition: attachment; filename="..."; filename*=UTF-8''...`).
* **Multi-File Batch Ingestion Cockpit & Floating Progress HUD (`BatchUploadModal.tsx` & `BatchUploadProgress.tsx`)**:
  - Unified multi-file batch intake supporting simultaneous selection or full-viewport drag-and-drop of multiple drawing books.
  - Dedicated Batch Upload Modal (`BatchUploadModal.tsx`) featuring real-time throughput telemetry (MB/s), live byte counters, animated aggregate progress rails, and per-file state tracking (`pending`, `uploading`, `processing`, `completed`, `error`, `cancelled`).
  - Non-intrusive floating HUD (`BatchUploadProgress.tsx`) rendered in the CAD viewport, enabling operators to monitor background uploads without interrupting active drawing inspections.
  - Supports user cancellation (`cancelBatchUpload`), per-file retry, adding additional drawings mid-transfer, and 1-click CAD viewport inspection of finished files.
* **In-Memory Cache Eviction (`POST /documents/{id}/offload?purge_vault=false`)**:
  - Evicts parsed text regions, page metadata, and raster caches from active RAM.
  - Cleans up ephemeral upload chunks and preview caches to prevent workstation memory leaks while keeping the master PDF intact in the CAS vault for future sessions and cross-document WorkPack compilation.
* **Atomic Single Purge (`DELETE /documents/{id}` or `POST /documents/{id}/offload?purge_vault=true`)**:
  - Halts active worker extraction pipelines (`cancel_pipeline`), unlinks the master PDF from disk, and purges database records from `documents`, `pages`, `text_regions`, `text_regions_fts`, and `hit_verifications`.
  - Dispatches frontend in-flight abort signals (`abortActivePipeline(id)` and `cancelBatchUpload()`) and marks document cancellation in Redis (`pdfpack:cancelled:{id}`) to immediately kill active worker threads and prevent background tasks from resurrecting deleted records.
  - Enforces safety guards preventing accidental unlinking of permanent test fixtures (`tests/corpus`).
* **Bulk Document Purge (`POST /api/v1/vault/bulk-delete`)**:
  - Atomically evicts multiple selected document IDs in a single transaction with strict tenant and workstation session boundary verification.
* **Emergency Vault Reset (`POST /api/v1/vault/empty`)**:
  - Wipes all documents belonging to the authenticated tenant and workstation session after mandatory verification (`confirm: true`), automatically clearing active WorkPack sheets.
* **Multi-Worker Uvicorn Cache Eviction & SQLite WAL Synchronization**:
  - In production deployments running multiple worker OS processes (`WEB_CONCURRENCY=4`), the SQLite WAL database serves as the authoritative single source of truth.
  - To eliminate ghost/lingering documents across worker memory pools, `list_documents` queries SQLite directly and actively evicts any lingering in-memory records in `self.documents` that no longer exist in SQLite for that session.
  - `get_document` performs cross-process verification via `refresh_document(doc_uuid)`, evicting unpersisted or deleted IDs with instant `HTTP 404 Not Found` fail-safe response.

---

## 2. Rotational Coordinate Geometry & Affine Transforms (`coordinates.py`)

### The Space Discrepancy
* **PDF User Space**: 72 DPI points, origin at bottom-left (or CropBox offset), variable page rotation $\theta \in \{0^\circ, 90^\circ, 180^\circ, 270^\circ\}$.
* **Raster / OCR Space**: High-DPI pixels (typically 300 DPI), origin at top-left.
* **Viewport Canvas**: Web browser pixels (PDF.js / SVG overlay), origin at top-left.

### Affine Projection Algorithm
Given scale factor $s = \frac{72}{\text{DPI}}$ and CropBox offset $(c_x, c_y)$, a pixel coordinate $(x_p, y_p)$ transforms to PDF points $(X_{\text{pdf}}, Y_{\text{pdf}})$ via:

$$\begin{bmatrix} X_{\text{pdf}} \\ Y_{\text{pdf}} \end{bmatrix} = R(\theta) \begin{bmatrix} s \cdot x_p \\ s \cdot y_p \end{bmatrix} + T(\theta, W, H) + \begin{bmatrix} c_x \\ c_y \end{bmatrix}$$

* $\theta = 0^\circ$: $X = s \cdot x_p + c_x$, $Y = -s \cdot y_p + H + c_y$
* $\theta = 90^\circ$: $X = s \cdot y_p + c_x$, $Y = s \cdot x_p + c_y$
* $\theta = 180^\circ$: $X = -s \cdot x_p + W + c_x$, $Y = s \cdot y_p + c_y$
* $\theta = 270^\circ$: $X = -s \cdot y_p + W + c_x$, $Y = -s \cdot x_p + H + c_y$

### Spatial IoU & Containment (IoMin) Deduplication
Bounding boxes are evaluated across both standard Intersection-over-Union (IoU) and Intersection-over-Minimum (IoMin) to eliminate spatial duplication across extraction granularities:
* **Standard IoU**:
  $$\text{IoU}(A, B) = \frac{\text{Area}(A \cap B)}{\text{Area}(A \cup B)}$$
* **Intersection over Minimum (IoMin) / Containment Ratio**:
  $$\text{IoMin}(A, B) = \frac{\text{Area}(A \cap B)}{\min(\text{Area}(A), \text{Area}(B))}$$
  $$\text{Containment}(A_{\text{inner}}, B_{\text{outer}}) = \frac{\text{Area}(A_{\text{inner}} \cap B_{\text{outer}})}{\text{Area}(A_{\text{inner}})}$$
* **Containment Problem & Resolution**:
  Standard IoU fails when a tight word box ($35 \times 12\text{ pt}$) is nested within a large multi-line block ($300 \times 18\text{ pt}$) or full table row, producing $\text{IoU} \le 0.12$. By evaluating $\text{IoMin} \ge 0.65$, containment is detected deterministically, allowing the system to coalesce the regions and prioritize the tight word bounding box.

### Rotation-Aware Coordinate Normalization & Vector Stream Projection
* **Page Rotation Matrix Alignment**: Word, table cell, and block bounding boxes in `native.py` are mapped through `page.rotation_matrix` so that all vector text anchors accurately match the visual orientation rendered by `get_pixmap()` and the browser SVG overlay across $\theta \in \{0^\circ, 90^\circ, 180^\circ, 270^\circ\}$.
* **Rotation-Invariant Balloon / Bubble Synthesizer**: Detects split instrument circles (e.g. `PT` on top of `001A`) regardless of drawing rotation:
  - Vertical standard ($0^\circ$) & Inverted vertical ($180^\circ$)
  - Horizontal adjacent LTR ($90^\circ$) & RTL ($270^\circ$)
  - Radial Euclidean proximity clustering within circular bubble diameter ($R \le 2.2 \times \text{font\_dim}$).
* **Table Row Composite Synthesis**: Combines individual cell tokens into full-row composite spans to unlock multi-column schedule and BOM searches (e.g., cross-column matching of Tag + Material + Pressure Rating).
* **Native PDF Annotation & Redline Ingestion**: Ingests vector ink annotations (`fitz.PDF_ANNOT_INK`), FreeText comments, callouts, and stamps as searchable spatial text regions.
* **Dual-Pass Embedded Image Sweep with Variance Guard**: Scans digital vector pages for embedded raster images (e.g., vendor stamps, equipment nameplate photos). Uses sub-millisecond aspect ratio and variance checks to skip decorative CAD borders/icons while high-res clipping real photos at 300 DPI for targeted OCR.

---

## 3. High-Speed Scanned OCR & Large-Format Tiled Engine (`ocr.py` & `processor.py`)

* **User-Confirmed Orientation Execution**:
  - Bypasses unreliable and high-latency automatic OSD guessing by leveraging the user's visual confirmation angle $\theta_{\text{user}} \in \{0^\circ, 90^\circ, 180^\circ, 270^\circ\}$.
  - Maps clockwise orientation to PIL counter-clockwise angle: $\theta_{\text{PIL}} = (360 - \theta_{\text{user}}) \pmod{360}$.
  - Coordinate Space Alignment: PyMuPDF's `page.get_pixmap()` renders pages in visual orientation (`page.rect.width` $\times$ `page.rect.height`), matching the frontend canvas. Initializing `CoordinateTransform(page.rect.width, page.rect.height, rotation_degrees=0)` ensures 1-to-1 spatial bounding box alignment without double-rotation inversions.
* **Standard Scanned Document Fast Path ($\approx 1.5\text{s}$ per page)**:
  - For standard document pages (`is_engineering_drawing=False` and dimensions $\le 4500\text{ px}$), the worker bypasses tile slicing entirely and executes **strictly 1 targeted OCR pass** on the full upright page.
  - Eliminates word-splitting artifacts at tile seams and prevents multi-minute CPU saturation.
* **Memory-Governed Tiling for Genuine Large-Format Drawings**:
  - Triggered only on true oversized engineering drawings (dimensions $> 4500\text{ px}$ or `is_engineering_drawing=True`).
  - Partitions pages into $2048 \times 2048$ px tiles with a **150 px boundary overlap** to prevent tag truncation.
  - Image variance filter (`stat.var < 15.0`) skips empty drafting margins and blank title blocks in <0.1ms without invoking Tesseract.
  - Multi-Angle Blueprint Scanning: Evaluates horizontal ($0^\circ$), vertical ($90^\circ$), reverse-vertical ($270^\circ$), and inverted ($180^\circ$) callouts when technical schematic mode is selected.
* **Thread Isolation Architecture (Pillar 1: `OMP_THREAD_LIMIT=1`, `OMP_NUM_THREADS=1`)**:
  - Tesseract 5 internally utilizes OpenMP for parallelizing LSTM neural network matrix multiplications. By default, Debian Tesseract spawns threads up to total CPU cores per recognition task. Under concurrent multi-page extraction, multiple Tesseract instances fight over CPU cache lines and mutex locks ($8\text{ pages} \times 8\text{ threads} = 64\text{ threads}$ contesting 8 cores), causing severe CPU thrashing and thermal throttling.
  - Enforcing `OMP_THREAD_LIMIT=1` and `OMP_NUM_THREADS=1` eliminates context switching and cache thrashing without any loss of recognition fidelity.
  - **Mathematical Determinism**: Tesseract’s LSTM neural network is mathematically deterministic. Running on a single thread produces exact bit-for-bit identical word tokens, coordinates, and confidence scores as multi-threaded execution.
* **Hardware-Aware Bounded Page Concurrency (Pillar 2: `WORKER_OCR_CONCURRENCY=3`)**:
  - Governed by `WORKER_OCR_CONCURRENCY` in `.env` and `docker-compose.yml` (default: `3`), instantiated as an `asyncio.Semaphore(concurrency)` in `processor.py`.
  - Aligns worker extraction load to physical Performance cores (e.g. Apple Silicon M-series 4P + 4E core architecture). By executing exactly 3 concurrent pages, 3 Performance cores run single-threaded OCR at peak 3.2 GHz without spilling heavy OCR tasks onto low-clock Efficiency cores, while 1 Performance core is reserved for FastAPI/PostgreSQL and Efficiency cores handle Redis and SSE streaming.
* **Raw-Fidelity Image Preservation (Zero Search Quality Degradation)**:
  - Strict preservation of raw scanned grayscale/RGB pixels without destructive Otsu binarization or aggressive global thresholding filters.
  - Avoids washing out faint pencil annotations, colored markup lines, weathered vendor stamps, and low-contrast 6pt–8pt instrument tags into white background.
  - Preserves full 300 DPI high-fidelity multi-angle sweeps to guarantee 100% search recall on engineering schematics.
* **Border-Thinning Preprocessing Filter**: Applies `ImageFilter.MaxFilter(3)` to dissolve 1-pixel circular borders and table lines so bubble tag letters inside circles aren't corrupted during OCR.
* **Affine Re-mapping**: Tile-relative bboxes are projected back to absolute PDF page coordinates.

---

## 4. Deterministic Normalization & Universal Regex Engine (`normalizer.py`)

### Normalization Logic
1. **Unicode NFKC**: Canonical decomposition followed by canonical composition.
2. **Case Folding**: Uppercase transformation.
3. **Delimiter Preservation**: Internal delimiters `[\s\-_/.]` are retained; leading/trailing punctuation is stripped for equipment tags.
4. **Selective Canonicalization**:
   - **Industrial Equipment Tags**: Joined with hyphens (e.g., `"PT 001A"` $\to$ `"PT-001A"`, `"10_FV_102B"` $\to$ `"10-FV-102B"`).
   - **Words, Phrases, Numbers & Symbols**: Preserved exactly as entered (e.g. `"WATER PUMP"`, `"3/4\""`, `"#101"`, `"VALVE"` are never hyphenated).

### Permutation Generator
Generates syntactic lookup variants for equipment tag lookups:
`"PT-001A"` $\to$ `["PT-001A", "PT 001A", "PT_001A", "PT001A"]`.

### Universal Word & Symbol Regex Engine (`build_universal_regex`)
Handles single words, numbers, and symbol strings with conditional edge lookarounds:
- **Alphanumeric Lookbehind**: `(?<![A-Za-z0-9])` prepended only if the query begins with an alphanumeric character.
- **Alphanumeric Lookahead**: `(?![A-Za-z0-9])` appended only if the query ends with an alphanumeric character.
- **Symbol / Punctuation Resilience**: Terms like `3/4"`, `#101`, `100%`, `+24V`, `P&ID`, and `A/B` match without boundary choking.
- **Boundary Leakage Rejection**: Searching `"VALVE"` matches `"VALVE"`, `"VALVE,"`, `"(VALVE)"`, `"VALVE."`, and `"CHECK-VALVE"` but strictly rejects suffix expansions like `"VALVULAR"`.

### Strict Tag Boundary Lookaround Regex (`build_strict_boundary_regex`)
Prevents compound tag expansion (e.g., query `"PT 001A"` strictly rejects `"PT 001AB"` or `"10PT 001A"`):
```regex
(?<![A-Za-z0-9])(?<![A-Za-z0-9][\s\-_/.])(?:PATTERN)(?![A-Za-z0-9])(?![-\s_/.][A-Za-z0-9])
```

### OCR Confusion Boundary Regex & ISA-5.1 Tag Grammar Disambiguation
* **Character Lookalike Sets**: Dynamically maps query characters to industrial font lookalike sets (e.g., `0` $\to$ `[0ODQ]`, `1` $\to$ `[1ILT|]`, `8` $\to$ `[8B]`, `5` $\to$ `[5S]`, `2` $\to$ `[2Z]`, `6` $\to$ `[6GC]`, `V` $\to$ `[VU]`, `3` $\to$ `[3E]`).
* **ISA-5.1 Grammar Disambiguation (`disambiguate_isa_tag`)**: Leverages ISA-5.1 industrial instrumentation standards to deterministically resolve OCR ambiguities:
  - In loop number blocks (following functional prefixes like `PT`, `TT`, `FV`, `TIC`), letters `O/D/Q` $\to$ `0`, `I/L/T` $\to$ `1`, `S` $\to$ `5`, `B` $\to$ `8`, `Z` $\to$ `2` while preserving terminal train/sub-assembly suffix letters (`A-Z`).
  - Resolves multi-character scanning errors (e.g., `PT-O1O1A` matches `PT-0101A`, `10-FV-I02B` matches `10-FV-102B`).

### Intelligent Query Classifier (`classify_query_type`)
Automatically inspects query tokens and categorizes search intent without artificial search silos:
- `WORD`: Alphabetic terms (`VALVE`, `water`, `PUMP`, `Emergency`).
- `PHRASE`: Multi-word text or quoted expressions (`"WATER PUMP"`, `"3/4\" BALL VALVE"`).
- `TAG`: Industrial equipment tags (`PT-001A`, `10-FV-102B`, `PT 001A`).
- `SPEC / SYMBOL`: Dimensional and engineering signs (`3/4"`, `#101`, `100%`, `+24V`, `A/B`).
- `NUMBER`: Pure numerical values (`102`, `4500`, `3.14`).
- `BOOLEAN`: Queries with `AND`, `OR`, `NOT`, `NEAR/N`.
- `WILDCARD`: Queries with `*` or `?`.
- `REGEX`: `/pattern/` or `regex:pattern`.

### ReDoS Sanitization & Execution Time Budget (`validate_regex_pattern`)
To prevent Regular Expression Denial of Service (ReDoS) and catastrophic backtracking from un-sanitized user patterns:
- **Pattern Length Boundary**: Regex expressions are capped at $\le 128$ characters.
- **Nested Quantifier Rejection**: Automatically detects and rejects nested repetition constructs (e.g., `([a-z]+)+`, `(a*)*`, `(\w+)*`) before execution.
- **Search Execution Time Budget**: Search evaluations enforce a strict 1.5-second time budget per request. Queries exceeding this budget abort gracefully and return partial hits flagged with a `TIMEOUT_WARNING` status code.

---

## 5. Five-Tier Search Classification & Universal Search Engine (`matching.py` & `search_service.py`)

PDFpack implements a unified **Universal Multi-Strategy Search Engine** that treats tags as words and words as searchable tokens across all engineering and document domains without artificial restrictions.

### Multi-Strategy Concurrent Retrieval
When a user enters any query (word, tag, phrase, symbol, or alphanumeric string):
1. **Spatial Multi-Word Phrase Matcher (`PhraseMatcher`)**:
   Stitches individual adjacent words across whitespace, line breaks, and vertical/rotated drawing callouts into unified bounding box highlights with flexible whitespace (`\s+`) and symbol tolerance (e.g. `"FEEDWATER CONTROL"`, `"3/4\" BALL VALVE"`).
2. **Deterministic Tag & Delimiter Normalizer (`TagNormalizer`)**:
   Synthesizes delimiter permutations (`PT-001A`, `PT 001A`, `PT_001A`, `PT001A`) and matches stacked/rotated bubble tags across all 4 cardinal angles ($0^\circ, 90^\circ, 180^\circ, 270^\circ$).
3. **Symbol & Sign Preserving Word Engine**:
   Preserves punctuation and engineering symbols (`P&ID`, `3/4"`, `DN-50`, `#101`, `100%`, `+24V`, `A/B`, `(TYP.)`, `REV. 0`), matching exact terms and word-boundary substrings.
4. **Multi-Method Consensus & Spatial NMS (`_fuse_and_deduplicate_hits`)**:
   Fuses multi-technique hits (Native word, containing block, table row, CAD stitch, and OCR pass) into single, coordinate-faithful target hits, boosting confidence and selecting the tightest bounding box.
5. **Table Row Composite & Annotation Stream Indexing**:
   Indexes full row composite spans from table extractions (`page.find_tables()`), dual-pass embedded photo OCR regions, and native PDF vector annotations (`PDF_ANNOT_INK`, `FreeText`), enabling cross-column schedule searches and field redline lookups with full spatial highlighting.
6. **CAD Horizontal Fragmented Glyph Stitcher (`_stitch_horizontal_cad_glyphs`)**:
   Stitches horizontally adjacent, tightly-spaced glyph fragments or broken tag segments commonly found in AutoCAD, Microstation, and Revit vector exports (e.g., `['10', '-', 'FV', '-', '102B']` or `['P', '-', '101']`) into unified composite word regions with exact unioned bounding boxes.
7. **Corrupted Font & Unmapped CMap Fallback Gate (`is_corrupted_font_text`)**:
   Inspects extracted native digital character streams for missing `/ToUnicode` CMaps (high ratio of `\ufffd` replacement chars, private-use unicode glyphs `\ue000-\uf8ff`, or unprintable control codes), automatically routing corrupted digital pages to high-speed Tiled OCR.
8. **Inverted Word Posting Index & SQLite FTS5 C-Trigram Hardware Pruning**:
   Maintains $O(1)$ in-memory inverted token-to-page posting lists combined with native SQLite `text_regions_fts` (FTS5 with `trigram` tokenizer). Prunes non-matching sheets before spatial evaluation in <2ms, delivering **sub-5ms search execution across 1,000+ pages** with zero score drift.
9. **Vector-First CAD Fast Path**:
   Bypasses heavy OCR on large-format engineering sheets (ANSI D/E, ISO A2/A1/A0) when native digital vector characters are present, extracting CAD drawings in **<15ms** while reserving tiled OCR strictly for true scanned blueprints.

### Five-Tier Result Hierarchy

Every search hit is classified deterministically without probabilistic score drift:

| Tier | Enum | Confidence | Logic / Technique |
| :--- | :--- | :--- | :--- |
| **Tier 1** | `EXACT_NATIVE` | **1.00** | Strict character-for-character match in PyMuPDF vector stream. |
| **Tier 2** | `EXACT_OCR` | **0.95** | Exact character match inside Tesseract OCR output. |
| **Tier 3** | `NORMALIZED_VARIANT` | **0.90** | Match achieved via delimiter/spacing permutation (e.g. `PT-001` vs `PT 001`). |
| **Tier 4** | `OCR_CONFUSION` | **0.75** | Match via visual lookalike substitutions (`0`↔`O`/`D`/`Q`, `1`↔`I`/`L`/`T`/`\|`, `8`↔`B`, `5`↔`S`, `2`↔`Z`, `6`↔`G`, `V`↔`U`, `3`↔`E`). |
| **Tier 5** | `FUZZY_CANDIDATE` | **0.50** | Levenshtein edit distance $\le 1$ on damaged drawing scans or prefix stems. |

### Multi-Document Vault Search Engine (`execute_vault_search` & `POST /api/v1/vault/search`)
PDFpack empowers operators to search not only the currently open CAD drawing, but across all indexed drawings residing in their air-gapped vault in a single unified execution:
* **Two-State Scope Toggle (`ACTIVE_DOC` vs `ALL_VAULT`)**:
  - Integrated directly adjacent to the search button in `Header.tsx` as an interactive segmented pill: `Active PDF` vs `All Vault PDFs`.
  - Adaptive search input placeholder dynamically switches (e.g. `Search active document tags, words, phrases...` vs `Search all vault PDFs across sheets, tags, phrases...`).
  - Operates even when no master PDF is currently loaded in the CAD viewport, enabling rapid vault-wide exploratory searches.
* **Tenant & Workstation Boundary Confinement (SEC-04)**:
  - Multi-document queries strictly discover documents scoped to the authenticated operator's `organization_id` and `workstation_id`.
  - Cross-tenant data leakage or unassigned session access is mathematically prevented.
* **Zero Search Accuracy Degradation Guarantee**:
  - Vault search executes the identical, deterministic search pipeline (`execute_search`) for each indexed master document.
  - Preserves universal regex lookarounds (`(?<![A-Za-z0-9])`), punctuation tolerance (`build_universal_regex`), strict ISA-5.1 tag grammar, 5-tier deterministic confidence scores, and IoU/IoMin spatial non-maximum suppression (NMS).
  - Every resulting hit is enriched with `document_id` and `filename`.
* **Cross-Document Stable Ordering & Aggregation**:
  - Hits across all documents are aggregated and stably sorted by `filename`, `page_number`, and `confidence desc`.
  - Response metadata includes `documents_scanned` and `total_documents` for real-time audit traceability.
* **Cross-Document Seamless Navigation & CAD Centering**:
  - In `EvidenceMatrix.tsx`, each hit card prominently features a dedicated origin header badge (`<FileText size={12} /> {filename} · Sheet {hit.page_number}`).
  - When in Vault mode, cards include an interactive action badge (`Switch & Jump to Sheet X`). Clicking any card automatically loads that master document into workstation RAM (`switchDocumentAndPage`), updates `activePageNumber`, and smoothly centers the target bounding box with a pulsing highlight in `PdfViewport.tsx`.

### Zero-Result Search Diagnostics & Status Telemetry
When a query yields zero hits, PDFpack avoids silent failure or generic "Not Found" states by evaluating the extraction coverage of evaluated pages and returning deterministic diagnostic metadata in `SearchResponse`:
* **Telemetry Fields in `SearchResponse`**:
  - `zero_result_reason`: Categorized audit diagnostic enum (`NO_MATCH`, `NO_INDEXED_CONTENT`, `PARTIAL_COVERAGE`, `TIMEOUT`).
  - `pages_scanned`: Exact integer count of pages actively evaluated during the query.
  - `regions_scanned`: Exact integer count of spatial text regions evaluated across candidate sheets.
* **Diagnostic Classifications**:
  - `NO_MATCH` (Clean Full Coverage): All candidate sheets were fully indexed with zero extraction warnings, certifying with 100% mathematical certainty that the query term does not exist on the drawings. Renders a green `FULL COVERAGE` audit seal with exact page count.
  - `NO_INDEXED_CONTENT`: The document has no indexed text (e.g. opened via Quick Mode without OCR). Informs the operator that search is inactive and provides a 1-click pathway to trigger indexing.
  - `PARTIAL_COVERAGE`: Highlights that unindexed sheets exist on the document (`coverage_status == 'PARTIAL_WARNING'`), alerting operators to potential blind spots where tags might be located on unindexed sheets.
  - `TIMEOUT`: The query exceeded the hard 1.5-second ReDoS / search budget (`TIMEOUT_WARNING`).
* **Vault-Wide Zero-Result Modes**:
  - `ALL VAULT AUDITED`: Evaluated all sheets across all tenant vault documents with full coverage; term was not found in any master drawing.
  - `EMPTY VAULT`: Tenant vault contains zero indexed documents.
  - `PARTIAL VAULT COVERAGE`: Vault contains unindexed sheets across one or more documents.
* **Authentic Snippet Deduplication**:
  - Extracted text snippets in `EvidenceMatrix.tsx` filter out synthetic consecutive duplicate tokens generated during horizontal CAD glyph stitching or multi-line cell normalization, rendering clean, natural drawing context to the operator.

---

## 6. Boolean & Spatial Proximity Evaluation (`boolean_eval.py`)

* **Boolean Parser**: Shunting-Yard token evaluation supporting `AND`, `OR`, `NOT`, and parenthesized groups with strict operator precedence (`NOT` > `AND` > `OR`).
* **Spatial Proximity Operator (`NEAR/N`)**: Matches terms co-located on the same sheet within Euclidean radius $N$ PDF points:
  $$\text{dist}(b_1, b_2) = \sqrt{(x_{c1} - x_{c2})^2 + (y_{c1} - y_{c2})^2} \le N$$

---

## 7. Multi-Document WorkPack Slicing & Provenance Architecture (`exporter.py` & `export.py`)

PDFpack completely decouples the **Workstation Viewer** (ephemeral CAD inspection session) from the **WorkPack Compiler Binder** (persistent cross-document assembly state).

### Decoupled WorkPack Binder Architecture
* **State Persistence**: Compiled sheets are stored in client `localStorage` (`'pdfpack_workpack_sheets'`) as `WorkPackSheetItem[]`.
* **Cross-File Assembly**: An engineer can open Document A, search and add sheets 2 & 5, offload Document A or switch to Document B, and add sheets 1 & 4 without losing previous selections.
* **Rich Sheet Item Metadata**:
  ```typescript
  export interface WorkPackSheetItem {
    id: string;                  // Composite ID: `${docId}_pg${pageNumber}`
    documentId: string;          // Origin vault document UUID
    documentName: string;        // Origin filename for audit and UI badges
    pageNumber: number;          // Sheet number in source document
    totalDocumentPages: number;  // Source document page count
    sha256?: string;             // Vault SHA-256 fingerprint
    addedAt: number;             // Timestamp of compilation
    highlightHits?: SearchHit[]; // Targeted bounding boxes for visual callout stamping
  }
  ```

### Lossless Multi-Document Slicing Engine (`slice_and_validate_multi_document`)
1. **Direct Vault Slicing**:
   - Opens each distinct master PDF directly from vault storage paths (`/data/vault/...`).
   - Copies requested sheet objects into a composite PyMuPDF document using byte-level stream preservation.
   - Vector commands, line weights, embedded fonts, layers, and coordinate scales are strictly preserved without re-compression or DPI downsampling.
2. **Visual Markup Stamping & Multi-Color Vector Callouts**:
   - Stamped visual markups support both automated search hits and user-defined manual CAD callouts.
   - Dynamic Hex Color Translation (`_hex_to_rgb`): Parses hex strings into normalized RGB float tuples (`(r, g, b) \in [0.0, 1.0]`), enabling custom safety red (`#DC2626`), review amber (`#F59E0B`), engineering cobalt blue (`#2563EB`), as-built emerald green (`#10B981`), or user-defined palette colors.
   - Dual-Primitive Rendering:
     - Direct vector primitives via `curr_page.draw_rect(...)` with configurable stroke width (`2.0 pt`) and translucent fill opacity (`0.25` for highlights).
     - Standard interactive PDF rectangle annotations (`curr_page.add_rect_annot(...)`) with syncronized line colors, fill opacity, and `annot.update()`, guaranteeing visibility across both desktop CAD viewers (Adobe Acrobat, Bluebeam Revu) and browser PDF engines.
3. **Multi-Source Industrial Provenance Certificate (`create_multi_document_provenance_manifest_page`)**:
   - Pre-pends **Cover Sheet 1** certifying the complete chain of custody.
   - **Origin Audit Table (4 Columns)**: `[ Idx, Document Type, Source Document Name, Source Page ]`.
     - `Idx`: Sequential numeric identifier (`#1`, `#2`...).
     - `Document Type`: Classified engineering category (e.g. `P&ID`, `Engineering Drawing`, `Electrical Schematic`, `Datasheet`, `Procedure / SOP`, `Specification`, `Safety / LOTO`, `Inspection Report`).
     - `Source Document Name`: Original vault source PDF filename.
     - `Source Page`: Constituent extracted sheets formatted with user-defined slice names (e.g. `P.1: Suction Line, P.2: Control Loop`).
     - *Note*: Cryptographic SHA-256 Digest has been cleanly removed from the audit table to maximize clarity and prioritize engineering classification and slice names.
   - **Chronological Sheet Routing Matrix**: Documents the final assembled sequence (e.g. `Sheet 1: Cover`, `Sheet 2: DocA P.2`, `Sheet 3: DocB P.1`).
   - **OSHA 1910 PSM Field Sign-Off Grid**: Operator name, process safety verification status, sign-off blocks for Lead Electrical, Mechanical, and Safety Officers.

### Customizable Industrial Cover Page System (`CoverPageConfig`)
Exports support end-to-end cover page customization through an extensible configuration schema (`pdfpack_common/models.py` & `frontend/src/types/coverPage.ts`):
* **Custom Header Block (`CoverPageHeaderConfig`)**:
  - Configurable `title` (default: `"Enter Cover Page Title Here"`) and `subtitle` (default: `"Enter Cover Page Subtitle Here"`).
  - Scalable font sizing (`title_font_size`, `subtitle_font_size`).
* **Origin Audit Table Customization & Row Sorting**:
  - `show_audit_table`: Controls rendering of the multi-document source table.
  - `audit_table_sort_by`: Sort audit table rows by `'idx'`, `'doc_type'`, `'document_name'`, or `'slices'`.
  - `audit_table_sort_order`: `'asc'` (ascending) or `'desc'` (descending).
  - `audit_table_row_mode`: `'by_document'` (aggregates pages per document) or `'by_slice'` (individual audit entry per page).
* **Custom Document Summary Rows (`CoverPageCustomRowConfig[]` / `custom_audit_rows`)**:
  - Allows operators to add custom rows directly to the Document Summary Table (e.g., auxiliary vendor manuals, engineering standards, ASME/NFPA code references, or physical inspection attachments).
  - Configurable `doc_type` (engineering classification), `document_name` (source title or standard), and `pages` (reference note or page interval, e.g. `'Ref Only'`, `'[1-4]'`, `'All'`).
  - Granular row visibility toggle (`visible: boolean`) and delete actions directly from the Studio interface.
* **Constituent Slice Naming & Document Classification**:
  - `slice_name`: Custom descriptive label for each constituent slice/page (e.g., `"Feed Pump Line P&ID"`, `"MCC Switchgear Diagram"`). Configurable from the Cover Page Studio (`CoverPageStudioModal.tsx`) under the Audit Table tab or via API item payload.
  - `document_type`: Engineering classification selectable from standard taxonomies or auto-inferred from master filename.
* **Dynamic Provenance Metadata Fields (`CoverPageFieldConfig[]`)**:
  - Configurable list of audit key-value pairs (e.g. Work-Pack Identifier, Generation Timestamp, Master Source Files, Constituent Sheets, Authorized Reviewer).
  - Dynamic `value`: supports explicit user strings or `null` for automatic runtime context computation.
  - Granular visibility toggles (`visible: boolean`) and typography sizing (`font_size`).
* **Customizable Sign-Off Grid (`CoverPageSignoffConfig[]`)**:
  - Configurable blocks (e.g. *Prepared By*, *Technical Reviewer (PE)*, *Safety / LOTO Officer*).
  - Fields for role label, reviewer name (or auto-assigned session identity), signature line inclusion (`include_signature_line: boolean`), and date inclusion (`include_date: boolean`).
* **Section Visibility Toggles**:
  - `show_status_banner`: Renders the green verified badge or amber OSHA safety override warning strip.
  - `show_audit_table`: Controls rendering of the multi-document source table.
  - `show_signoff_grid`: Controls rendering of the sign-off credential blocks.
* **Styling Parameters**:
  - `frame_color`: RGB tuple (e.g. `[0.15, 0.23, 0.36]`).
  - `margin`: Page margin in points (default: `36.0`).
* **Backward Compatibility**:
  - Fully optional; if omitted, the backend defaults to the standardized industrial audit layout.

### Multi-Document Export API (`POST /api/v1/workpack/export`)
* **Payload Structure (`MultiDocumentExportRequest`)**:
  ```json
  {
    "items": [
      {
        "document_id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
        "page_number": 2,
        "slice_name": "Feed Line P&ID",
        "document_type": "P&ID",
        "highlight_hits": []
      },
      {
        "document_id": "7b8e5c32-1111-4b2a-89cf-4e5a6b7c8d9e",
        "page_number": 1,
        "slice_name": "Switchgear Cabinet Layout",
        "document_type": "Electrical Schematic",
        "highlight_hits": []
      }
    ],
    "title": "Unit 4 Boiler Isolation WorkPack",
    "insert_manifest_cover": true,
    "markup_style": "CALLOUT_BOX",
    "override_unindexed_warning": false,
    "override_reason": null,
    "authorized_by": null,
    "cover_page_config": {
      "enabled": true,
      "header": {
        "title": "PLANT RELIABILITY WORK PACK",
        "subtitle": "Certified Lossless Engineering Dossier"
      },
      "show_status_banner": true,
      "show_audit_table": true,
      "show_signoff_grid": true,
      "audit_table_sort_by": "doc_type",
      "audit_table_sort_order": "asc"
    }
  }
  ```
* **Tenant Isolation Verification (SEC-04)**:
  - Iterates over all referenced `document_id` values.
  - Rejects the request with HTTP 404/403 if any referenced document belongs to a different organization, preventing cross-tenant document hijacking.
* **Fail-Closed Coverage Gate (OSHA 1910)**:
  - Validates that every referenced source document is fully indexed. If any source file has unindexed sheets (`unindexed_pages.length > 0`), export is blocked by default.
  - **Safety Officer Override**: Requires `safety_officer` or `admin` role and an 8+ character justification string, permanently embedding a quarantine warning header on all exported sheets.
  - **Quick Mode Exemption**: Documents ingested via `skip_indexing=True` (`Quick Open`) have `indexing_bypassed=True`. Because unindexed state was explicitly intended by the operator for rapid visual markup and sheet splitting, they are automatically exempt from the fail-closed hazard gate, enabling seamless WorkPack compilation without safety officer overrides.

### Work Pack Download & Dynamic Renaming Protocol (`GET /exports/{id}/download` & `PATCH /exports/{id}/filename`)
* **Dynamic Stream Attachment Header**:
  - `GET /api/v1/exports/{export_id}/download` or `GET /api/v1/exports/{export_id}/download/{filename:path}` streams the validated lossless work pack PDF directly from disk with RFC 5987 / 6266 headers:
    `Content-Disposition: attachment; filename="{download_filename}"; filename*=UTF-8''{quoted_filename}`
  - If a custom filename is passed in the path, the backend immediately streams the file under that requested filename with `.pdf` extension enforcement.
* **Durable Renaming Endpoint (`PATCH /api/v1/exports/{export_id}/filename`)**:
  - Updates the active export record in SQLite and repository memory with sanitized filename and updated `download_url`.
  - Rejects empty filenames (`HTTP 400 Bad Request`) and automatically strips path traversal and invalid filesystem characters (`/ \ : * ? " < > |`).
* **7-Day Expiration TTL Guard (Finding F-10)**:
  - Validates `expires_at` timestamp. Returns `HTTP 410 Gone` if the export has exceeded its 7-day retention window, prompting the operator to recompile from master drawing files.

---

## 8. Vault Management Console & Interactive Workstation UX

### Industrial Vault Management Console (`VaultManagerModal.tsx`)
* **Access Modes**:
  - Top Header **Vault Console** action button.
  - Dropdown selector link (`Open Full Vault Console`).
  - Standby status pill (`Awaiting PDF` clicks open Vault Console).
  - Global keyboard hotkey: `V` (toggles modal open/closed) or `Esc` (closes modal).
* **Executive Header & Local Privacy Guarantee**:
  - Highlights complete local execution: *"100% private. Files stay on your machine — never uploaded to the cloud or external servers."*
  - Expansive, high-density layout prioritizing master drawing rosters, search/filtering, multi-select operations, and atomic purging.
  - *Note*: Batch ingestion telemetry was decoupled and relocated to `BatchUploadModal.tsx` and `BatchUploadProgress.tsx` to maintain a dedicated, clean vault management cockpit.
* **Search, Filter & Bulk Operations**:
  - Instant Filter Tabs: `All`, `Audited Only` (zero unindexed pages), `Warnings Only` (has unindexed pages), `In WorkPack`.
  - Real-Time Search Filter: Filters document roster instantly by filename, SHA-256 fingerprint, or UUID.
  - Selection & Bulk Actions: Checkbox multi-select, Select All toggle, bulk "+ Add to WorkPack", and bulk "Delete Selected".
  - Hazard-Gated "Empty Vault": Requires explicitly typing `"PURGE ALL"` to confirm complete vault wipeout.
* **Granular Document Roster**:
  - Visual mini-thumbnails rendered on the fly via `getPageThumbnailUrl(docId, 1)`.
  - Document filename, UUID, sheet count, and audit health badges (`100% Audited` vs `⚠️ X Warn`).
  - Active WorkPack indicator: Shows how many sheets from this file are currently compiled in the binder (`X in Pack`).
  - Actions:
    - **Inspect**: 1-click load into CAD viewport.
    - **Download**: Instant download of the pristine master PDF directly from CAS vault storage.
    - **+ Pack**: 1-click batch inclusion of all document pages into the WorkPack.
    - **Purge**: Permanent deletion with WorkPack dependency warnings.

### Visual Orientation Confirmation & Intake Gatekeeper (`OrientationConfirmationModal.tsx`)
* **Page 1 Instant Preview**:
  - Renders Page 1 at 72 DPI in < 50ms with zero server OCR overhead (`POST /api/v1/documents/quick-preview`).
  - Interactive rotation controls (`Left 90°`, `Right 90°`, `Flip 180°`, `Reset`) with CSS visual feedback.
  - Optional "Engineering Blueprint" dual-scan toggle (`is_engineering_drawing`) for multi-directional text callouts.
* **Dual Ingestion Paths**:
  - **`Quick Open`**: Dispatches upload with `skip_indexing=True`. Executes header verification and rapid page inventory (< 150ms) to detect page dimensions and count. Bypasses OCR/native text extraction, unlocking instantaneous viewing, manual redlining, page selection, and lossless WorkPack compilation. Search bar is disabled in this mode.
  - **`Confirm & Index`**: Dispatches upload with full pipeline execution. Performs native digital extraction and Tiled OCR for 100% audited tag and phrase search with Evidence Matrix verification.

### Dedicated Multi-File Batch Ingestion Modal & Progress HUD (`BatchUploadModal.tsx` & `BatchUploadProgress.tsx`)
* **Intake Triggers**:
  - Main Viewport Standby State: "+ Batch Upload PDFs" button and full-viewport drag-and-drop.
  - Status Capsule: Compact batch progress pill in the CAD viewport re-opens the batch modal.
* **Dedicated Batch Intake Modal (`BatchUploadModal.tsx`)**:
  - **Live Gradient Progress Rail**: Top animated linear progress bar reflecting aggregate upload and extraction progress.
  - **Aggregate Telemetry Metrics**: Monospace percentage badge, real-time throughput speed (`MB/s`), and exact byte counters (`uploadedBytes of totalBytes`).
  - **Pipeline Stage Tracking**: Live status indicator for active files (`pending`, `uploading`, `processing`, `completed`, `error`, `cancelled`).
  - **Mid-Flight Additions & Control**: Add more drawings to the active queue without restarting, user cancellation (`cancelBatchUpload`), per-file retry, and 1-click CAD inspection of finished drawings.
* **Non-Intrusive Floating HUD (`BatchUploadProgress.tsx`)**:
  - Embedded directly into `PdfViewport.tsx` (compact floating capsule during active drawing review, or landing banner when awaiting documents).
  - Displays at-a-glance progress (`Uploading X of Y · Z%`) with success/failure counters and 1-click trigger to expand `BatchUploadModal`.

### Header Document Capsule & Workstation Telemetry (`Header.tsx`)
* **Unified Pipeline & Ingestion Telemetry**:
  - Displays dynamic contextual workstation status pill:
    - `Awaiting PDF`: Standby indicator when no document is open (clicking directly triggers Vault Console).
    - `Uploading: X%`: Live upload progress indicator.
    - `Indexing: X%`: Background vector extraction and OCR worker progress.
    - `Index Now`: Displayed when a document was opened via Quick Open without OCR text indexing; clicking it activates background indexing on demand.
    - `Indexed` / `⚠️ X Unindexed Warnings`: Instant audit coverage status once full indexing completes.
  - When in Quick Mode (`Index Now`), the center search input and search submit button are cleanly disabled to prevent unindexed queries.
* Displays active master PDF identity, sheet count, and instant switcher dropdown when multiple vault files exist.
* "Offload" button frees RAM while preserving vault cache.
* "Purge" button warns operators if active sheets are in the compiled WorkPack before deleting.
* Lock button triggers instant workstation terminal lock via `POST /api/v1/auth/logout`.

### WorkPack Compiler Manifest Pane (`WorkPackManifest.tsx`)
* **Compiled Sheet Roster & Sequencing**:
  - Renders compiled sheets with source document badge pills, mini-thumbnails, page indicators, and document type tags.
  - **1-Click Document Jumping**: Clicking any sheet's source badge switches the active viewer to that document and navigates to that page (`switchDocumentAndPage`).
  - **WorkPack Sequence & Sort Toolbar**:
    - Embedded directly above the sheet list when sheets are compiled.
    - Displays sequence status tip (`Drag handle to sequence` when $>1$ sheets, or `1 Sheet selected`).
    - **`Sort 1-9`**: Naturally sorts compiled sheets by source document name and sheet number in ascending order (`sortSelectedPages('asc')`).
    - **`Reverse 9-1`**: Inverts the compilation sequence order (`reverseSelectedPages()`).
    - **`Clear`**: 1-click reset clearing all compiled sheets across all documents with confirmation dialog.
  - **Per-Sheet Sequence Controls**:
    - Drag handles for fluid manual reordering.
    - Up / Down nudge buttons (`ChevronUp` / `ChevronDown`) to adjust position in the compilation order.
    - Delete button (`Trash2`) with hover styling to remove individual sheets from the compilation binder.
  - **Clean Metadata Display**:
    - Streamlined bottom row displaying the engineering Document Type badge (`sheet.documentType`) and a clickable "Click to view in canvas" link. Redundant hit count badges are filtered out to keep the roster high-density and readable.
* **Cover Page Studio Launcher & Quick Toggle Switch (`WorkPackManifest.tsx`)**:
  - Positioned directly above the primary "Export Work Pack" CTA button in the manifest footer.
  - **Dual-Action Layout**:
    - **Customize Cover Page Button (`open-cover-page-studio-btn`)**: Launches the full two-pane Cover Page Studio Modal (`CoverPageStudioModal.tsx`) for visual styling, provenance metadata, sign-off credentials, and audit table configuration.
    - **Quick Toggle Switch (`toggle-cover-page-btn`)**: Dedicated inline switch (`role="switch"`) with animated sliding circle directly adjacent to the customize button. Enables operators to toggle cover page generation `ON` (green `#059669`) or `OFF` (neutral gray `#D1D5DB`) in 1 click without needing to open the studio modal.
* **Integrated Cover Page Editor Accordion (`CoverPageEditor.tsx`)**:
  - Provides quick inline summary and studio launch shortcut in the WorkPack Compiler pane.
  - Real-time synchronization with `useWorkstationStore` (`coverPageConfig`), seamlessly transmitted with export payloads.
* **Consolidated Export Markup Controls**:
  - Global hit markup modes (`CAD Box` / `Highlight` / `Clean`) are governed from the top viewport control bar and Evidence Matrix.
  - Granular, sheet-specific manual markup boxes and vector highlights are authored via the docked **Right Vertical Toolbar** in `PdfViewport.tsx`, persisting across compiles and rendering with exact UI-selected color palettes.

### Search Evidence & Audit Matrix Cockpit (`EvidenceMatrix.tsx`)
* **Redesigned Compact Header & Search Metadata**:
  - **Primary Metadata Pill**: Displays total matches count (`{hits.length} matches`), the active query pill with query type badge (e.g. `TAG`, `WORD`), previous/next match navigation arrows (`ChevronUp` / `ChevronDown`, hotkeys `K` / `J`), and a 1-click `Clear` button (`<X />`).
  - **Search Speed Row**: Displays dedicated performance telemetry (`Search Speed: {Math.round(execution_time_ms)}ms`), verifying sub-5ms retrieval across indexed sheets.
* **Sleek Segmented Filter Tabs**:
  - High-density pill controls: `All ({total})`, `Exact ({exactCount})` (Tier 1 & Tier 2 matches), and `Lookalike ({lookalikeCount})` (Tier 4 OCR confusion & Tier 5 fuzzy matches).
* **Export Markup Batch Actions Bar**:
  - Displays active markup mode (`CAD Box` vs `Highlight`) and export inclusion ratio (`({included}/{total})`).
  - Quick batch action buttons: `All` (includes all visible matches for PDF export markup stamping) and `None` (excludes all visible matches from export callout stamping).
* **Hit Cards & Authentic Snippet Context**:
  - Displays confidence score percentage (100%, 95%, 90%, 75%, 50%), match tier badge (`EXACT NATIVE`, `EXACT OCR`, `VARIANT`, `LOOKALIKE CANDIDATE`, `FUZZY STEM`), page number, and bounding box coordinates.
  - **Authentic Snippet Deduplication**: Extracted text snippets filter out synthetic adjacent repeated tokens produced during CAD glyph stitching or multi-line cell concatenation, ensuring readable drawing context.
  - **Vault Mode Origin & Cross-Document Navigation**:
    - Each card displays origin file badge: `<FileText /> {filename} · Sheet {hit.page_number}`.
    - In Vault search mode, includes `Switch & Jump to Sheet X` button (`switchDocumentAndPage`), which loads that master document into workstation RAM, navigates to the target sheet, and smoothly centers the target bounding box with a pulsing highlight in `PdfViewport.tsx`.
* **Smart Zero-Result Diagnostics Panel**:
  - Renders contextual diagnostic cards based on `zero_result_reason`:
    - `NO_MATCH` (Full Coverage): Displays green verified shield seal and exact page/region count evaluated.
    - `NO_INDEXED_CONTENT`: Amber caution badge informing operator that the document or vault has no indexed content.
    - `PARTIAL_COVERAGE`: Highlights that unindexed sheets exist, warning operators of potential blind spots.
    - `TIMEOUT`: Alert indicating search exceeded the 1.5s execution budget.
    - In Vault mode: Distinguishes between `EMPTY VAULT`, `PARTIAL VAULT COVERAGE`, and `ALL VAULT AUDITED`.

### Left Sheet Navigation Rail with Center Auto-Scroll (`ThumbnailRail.tsx`)
* **Mini-Thumbnail Sheet Overview**:
  - Vertical sidebar rendering high-DPI page thumbnails on demand via `getPageThumbnailUrl(documentId, pageNumber)`.
  - Displays sheet numbers, aspect ratios, and hit count badges with tier-specific color coding.
  - Checkbox selection on each card to add or remove sheets from the active compiled WorkPack binder.
* **Centered Auto-Scroll Mechanism**:
  - When `activePageNumber` changes (triggered by Evidence Matrix hit selection, keyboard navigation `J`/`K`, or thumbnail clicks), an active `useEffect` calculates the relative offset of the active card:
    $$\text{targetScrollTop} = \text{relativeTop} - \frac{\text{containerHeight}}{2} + \frac{\text{cardHeight}}{2}$$
  - Executes smooth native scrolling scoped strictly to the rail container (`container.scrollTo({ top: targetScrollTop, behavior: 'smooth' })`), keeping the active sheet centered vertically without jarring the main drawing canvas.

### Live Pipeline Telemetry & Audit Coverage Inspector (`IndexingStatusModal.tsx`)
* **Intake & Coverage Telemetry**:
  - Launched by clicking the document telemetry status pill in `Header.tsx` (`Indexed`, `Indexing: X%`, or `⚠️ X Unindexed Warnings`).
  - Displays granular sheet-by-sheet inspection breakdown: vector digital text extraction status, high-res Tesseract OCR status, and any unindexed warnings or corrupted font fallbacks.
* **Streamlined Memory Offload & Pipeline Cancellation**:
  - Features an explicit **"Offload & Delete"** action button (`LogOut` icon, title: *"Delete memory and cancels indexing immediately"*).
  - Cleanly halts active background worker pipelines, evicts workstation RAM, and allows safe document replacement.

### Dedicated Cover Page Studio Modal (`CoverPageStudioModal.tsx`)
* **Expansive Two-Pane Architecture**:
  - **Configuration Controls Panel**: Sized at `clamp(660px, 46%, 720px)` (`minWidth: 640px`) to prevent cramped form controls and horizontal scrollbar clipping.
  - **Interactive Live Preview Canvas**: Dark drafting board (`#0F172A`) rendering an exact vector preview of the A4 Cover Sheet (595 × 842 pt) with zoom controls (Fit, 75%, 100%, 125%).
* **Five Dedicated Configuration Tabs**:
  1. **Audit Table (`audit`)**:
     - Toggle audit table visibility (`show_audit_table`).
     - **Add Custom Rows**: Operators can click `+ Add Row` to add external reference documents, engineering codes, or supplementary specs directly into the Document Summary Table.
     - Inline editing of document types with auto-suggestions (`COMMON_DOCUMENT_TYPES`), source names, and page references (`pages`).
     - Row-level visibility toggles (`Eye` / `EyeOff`) and deletion (`Trash2`).
     - Row grouping mode: `by_document` (aggregates pages per document) vs `by_slice` (individual audit entry per page).
     - Audit table sorting criteria: Sort by `idx`, `doc_type`, `document_name`, or `slices` in ascending (`asc`) or descending (`desc`) order.
     - Per-document engineering classification (`document_type`) and constituent slice naming (`slice_name`).
  2. **Header & Frame (`header`)**:
     - Document title (default: `"Enter Cover Page Title Here"`) and subtitle (default: `"Enter Cover Page Subtitle Here"`).
     - Independent typography font size controls (`title_font_size: 13.0 pt`, `subtitle_font_size: 9.0 pt`).
     - Outer frame color palette: Deep Navy (`[0.15, 0.23, 0.36]`), Slate Gray (`[0.3, 0.35, 0.45]`), Forest Green (`[0.08, 0.35, 0.18]`), Safety Crimson (`[0.65, 0.15, 0.15]`), Charcoal (`[0.12, 0.14, 0.18]`), or None.
     - Frame margin presets: `24 pt` (Compact), `36 pt` (Standard), `48 pt` (Spacious).
  3. **Document Fields (`fields`)**:
     - Dynamic provenance key-value pairs (Work-Pack Identifier, Generation Timestamp, Master Source Files, Constituent Sheets, Authorized Reviewer).
     - Drag-and-drop field reordering, inline label edits, custom values vs runtime auto-computed values, font size adjustments, and visibility toggles.
  4. **Sign-off Grid (`signoff`)**:
     - Multi-tier engineering authorization boxes (1 to 4 blocks).
     - Customizable role labels, reviewer names, signature line inclusion, and date line inclusion.
  5. **Safety Banner (`status`)**:
     - Toggleable verified extraction seal (`VERIFIED: X sheets compiled from source documents`) or amber safety caution override strip.
* **Top Studio Toolbar & Quick Actions**:
  - **Templates Menu**: Live count badge, search filter, quick apply, direct launcher for `CoverPageTemplateManagerModal`, and "Save Current as Template..." action.
  - **Studio Footer**: Live WorkPack sheet counter, Reset to Default action, and direct one-click "Export Work Pack Now" CTA button.

### Comprehensive Cover Page Template Management System (`CoverPageTemplateManagerModal.tsx` & `coverPageTemplateStorage.ts`)
* **Built-in Factory Presets (`BUILTIN_PRESET_TEMPLATES`)**:
  - `Industrial Standard`: Standard air-gapped industrial export certificate with full audit trail and 3-tier PE sign-off.
  - `Strict QA & Safety`: Enhanced for hazardous environments, featuring rigorous LOTO sign-offs and explicit inspection rows.
  - `Executive Engineering Dossier`: Clean high-level presentation for executive stakeholders highlighting master sources and PE authorization.
  - `Minimalist Air-Gap Slip`: Compact, ink-efficient cover slip focusing strictly on source traceability without signature boxes.
* **Template Lifecycle & CRUD Operations**:
  - **Interactive Live Preview**: Real-time side-by-side visual preview of any template before applying.
  - **Apply Template**: Instant 1-click application of template settings to the active Cover Page Studio configuration.
  - **Quick Save as Template**: Save current Studio customization as a new custom template with name, description, and category badge.
  - **Duplicate / Clone**: 1-click duplication of any preset or custom template into an editable custom version.
  - **Edit Metadata**: In-place editing of custom template names, descriptions, and category badges.
  - **Update / Overwrite**: Overwrite existing custom templates with current Studio settings.
  - **Delete Custom Templates**: Safe deletion of custom templates with protected status for built-in factory presets.
* **Persistent Storage & Cross-Component Synchronization**:
  - Stored in client `localStorage` under key `'pdfpack_custom_cover_templates_v2'`.
  - Event-driven synchronization via `pdfpack_cover_page_templates_changed` custom event, keeping all listening modals and menus synchronized.

### Export Result Modal (`ExportResultModal.tsx`)
* Displays lossless work-pack compilation completion state:
  - Output document filename with clean sanitization (`{docStem}_{output_pages}p.pdf`).
  - Output page count, embedded vector annotation count (CAD boxes / highlights), and cryptographic SHA-256 fingerprint.
  - Primary "Download Work Pack (.PDF)" CTA button streaming the assembled file directly.
  - 1-click copy for job references, download URLs, and cryptographic SHA-256 fingerprints.
* **Interactive In-Place File Renaming Before Export/Download**:
  - **Inline Editing in Target File Card**: Operators can click the filename or the `Rename` button (`<Pencil />`) to modify the file name before downloading.
  - **Extension Safety**: Separates the base stem from a fixed `.pdf` extension badge, guaranteeing the final download is always a valid `.pdf` without double extensions (e.g., typing `submittal.pdf` normalizes cleanly).
  - **Instant Controls & Hotkeys**:
    - **Save** (`Enter` or clicking `Save`): Commits the new name, updates local state, updates the Zustand store (`updateExportFilename`), and calls `PATCH /api/v1/exports/{export_id}/filename` for durable backend record synchronization.
    - **Cancel** (`Esc` or clicking `Cancel`): Discards in-progress edits and restores previous name.
    - **Reset to Default** (`<RotateCcw />`): Reverts to original system-generated default filename (`{docStem}_{output_pages}p.pdf`).
  - **Live Validation & Sanitization**: Prohibits empty names and automatically sanitizes OS/filesystem-illegal characters (`/ \ : * ? " < > |`).
  - **Dynamic Link Synchronization**: Seamlessly updates the direct fallback link (`<a href="..." download="...">`) and the programmatic blob download runner with the custom filename.

---

## 9. Observability & Error Handling Patterns

* **Structured JSON Logging**: Backend uses `pdfpack_common.logger` (via `structlog`). Replaces ad-hoc text prints with structured JSON (`timestamp`, `level`, `logger`, `event`, `duration_ms`, `request_id`, `client_ip`).
* **Request Tracing**: `structured_logging_middleware` assigns an `X-Request-ID` UUID to every HTTP transaction and binds it to contextvars.
* **RFC 7807 Error Responses**: Global exception handlers format all 4xx/5xx responses into RFC 7807 Problem Details (`type`, `title`, `detail`, `instance`).
* **Frontend Error Isolation**: `frontend/src/app/error.tsx` provides a client Error Boundary catching render exceptions with diagnostic digests and recovery buttons ("Try Again", "Reload Page").

---

## 10. Multi-Process Storage & Distributed Sync (`repository.py` & `main.py`)

* **Shared Durable Repository (`pdfpack_common.repository`)**:
  - Unifies relational persistence across the API Gateway and the worker fleet without cross-service locking conflicts.
  - Configures SQLite in Write-Ahead Logging mode with extended busy timeouts:
    `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 30000; PRAGMA synchronous = NORMAL;`
  - Eliminates `database is locked` exceptions under heavy parallel extraction.
* **On-Demand Memory Re-hydration**:
  - `get_document()` inspects SQLite whenever document status is non-terminal (`CREATED`, `VALIDATING`, `INVENTORYING`, `EXTRACTING`).
  - `get_regions()` re-hydrates indexed spatial boxes on demand, avoiding multi-hundred-megabyte permanent RAM consumption.
* **Redis Pub/Sub Event Relay**:
  - Worker publishes milestone and page progress events to channel `pdfpack:events:{document_id}`.
  - API Gateway maintains a long-lived async listener (`_redis_event_relay`) inside its lifespan context, bridging Redis messages directly into the browser SSE event stream (`event_bus.publish`) with sub-millisecond latency.
* **Multi-Tenant Schema Isolation & IDOR Protection**:
  - The SQLite storage repository embeds `organization_id`, `uploaded_by`, and `workstation_id` across `documents`, `pages`, `text_regions`, and `hit_verifications` tables with automatic schema migrations.
  - Document retrieval, spatial text searches, work-pack slicing, and chunked upload pipelines strictly enforce organizational boundaries (`WHERE id = ? AND organization_id = ?`), preventing horizontal privilege escalation or cross-tenant IDOR access.
* **Concurrent Multi-User Workstation Session Isolation (SEC-04)**:
  - While operating under the streamlined single-passcode unlock model, PDFpack assigns each client machine/browser an isolated `workstation_id` (persisted in browser storage and synchronized across `pdfpack_workstation_session` cookies and `X-Workstation-Session` headers).
  - Master PDF rosters (`GET /api/v1/documents`), vault telemetry (`GET /api/v1/vault/stats`), document switching, and search queries are strictly isolated to the active workstation session. Strict fail-closed isolation rejects unassigned or mismatched documents (`doc_ws != identity.workstation_id`), ensuring concurrent operators never leak or view each other's drawings.
  - Destructive lifecycle actions (`POST /api/v1/vault/bulk-delete` and `POST /api/v1/vault/empty`) operate exclusively within the initiating operator's workstation session, preventing cross-user data loss.
  - Client state synchronizer (`loadDocumentById`) automatically purges cached document references from `localStorage` and cleanses the URL (`?documentId=`) upon receiving a 404 offload status, preventing dead link hydration loops.
* **CAS Storage Ref-Counting Protection**:
  - Content-Addressable Storage (CAS) continues to deduplicate identical master PDFs by SHA-256 digest on disk. When an operator deletes or purges a drawing, `repo.offload_document(purge_vault=True)` checks `SELECT COUNT(*) FROM documents WHERE storage_path = ? AND id != ?`. The underlying physical file is preserved if another concurrent operator still references it.
* **Corpus Protection Guard**:
  - `repo.offload_document` explicitly checks `if "tests/corpus" not in str(p):` before unlinking files, preventing automated test runs or vault emptying from ever deleting repository test fixtures.

---

## 11. Perimeter Security, Authentication & Session Gatekeeper (`auth.py` & `middleware.ts`)

* **Single-Passcode Access Model**:
  - Secured via `APP_ACCESS_PASSWORD` defined in `.env` (passed into frontend and API containers).
  - Can be toggled with `REQUIRE_AUTH=true|false`.
  - Configurable operator role via `DEFAULT_USER_ROLE=admin` (defaults to `admin`). Unlocking the single-passcode workstation assigns the operator `admin` authority, allowing full operational capabilities (such as justified safety overrides) without requiring a multi-user UI or blocking single-seat field workflows.
* **Next.js Edge Middleware Perimeter Gate (`middleware.ts`)**:
  - Intercepts all client page navigations and API routes before rendering.
  - Validates cryptographic `pdfpack_session` cookie using standard Web Crypto (`crypto.subtle`) HMAC-SHA256 signature and `exp` verification.
  - Unauthenticated page requests are redirected to `/login?from={encodeURIComponent(destination)}`.
  - Unauthenticated API calls under Next.js return `401 Unauthorized`.
  - Internal container healthchecks are strictly path-whitelisted (`/api/health` and `/healthz`); User-Agent sniffing and bypasses have been completely eradicated.
* **FastAPI Backend Authentication & Route Protection**:
  - Public unauthenticated endpoints: `/api/v1/health`, `/api/v1/auth/login`, `/api/v1/auth/logout`, `/api/v1/auth/status`.
  - Protected endpoints: `/api/v1/documents/*`, `/api/v1/vault/*`, `/api/v1/search/*`, `/api/v1/workpack/*`, `/api/v1/exports/*` declare `dependencies=[Depends(get_current_identity)]`.
  - Extracts and verifies session credentials from either:
    1. HTTP Cookie `pdfpack_session`
    2. Header `Authorization: Bearer <token>`
    3. Header `X-API-Key`
  - Rejects unauthenticated requests with `HTTP 401 Unauthorized: {"detail": "Authentication required. Please unlock the workstation."}`.
* **Zero Static Backdoors & High-Entropy Service API Keys (`config.py` & `auth.py`)**:
  - `SERVICE_API_KEY` must be explicitly configured and at least 32 characters in length.
  - All fallback backdoor keys (`dev-service-key-change-in-production`) have been removed from the codebase; if unconfigured, API-key authentication is completely disabled.
* **Ingress Confinement & Restrictive CORS (`docker-compose.yml` & `main.py`)**:
  - Direct host port mapping for the API container (`8000:8000`) is eliminated (`expose: - "8000"`). All public traffic must enter through the Caddy / Nginx reverse proxy on standard HTTPS/HTTP endpoints.
  - CORS origins are restricted to configured values (`ALLOWED_CORS_ORIGINS`), explicitly disallowing open wildcard origins in production environments, with restricted HTTP method allowances (`GET, POST, PUT, DELETE, OPTIONS, HEAD`).
* **Production Startup Cryptographic Verification & Secure Cookies (`main.py` & `routes/auth.py`)**:
  - During lifespan startup in production (`ENVIRONMENT=production`), the application halts immediately with a fatal configuration error if `JWT_SECRET` is unset, default, or weak (< 32 chars), or if `APP_ACCESS_PASSWORD` uses trivial development passkeys.
  - The `pdfpack_session` cookie dynamically enforces `Secure=True` when running behind TLS / HTTPS connections with `SameSite=Lax` and `HttpOnly=True`.
* **Server-Verified Reviewer Identity (`routes/search.py`)**:
  - Tag lookalike and fuzzy hit verifications (`POST /api/v1/search/verify-hit`) bind reviewer identity directly to the authenticated session context (`f"{identity.user_id} ({identity.role})"`), discarding untrusted client-supplied identity strings to guarantee untampered audit logs.
* **Brute-Force Rate Limiting & Timing Attack Protection (`routes/auth.py`)**:
  - Password comparison uses `hmac.compare_digest` for constant-time evaluation, preventing side-channel timing attacks.
  - Redis key `pdfpack:ratelimit:login:{client_ip}` tracks consecutive failed attempts.
  - Locks out the client IP for 5 minutes (HTTP 429 Too Many Requests) after 5 consecutive failed attempts.
* **Workstation Terminal Lockdown**:
  - `POST /api/v1/auth/logout` clears the session cookie (`Max-Age=0`).
  - Top header includes an explicit **Lock** button enabling engineers to lock the workstation terminal instantly when stepping away.

---

## 12. Clutter-Free Interactive Viewport & Two-Pass Rendering (`PdfViewport.tsx`)

To guarantee that complex engineering drawings and fine schematics remain 100% legible even when dozens of search hits are present:

### Consolidated Top Viewport Control Bar
Reorganized into distinct ergonomic clusters to eliminate toolbar clutter:
* **Tool Mode Cluster**: Instant toggles between Pan Hand mode (`H`) for dragging large drawing sheets and Selection / Pointer mode (`V`) for interacting with search highlights and manual markups.
* **Consolidated Zoom Stepper**:
  - Zoom Out (`<Minus />`) stepping down smoothly.
  - Interactive Zoom Percentage display (e.g. `100%`, `125%`).
  - Zoom In (`<Plus />`) stepping up to high-DPI inspection levels.
  - Reset / Fit-to-Screen (`<Maximize2 />`) to immediately recalculate optimal scale.
* **Viewport Preview Resolution Selector**:
  - Compact dropdown button in the top toolbar with interactive DPI presets:
    - `72 DPI` (Draft / Fast): $1.0\times$ native PDF point scale; minimal memory consumption and instant rendering.
    - `100 DPI` (Compact): $1.39\times$ scale for lightweight inspection.
    - `150 DPI` (Default / Balanced): $2.08\times$ scale; optimal default balance between crisp typography and responsiveness.
    - `200 DPI` (High Quality): $2.78\times$ scale for high-density Retina displays.
    - `300 DPI` (Ultra CAD): $4.17\times$ scale for maximum line fidelity on large-format engineering drawings and schematics (safe bounded by backend PyMuPDF generator, $\le 300\text{ DPI}$).
  - Fully reactive with `useWorkstationStore` and persisted in `localStorage` (`pdfpack_preview_dpi`).
  - Telemetry seamlessly reflected in `FooterStatusBar.tsx`.
* **Automated Hit Export Markup Style Selector**:
  - Segmented controls cycling export markup styles:
    - `CAD Box`: Heavy red callout border (`#DC2626`) for field contractor inspection.
    - `Highlight`: Semi-transparent amber marker (`#F59E0B`).
    - `Clean`: Zero markup, exporting raw original sheets with audit trail manifest.

### Two-Pass SVG Separation & Highlight Legibility
* **Pass 1 (Bounding Boxes & Shaded Fills)**: Renders all match boundaries using clean, thin outlines (`strokeWidth: 1.5 - 2px`) and subtle background highlights (`fillOpacity: 0.15 - 0.32`). Employs CSS `mix-blend-mode: multiply` so that underlying black vector lines and scanned text are never obscured or washed out.
* **Pass 2 (Floating Metadata Badges)**: Renders opaque coordinate marker badges (`hit (100%) · [BOX]`) strictly for the **active hit** (`activeHitIndex === globalIdx`) or on **hover** (`hoveredGlobalHitIdx === globalIdx`). Prevents dozens of black badges from stacking and obscuring preceding text lines.
* **Strict Single-Target Active State**:
  - Highlights use direct global index matching (`activeHitIndex === globalIdx`) instead of string comparison, preventing every hit with the same text name from simultaneously pulsing or showing thick focus borders.
* **Double-Click Export Exclusion**:
  - Double-clicking any highlight on the canvas or clicking the exclusion toggle in the Evidence Matrix cycles inclusion status (`INCLUDED` vs `EXCLUDED`). Excluded hits render with subtle dashed borders (`strokeDasharray="3,3"`), reduced opacity, and are excluded from work-pack export callout stamping.

### Docked Right Vertical Toolbar Architecture (`PdfViewport.tsx`)
To eliminate horizontal scrollbar clutter and provide engineers with immediate, 1-click access to redlining and navigation tools without obstructing the drawing canvas:
* **Spatial Docking & Aspect Symmetry**:
  - Sits flush on the right edge of the high-DPI canvas viewport inside a flexible layout row.
  - Fixed width of `42px`, matching the exact `42px` height of the top toolbar to preserve clean visual symmetry and drafting workstation balance.
  - Zero Horizontal Scrolling: The center drawing canvas expands across 100% of the remaining horizontal space, preventing clipping on laptops and standard displays.
* **Icon-Only Universal Engineering Interface**:
  - Engineered without redundant text labels for maximum density and distraction-free operation, utilizing universally recognized industrial Lucide icons with rich browser tooltips and keyboard shortcuts:
    - **Navigation & Tool Modes**:
      - `MousePointer` (`V`): Pointer / Selection tool for selecting, repositioning, and resizing manual markups.
      - `Hand` (`H`): Pan hand tool for dragging oversized drawing canvases at high zoom.
      - `Square` (`B`): Manual CAD Box markup tool. Toggles crosshair drawing mode across the SVG overlay.
    - **Color Palette Presets (18px Swatches)**:
      - Safety Red (`#DC2626`): Industrial CAD callout & safety flags.
      - Attention Amber (`#F59E0B`): Field review & engineering holds.
      - Cobalt Blue (`#2563EB`): Structural notes & piping modifications.
      - Emerald Green (`#10B981`): Verified, inspected & as-built confirmation.
      - Features active ring scaling (`transform: scale(1.15)`) and contrasting border outlines.
    - **Markup Style Switcher**:
      - Border Box (`Square`): 2px vector bounding stroke with subtle background wash.
      - Translucent Highlight (`Highlighter`): Vector highlighter with enhanced translucent fill opacity (`0.35`).
    - **Layer Counter & Visibility Management**:
      - `Layers`: Compact indicator with a dynamic red numeric badge displaying the count of manual redlines on the active sheet.
      - `Eye` / `EyeOff`: Instant toggle to hide or reveal manual markups without losing coordinate data or affecting compiled exports.
    - **Context-Sensitive Deletion**:
      - `Trash2`: Highlights in red when an annotation is selected to delete the active markup (`Delete` / `Backspace`), or displays subtle sheet-clear mode when multiple annotations exist.

### Interactive Manual CAD Redlining Engine
* **Click-and-Drag Coordinate Synthesis**:
  - Dragging across the SVG overlay in `box` mode dynamically tracks viewport coordinates and calculates normalized PDF 72 DPI bounding boxes via `CoordinateTransform`.
* **8-Point Precision Resize & Move Handles**:
  - Selected annotations expose 8 perimeter resize handles (`nw`, `n`, `ne`, `e`, `se`, `s`, `sw`, `w`) and central `move` drag cursor, permitting exact boundary adjustment down to individual millimeter/point tolerances.
* **Lossless Export Serialization**:
  - Manual markups are stored in `useWorkstationStore` (`manualAnnotations`) and mapped into the WorkPack compilation payload as custom `SearchHit` instances carrying explicit `color` and `style` parameters, ensuring identical visual presentation in exported multi-document deliverables.

---

## 13. Server Topology, Concurrency Tuning & Host Sizing (`docker-compose.yml`)

### Multi-Worker API Gateway Concurrency (`WEB_CONCURRENCY` & `UVICORN_WORKERS`)
* **Uvicorn Multi-Process Fleet**:
  - The API Gateway executes under Uvicorn with multi-worker process management:
    ```bash
    python -m uvicorn pdfpack_api.main:app --host 0.0.0.0 --port 8000 --workers ${UVICORN_WORKERS:-${WEB_CONCURRENCY:-4}}
    ```
  - Configurable via `WEB_CONCURRENCY=4` and `UVICORN_WORKERS=4` in `.env` and `docker-compose.yml`.
  - Eliminates single-event-loop bottlenecks across concurrent multi-user workstation sessions, allowing simultaneous chunk uploads, REST queries, and real-time SSE telemetry streams without head-of-line blocking.

### Multi-Service Infrastructure Stack
* **Reverse Proxy (`reverse-proxy`)**: Nginx Alpine with TLS termination, hardened security options (`no-new-privileges: true`, all capabilities dropped except `NET_BIND_SERVICE`, `CHOWN`, `SETUID`, `SETGID`, `DAC_OVERRIDE`), and read-only root filesystem.
* **Frontend (`frontend`)**: Next.js 16 container running in production mode, serving React 19 UI on port 3000.
* **API Gateway (`api`)**: FastAPI application on internal edge network (`pdfpack_edge_net`) and data network (`pdfpack_data_net`).
* **Air-Gapped Worker Fleet (`worker`)**: Worker processes isolated on `pdfpack_worker_net` (strictly internal, zero external routing, no default gateway).
* **Relational Storage Engine**:
  - **PostgreSQL 16 Alpine (`postgres`)**: Integrated in `docker-compose.yml` with `pg_trgm` extension and GIN indexes for production enterprise deployments.
  - **Shared SQLite WAL (`pdfpack_common.repository`)**: High-speed Write-Ahead Logging database (`pdfpack_store.db`) residing on `/data/vault` for zero-setup air-gapped and single-node installations, supporting concurrent multi-process access with 30s busy timeouts.
* **Redis 7 Alpine (`redis`)**: Password-authenticated broker for worker task events, SSE pub/sub relays, pipeline cancellation flags, and login brute-force rate limits.
* **MinIO Object Storage (`minio`)**: Chainguard MinIO private S3-compatible vault storage on `pdfpack_data_net`.
* **Persistent Edge Ingress via Cloudflare Tunnel (`cloudflared`)**:
  - Containerized `cloudflare/cloudflared` service attached directly to the `reverse-proxy` network namespace (`network_mode: "service:reverse-proxy"`).
  - Managed securely via `CLOUDFLARE_TUNNEL_TOKEN`, establishing outbound TLS tunnels without opening inbound host ports or configuring dynamic DNS.

### Worker Fleet Concurrency & Thread Isolation Matrix
| Parameter | Value | Scope | Architectural Purpose |
| :--- | :--- | :--- | :--- |
| `OMP_THREAD_LIMIT` | `1` | Worker Fleet | Restricts OpenMP thread allocations per Tesseract process to 1, preventing CPU cache contention. |
| `OMP_NUM_THREADS` | `1` | Worker Fleet | Secondary OpenMP environment safeguard enforcing single-threaded Tesseract neural network evaluation. |
| `WORKER_OCR_CONCURRENCY` | `3` | Worker Fleet | Limits parallel page OCR extractions via `asyncio.Semaphore(concurrency)` in `processor.py`. |
| `WORKER_NATIVE_CONCURRENCY` | `4` | Worker Fleet | Parallelism budget for vector PDF text and spatial bounding box extraction (< 15ms per page). |
| `WORKER_EXPORT_CONCURRENCY` | `2` | Worker Fleet | Parallelism limit for lossless multi-document QPDF compilation and WorkPack SHA-256 verification. |

### Apple Silicon & Multi-Core Server Topology
When running PDFpack on unified memory workstations (such as an Apple Silicon M1 / M2 / M3 Mac with 4 Performance + 4 Efficiency cores):
* **CPU Core Budgeting**:
  - **3 Performance Cores**: Reserved for 3 concurrent single-threaded Tesseract OCR tasks running at maximum clock frequency (3.2 GHz).
  - **1 Performance Core**: Allocated to the FastAPI Gateway worker fleet and relational database queries.
  - **4 Efficiency Cores**: Absorb low-intensity I/O background workloads (Redis pub/sub, Nginx reverse proxy routing, and SSE event dispatch).
* **RAM Allocation Guidelines**:
  - **Docker Engine Memory**: 5.0 GiB – 8.0 GiB minimum recommended allocation.
  - Peak consumption under 3 concurrent 300 DPI A0 raster drawing operations is bounded to $\approx 1.1\text{ GiB} - 1.8\text{ GiB}$, guaranteeing complete protection against Linux OOM killer invocation.

---

## 14. Comprehensive Codebase Directory Map & Fast AI Orientation Guide

This section is an architectural sitemap designed to allow any incoming AI agent or engineer to immediately locate and modify any subsystem in the repository.

### High-Level Repository Structure

```
PDFpack/
├── Docs/                              # Comprehensive technical specifications & guides
│   ├── pdfpack_guide.md               # Primary architectural & operational reference (this document)
│   ├── ...
├── services/
│   ├── common/                        # Shared Python library (pdfpack_common)
│   │   └── src/pdfpack_common/
│   │       ├── models.py              # Pydantic data schemas (DocStatus, SearchHit, CoverPageConfig, etc.)
│   │       ├── repository.py          # Durable SQLite WAL repository & multi-tenant isolation
│   │       ├── coordinates.py         # 72 DPI affine transforms, IoU / IoMin deduplication
│   │       ├── matching.py            # Universal multi-strategy search engine & 5-tier classification
│   │       ├── normalizer.py          # ISA-5.1 tag grammar, regex builder, ReDoS sanitizer
│   │       ├── phrase_matcher.py      # Spatial multi-word & rotated phrase assembly
│   │       ├── boolean_eval.py        # Shunting-yard boolean parser & NEAR/N spatial proximity
│   │       ├── exporter.py            # Lossless QPDF/PyMuPDF slicer & provenance generator
│   │       ├── logger.py              # Structlog JSON logger & X-Request-ID contextual binding
│   │       └── tasks.py               # Shared task definitions
│   ├── api/                           # FastAPI Gateway service (pdfpack_api)
│   │   └── src/pdfpack_api/
│   │       ├── main.py                # FastAPI app factory, lifespan, CORS, middleware, error handlers
│   │       ├── config.py              # Pydantic settings (.env parser, JWT secrets, passwords)
│   │       ├── auth.py                # Single-passcode auth, JWT verification, session extractor
│   │       ├── storage.py             # Content-Addressable Storage (CAS) vault manager
│   │       ├── events.py              # Redis pub/sub listener & SSE event bus broadcaster
│   │       ├── routes/
│   │       │   ├── auth.py            # /login, /logout, /status endpoints & rate limiting
│   │       │   ├── documents.py       # Upload, quick-preview, thumbnail, progress, offload, cancel
│   │       │   ├── search.py          # /search, /verify-hit, /vault-search
│   │       │   ├── export.py          # /export, /exports/{id}/download, /exports/{id}/filename
│   │       │   ├── vault.py           # /stats, /search, /bulk-delete, /empty
│   │       │   └── health.py          # /health liveness and readiness probe
│   │       └── services/
│   │           ├── document_service.py # Ingestion orchestration, progressive unlock, offloading
│   │           └── search_service.py   # Search execution, zero-result diagnostics, multi-doc fusion
│   └── worker/                        # Air-gapped background processing worker (pdfpack_worker)
│       └── src/pdfpack_worker/
│           ├── processor.py           # Concurrency-governed extraction loop & SSE milestone dispatch
│           └── tasks/
│               ├── inventory.py       # Sub-second page geometry and rotation inspection
│               ├── native.py          # Vector text stream extraction & CAD glyph stitching
│               └── ocr.py             # High-speed tiled Tesseract 5 OCR with multi-angle sweep
├── frontend/                          # Next.js 16 Reviewer Workstation (React 19, TypeScript, Zustand)
│   └── src/
│       ├── app/
│       │   ├── page.tsx               # Main workstation page layout
│       │   ├── layout.tsx             # Root layout & font configurations
│       │   ├── login/page.tsx         # Single-passcode workstation unlock interface
│       │   ├── api/health/route.ts    # Container health probe
│       │   ├── error.tsx              # React Error Boundary
│       │   └── globals.css            # Dark/light theme design tokens & CSS variables
│       ├── components/
│       │   ├── PdfViewport.tsx        # High-DPI canvas, 2-pass SVG overlays, right toolbar, redlines
│       │   ├── Header.tsx             # Telemetry capsule, search bar, active PDF switcher, lock button
│       │   ├── EvidenceMatrix.tsx     # Hit cards, speed telemetry, filter tabs, zero-result diagnostics
│       │   ├── ThumbnailRail.tsx      # Sheet mini-thumbnails, hit badges, centered auto-scroll
│       │   ├── WorkPackManifest.tsx   # Compiler pane, sheet sorting (1-9), quick cover toggle, export CTA
│       │   ├── CoverPageStudioModal.tsx # Expansive 2-pane cover sheet customizer & live A4 preview
│       │   ├── CoverPageEditor.tsx    # Accordion cover sheet settings inside compiler pane
│       │   ├── CoverPageTemplateManagerModal.tsx # Cover page preset template manager & cloning
│       │   ├── VaultManagerModal.tsx  # Vault cockpit, stats, search, bulk deletion, emergency wipe
│       │   ├── BatchUploadModal.tsx   # Multi-file batch intake modal with live MB/s telemetry
│       │   ├── BatchUploadProgress.tsx # Floating HUD in CAD viewport for background intake
│       │   ├── OrientationConfirmationModal.tsx # Page 1 preview, rotation, Quick Open vs Confirm & Index
│       │   ├── IndexingStatusModal.tsx # Detailed OCR/vector inspection modal & "Offload & Delete"
│       │   ├── ExportResultModal.tsx  # Assembled deliverable download, in-place rename, SHA-256
│       │   ├── FailClosedAlertModal.tsx # OSHA 1910 safety officer override modal
│       │   ├── FooterStatusBar.tsx    # Bottom status bar with system health and CAS storage path
│       │   └── AboutModal.tsx         # System version, air-gap certification, license info
│       ├── store/
│       │   └── useWorkstationStore.ts # Central Zustand state store (documents, hits, tools, pack)
│       ├── lib/
│       │   ├── api.ts                 # Type-safe client for all FastAPI backend endpoints
│       │   └── auth-token.ts          # Session cookie and credential helpers
│       ├── types/
│       │   ├── index.ts               # Core TypeScript models (DocumentMeta, SearchHit, etc.)
│       │   └── coverPage.ts           # CoverPageConfig schemas and defaults
│       ├── utils/
│       │   └── coverPageTemplateStorage.ts # LocalStorage template persistence & synchronization
│       └── middleware.ts              # Next.js Edge auth gatekeeper verifying cryptographic cookies
├── docker/                            # Docker container definitions
│   ├── api/Dockerfile
│   ├── frontend/Dockerfile
│   ├── worker/Dockerfile
│   ├── nginx/Dockerfile
│   └── postgres/init.sql
├── tests/                             # Comprehensive pytest test suite (84 tests passing)
│   ├── test_normalizer.py             # ISA-5.1 grammar & regex tests
│   ├── test_coordinates.py            # Affine transforms & IoU math tests
│   ├── test_matching.py               # 5-tier search matching tests
│   ├── test_ocr_and_native.py         # PyMuPDF and Tesseract extraction tests
│   ├── test_vault_search.py           # Multi-document vault search tests
│   ├── test_workstation_isolation.py  # SEC-04 tenant & session boundary tests
│   ├── test_multi_document_export.py  # Lossless WorkPack slicing tests
│   ├── test_rename_export.py          # Dynamic work pack renaming tests
│   ├── test_safeguards_and_loopholes.py # Fail-closed coverage & ReDoS tests
│   └── ...
├── docker-compose.yml                 # Production multi-service container orchestration
├── .env.example                       # Documented environment configuration template
└── README.md                          # Repository overview and operator quick start guide
```

### Architectural Golden Rules for AI Agents

1. **Strict Air-Gap Guarantee**:
   Never introduce external HTTP calls, remote AI/LLM APIs, or cloud OCR dependencies in the core data plane. All vector extraction, OCR, normalization, and compilation must execute 100% locally on-premise.
2. **Deterministic Confidence & Zero Score Drift**:
   Every search result must be classified into one of the 5 deterministic tiers (`EXACT_NATIVE = 1.0`, `EXACT_OCR = 0.95`, `NORMALIZED_VARIANT = 0.90`, `OCR_CONFUSION = 0.75`, `FUZZY_CANDIDATE = 0.50`). Never use probabilistic embedding similarity or uncalibrated floats.
3. **Content-Addressable Storage (CAS) Immutability**:
   Files committed to CAS (`vault/{sha256[0:2]}/{sha256[2:4]}/{sha256}.pdf`) are strictly read-only (`0400`) and deduplicated. Deletions must verify reference counts (`repo.offload_document`) and never unlink corpus test fixtures (`tests/corpus`).
4. **Coordinate Space Rigor**:
   Always account for page rotation ($\theta \in \{0^\circ, 90^\circ, 180^\circ, 270^\circ\}$) and DPI scaling ($s = 72 / \text{DPI}$) using `CoordinateTransform`. Viewport SVG highlights and exported PDF callouts must match with sub-millimeter precision.
5. **Thread Isolation & Concurrency Budgets**:
   Always maintain `OMP_THREAD_LIMIT=1` and `OMP_NUM_THREADS=1` for Tesseract processes to prevent CPU cache contention, and bound page concurrency via `WORKER_OCR_CONCURRENCY=3`.
6. **Multi-User Session Isolation (SEC-04)**:
   Every query, roster fetch, and vault action must filter strictly by `organization_id` and `workstation_id` to prevent cross-session document leakage.
7. **Fail-Closed Safety Gate (OSHA 1910 PSM)**:
   WorkPack compilation must block if any constituent document contains unindexed sheets, unless a formal safety officer override with an 8+ character justification is provided, or the document was explicitly ingested in Quick Mode (`skip_indexing=True`).

