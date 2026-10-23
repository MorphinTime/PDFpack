# PDFpack — Architecture, Algorithms & Codebase Logic

> **AI Context**: Compact, dense specification for AI agents. Documents the operational logics, algorithms, coordinate mathematics, matching rules, and error handling patterns of PDFpack.

---

## 1. System Overview & Ingestion Working Pattern

PDFpack is an air-gapped, deterministic PDF search and work-pack export system for engineering drawings (P&IDs, schematics, spec sheets). No external LLMs, cloud OCR, or third-party SaaS are permitted in the data plane.

### Content-Addressable Storage (CAS)
* Source PDFs and exported work packs are identified and stored strictly by their **SHA-256 digest**:
  `vault/{sha256[0:2]}/{sha256}.pdf`
* Files are immutable once committed. Duplicates resolve to the existing hash.

### Dual-Ingestion Intake Protocol
1. **Direct Stream**: Single-file upload via `/api/v1/documents/upload` for standard documents (< 50 MB).
2. **Chunked Multipart Session**: For giant packages (50 MB – 500 MB+):
   - `POST /upload/init`: Pre-allocates session, registers expected chunks and total bytes.
   - `POST /upload/chunk`: Uploads numbered binary parts saved to temporary staging.
   - `POST /upload/complete`: Sequential byte reassembly streaming directly into the CAS vault while computing SHA-256 on the fly, preventing worker OOM.
3. **Pipeline Stages & Progressive Unlock**:
   - `VALIDATING` → `INVENTORYING` → `EXTRACTING` → `READY_FOR_SEARCH`.
   - **Progressive Unlock**: Emits `ready_for_view` via SSE immediately after page inventory (< 1.0s) with known `total_pages`, unlocking immediate workstation navigation while concurrent worker extraction completes in the background.

### Document Offload & Vault Purge Protocol
* **In-Memory Cache Eviction (`POST /documents/{id}/offload?purge_vault=false`)**:
  - Evicts parsed text regions, page metadata, and raster caches from active RAM.
  - Cleans up ephemeral upload chunks and preview caches to prevent workstation memory leaks while keeping the master PDF intact in the CAS vault for future sessions.
* **Vault Purge (`DELETE /documents/{id}` or `purge_vault=true`)**:
  - Permanently unlinks the master PDF from the content-addressable storage path (`vault/{sha256[0:2]}/{sha256[2:4]}/{sha256}.pdf`).
  - Purges all records from `documents`, `pages`, `text_regions`, and `hit_verifications` tables.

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

### Spatial IoU Region Deduplication
Overlapping OCR/Native bounding boxes are merged using Intersection-over-Union:
$$\text{IoU}(A, B) = \frac{\text{Area}(A \cap B)}{\text{Area}(A \cup B)}$$
If $\text{IoU} > 0.40$, regions are coalesced, preserving the higher-confidence candidate.

---

## 3. Tiled OCR Engine for Large Format Drawings (`ocr.py`)

* **Memory-Governed Tiling**: A0/A1 drawings at 300 DPI exceed 1 GB if fully rasterized. The worker partitions pages into $2048 \times 2048$ px tiles with a **150 px boundary overlap** to avoid slicing through tag text.
* **Multi-Angle Passes**:
  - Pass 1 (0°): Extracts standard horizontal annotations.
  - Pass 2 (90°): Extracts vertical piping and instrument callouts.
  - Tesseract parameters: Page Segmentation Modes `PSM 11` (sparse text) and `PSM 12` (sparse text with OSD).
* **Affine Re-mapping**: Tile-relative bboxes are projected back to absolute PDF page coordinates.

---

## 4. Deterministic Tag Normalization & Boundary Engine (`normalizer.py`)

### Normalization Logic
1. **Unicode NFKC**: Canonical decomposition followed by canonical composition.
2. **Case Folding**: Uppercase transformation.
3. **Delimiter Preservation**: Internal delimiters `[\s\-_/.]` are retained; leading/trailing punctuation is stripped.
4. **Canonical Form**: Tag components joined with hyphens (e.g., `"10 PT 001 A"` $\to$ `"10-PT-001A"`).

### Permutation Generator
Generates syntactic lookup variants for engineering search:
`"PT-001A"` $\to$ `["PT-001A", "PT 001A", "PT_001A", "PT001A"]`.

### Strict Boundary Lookaround Regex
Prevents substring leakage (e.g., query `"PT 001A"` must NOT match `"PT 001AB"` or `"10PT 001A"`):
```regex
(?<![A-Za-z0-9])(?<![A-Za-z0-9][\s\-_/.])(?:PATTERN)(?![A-Za-z0-9])(?![-\s_/.][A-Za-z0-9])
```

---

## 5. Five-Tier Search Classification & Confusion Engine (`matching.py`)

Every search hit is classified deterministically without probabilistic score drift:

| Tier | Enum | Confidence | Logic / Technique |
| :--- | :--- | :---: | :--- |
| **Tier 1** | `EXACT_NATIVE` | **1.00** | Strict character-for-character match in PyMuPDF vector stream. |
| **Tier 2** | `EXACT_OCR` | **0.95** | Exact character match inside Tesseract OCR output. |
| **Tier 3** | `NORMALIZED_VARIANT` | **0.85** | Match achieved via delimiter/spacing permutation (e.g. `PT-001` vs `PT 001`). |
| **Tier 4** | `OCR_CONFUSION` | **0.75** | Match via visual lookalike substitutions (`0`↔`O`/`D`, `1`↔`I`/`L`/`\|`, `8`↔`B`, `5`↔`S`, `2`↔`Z`). |
| **Tier 5** | `FUZZY_CANDIDATE` | **0.60** | Levenshtein edit distance $\le 2$ on damaged drawing scans. |

---

## 6. Boolean & Spatial Proximity Evaluation (`boolean_eval.py`)

* **Boolean Parser**: Shunting-Yard token evaluation supporting `AND`, `OR`, `NOT`, and parenthesized groups with strict operator precedence (`NOT` > `AND` > `OR`).
* **Spatial Proximity Operator (`NEAR/N`)**: Matches terms co-located on the same sheet within Euclidean radius $N$ PDF points:
  $$\text{dist}(b_1, b_2) = \sqrt{(x_{c1} - x_{c2})^2 + (y_{c1} - y_{c2})^2} \le N$$

---

## 7. Lossless Work-Pack Slicing Pattern (`exporter.py`)

* **Byte-Level Stream Preservation**: Uses PyMuPDF / QPDF page extraction. Content streams, vector drawing commands, and font tables are preserved without re-rasterization or lossy re-compression.
* **Audit Manifest**: Exports include an append-only cryptographic manifest linking source document SHA-256, selected page indices, output SHA-256, and generation timestamps.

---

## 8. Observability & Error Handling Patterns

* **Structured JSON Logging**: Backend uses `pdfpack_common.logger` (via `structlog`). Replaces ad-hoc text prints with structured JSON (`timestamp`, `level`, `logger`, `event`, `duration_ms`, `request_id`, `client_ip`).
* **Request Tracing**: `structured_logging_middleware` assigns an `X-Request-ID` UUID to every HTTP transaction and binds it to contextvars.
* **RFC 7807 Error Responses**: Global exception handlers format all 4xx/5xx responses into RFC 7807 Problem Details (`type`, `title`, `detail`, `instance`).
* **Frontend Error Isolation**: `frontend/src/app/error.tsx` provides a client Error Boundary catching render exceptions with diagnostic digests and recovery buttons ("Try Again", "Reload Page").

---

## 9. Multi-Process Storage & Distributed Sync (`repository.py` & `main.py`)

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

