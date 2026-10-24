# PDFpack 📑⚡

> **Provenance-First Engineering PDF Search, Sub-Millimeter Coordinate Verification & Lossless Work-Pack Slicing Workstation**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Deployment: Air-Gapped](https://img.shields.io/badge/Deployment-Air--Gapped%20%2F%20Zero--Cloud-009688.svg)](#air-gap-security--network-isolation)
[![Python: 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB.svg?logo=python&logoColor=white)](https://www.python.org/)
[![Next.js: 16](https://img.shields.io/badge/Next.js-16%20App%20Router-black.svg?logo=next.js&logoColor=white)](https://nextjs.org/)
[![Database: Postgres + SQLite WAL](https://img.shields.io/badge/Database-Postgres%2016%20%2B%20SQLite%20WAL-336791.svg?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Worker: Celery + Redis 7](https://img.shields.io/badge/Workers-Celery%20%2B%20Redis%207-CC0000.svg?logo=redis&logoColor=white)](https://docs.celeryq.dev/)
[![Engine: PyMuPDF + Tesseract 5](https://img.shields.io/badge/Engines-PyMuPDF%20%2B%20Tesseract%205-4B8BBE.svg)](https://pymupdf.readthedocs.io/)
[![Tests: 64 Passing](https://img.shields.io/badge/Tests-64%20Passing-brightgreen.svg)](#testing--verification)

---

## Table of Contents

- [Overview & The Problem](#overview--the-problem)
- [Design Philosophy & Architectural Non-Negotiables](#design-philosophy--architectural-non-negotiables)
- [Engineering Safety & Compliance Standards](#engineering-safety--compliance-standards)
- [System Architecture](#system-architecture)
- [Core Capabilities](#core-capabilities)
  - [1. Multi-Modal Deterministic Search Engine](#1-multi-modal-deterministic-search-engine)
  - [2. 5-Tier Match Hierarchy & Confidence Scoring](#2-5-tier-match-hierarchy--confidence-scoring)
  - [3. Sub-Millimeter Coordinate Geometry & Affine Transforms](#3-sub-millimeter-coordinate-geometry--affine-transforms)
  - [4. Industrial OCR & Denoising Engine](#4-industrial-ocr--denoising-engine)
  - [5. Lossless Work-Pack Slicing & Two-Phase Verification Gate](#5-lossless-work-pack-slicing--two-phase-verification-gate)
  - [6. Real-Time Telemetry & Server-Sent Events (SSE)](#6-real-time-telemetry--server-sent-events-sse)
  - [7. Next.js 16 Reviewer Workstation](#7-nextjs-16-reviewer-workstation)
  - [8. Resumable Chunked Ingestion & Progressive Workstation Unlock](#8-resumable-chunked-ingestion--progressive-workstation-unlock)
  - [9. Pre-Ingestion Thumbnail Preview & Orientation Confirmation](#9-pre-ingestion-thumbnail-preview--orientation-confirmation)
  - [10. Two-Tier Fail-Closed Safety Gate & Safety Officer Override](#10-two-tier-fail-closed-safety-gate--safety-officer-override)
  - [11. Optical Lookalike Verification & Audit Trail](#11-optical-lookalike-verification--audit-trail)
- [Repository Structure](#repository-structure)
- [Prerequisites & Tech Stack](#prerequisites--tech-stack)
- [Quick Start: Docker Compose](#quick-start-docker-compose)
- [Local Development Setup](#local-development-setup)
- [Environment Configuration (`.env`)](#environment-configuration-env)
- [API Reference](#api-reference)
- [Testing & Verification](#testing--verification)
- [Air-Gap Security & Network Isolation](#air-gap-security--network-isolation)
- [License](#license)

---

## Overview & The Problem

Large-scale engineering, procurement, and construction (EPC) projects—spanning oil & gas facilities, nuclear plants, offshore platforms, and manufacturing sites—rely on massive technical drawing packages, P&ID diagrams, instrument loops, equipment schedules, and calibration certificates.

Conventional PDF viewers, enterprise search engines, and modern LLM-based RAG solutions routinely fail in these mission-critical environments:
1. **Cloud SaaS & Security Prohibitions**: Military, nuclear, and industrial infrastructure regulations prohibit transmitting confidential schematics to external clouds or third-party AI APIs.
2. **Tag Format Variations & Delimiter Mismatches**: An instrument tag such as `PT-001A` can appear in vector text as `PT 001A`, `10-PT-001A`, or split across lines. Standard search engines either return dozens of false positives (matching `PT-001AB`) or miss the tag entirely.
3. **Vertically Stacked P&ID Balloons (ISA-5.1)**: Engineering drawings frequently represent tags inside circular instrument balloons with the functional identifier on top (`PT`) and loop number below (`001A`). Standard line-based readers perceive these as two disconnected tokens.
4. **Degradation from Slicing / Re-encoding**: Typical PDF splitting libraries re-compress, rasterize, or strip font descriptors and vector precision, invalidating calibration sheets and CAD layer accuracy.
5. **Silent Conflation of OCR Lookalikes**: Degraded blueprints often lead OCR engines to confuse `0` with `O`, `1` with `I` or `L`, and `5` with `S`. Treating OCR guesses as exact hits creates hazardous field errors during plant turnarounds and maintenance shutdowns.

**PDFpack** is purpose-built to solve these challenges. It provides an air-gapped, provenance-first workstation that extracts digital vector glyphs and executes multi-angle local OCR, indexing every character down to sub-millimeter PDF point coordinates. It enables engineers to deterministically locate tags, review hits with pulsing overlays on high-DPI canvases, curate and reorder sheets, and export byte-level lossless work packs guarded by cryptographic verification gates.

---

## Design Philosophy & Architectural Non-Negotiables

PDFpack enforces seven strict architectural invariants:

1. **Strictly Air-Gapped / Zero External SaaS**: Absolutely zero external network calls. No cloud LLMs, no remote OCR, no analytics, no third-party CDNs, and no external Google Fonts. All assets and processing run locally.
2. **Provenance-First Evidence**: Every search result explicitly identifies its source document SHA-256, version ID, processing run, page number, extraction engine (`NATIVE` vs `OCR`), confidence score, and exact bounding box coordinates.
3. **Exact is Exact (Zero False-Promotion Rule)**: OCR candidates and fuzzy matches are strictly classified into distinct tiers. They are visibly surfaced to the reviewer with confidence scores and can **never** be silently promoted to exact matches.
4. **Immutable Source Bytes**: Source PDFs are stored in Content-Addressable Storage (CAS) keyed by their cryptographic SHA-256 digest. Source files are strictly read-only and verified on every access.
5. **Lossless Byte-Stream Preservation**: Slicing pages for an export package preserves the original vector glyph streams, fonts, annotations, and vector precision directly from the master PDF. It never rasterizes or re-encodes pages.
6. **Visible Incompleteness (Fail-Closed Coverage)**: If any page in a document fails extraction or remains unindexed, the search API marks the run with `PARTIAL_WARNING` and names the affected pages. A negative result on an incomplete document means *"no indexed match found"*, never *"tag absent"*.
7. **PostgreSQL / Durable WAL as Authoritative Truth**: PostgreSQL 16 and SQLite WAL persistence act as the durable system of record with fast in-memory hydration. Redis and Celery act as transient delivery brokers; jobs and events are persisted transactionally via the Outbox Pattern.

---

## Engineering Safety & Compliance Standards

PDFpack is engineered to conform directly with industrial process safety and engineering drawing standards:

| Standard / Framework | Scope & Application in PDFpack |
| :--- | :--- |
| **OSHA 1910.119 (PSM)** | **Process Safety Information (PSI) & Mechanical Integrity**: Strict fail-closed export gates prevent unverified drawing extraction. Any unindexed page requires an explicit Safety Officer digital signature and audit justification. |
| **ISA-5.1** | **Instrumentation Symbols & Identification**: Automated detection and compound tag reassembly of vertically stacked P&ID bubbles (functional code over loop number). |
| **ISO 19005-1 (PDF/A)** | **Electronic Document Preservation**: Byte-level stream preservation preserves vector layers, calibration lines, and fonts without destructive re-encoding. |
| **FIPS 180-4** | **Cryptographic Secure Hash Standard**: Mandatory SHA-256 Content-Addressable Storage (CAS) for master files and two-phase output verification gates. |
| **IEC 62443 / NIST SP 800-53** | **Industrial Automation & Cybersecurity**: Air-gapped network segmentation (`pdfpack_worker_net` without default gateway), capability drops, and read-only filesystems. |
| **ASME Y14.2 / Y14.5** | **Line Conventions, Lettering & Dimensioning**: Morphological line-thinning filters isolate text glyphs from dimension lines, borders, and piping symbols. |

---

## System Architecture

PDFpack utilizes a segmented multi-tier architecture designed for containerized single-host deployments or private Kubernetes clusters:

```mermaid
flowchart TD
    subgraph Edge Tier [Edge / Ingress Tier (pdfpack_edge_net)]
        User([Reviewer Browser]) <-->|HTTPS / Port 80, 443, 3000| Nginx[Nginx Reverse Proxy\nCap-Dropped, Read-Only FS]
        Nginx <-->|HTTP / Reverse Proxy| Frontend[Next.js 16 Reviewer Workstation\n4-Pane Layout / PDF.js]
    end

    subgraph Control Tier [Application & Control Tier (pdfpack_edge_net + pdfpack_data_net)]
        Nginx <-->|HTTP / REST API & SSE| API[FastAPI Control Plane\nAsyncpg, Pydantic V2, Storage Client, RBAC]
        API <-->|Redis Pub/Sub| SSEBus[(SSE Event Dispatcher)]
    end

    subgraph Data Tier [Durable Storage Tier (pdfpack_data_net)]
        API <-->|Port 5432| DB[(PostgreSQL 16\npg_trgm, Outbox, GIN Indexes)]
        API <-->|Port 6379| Redis[(Redis 7 Broker\nJob Queues & Rate Limiter)]
        API <-->|Port 9000| MinIO[(MinIO S3 Vault\nSHA-256 CAS Storage)]
        API <-->|Shared Volume| Store[(Durable SQLite WAL\nIn-Memory Cache Hydration)]
    end

    subgraph Worker Tier [Isolated Processing Plane (pdfpack_worker_net - NO EGRESS)]
        Worker[Celery Worker Fleet\nNon-Root, Memory Bounded]
        Worker <-->|Port 6379| Redis
        Worker <-->|Port 5432| DB
        Worker -->|Read-Only Vault Mount| MinIO
        Worker <-->|Shared Volume| Store
        
        Worker --> TaskInv[Task: Fast Inventory & Route Classifier]
        Worker --> TaskNative[Task: PyMuPDF Vector Text & CAD Glyphs]
        Worker --> TaskOCR[Task: 4-Angle Tesseract 5 OCR & Denoising]
        Worker --> TaskExport[Task: Lossless Slicing & Validation Gate]
    end
```

### Network Isolation & Egress Controls

| Network Name | Driver | External Routing | Connected Services |
| :--- | :--- | :---: | :--- |
| `pdfpack_edge_net` | Bridge | Ingress Only | `reverse-proxy`, `frontend`, `api` |
| `pdfpack_data_net` | Bridge | Internal | `api`, `worker`, `postgres`, `redis`, `minio` |
| `pdfpack_worker_net` | Bridge | **Blocked (`internal: true`)** | `worker` (Strict air-gap: no default gateway, zero outbound WAN access) |

---

## Core Capabilities

### 1. Multi-Modal Deterministic Search Engine

PDFpack features an advanced multi-modal search engine tailored specifically for engineering drawings and technical documentation:

| Mode | Trigger Syntax | Capabilities & Algorithmic Implementation |
| :---: | :--- | :--- |
| **`TAG`** | `PT 001A`, `10-FV-102B` | Alphanumeric tag search with strict negative lookaround boundary regex `(?<![A-Za-z0-9])TAG(?![A-Za-z0-9])`. Prevents false-positive substring bleed (e.g. searching for `PT 001A` will not match `PT 001AB` or `10PT 001A`). Normalizes delimiters (`-`, `_`, `/`, `.`, whitespace). |
| **`PHRASE`** | `"FEEDWATER CONTROL"` | Multi-word spatial phrase reassembly across contiguous word boxes using baseline alignment ($\Delta y \le 0.8 \times \text{height}$) and reading flow. Synthesizes a unified rectangular envelope bounding box enclosing all component words. |
| **`BOOLEAN`** | `AND`, `OR`, `NOT`, `( )` | Full Shunting-yard Reverse Polish Notation (RPN) evaluator. Evaluates boolean expressions on a per-page basis and returns all constituent evidence hits satisfying the logic. |
| **`PROXIMITY`** | `NEAR/N` | Spatial proximity evaluation calculating Euclidean distance between word box centers ($\le N$ PDF points) on the same sheet (e.g. `SUCTION NEAR/100 TRANSMITTER`). |
| **`WILDCARD`** | `*` and `?` | Prefix, suffix, and infix wildcard matching with boundary protection (e.g. `PID-*`, `*001A`, `TI-?001`). |
| **`REGEX`** | `/pattern/` or `regex:...` | Safe regular expression execution directly against page text streams with ReDoS protection (e.g. `/PID-\d+/`). |
| **`AUTO`** | Any text | Analyzes input query syntax dynamically and routes the request to the optimal search engine. |
| **`ISA-5.1`** | Stacked P&ID Bubbles | Detects vertically stacked instrument balloon tags (top functional code `PT` over bottom loop number `001A`) via horizontal center alignment ($|\Delta c_x| \le 0.9 \times w_{\max}$) and vertical proximity, generating canonical compound tags `PT-001A`. |

---

### 2. 5-Tier Match Hierarchy & Confidence Scoring

Every hit returned by the search engine is classified into an immutable 5-tier taxonomy:

```
[Tier 1] EXACT_NATIVE     (1.00) ── Exact character match in vector glyph streams
[Tier 2] EXACT_OCR        (0.95) ── Exact character match recognized by Tesseract OCR
[Tier 3] NORMALIZED_VAR   (0.90) ── Match across whitespace, case, or delimiter variants
[Tier 4] OCR_CONFUSION    (0.75) ── Optical lookalikes (O/0, I/1/L, S/5, B/8, Z/2)
[Tier 5] FUZZY_CANDIDATE  (0.50) ── Levenshtein edit distance ≤ 1 for degraded scans
```

- **Zero False-Promotion**: Tier 4 lookalikes and Tier 5 fuzzy candidates are highlighted in distinctive visual warning styles on the workstation and are **never** grouped with exact hits.
- **Fail-Closed Coverage Audit**: If a document has unindexed or failed pages, `coverage_status` is flagged as `PARTIAL_WARNING` with the specific list of `unindexed_pages`.

---

### 3. Sub-Millimeter Coordinate Geometry & Affine Transforms

PDF coordinates operate in a bottom-left 72 DPI coordinate space ($x$ increasing right, $y$ increasing upward). Browsers render in a top-left pixel space ($x$ increasing right, $y$ increasing downward).

PDFpack implements reversible affine transformation matrices in [`services/common/src/pdfpack_common/coordinates.py`](services/common/src/pdfpack_common/coordinates.py):
- **User Points $\leftrightarrow$ Screen Pixels**: Dynamically converts bounding boxes based on viewport DPI and zoom factors:
  $$\text{pixel}_x = \text{point}_x \times \frac{\text{DPI}}{72}, \quad \text{pixel}_y = (\text{page\_height} - \text{point}_y - \text{bbox\_height}) \times \frac{\text{DPI}}{72}$$
- **Multi-Angle Coordinate Rotation**: Transposes bounding boxes accurately across $0^\circ, 90^\circ, 180^\circ,$ and $270^\circ$ orientations.
- **CropBox / MediaBox Calibration**: Corrects for non-zero CropBox origins and printer margins common in engineering CAD plots.
- **Tiled Sub-Region Reassembly**: Automatically maps sub-tile coordinates from large-format scans back to global page coordinates with overlap deduplication.

---

### 4. Industrial OCR & Denoising Engine

For scanned schematics, hybrid drawings, and legacy blueprints, PDFpack employs an isolated OCR worker pipeline:
- **Air-Gapped Tesseract 5**: Uses pinned local language packs without cloud dependencies.
- **Dual PSM Passes**: Executes `--psm 11` (sparse text callouts for P&IDs) and `--psm 6` (dense uniform tabular blocks for equipment schedules).
- **Morphological Line-Thinning & Denoising**: Applies `ImageFilter.MaxFilter(3)` to dissolve 1-pixel circular balloon borders and gridlines before character recognition, eliminating OCR character merging.
- **4-Quadrant Multi-Angle OCR**: Performs passes at $0^\circ, 90^\circ, 180^\circ,$ and $270^\circ$ to extract isometric piping labels and vertical equipment schedule callouts.
- **Tiled Processing for Large Formats**: Automatically splits A0/A1 drawings into memory-bounded overlapping tiles (default: 2048×2048 px with 150 px overlap).

---

### 5. Lossless Work-Pack Slicing & Two-Phase Verification Gate

Exporting reviewed work packs requires absolute fidelity. PDFpack implements a dedicated slicing engine in [`services/common/src/pdfpack_common/exporter.py`](services/common/src/pdfpack_common/exporter.py):

```
Step 1: Phase 1 Pre-Slice Verification Gate
        Verify master PDF existence and compute SHA-256. Compare with database record.
                          │
                          ▼
Step 2: Byte-Level Stream Slicing (PyMuPDF / QPDF)
        Extract only requested pages in user-specified sequence (supports reordering).
        No decompression, no re-encoding, no rasterization.
                          │
                          ▼
Step 3: Optional Industrial Provenance Manifest Cover Page
        Generates standalone vector cover sheet with Source SHA-256, Output SHA-256,
        sheet index mappings, timestamp, and digital authorization signatures.
                          │
                          ▼
Step 4: Phase 2 Post-Slice Verification Gate
        Independently reopen generated artifact.
        Validate:
          ✓ Output file is non-empty and structurally parseable
          ✓ Output page count equals selected page count (+1 if cover page inserted)
          ✓ Vector text streams remain intact
          ✓ Compute Output SHA-256
                          │
                          ▼
Step 5: Immutable Manifest Commitment
        Atomic DB record linking Source SHA-256, Output SHA-256, page order, and user audit.
                          │
                          ▼
Step 6: Resilient Work Pack Download Delivery
        Dual-mode delivery via RFC 6266 / RFC 5987 headers:
        - Primary: Programmatic fetch() blob streaming (URL.createObjectURL)
        - Secondary: Direct authenticated download fallback link
```

- **Arbitrary Sheet Reordering**: Reviewers can freely arrange selected sheets in the UI (drag-and-drop, Move Up/Down, Sort 1→N, or Reverse). The exported PDF matches the specified order exactly.
- **Worker Reboot Resilience**: Verified work packs persist to `/data/vault/exports/{id}.pdf` with 7-day retention TTL, ensuring downloads remain available across container restarts.
- **Safety Watermarking**: If an authorized override export contains unindexed pages, a conspicuous top header banner is embedded: `"SAFETY NOTICE: CONTAINS UNINDEXED OR OVERRIDDEN PAGES — NOT CERTIFIED FOR UNVERIFIED FIELD ISOLATION"`.

---

### 6. Real-Time Telemetry & Server-Sent Events (SSE)

PDFpack provides real-time streaming updates across the ingestion and processing lifecycle:
- **Transactional Outbox**: All pipeline state transitions are committed to PostgreSQL / SQLite WAL before being dispatched to Redis Pub/Sub.
- **Unbuffered Nginx Streaming**: Nginx reverse proxy routes SSE streams (`/api/v1/documents/{id}/events`) with `proxy_buffering off` and `X-Accel-Buffering: no`.
- **Client Auto-Recovery**: Frontend `EventSource` automatically reconnects and re-synchronizes document state without full-page reloads.

---

### 7. Next.js 16 Reviewer Workstation

An industrial-grade reviewer workstation built with Next.js 16 (App Router), React 19, and Zustand:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  HEADER: Document Title, Master SHA-256, Search Omnibox, Exact Filter, Lock, About     │
├───────────────┬───────────────────────────────┬────────────────────────┬───────────────┤
│    PANE 1     │            PANE 2             │         PANE 3         │    PANE 4     │
│   Thumbnail   │         High-DPI Canvas       │     Evidence Matrix    │   Work Pack   │
│     Rail      │        Viewport with SVG      │    Search Hit Cards    │   Manifest    │
│               │       Pulsing Highlights      │                        │               │
│ • Sheet list  │ • 150 DPI render              │ • 5-Tier badges        │ • Selected    │
│ • Hit badges  │ • Zoom (25% - 500%)           │ • Confidence score     │   sheet order │
│ • Page route  │ • 90° CW rotation             │ • Bounding box metrics │ • Move Up/Down│
│   indicators  │ • Sub-millimeter highlights   │ • Context snippet      │ • Drag & Drop │
│ • Checkboxes  │ • Auto-centering on click     │ • Jump-to-hit action   │ • Lossless    │
│ • Orientation │ • Interactive hover tooltips  │ • Verify decision btn  │   Trust Badge │
├───────────────┴───────────────────────────────┴────────────────────────┴───────────────┤
│  FOOTER: Active Sheet Number, Master SHA-256, Live Progress, Keyboard Shortcuts Guide │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Interactive Review Modals**:
  - `AboutModal`: Workstation technical specifications, OSHA/ISA compliance declarations, and single-click system diagnostics copy.
  - `OrientationConfirmationModal`: Instant Page 1 preview for rotation verification before background processing.
  - `IndexingStatusModal`: Detailed per-sheet pipeline diagnostics, extraction route breakdown, and background job cancellation.
  - `FailClosedAlertModal`: Two-tier safety override authorization drawer with role validation and justification logging.
  - `ExportResultModal`: Dual-mode download manager with cryptographic hash display and formatted file stems.
- **Keyboard-First Hotkeys**:
  - `J` / `K`: Navigate to Next / Previous hit
  - `Space`: Toggle current sheet selection for work pack
  - `E`: Trigger Work Pack Export modal
  - `Esc`: Close open modals and drawers
- **State Persistence & Rehydration**: Synchronizes active `document_id` with URL query parameters (`?documentId=<uuid>`) and `localStorage` to prevent state loss on browser refresh.
- **Zero Cloud Assets**: Fully self-contained CSS design system with zero external web fonts or CDN scripts.

---

### 8. Resumable Chunked Ingestion & Progressive Workstation Unlock

To overcome the performance bottlenecks of massive multi-page drawing sets (50 MB–500 MB), PDFpack provides a three-tiered high-performance intake architecture:

1. **Resumable Chunked Multipart Ingestion**:
   - Files are sliced on the client into uniform 5 MB chunks streamed with automated retry and checksum validation.
   - Chunks append directly into quarantined vault storage without buffering entire files into backend RAM.
   - Finalization verifies full-file SHA-256 integrity and sets `0400` read-only permissions in the immutable vault.
2. **Two-Phase Decoupled Ingestion & Progressive Viewer Unlock**:
   - **Phase 1 (< 500ms)**: Fast inventory validates PDF structural headers, counts pages, and records sheet dimensions.
   - **Immediate Workstation Unlock**: The Next.js 16 reviewer workstation unlocks immediately—engineers can inspect sheets, zoom, pan, and stage work packs while heavy OCR and text extraction proceed asynchronously in the background.
3. **Concurrency-Bounded Parallel Extraction**:
   - Ingestion replaces single-threaded sequential loops with an asynchronous worker pool bounded by `asyncio.Semaphore(4)`.
   - Native vector text is extracted near-instantly, while dense raster pages are routed to isolated Tiled OCR workers, accelerating multi-page throughput by **4x–8x**.
4. **Decoupled Telemetry Architecture**:
   - Progress feedback is strictly isolated to the **Header** badge (`Indexing: X%`) and full-width **Footer Status Bar** (`Indexing: INDEXING PAGES (3/7) (42%)`), ensuring the PDF preview viewport remains 100% clean, uncluttered, and free of overlapping widgets on all screen sizes.

---

### 9. Pre-Ingestion Thumbnail Preview & Orientation Confirmation

Engineering CAD drawings and schematics frequently arrive scanned or plotted in non-standard orientations (landscape sheets rotated $90^\circ$ or upside down):

- **Sub-50ms Preview Endpoint (`/api/v1/documents/quick-preview`)**: Renders Page 1 as a lightweight 72 DPI thumbnail prior to initiating file storage or indexing.
- **Interactive Orientation Modal**: Allows reviewers to inspect orientation, rotate clockwise/counter-clockwise in $90^\circ$ increments, and declare engineering drawing presets (triggering dual-PSM OCR and balloon morphological thinning).
- **Normalized Ingestion**: The chosen orientation angle ($0^\circ, 90^\circ, 180^\circ, 270^\circ$) is permanently propagated to inventory, OCR, and coordinate geometry pipelines.

---

### 10. Two-Tier Fail-Closed Safety Gate & Safety Officer Override

To prevent catastrophic field errors under OSHA 1910.119 Process Safety Management regulations, PDFpack implements strict coverage gating:

1. **Automated Hard Block (`HTTP 409 UNINDEXED_COVERAGE_HAZARD`)**: If any selected sheet contains unindexed text regions or failed OCR passes, export slicing is automatically rejected.
2. **Role-Based Safety Override (SEC-01)**:
   - Only users authenticated with `safety_officer` or `admin` roles can bypass coverage warnings.
   - Requires a mandatory detailed safety justification (`override_reason`, $\ge 8$ characters).
   - Stamps the reviewer's authenticated identity, role, timestamp, and rationale into the audit trail and embeds warning watermarks onto the generated PDF.

---

### 11. Optical Lookalike Verification & Audit Trail

Degraded blueprints frequently introduce OCR ambiguity between characters like `O`/`0`, `I`/`1`/`L`, and `S`/`5`:

- **Dedicated Verification Endpoint (`POST /api/v1/documents/{id}/verify-hit`)**: Allows reviewers to inspect candidate matches and formally record `ACCEPTED` or `REJECTED` decisions.
- **Verified Server-Side Attribution (SEC-09)**: Reviewer identity and role are bound server-side from JWT tokens rather than untrusted client payloads, creating an unforgeable compliance audit log.

---

## Repository Structure

```
PDFpack/
├── Docs/
│   └── Architecture.md                  # Comprehensive architectural specification
├── Feature checklist.md                 # Complete feature capability & status matrix
├── docker/
│   ├── api/
│   │   └── Dockerfile                   # FastAPI orchestration gateway image
│   ├── frontend/
│   │   └── Dockerfile                   # Next.js 16 standalone production image
│   ├── nginx/
│   │   ├── Dockerfile                   # Hardened reverse proxy image
│   │   └── nginx.conf                   # Reverse proxy configuration with unbuffered SSE
│   ├── postgres/
│   │   └── init.sql                     # PostgreSQL 16 schema, enums, GIN trigram indexes
│   └── worker/
│       └── Dockerfile                   # Celery worker (PyMuPDF + Tesseract 5 + QPDF)
├── docker-compose.yml                   # Production-grade multi-network Compose configuration
├── frontend/                            # Next.js 16 Reviewer Workstation
│   ├── package.json
│   ├── src/
│   │   ├── app/
│   │   │   ├── api/health/route.ts      # Next.js healthcheck endpoint
│   │   │   ├── error.tsx                # Global workstation error boundary
│   │   │   ├── globals.css              # Custom industrial dark theme (no external fonts)
│   │   │   ├── layout.tsx
│   │   │   ├── login/page.tsx           # Perimeter Passkey Access Gatekeeper
│   │   │   └── page.tsx                 # 4-Pane Workstation host with keyboard hotkeys
│   │   ├── components/
│   │   │   ├── AboutModal.tsx           # Workstation specs, safety compliance & diagnostics
│   │   │   ├── EvidenceMatrix.tsx       # Pane 3: 5-Tier hit cards & filter tabs
│   │   │   ├── ExportResultModal.tsx    # Lossless export dialog & dual-mode download
│   │   │   ├── FailClosedAlertModal.tsx # Safety officer override drawer for unindexed pages
│   │   │   ├── FooterStatusBar.tsx      # Bottom telemetry status bar & shortcut guide
│   │   │   ├── Header.tsx               # Omnibox, search filters & live upload progress
│   │   │   ├── IndexingStatusModal.tsx  # Per-sheet pipeline diagnostics & cancel controls
│   │   │   ├── OrientationConfirmationModal.tsx # Fast Page 1 preview & rotation selector
│   │   │   ├── PdfViewport.tsx          # Pane 2: High-DPI canvas & SVG pulsing highlights
│   │   │   ├── ThumbnailRail.tsx        # Pane 1: Virtualized sheet previews & hit count
│   │   │   └── WorkPackManifest.tsx     # Pane 4: Sheet reordering & lossless trust badge
│   │   ├── lib/
│   │   │   └── api.ts                   # Typed API client, SSE listener & blob downloader
│   │   ├── middleware.ts                # Next.js Edge JWT authentication middleware
│   │   ├── store/
│   │   │   └── useWorkstationStore.ts   # Zustand state management
│   │   └── types/                       # TypeScript interfaces
│   └── public/                          # Bundled local vector icons & assets
├── services/
│   ├── common/                          # Shared domain logic & algorithms
│   │   ├── pyproject.toml
│   │   └── src/pdfpack_common/
│   │       ├── boolean_eval.py          # Shunting-yard RPN parser & proximity matcher
│   │       ├── coordinates.py           # Affine geometry & coordinate transforms
│   │       ├── exporter.py              # Lossless slicing, provenance cover & hash gates
│   │       ├── logger.py                # Structured JSON logging via structlog
│   │       ├── matching.py              # 5-tier classification & OCR confusion logic
│   │       ├── models.py                # Pydantic V2 schemas & database enums
│   │       ├── normalizer.py            # Tag tokenizer, boundary regex & auto-detect
│   │       ├── phrase_matcher.py        # Spatial phrase reassembly & ISA-5.1 bubbles
│   │       ├── repository.py            # Durable SQLite WAL store with in-memory caching
│   │       └── tasks.py                 # Redis task queue & worker distribution layer
│   ├── api/                             # FastAPI Control Plane
│   │   ├── pyproject.toml
│   │   └── src/pdfpack_api/
│   │       ├── auth.py                  # JWT session tokens, rate limiting & RBAC guards
│   │       ├── config.py                # Pydantic Settings configuration
│   │       ├── events.py                # Redis Pub/Sub & SSE stream generator
│   │       ├── main.py                  # FastAPI application entry point
│   │       ├── repository.py            # Repository singleton binding
│   │       ├── routes/
│   │       │   ├── auth.py              # Workstation login, logout & session status
│   │       │   ├── documents.py         # Upload, quick-preview, metadata, SSE & cancel
│   │       │   ├── export.py            # Work pack slice dispatch & RFC 6266 download
│   │       │   ├── health.py            # System healthcheck endpoint
│   │       │   └── search.py            # Multi-modal search & hit verification
│   │       ├── services/
│   │       │   ├── document_service.py  # Ingestion & inventory coordinator
│   │       │   └── search_service.py    # Search execution & coverage auditing
│   │       └── storage.py               # MinIO S3 chunked streaming client
│   └── worker/                          # Distributed Celery Worker Fleet
│       ├── pyproject.toml
│       └── src/pdfpack_worker/
│           ├── __main__.py              # Worker entry point & queue dispatcher
│           ├── processor.py             # Pipeline processor & pub/sub dispatcher
│           └── tasks/
│               ├── inventory.py         # Page geometry extraction & route classifier
│               ├── native.py            # PyMuPDF vector text & table cell extraction
│               └── ocr.py               # Tiled 4-angle Tesseract OCR & denoising
└── tests/                               # Comprehensive Automated Test Suite (64 Tests)
    ├── conftest.py                      # Global pytest fixtures
    ├── corpus/                          # Synthetic Golden Test PDFs
    ├── generate_test_corpus.py          # Script generating multi-page vector & scan samples
    ├── test_advanced_search_scope.py    # ISA-5.1 grammar, table rows & redlines (4 tests)
    ├── test_api_endpoints.py            # Upload, chunked, preview, search & export (7 tests)
    ├── test_coordinates.py              # Affine math, rotation & CropBox unit tests (6 tests)
    ├── test_level_up_scale_and_speed.py # CAD glyph stitching, corrupted fonts & scale (3 tests)
    ├── test_lossless_export.py          # Slicing, hash gates & page reordering tests (4 tests)
    ├── test_matching.py                 # 5-Tier match hierarchy & confusion unit tests (6 tests)
    ├── test_normalizer.py               # Tag regex boundary & permutation unit tests (5 tests)
    ├── test_ocr_and_native.py           # Vector & OCR extraction integration tests (3 tests)
    ├── test_powerful_search.py          # Phrase, boolean, proximity & wildcard tests (6 tests)
    ├── test_rotation_and_advanced_search.py # Multi-angle rotation & vertical search (6 tests)
    ├── test_safeguards_and_loopholes.py # Fail-closed gates, boundaries & durability (6 tests)
    └── test_security_audit_remediation.py # Safety override, tenant isolation & RBAC (8 tests)
```

---

## Prerequisites & Tech Stack

### Core Technologies

| Layer | Technology | Version | Purpose |
| :--- | :--- | :--- | :--- |
| **API Gateway** | FastAPI | 0.115+ | Async REST control plane, Pydantic V2, SSE |
| **Frontend** | Next.js / React | 16 / 19 | 4-Pane reviewer workstation, PDF.js canvas |
| **State Management** | Zustand | 5.x | Fast client-side workstation reactive state |
| **Database** | PostgreSQL / SQLite WAL | 16-alpine | Durable metadata, `pg_trgm`, outbox pattern |
| **Queue / Cache** | Redis | 7-alpine | Celery broker, pub/sub event bus, rate limiting |
| **Storage Vault** | MinIO / Local CAS | S3-Compatible | SHA-256 Content-addressable master PDF storage |
| **Parsing** | PyMuPDF (`fitz`) | 1.25+ | Vector text, CAD glyph stitching, lossless slicing |
| **OCR** | Tesseract OCR | 5.x | Air-gapped OCR with PSM 11/6 & morphology |
| **PDF Tools** | QPDF | 11.x | Slicing, linearizing, structural validation |

### System Requirements

- **Operating System**: Linux (Ubuntu 22.04+, RHEL 9+), macOS (Apple Silicon / Intel)
- **Container Runtime**: Docker 24.0+ and Docker Compose v2.20+
- **Memory**: Minimum 4 GB RAM (8 GB+ recommended for large-format A0 drawings)
- **Disk**: 10 GB+ free space for vault storage and database volumes

---

## Quick Start: Docker Compose

The fastest way to deploy the entire air-gapped system is using Docker Compose.

### 1. Clone & Configure

```bash
git clone https://github.com/your-org/PDFpack.git
cd PDFpack

# Create environment configuration from template
cp .env.example .env
```

Review `.env` and configure strong passwords for PostgreSQL, Redis, and MinIO if deploying to staging or production.

### 2. Start the Stack

```bash
docker compose up -d --build
```

Docker Compose spins up seven segmented containers:
1. `pdfpack-postgres-1`: PostgreSQL 16 with schema & GIN trigram indexes
2. `pdfpack-redis-1`: Redis 7 broker & pub/sub bus
3. `pdfpack-minio-1`: Private S3-compatible vault
4. `pdfpack-api-1`: FastAPI control plane gateway
5. `pdfpack-worker-1`: Celery worker fleet (isolated in `pdfpack_worker_net`)
6. `pdfpack-frontend-1`: Next.js 16 workstation
7. `pdfpack-reverse-proxy-1`: Hardened Nginx edge proxy

### 3. Access the Workstation

Open your browser to:
- **Workstation UI**: [http://localhost](http://localhost) (or [http://localhost:3000](http://localhost:3000))
- **Interactive OpenAPI Docs**: [http://localhost:8000/docs](http://localhost:8000/docs)
- **MinIO Console**: [http://localhost:9001](http://localhost:9001)

Default Passkey: `pdfpack2026` (configurable via `APP_ACCESS_PASSWORD` in `.env`).

---

## Local Development Setup

For local Python and frontend development without running everything inside containers:

### 1. Python Environment Setup

Requires **Python 3.12+**, `tesseract-ocr`, and `qpdf`.

```bash
# macOS (Homebrew)
brew install tesseract tesseract-lang qpdf

# Ubuntu / Debian
sudo apt-get update && sudo apt-get install -y tesseract-ocr tesseract-ocr-eng qpdf libgl1

# Create and activate virtual environment
python3 -m venv .venv
source .venv/bin/activate

# Install packages in editable mode
pip install -e services/common
pip install -e services/api
pip install -e services/worker
pip install pytest pytest-asyncio httpx structlog
```

### 2. Start Database & Infrastructure

You can run just the backing infrastructure via Docker:

```bash
docker compose up -d postgres redis minio
```

### 3. Run FastAPI Backend

```bash
export PYTHONPATH="services/common/src:services/api/src:services/worker/src"
python -m uvicorn pdfpack_api.main:app --host 0.0.0.0 --port 8000 --reload
```

### 4. Run Frontend Workstation

```bash
cd frontend
npm install
npm run dev
```

The frontend will run on [http://localhost:3000](http://localhost:3000).

---

## Environment Configuration (`.env`)

| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `AIRGAP_STRICT_MODE` | `true` | Enforces air-gap compliance; disables any outbound web calls |
| `DATABASE_URL` | `postgresql+asyncpg://...` | Async PostgreSQL connection string |
| `REDIS_URL` | `redis://...` | Redis broker, cache, and rate limiting URL |
| `VAULT_DIR` | `/data/vault` | Local persistent directory for file storage and SQLite WAL store |
| `MAX_FILE_SIZE_BYTES` | `524288000` (500 MB) | Maximum permitted upload file size |
| `MAX_PAGE_COUNT` | `500` | Maximum pages allowed per master PDF |
| `OCR_PAGE_TIMEOUT_SECONDS`| `45` | Maximum execution time allotted per page for OCR |
| `OCR_DEFAULT_DPI` | `300` | Raster rendering DPI for OCR analysis |
| `OCR_TILE_SIZE` | `2048` | Pixel dimension for large-format drawing tiles |
| `OCR_TILE_OVERLAP` | `150` | Overlap in pixels between adjacent raster tiles |
| `WORKER_NATIVE_CONCURRENCY`| `4` | Concurrency limit for native extraction tasks |
| `WORKER_OCR_CONCURRENCY` | `2` | Concurrency limit for OCR tasks |
| `WORKER_EXPORT_CONCURRENCY`| `2` | Concurrency limit for export slice tasks |
| `REQUIRE_AUTH` | `true` | Enforces passkey authentication gatekeeper across UI and API |
| `APP_ACCESS_PASSWORD` | `pdfpack2026` | System security passkey for workstation access |
| `DEFAULT_USER_ROLE` | `admin` | Default role issued on single-passkey login (`admin`, `safety_officer`, `engineer`) |
| `JWT_SECRET` | `CHANGE_ME_...` | Cryptographic secret for signing session tokens (HS256) |
| `ACCESS_TOKEN_EXPIRE_MINUTES`| `480` | Session duration (8 hours) |

---

## API Reference

All endpoints are versioned under `/api/v1`.

### Authentication & Workstation Access

#### Unlock Workstation (Login)
```http
POST /api/v1/auth/login
Content-Type: application/json
```
**Request Body:**
```json
{
  "password": "pdfpack2026",
  "remember_me": true
}
```
**Response Body (HTTP 200 OK + `Set-Cookie: pdfpack_session=...`):**
```json
{
  "success": true,
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "role": "admin",
  "message": "Workstation unlocked successfully."
}
```

#### Lock Workstation (Logout)
```http
POST /api/v1/auth/logout
```
Clears the `pdfpack_session` cookie (`Max-Age=0`) and terminates active session access.

#### Check Session Status
```http
GET /api/v1/auth/status
```
Returns `{ "authenticated": true, "role": "admin", "user_id": "pdfpack_engineer" }`.

---

### Document Ingestion & Telemetry

#### Quick Preview (Sub-50ms Thumbnail for Orientation Check)
```http
POST /api/v1/documents/quick-preview
Content-Type: multipart/form-data
```
Renders Page 1 as a 72 DPI thumbnail for pre-ingestion rotation confirmation with zero OCR overhead.

#### Initialize Chunked Upload Session
```http
POST /api/v1/documents/upload/init
Content-Type: application/json
```
**Request Body:**
```json
{
  "filename": "P_ID_Master_Set.pdf",
  "total_bytes": 104857600
}
```
Pre-allocates an isolated upload quarantine vault session and returns `upload_session_id`, `chunk_size_bytes` (5 MB), and `total_chunks`.

#### Upload Chunk
```http
POST /api/v1/documents/upload/chunk
Content-Type: multipart/form-data
```
Streams an individual chunk directly to vault storage with byte count verification and automatic resume capability.

#### Finalize Chunked Upload
```http
POST /api/v1/documents/upload/complete
Content-Type: application/json
```
**Request Body:**
```json
{
  "upload_id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "filename": "P_ID_Master_Set.pdf",
  "total_chunks": 20,
  "orientation": 0,
  "is_engineering_drawing": true
}
```
Concatenates chunks, verifies SHA-256 cryptographic checksum, creates the document record, and triggers the Two-Phase Decoupled Pipeline.

#### Direct Upload Master PDF (Fallback)
```http
POST /api/v1/documents/upload
Content-Type: multipart/form-data
```
Direct single-stream upload with binary `%PDF-` magic-byte validation and SHA-256 calculation.

#### Get Document Details
```http
GET /api/v1/documents/{document_id}
```
Returns document status, SHA-256 hash, page inventory, and route classifications (`NATIVE_DIGITAL`, `SCANNED_RASTER`, `HYBRID_MIXED`, `LARGE_DRAWING`).

#### Polling Progress Fallback
```http
GET /api/v1/documents/{document_id}/progress
```
Returns live pipeline progress percentages and status for non-SSE client fallbacks.

#### Stream Real-Time Pipeline Events (SSE)
```http
GET /api/v1/documents/{document_id}/events
Accept: text/event-stream
```
Streams monotonic progress updates (`UPLOADING` $\to$ `VALIDATING` $\to$ `INVENTORYING` $\to$ `EXTRACTING` $\to$ `READY_FOR_SEARCH`).

#### Render Sheet Preview Image
```http
GET /api/v1/documents/{document_id}/pages/{page_number}/preview?dpi=38
```
Returns a lightweight JPEG raster preview of the specified page for thumbnail rails.

#### Cancel Background Pipeline
```http
POST /api/v1/documents/{document_id}/cancel
```
Stops ongoing background OCR or extraction tasks for the active document.

#### Offload Document from Memory
```http
POST /api/v1/documents/{document_id}/offload
```
Evicts in-memory text regions and caches to free workstation RAM while keeping the master PDF safely stored in the vault.

#### Purge Document
```http
DELETE /api/v1/documents/{document_id}
```
Permanently removes the document, cached pages, indexed regions, and storage files.

---

### Multi-Modal Search & Verification

#### Execute Search
```http
POST /api/v1/documents/{document_id}/search
Content-Type: application/json
```

**Request Body:**
```json
{
  "query": "PT 001A",
  "search_type": "AUTO",
  "modes": [
    "EXACT_NATIVE",
    "EXACT_OCR",
    "NORMALIZED_VARIANT",
    "OCR_CONFUSION"
  ],
  "include_fuzzy": false,
  "case_sensitive": false,
  "proximity_distance": 100.0
}
```

**Response Body:**
```json
{
  "search_run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "query_normalized": "PT-001A",
  "total_hits": 2,
  "coverage_status": "FULL_COVERAGE",
  "unindexed_pages": [],
  "search_type_applied": "TAG",
  "execution_time_ms": 4.12,
  "hits": [
    {
      "page_number": 1,
      "match_tier": "EXACT_NATIVE",
      "matched_text": "PT-001A",
      "confidence": 1.0,
      "bbox": {
        "x": 142.5,
        "y": 512.0,
        "width": 64.2,
        "height": 10.8
      },
      "context_snippet": "SUCTION LINE TRANSMITTER PT-001A VERIFIED",
      "is_phrase": false,
      "matched_tokens": ["PT-001A"]
    }
  ]
}
```

#### Record Hit Verification Decision
```http
POST /api/v1/documents/{document_id}/verify-hit
Content-Type: application/json
```
**Request Body:**
```json
{
  "page_number": 2,
  "hit_text": "TI-001B",
  "user_decision": "ACCEPTED",
  "notes": "Verified against physical junction box schedule."
}
```
Records reviewer verification on optical lookalike or fuzzy candidate hits with verified server-side audit attribution.

---

### Lossless Work-Pack Slicing & Delivery

#### Request Work Pack Slice
```http
POST /api/v1/documents/{document_id}/export
Content-Type: application/json
```

**Request Body:**
```json
{
  "selected_pages": [3, 1],
  "preserve_order": true,
  "insert_manifest_cover": true,
  "allow_duplicates": false,
  "override_unindexed_warning": false,
  "override_reason": null
}
```
*Note: If unindexed pages are selected, `override_unindexed_warning: true` and an `override_reason` ($\ge 8$ chars) are required, and the caller must possess `safety_officer` or `admin` permissions.*

**Response Body:**
```json
{
  "export_id": "d3b07384-d113-4ec4-9d56-788e001f3f33",
  "status": "VALIDATED_AND_READY",
  "source_sha256": "4a5c68...9e",
  "output_sha256": "8f3b21...4a",
  "output_pages": 3,
  "integrity_verified": true,
  "download_url": "/api/v1/exports/d3b07384-d113-4ec4-9d56-788e001f3f33/download/PID_WorkPack_2p.pdf",
  "filename": "PID_WorkPack_2p.pdf",
  "expires_at": "2026-10-31T13:20:00Z",
  "warning_watermark_applied": false
}
```

#### Download Work Pack
```http
GET /api/v1/exports/{export_id}/download
GET /api/v1/exports/{export_id}/download/{filename}
```
Returns the validated PDF artifact with standardized headers:
- `Content-Disposition: attachment; filename="{DocStem}_WorkPack_2p.pdf"`
- `Content-Type: application/pdf`
- `Cache-Control: private, no-cache, no-store, must-revalidate`

---

## Testing & Verification

PDFpack includes a comprehensive test suite of **64 automated unit and integration tests** validating coordinate geometry, tag normalization, multi-modal search, OCR denoising, rotation invariance, lossless export verification gates, and security audit remediations.

### Generating the Synthetic Golden Corpus

The test suite uses synthetic test PDFs containing vector text, instrument tables, scanned rasters, and multi-page layouts:

```bash
PYTHONPATH="services/common/src:services/api/src:services/worker/src" \
python tests/generate_test_corpus.py
```

### Running the Test Suite

Execute the full suite using `pytest`:

```bash
PYTHONPATH="services/common/src:services/api/src:services/worker/src" \
pytest -v
```

### Test Suite Breakdown

| Test Module | Coverage Scope | Status |
| :--- | :--- | :---: |
| [`tests/test_coordinates.py`](tests/test_coordinates.py) | PDF points $\leftrightarrow$ pixels affine transforms, $0^\circ/90^\circ/180^\circ/270^\circ$ rotation matrices, CropBox offsets | **Passed (6/6)** |
| [`tests/test_normalizer.py`](tests/test_normalizer.py) | Alphanumeric negative lookaround boundaries, delimiter invariance, search type auto-detection | **Passed (5/5)** |
| [`tests/test_matching.py`](tests/test_matching.py) | 5-Tier match hierarchy classification, OCR optical lookalike confusion classes, fuzzy edit distance | **Passed (6/6)** |
| [`tests/test_powerful_search.py`](tests/test_powerful_search.py) | Multi-word phrase bounding box unions, Boolean RPN evaluation, `NEAR/N` proximity, wildcards, regex | **Passed (6/6)** |
| [`tests/test_lossless_export.py`](tests/test_lossless_export.py) | Byte-stream preservation, Two-Phase Verification Gate, tampered hash rejection, custom page reordering | **Passed (4/4)** |
| [`tests/test_ocr_and_native.py`](tests/test_ocr_and_native.py) | PyMuPDF vector text extraction, table cell preservation, Tesseract 4-angle OCR pipeline | **Passed (3/3)** |
| [`tests/test_api_endpoints.py`](tests/test_api_endpoints.py) | Upload, chunked multipart intake, fast thumbnail preview, SSE progress, search, and export delivery | **Passed (7/7)** |
| [`tests/test_advanced_search_scope.py`](tests/test_advanced_search_scope.py) | ISA-5.1 balloon grammar disambiguation, CAD redline extraction, table row composites, image extraction | **Passed (4/4)** |
| [`tests/test_rotation_and_advanced_search.py`](tests/test_rotation_and_advanced_search.py) | Multi-angle rotation invariance, vertical piping phrase matching, universal symbol searches | **Passed (6/6)** |
| [`tests/test_level_up_scale_and_speed.py`](tests/test_level_up_scale_and_speed.py) | CAD fragmented glyph stitching, corrupted font handling, sub-50ms 1000-page search scaling | **Passed (3/3)** |
| [`tests/test_safeguards_and_loopholes.py`](tests/test_safeguards_and_loopholes.py) | Hard fail-closed export gates, chunk upload boundary validation, provenance covers, durable persistence | **Passed (6/6)** |
| [`tests/test_security_audit_remediation.py`](tests/test_security_audit_remediation.py) | Safety officer override gate, tenant isolation, ReDoS protection, magic bytes, server-side attribution | **Passed (8/8)** |
| **Total Automated Tests** | **64 / 64 Passed** | **100% Green** |

---

## Air-Gap Security & Network Isolation

PDFpack is designed from the ground up for strict air-gap compliance and industrial security:

1. **Docker Worker Network (`internal: true`)**: The `pdfpack_worker_net` Docker bridge network is configured without a default gateway, preventing worker containers from initiating or receiving traffic to/from the external internet.
2. **Capability Drops & Security Options**: Nginx and worker containers run with `cap_drop: ALL` and `security_opt: [no-new-privileges:true]`.
3. **Read-Only Filesystem & Memory Scratch**: Production containers execute with read-only root filesystems and volatile, memory-backed `tmpfs` mounts (`/tmp:rw,noexec,nosuid`) to prevent unauthorized file execution.
4. **Self-Contained Frontend Assets**: All CSS tokens, fonts, and icons are bundled locally in the Next.js build. Zero web requests are made to Google Fonts, FontAwesome, or public CDNs.
5. **Passkey Perimeter Gatekeeper & Role-Based Access Control**:
   - The workstation is protected by a single-passcode login gatekeeper (`APP_ACCESS_PASSWORD`), verified in constant time (`hmac.compare_digest` / `secrets.compare_digest`) to prevent timing side-channel attacks.
   - Next.js Edge Middleware intercepts unauthenticated routes and redirects to `/login`.
   - FastAPI enforces authentication on all `/api/v1/documents/*`, `/api/v1/search/*`, and `/api/v1/exports/*` endpoints via HMAC-SHA256 session cookies (`pdfpack_session`) or Bearer tokens.
   - Redis-backed rate limiting automatically locks out any client IP for 5 minutes after 5 consecutive failed attempts.
   - The UI header includes an on-demand **Lock** button to instantly lock the terminal when stepping away.
6. **Multi-Tenant Isolation & IDOR Protection (`SEC-04`)**: All document lookups, searches, and export dispatches enforce organization-level scoping.
7. **Two-Tier Fail-Closed Process Safety Override (`SEC-01`)**: Exporting sheets with unindexed or warning coverage strictly requires authenticated `safety_officer` or `admin` authorization with a detailed justification ($\ge 8$ chars).
8. **ReDoS Attack Protection (`SEC-06`)**: Query strings and regex patterns are vetted against exponential backtracking vulnerabilities with safe lookarounds.
9. **Magic-Byte Binary Validation (`SEC-08`)**: All direct and chunked file uploads are validated for the mandatory `%PDF-` binary magic bytes prior to processing.
10. **Verified Server-Side Audit Attribution (`SEC-09`)**: All verification actions and safety overrides bind the reviewer's authenticated identity and role from the JWT token, preventing client-side forgery.

---

## License

This project is licensed under the [MIT License](LICENSE).
