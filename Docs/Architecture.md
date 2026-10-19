# ARCHITECTURE RULES (PDFpack — Engineering PDF Search & Work-Pack Export)

## Project Scope

* This is the **PDFpack** application — a provenance-first, deterministic PDF search and reviewed work-pack export system for engineering environments.
* Designed for **private / air-gapped deployment** on a single-host Docker Compose or private Kubernetes cluster.
* No LLM, cloud OCR, or third-party SaaS in any critical path. All infrastructure is self-hosted and open-source:
  * **Native PostgreSQL 16** — durable metadata, jobs, audit, outbox
  * **MinIO Object Storage** — immutable source PDFs, derivatives, and exports (Content-Addressable Storage)
  * **Redis + Celery** — durable job queue with dead-letter handling and outbox-driven dispatch
  * **FastAPI** — API / control plane with versioned endpoints, tenant authorization, and SSE
  * **Next.js 15** — industrial reviewer workstation (browser-side, no cloud fonts or CDNs)
* Production readiness is earned by acceptance-test evidence on the actual deployment profile — not by architectural claim.

---

# Core Architecture Principles

## 1. Provenance-First & Air-Gapped Architecture

The application uses:

* **FastAPI** (Python) as the API / control plane — versioned, tenant-aware, no parser logic in the request process
* **Celery worker fleet** — separated queues for native extraction, OCR, and export assembly
* **Local containerized infrastructure** — zero external internet dependencies in the processing plane

### Rules

* Every search result identifies document version, processing run, page, region, extraction method, and geometry.
* OCR candidates are **never silently promoted** to exact matches. Tier distinctions are always visible.
* Partial or failed coverage is surfaced explicitly — a no-hit on an incomplete document means **"no indexed match found"**, never "tag absent."
* Source bytes are immutable after finalization — identified by SHA-256 and verified on every retrieval.
* Public cloud CDNs are banned. All assets are served from the local Nginx / MinIO setup.

---

## 2. Backend Strategy

PDFpack does NOT use shared serverless platforms or external cloud backends.

```txt
FastAPI (Control Plane) + Native PostgreSQL + Celery Workers + MinIO = Backend Layer
```

### Responsibilities

| Layer | Responsibility |
| --- | --- |
| **FastAPI API** | Auth, tenant checks, upload lifecycle, search, selection, export orchestration |
| **Native PostgreSQL 16** | Durable metadata, jobs, audit log, outbox events — source of truth |
| **MinIO Object Storage** | Quarantine, immutable source PDFs, derivatives, export artifacts (SHA-256 keyed) |
| **Celery + Redis** | Durable job delivery, at-least-once dispatch, heartbeat leases, dead-letter queuing |
| **Nginx** | Reverse proxy, TLS termination, request limits, unbuffered SSE streaming |
| **Next.js 15 Frontend** | Upload UI, PDF viewer, evidence overlays, page selection, export trigger |
| **Reconciler** | Detects expired leases, missing objects, orphan artifacts, DB/object mismatches |

---

# Tech Stack

| Layer | Technology | Notes |
| --- | --- | --- |
| **API Framework** | FastAPI (Python 3.12+) | Async, versioned `/api/v1`, Pydantic V2 schemas |
| **Database** | PostgreSQL 16 | GIN / pg_trgm indexes, Row-Level Security, time-partitioned audit log |
| **Database Driver** | asyncpg / SQLAlchemy 2.0 Async | Async engine, pooled connections |
| **Object Storage** | MinIO (Self-Hosted, S3-Compatible) | SHA-256 CAS, no admin credentials in workers |
| **Job Queue** | Celery + Redis | Durable delivery, acknowledgements, bounded retries, dead-letter |
| **PDF Parsing** | PyMuPDF (fitz) | Native text and span extraction, sandbox process |
| **OCR Engine** | Tesseract 5 | Pinned local language packs, PSM 11/12, tiled multi-angle |
| **Export Assembly** | QPDF / PyMuPDF | Page slice, output validation, SHA-256 manifest |
| **Frontend Framework** | Next.js 15 App Router | 4-pane workstation layout, standalone Node build |
| **UI State** | Zustand | Workstation store — selection, evidence, viewer state |
| **PDF Viewer** | PDF.js | High-DPI canvas + SVG evidence overlays |
| **Reverse Proxy** | Nginx | `proxy_buffering off` for SSE, TLS, rate limiting |
| **Hosting** | Docker Compose (single-host) / Kubernetes (private cluster) | Air-gap compatible |

---

# System Topology

```txt
Browser (Next.js 15 + PDF.js)
  | HTTPS, authenticated API, SSE
  v
Nginx (Reverse Proxy)
  → TLS termination, request limits, headers, unbuffered SSE
  v
FastAPI (Control Plane — /api/v1)
  ├── AuthN/AuthZ, upload sessions, quotas, search, selection, export requests
  ├── PostgreSQL 16: metadata, jobs, audit_log, outbox_events
  ├── MinIO: quarantine, immutable source, derivatives, exports
  └── Redis / Celery dispatcher (outbox-driven)
         v
   Processing Plane (Celery Worker Fleet)
     ├── native queue  → inventory + native text extraction workers
     ├── ocr queue     → raster / tiled Tesseract OCR workers
     └── export queue  → page-slice assembly + validation workers

Host firewall / cluster policy:
  → default-deny worker egress (IPv4 + IPv6)
  → only narrow broker/storage paths permitted
```

---

# Network Segmentation & Egress Controls

### Rules

* **Ingress:** Nginx reverse proxy only. Only configured HTTPS ports are published.
* **Application:** API connects to PostgreSQL, Redis, and MinIO through narrow, policy-driven paths.
* **Worker data access:** Workers receive only the endpoints and credentials required for their assigned task. No admin MinIO credentials in workers — job-scoped read-only source access only.
* **Worker execution:** Parser/OCR subprocesses run in a sandboxed process with no general egress. Use separate worker namespace/VM or Kubernetes NetworkPolicy + host firewall enforcement.
* **Management:** Separate authenticated, logged administrative path — not reachable from parser processes.

### Required Controls

* Default-deny outbound **IPv4 and IPv6** for all processing workloads at host firewall or cluster policy.
* No host networking, privileged mode, Docker socket, host PID/IPC, or broad host mounts.
* Do not rely on `internal: true` alone — verify routes and packet behavior in the actual runtime.
* Test DNS, IPv4/IPv6, host gateway, WAN, metadata endpoints, and unauthorized ports from every worker class. Unexpected egress is a **release blocker**.
* Offline installation requires host egress controls, offline image/package transfer, verified checksums, and disabled external telemetry.

---

# Project Structure

```txt
PDFpack/
├── Docs/
│   └── Architecture.md                  # Approved Architectural Specification
├── docker/
│   ├── docker-compose.yml               # Unified Local Dev & Air-Gap Deployment Compose
│   ├── nginx/
│   │   ├── Dockerfile
│   │   └── nginx.conf                   # Reverse proxy with unbuffered SSE streaming
│   ├── postgres/
│   │   └── init.sql                     # PostgreSQL 16 schema with GIN trigram indexes
│   ├── api/
│   │   └── Dockerfile                   # FastAPI Gateway Container
│   └── worker/
│       └── Dockerfile                   # Celery Worker (PyMuPDF + Tesseract 5 + QPDF)
├── services/
│   ├── common/                          # Shared Domain Models, Coordinate Math & Utils
│   │   └── src/pdfpack_common/
│   │       ├── coordinates.py           # Affine Transform Engine (PDF Points <-> Pixels)
│   │       ├── normalizer.py            # Tag Tokenizer, Permutation & Boundary Regex
│   │       ├── matching.py              # 5-Tier Result Hierarchy & Confusion Logic
│   │       └── models.py               # Pydantic V2 Schemas & Database Enums
│   ├── api/                             # FastAPI Orchestration Gateway
│   │   └── src/pdfpack_api/
│   │       ├── main.py                  # Lifespan, CORS, Middleware & Error Handlers
│   │       ├── config.py                # Pydantic Settings from .env
│   │       ├── database.py              # Asyncpg / SQLAlchemy 2.0 Async Engine
│   │       ├── storage.py               # MinIO S3 Chunked Streaming Vault Client
│   │       ├── events.py                # Redis Pub/Sub & SSE Stream Generator
│   │       └── routes/
│   │           ├── documents.py         # Upload, Progress, Metadata & Status
│   │           ├── search.py            # Deterministic Search & Boundary Filter
│   │           └── export.py            # Lossless Slice Dispatch & Integrity Check
│   └── worker/                          # Distributed Celery Worker Fleet
│       └── src/pdfpack_worker/
│           ├── celery_app.py            # Queue Routing (native, ocr, export)
│           ├── tasks/
│           │   ├── inventory.py         # MediaBox, Route Classifier, Font Analysis
│           │   ├── native.py            # PyMuPDF Vector Text & Span Extraction
│           │   ├── ocr.py               # Tiled Multi-Angle Tesseract Engine (PSM 11/12)
│           │   └── export.py            # Page Slicer & Validator (QPDF/PyMuPDF)
│           └── pipeline.py              # Job Lifecycle Coordinator & Fail-Closed Guard
├── frontend/                            # Next.js 15 Industrial Reviewer Workstation
│   └── src/
│       ├── app/
│       │   ├── layout.tsx
│       │   └── page.tsx                 # 4-Pane Workstation Layout
│       ├── components/
│       │   ├── ThumbnailRail.tsx        # Virtualized 200+ Page Navigation
│       │   ├── PdfViewport.tsx          # High-DPI Canvas + SVG Pulsing Highlights
│       │   ├── SearchConsole.tsx        # Tag Input, Mode Toggles, Real-Time SSE
│       │   ├── EvidenceMatrix.tsx       # 5-Tier Hit Cards with Confidence Badges
│       │   ├── WorkPackManifest.tsx     # Selected Pages Drawer & Export Trigger
│       │   └── FailClosedAlert.tsx      # Unindexed Page Diagnostic Warning Drawer
│       └── store/
│           └── useWorkstationStore.ts   # Zustand State Management
└── tests/
    ├── conftest.py
    ├── corpus/                          # Golden Test PDFs (Native, Scans, A0 Drawings)
    ├── test_coordinates.py              # Affine Math & Rotation Verification
    ├── test_search_boundaries.py        # Strict Tag Boundaries & Confusion Tests
    ├── test_lossless_export.py          # Page-Level Stream Preservation Tests
    └── test_fail_closed_pipeline.py     # Worker Crash & Timeout Recovery Tests
```

---

# Data Model & Tenancy Architecture

## Database Ownership

PostgreSQL 16 is the **sole source of truth**. User-owned rows carry `tenant_id`; authorization is checked against document ownership/membership. Row-Level Security is enabled as defense-in-depth.

## Core Tables & Entity Hierarchy

```mermaid
erDiagram
    TENANTS ||--o{ USERS : "has members"
    TENANTS ||--o{ DOCUMENTS : "owns"
    DOCUMENTS ||--o{ DOCUMENT_VERSIONS : "versioned by"
    DOCUMENT_VERSIONS ||--o{ PROCESSING_RUNS : "processed in"
    PROCESSING_RUNS ||--o{ DOCUMENT_PAGES : "inventories"
    DOCUMENT_PAGES ||--o{ TEXT_REGIONS : "contains"
    TEXT_REGIONS ||--o{ TAG_CANDIDATES : "yields"
    DOCUMENT_VERSIONS ||--o{ SELECTIONS : "selected from"
    SELECTIONS ||--o{ SELECTION_ITEMS : "ordered by"
    SELECTIONS ||--o{ EXPORTS : "frozen into"
    JOBS ||--o{ AUDIT_EVENTS : "logged in"
    JOBS ||--o{ OUTBOX_EVENTS : "dispatched via"
```

### Key Entities

| Entity | Description |
| --- | --- |
| `tenants`, `users`, `tenant_memberships`, `roles` | Identity & access |
| `documents` | Logical document identity, tenant, display name, lifecycle |
| `document_versions` | Immutable source key, SHA-256, bytes, upload metadata |
| `processing_runs` | Source version, pipeline/config hash, status, timestamps, coverage |
| `document_pages` | Per-run inventory, geometry, route, page status |
| `text_regions` | Page/run/region, raw & normalized text, source kind, engine, confidence, bbox |
| `tag_candidates` | Extracted tag, candidate canonical form, match method, review state |
| `jobs` | Type, idempotency key, attempt, lease, retry schedule, error classification |
| `selections` / `selection_items` | Ordered pages, source version, revision |
| `exports` | Request, frozen selection, state, object key, checksum, validation report |
| `audit_events` | Append-only actor / action / object / time / context |
| `outbox_events` | Committed domain events awaiting broker / SSE delivery |

### Integrity Rules

* Composite constraints prevent a region or selection item referencing a page from another document/version/run.
* Tenant consistency is enforced in foreign keys — not just application code.
* A deduplicated blob never transfers authorization between tenants.
* A completed processing run is **immutable**. Reprocessing creates a new run; search/export always name the run.
* Soft delete is distinct from retention deletion.

---

# Upload & PDF Intake Flow

## Dual Ingestion Protocol: Chunked Multipart & Direct Stream

PDFpack supports two complementary ingestion methods to handle everything from individual single-sheet spec sheets up to massive 500 MB multi-drawing packages without memory spikes or network timeouts:

### 1. Resumable Chunked Multipart Ingestion (Optimized for Large Files & Unstable Networks)

```txt
Client Browser
  │
  ├── 1. POST /api/v1/documents/upload/init
  │      ├── Validates filename, MIME type, and size limits (default: 500 MB)
  │      └── Pre-allocates isolated session vault storage in quarantine
  │
  ├── 2. Parallel Chunk Streaming (5 MB chunks with client-side retry & checksums)
  │      PUT /api/v1/documents/upload/chunk?session_id={id}&chunk_number={n}&total_chunks={N}
  │      └── Appends sequentially without buffering entire file in server RAM
  │
  └── 3. POST /api/v1/documents/upload/complete
         ├── Concatenates chunks and verifies final cryptographic SHA-256 digest
         ├── Sets POSIX 0400 read-only file permissions in vault
         └── Triggers Two-Phase Decoupled Ingestion Pipeline
```

### 2. Direct Monolithic Streaming (Backward-Compatible)

```txt
Client Browser
  └── POST /api/v1/documents/upload (multipart/form-data)
      ├── Memory-bounded chunked spooling directly to disk vault
      └── Automatically computes SHA-256 on the fly
```

### Two-Phase Decoupled Ingestion & Progressive Viewer Unlock

To eliminate the traditional EPC bottleneck where reviewers must wait minutes for multi-page OCR before viewing a document, PDFpack enforces a **Two-Phase Decoupled Pipeline**:

```txt
┌──────────────────────────────────────────────────────────────────────────────────┐
│ Phase 1: Fast Inventory & Workstation Unlock (< 500 ms)                          │
├──────────────────────────────────────────────────────────────────────────────────┤
│ 1. Validate PDF header, cross-reference (XREF) table, and encryption status.     │
│ 2. Enumerate page count, dimensions (points), rotation, and initial route class. │
│ 3. Persist document record and return early metadata to client.                  │
│ 4. Workstation Immediately Unlocks: Reviewer can pan, zoom, browse pages,        │
│    and select sheets while extraction proceeds asynchronously.                   │
└────────────────────────────────────────┬─────────────────────────────────────────┘
                                         │
                                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ Phase 2: Bounded-Concurrency Parallel Page Extraction (Background Pipeline)       │
├──────────────────────────────────────────────────────────────────────────────────┤
│ 1. Concurrency-Bounded Execution: Pages are processed using an async worker pool │
│    bounded by asyncio.Semaphore(4) to prevent CPU and memory exhaustion.         │
│ 2. Fast-Path Separation: Native digital pages extract vector text in milliseconds│
│    and are immediately marked INDEXED, while scanned/dense pages enter the       │
│    isolated multi-angle Tiled OCR engine.                                        │
│ 3. Monotonic Progress Broadcast: Real-time progress is streamed via SSE          │
│    (/events) and persisted to database, updating UI telemetry bars.              │
│ 4. Completion: Document status transitions to READY_FOR_SEARCH upon completion.  │
└──────────────────────────────────────────────────────────────────────────────────┘
```

### Intake Validation & Anti-Exploit Rules

* Parse PDF structures in bounded sandboxes — never in the critical API routing threads.
* Detect PDF encryption; request passwords through an ephemeral workflow and never persist or log raw credentials.
* Quarantine malformed, polyglot, unsupported, or policy-disallowed files.
* Bound CPU time, wall-clock time, memory consumption, file descriptors, object count, recursion depth, decompressed stream size, and output artifacts.
* Treat embedded JavaScript actions, launch actions, file attachments, and PostScript execution streams as untrusted — strip or ignore active payloads.
* Vault source files are immutable upon completion (`0400` read-only); verify cryptographic SHA-256 digest on every read.

---

# Processing Pipeline

## Page Route Classification

| Route | Meaning | Processing Characteristics |
| --- | --- | --- |
| `NATIVE_DIGITAL` | Meaningful native vector glyph stream available | Sub-10ms extraction per page; extracts exact character bounding boxes directly from font descriptors. |
| `SCANNED_RASTER` | Little/no native vector text; raster image dominates | Directs to 4-angle Tesseract 5 OCR engine with deskewing and character-confusion mapping. |
| `HYBRID_MIXED` | Native vector text plus raster images or missing regions | Executes native vector pass first, followed by selective OCR on non-text bounding boxes. |
| `LARGE_DRAWING` | Giant page dimensions (e.g. A0/A1 > 2048 pt) or high density | Enters Tiled OCR engine (2048×2048 tiles with 150 px overlap) to prevent memory allocation faults. |
| `UNKNOWN/REVIEW` | Conflicting signals or inventory failure | Flags for manual review with fail-closed coverage diagnostics. |

Routes are heuristics, not truth. Native extraction and OCR may both run on the same page.

## Processing Stages & Concurrency Architecture

```txt
1. Fast Inventory & Page Registry          [< 500ms; unlocks UI viewer]
2. Bounded Concurrency Worker Pool         [asyncio.Semaphore(4) / Celery]
   ├── Native Vector Extraction            [PyMuPDF span / word glyph text + bboxes]
   └── Tiled Industrial OCR                [4-angle Tesseract 5, Otsu thresholding, 150px tile overlap]
3. Multi-Angle & Character Disambiguation   [O/0, I/1/L, S/5 confusion matrix scoring]
4. Spatial Proximity & ISA-5.1 Clustering   [Vertical balloon grouping, boundary protection]
5. Deduplication & Immutable Provenance     [Every character linked to source page, bbox & engine]
6. Transactional Database Commit            [PostgreSQL 16 with GIN pg_trgm indices]
7. Monotonic Telemetry & Status Broadcast   [SSE bus + UI Header/Footer real-time sync]
```

### Resource Governance

* Per-job and global limits: raster DPI (default 300 DPI), total pixels, tile width/height (2048×2048), concurrent OCR processes (`WORKER_OCR_CONCURRENCY=2`), CPU and wall-clock deadlines, scratch quota, queue depth, tenant concurrency.
* Tile size (default benchmark: 2048×2048 with 150 px overlap) guarantees zero seam loss on tags traversing grid cuts while maintaining strict resident memory bounds.
* Scratch files reside in ephemeral tmpfs with strict POSIX permissions; complete lifecycle cleanup triggers on success, failure, timeout, or user cancellation.

## Non-Overlapping Telemetry & UI Separation

To guarantee optimal readability on compact engineering laptops and split-screen workstations:
* **PDF Viewport**: Reserved exclusively for high-DPI rendering, pan/zoom canvas, and coordinate highlight overlays. Cluttered progress bars, chunk telemetry, and diagnostic logs are completely removed from the viewport to prevent element overlap.
* **Header Telemetry**: Compact real-time badge (`Indexing: X%` with animated spinner) maintains global progress visibility alongside search and file identity controls.
* **Footer Status Bar**: Full-width persistent telemetry strip displaying detailed stage names (`Indexing: INDEXING PAGES (3/7) (42%)`), cryptographic SHA-256 hash, and active deterministic pipeline assurance.

## Page & Run Lifecycle States

| Scope | States |
| --- | --- |
| **Page** | `PENDING` → `INVENTORYING` → `NATIVE_DONE` → `OCR_PENDING` → `OCR_DONE` → `INDEXED` / `PARTIAL_WARNING` / `FAILED` / `SKIPPED_POLICY` / `CANCELLED` |
| **Run / Document** | `UPLOADING` → `VALIDATING` → `INVENTORYING` → `EXTRACTING` → `READY_FOR_SEARCH` / `COMPLETED_WITH_WARNINGS` / `FAILED` / `CANCELLED` |

---

# Search Architecture

## Powerful Multi-Modal Search Modes

PDFpack implements a deterministic, multi-modal search engine designed specifically for engineering drawings, technical specifications, and P&ID diagrams:

| Search Mode | Trigger / Syntax | Description & Capabilities |
| --- | --- | --- |
| `TAG` | Alphanumeric tag (e.g. `PT 001A`, `10-FV-102B`) | Deterministic industrial tag search with hard boundary protection, canonical permutation variants, and 5-tier classification. |
| `PHRASE` | Quoted string or multi-word natural query (e.g. `"FEEDWATER CONTROL VALVE"`) | Spatial line and reading-order sequence reassembly across word bounding boxes. Synthesizes an exact union bounding box. |
| `BOOLEAN` | `AND`, `OR`, `NOT`, `( )` (e.g. `TRANSMITTER AND CALIBRATION`) | Evaluates boolean expression per page using Shunting-yard RPN. Yields all positive matching occurrences satisfying the expression. |
| `PROXIMITY` | `NEAR/N` (e.g. `SUCTION NEAR/100 TRANSMITTER`) | Spatial Euclidean distance evaluation between bounding box centers ($\le N$ PDF points) on the same page. |
| `WILDCARD` | `*` and `?` (e.g. `PID-*`, `*001A`, `TI-?001`) | Fast pattern matching with strict word boundary enforcement against prefix/suffix alphanumeric leakage. |
| `REGEX` | `/pattern/` or `regex:pattern` (e.g. `/PID-\d+/`) | Sandboxed regular expression execution directly against extracted page text and region streams. |
| `AUTO` | Default mode | Automatically inspects query syntax and transparently dispatches to the most appropriate engine. |

## 5-Tier Match Hierarchy

Every match is classified into a strict hierarchy with deterministic confidence scoring:

| Tier | Enum Key | Confidence | Description |
| --- | --- | --- | --- |
| 1 | `EXACT_NATIVE` | 1.00 | Exact match in digital vector text glyphs with sub-millimeter coordinates. |
| 2 | `EXACT_OCR` | 0.95 | Exact match extracted via multi-angle tiled OCR (Tesseract PSM 11). |
| 3 | `NORMALIZED_VARIANT` | 0.90 | Match across whitespace, capitalization, or delimiter variants (`PT-001A` vs `PT 001A`). |
| 4 | `OCR_CONFUSION` | 0.75 | Optical lookalike confusion classes (`O/0`, `I/1/L`, `S/5`, `B/8`, `Z/2`) — highlighted as candidates, never conflated. |
| 5 | `FUZZY_CANDIDATE` | 0.50 | Stem Levenshtein edit distance $\le 1$ for defect discovery and degraded drawings. |

### Identifier Boundary Rule, Spatial Reassembly & Enclosed Geometry

* **Strict Negative Lookarounds:** Querying `PT 001A` strictly rejects `PT 001AB`, `10PT 001A`, or `PT 001A-1`.
* **Spatial Phrase Union:** Multi-word phrases are dynamically assembled across adjacent word boxes using reading flow and baseline height alignment ($\Delta y \le 0.8 \times \text{height}$). The resulting hit receives a single cohesive bounding box spanning all words.
* **Vertical Balloon / Bubble Tag Stacking (ISA-5.1):** P&ID instrument bubbles with vertically stacked tokens (e.g. top functional identifier `PT` directly above bottom loop number `001A`) are automatically detected via horizontal center alignment ($|\Delta c_x| \le 0.9 \times w_{\max}$) and vertical proximity. Synthesizes compound tag regions (`PT-001A`) with unified circular bounding box highlights.
* **Table & Schedule Cell Preservation:** Native extraction leverages `page.find_tables()` and multi-line block reassembly to index entire table cells and schedule rows as continuous searchable entities without losing column coordinates.
* **Circle & Gridline OCR Denoising:** Applies dual-PSM passes (`--psm 11` for sparse drawing callouts + `--psm 6` for enclosed blocks/cells) and morphological line-thinning filters (`ImageFilter.MaxFilter(3)`) to dissolve 1-pixel circular balloon borders and gridlines before character recognition.
* **4-Quadrant Multi-Angle OCR:** Worker OCR engine executes 4-angle rotation passes ($0^\circ, 90^\circ, 180^\circ, 270^\circ$) to index text along any isometric pipe direction.
* **Fail-Closed Coverage Auditing:** Search responses audit page-level indexing completion. If any page is unindexed, `coverage_status` is marked as `PARTIAL_WARNING` with the list of `unindexed_pages`.

## Search API Contracts

### Request Payload (`POST /api/v1/documents/{doc_id}/search`)
```json
{
  "query": "\"FEEDWATER CONTROL VALVE\"",
  "search_type": "AUTO",
  "modes": ["EXACT_NATIVE", "EXACT_OCR", "NORMALIZED_VARIANT", "OCR_CONFUSION"],
  "include_fuzzy": false,
  "case_sensitive": false,
  "proximity_distance": 100.0
}
```

### Response Payload
```json
{
  "search_run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "query_normalized": "\"FEEDWATER CONTROL VALVE\"",
  "total_hits": 1,
  "coverage_status": "FULL_COVERAGE",
  "unindexed_pages": [],
  "search_type_applied": "PHRASE",
  "execution_time_ms": 3.42,
  "hits": [
    {
      "page_number": 2,
      "match_tier": "EXACT_NATIVE",
      "matched_text": "FEEDWATER CONTROL VALVE",
      "confidence": 1.0,
      "bbox": { "x": 182.4, "y": 648.2, "width": 164.8, "height": 11.5 },
      "context_snippet": "PHRASE [FEEDWATER CONTROL VALVE] RECORDED ON PAGE 2",
      "is_phrase": true,
      "matched_tokens": ["FEEDWATER", "CONTROL", "VALVE"]
    }
  ]
}
```

---

# Data Fetching & Mutation Architecture

## Read Flow

```txt
FastAPI Route Handler
  → requireTenantAuth()           ← tenant + document ownership check
  → asyncpg / SQLAlchemy query    ← explicit column selects (SELECT * is banned)
  → Pydantic V2 response schema   ← typed, validated output
```

## Mutation Flow

```txt
Client Request (JSON)
  → FastAPI Route Handler
  → requireTenantAuth()           ← tenant + document authorization gate
  → Pydantic V2 structural validation
  → PostgreSQL transaction (asyncpg)
  → Outbox event committed in same transaction
  → SSE / Celery dispatcher picks up outbox event
  → UI update via SSE stream
```

* Raw database exceptions must never leak to the client. Map Postgres error codes to clear, actionable messages.
* Idempotency keys are required for upload finalization, processing requests, and export creation.
* Never expose storage paths, stack traces, parser secrets, or worker credentials in API responses.

---

# Authentication & Authorization

## Auth Model

* All endpoints are versioned (`/api/v1`) and enforce tenant/document/object authorization.
* `tenant_id` is validated server-side on every request — UI filters are not a security boundary.
* Row-Level Security is enabled in PostgreSQL as defense-in-depth. Pooled-connection tenant context switching is tested.

## Download Authorization

* Authenticated streaming or short-lived signed URLs scoped to one object/method.
* Expiry and revocation behavior must be documented.
* Never expose a temporary or unvalidated export object.

---

# Real-Time Events (SSE)

## Event Pipeline

```txt
Processing Worker (Celery)
  → DB commit (page/run state change)
  → Outbox event row committed in same transaction
  → Dispatcher picks up outbox event
  → SSE stream generator (FastAPI EventSource)
  → Browser (Next.js SearchConsole / WorkPackManifest)
  → UI update (non-blocking)
```

### SSE Rules

* Persist events with monotonic sequence/event ID.
* Reconnect with `Last-Event-ID`; replay or return current snapshot when event retention has expired.
* Events carry state/progress and identifiers — never large OCR excerpts.
* Progress is advisory; DB state is authoritative.
* Nginx must proxy SSE paths with `proxy_buffering off` and `X-Accel-Buffering: no`.

---

# Export & Selection Integrity

## Export Procedure

```txt
1. Authorize actor, tenant, document, source version, and pages
2. Validate every page belongs to the frozen source version
3. Create durable export job + snapshot manifest
4. Retrieve immutable source and verify SHA-256
5. Assemble selected pages with QPDF / PyMuPDF
6. Write to temporary private MinIO key
7. Independently parse output: verify page count/order, geometry, rotation, source mapping
8. Check annotations/forms/layers/links against documented policy
9. Compute output SHA-256 and validation report
10. Publish metadata/artifact atomically only after all checks pass
```

### Fidelity Terms

| Term | Meaning |
| --- | --- |
| **Source-byte preservation** | Original upload remains unchanged and hash-identical |
| **Page-content fidelity** | Selected pages retain expected visible/vector content within validated library behavior |
| **Feature preservation** | Annotations, forms, layers, bookmarks, links, signatures may change — disclosed per policy |

* A sliced PDF is a new file with a different hash. **Never call reconstructed output "byte-level lossless."**
* Signatures may become invalid after extraction/rewrite — warn or reject per policy.
* No export is `READY` until artifact and manifest are committed. Failures leave no downloadable artifact.

### Export Manifest Fields

Export ID/time, tenant/actor/audit ID, source document/version/hash, processing run and pipeline/config versions, ordered page list, selection revision, export library/runtime version, output hash/size, validation checks/results/warnings, and fidelity limitations.

### Work Pack Download & Delivery Contract

To prevent download regressions and ensure high availability in air-gapped environments, the system strictly enforces the following delivery contract:

1. **RFC 6266 / RFC 5987 Header Standardization**:
   * All `/api/v1/exports/{id}/download` and `/api/v1/exports/{id}/download/{filename}` endpoints must return:
     * `Content-Disposition: attachment; filename="{clean_name}.pdf"; filename*=UTF-8''{quoted_name}.pdf`
     * `Content-Type: application/pdf`
     * `Cache-Control: private, no-cache, no-store, must-revalidate`
   * The `.pdf` file extension is mandatory and strictly normalized.

2. **Dual-Mode Client Download Resilience**:
   * **Primary Delivery (Blob Streaming)**: The frontend executes a programmatic `fetch()` GET request for the PDF binary, wraps it into a same-origin `blob:` URL (`URL.createObjectURL`), and programmatically triggers the download. This prevents:
     * Browser cross-origin download blocking when accessed via reverse proxies or varying ports.
     * React DOM mutation races where `setState` during anchor `onClick` cancels native browser download events.
     * Silent download failures, by catching HTTP errors (404/500) and presenting actionable diagnostic alerts.
   * **Secondary Fallback (Direct Browser Link)**: A direct anchor link is provided alongside programmatic streaming for manual or automated recovery.

3. **Storage & Worker Resilience**:
   * The API export download endpoint must verify both the in-memory cache and local vault storage (`settings.VAULT_DIR / "exports" / f"{export_id}.pdf"`).
   * Even if container memory is cleared or workers restart, valid export artifacts on disk remain immediately downloadable.

4. **Workstation Document Rehydration**:
   * The active `document_id` must synchronize to URL query parameters (`?documentId=<uuid>`) and local storage.
   * On page reload or navigation, the workstation automatically rehydrates the document from `GET /api/v1/documents/{id}`, preventing blank workstation resets.

---

# Durable Jobs & Recovery

## Job State Machine

```txt
CREATED → QUEUED → RUNNING → SUCCEEDED
                ↓
         RETRY_WAIT → QUEUED
                ↓
         FAILED_FINAL → DEAD_LETTER
                ↓
         CANCEL_REQUESTED → CANCELLED
```

### Rules

* Commit job row and outbox event in **one PostgreSQL transaction**.
* Dispatcher rebuilds messages from outbox and queued rows — broker loss does not erase job state.
* Worker claims a lease and heartbeats; expired leases are reclaimed by the Reconciler.
* Write artifacts to run-scoped temporary keys, verify, then commit metadata atomically.
* Retry transient failures only — exponential backoff + jitter, bounded attempts.
* Invalid input, policy violations, and deterministic unsupported features are **not** endlessly retried.
* Cancellation is cooperative; cancelled exports are **never** downloadable.

---

# Security, Privacy & Operations

## Threat Model

Parser/OCR vulnerabilities, decompression bombs, embedded actions, cross-tenant access, credential theft, worker egress, object-store exposure, dependency compromise, operator mistakes.

## Controls

* gVisor or equivalent sandbox for parser/OCR/export. Where unavailable: dedicated hardened VMs + compensating controls.
* Non-root, read-only root FS, dropped capabilities, seccomp/AppArmor/SELinux — no privileged mode, host mounts, or Docker socket.
* Digest-pinned images, dependency/image scans, SBOM, signed artifacts, verified offline bundles.
* Protected secret delivery, rotation — no secrets in image layers, logs, source, or PDF metadata.
* Encryption at rest and in transit with key rotation and recovery plan.
* Redact document text, passwords, tokens, and signed URLs from logs. Audit content access.
* Separate retention for originals, derivatives, exports, audit logs, and backups.
* Least-privilege admin access; logged break-glass process.

---

# Non-Negotiable Compliance Rules

1. **No External SaaS Calls:** No analytics, cloud fonts, or public CDNs in any path.
2. **Strict Structural Validation:** All input passes Pydantic V2 schema validation. No bypass path exists.
3. **Exact is Exact:** OCR and fuzzy candidates are never silently promoted to exact matches. This is a release blocker if violated.
4. **Immutable Source:** Uploaded bytes are never modified after finalization. SHA-256 is verified on every retrieval.
5. **Review-Gated Export:** Only authorized, selected, validated pages enter an export. Exports are never downloadable before validation completes.
6. **Visible Incompleteness:** Failed, skipped, and low-confidence pages appear in coverage and UI status — always.
7. **Durable State:** PostgreSQL is authoritative. Redis/Celery is transport, not the job ledger.

---

# Observability & Performance

## Metrics to Capture

* Upload time / failures / hash mismatch
* Pages by route / status; OCR queue and tile latency, timeout / OOM / retries
* Coverage warnings; search latency by tier
* Export duration / validation failures / orphan cleanup
* Lease expiry / outbox lag; storage / scratch / DB capacity
* Denied egress attempts (release blocker if non-zero)

## Capacity Model

Worker concurrency × measured peak memory, pixels in flight, queue backlog, storage/index growth, DB pool, export scratch/output, tenant fairness. Use weighted semaphores, separate queues (native/ocr/export), tenant quotas, and bounded queues.

> Do not publish performance SLOs until measurements on **target hardware** establish them.

---

# Testing & Release Acceptance

## Search Tests

* Golden tests: `PT 001A`, `PT 001AB`, `1PT 001A`, `PT 001A-1`, punctuation, line breaks, whitespace variants
* Zero exact-tier false positives in approved corpus
* OCR alternatives shown separately — never silently promoted
* Same run/query/policy returns stable result order
* Every result maps to correct page/region/run

## Coverage & Resilience Tests

* OCR tile/page failure yields partial coverage and warning
* Kill worker mid-job — lease recovery is idempotent
* Broker restart recovers from outbox/DB
* Cancel prevents late publish/download
* Scratch/storage exhaustion produces bounded failure and cleanup
* Retry limits and dead-letter behavior verified

## Geometry & Export Tests

* Golden overlay tests: CropBox, rotation, UserUnit, zoom, DPR, tiled coordinates
* Selected pages export in requested order; page count, parseability, source version, manifest, and output hash verified
* Signed/annotated/form PDFs tested against explicit policy

## Security Tests

* Tenant A cannot access Tenant B by changing IDs
* RLS tested with pooled connections and context switching
* Worker tests block IPv4/IPv6 egress, host gateway, metadata endpoints, and unauthorized ports
* Malicious corpus stays within sandbox/resource limits
* Object-store policy, signed URL expiry/revocation, audit, secret redaction, retention/deletion tested

## Release Blockers

* Any unauthorized egress succeeds
* Exact-search false positive exists in golden corpus
* Partial coverage is represented as complete
* Export is downloadable before validation completes
* Tenant isolation test fails
* Source hash changes unexpectedly
* Crash recovery creates duplicate or inconsistent state
* Manifest / provenance missing
* Critical resource limit is unenforced

---

# On-Premise Deployment & Infrastructure

## Single-Host Docker Compose

Prototype / small private installation only.

* Separate service networks; host firewall egress deny (IPv4 + IPv6)
* Encrypted persistent volumes; backup/restore runbook
* Resource limits defined — verify actual cgroup enforcement (Compose `deploy` fields may not apply in all modes)
* No published admin ports for PostgreSQL, Redis, or MinIO

## Kubernetes / Private Cluster

* Dedicated worker node pools with sandbox runtime (gVisor)
* NetworkPolicies for all workloads (verify CNI enforcement including IPv6)
* Workload identity; resource requests/limits; Pod Security Standards; admission policy; image digest enforcement
* Separate parser workloads from control plane / API where risk warrants

## Air-Gapped Installation

Build in controlled staging. Deliver:

* Signed image bundle + checksum
* SBOM / vulnerability report
* Config + migrations
* Tesseract language packs + checksums
* Backup/restore and rollback runbooks
* Network-deny test results
* Disabled external telemetry confirmation

> Do not promise a boot time until tested on specified hardware and data.

---

# Deployment Decisions That Must Be Confirmed

Do **not** silently hardcode:

* Max bytes/pages and per-tenant quotas
* Supported PDF versions / features / encryption
* Tag grammar and punctuation rules
* OCR languages / DPI / tile overlap / confidence policy
* Worker runtime / network implementation
* Storage / encryption / backup strategy
* SLOs / hardware targets
* Signature / form / annotation / layer / bookmark handling policy
* Retention and deletion timelines

---

# Architecture Position

PDFpack is a **provenance-first deterministic search and reviewed export system**. It distinguishes:

* Exact text from normalized / OCR candidates
* Complete indexing from partial coverage
* Original-byte preservation from reconstructed page fidelity
* Logical network segmentation from verified egress enforcement

Production readiness is earned by acceptance-test evidence on the actual deployment profile. "Zero tolerance" belongs in release gates — not in unsupported architectural claims.

---

# Roadmap

| Phase | Deliverable |
| --- | --- |
| **Phase 0** | Contracts & golden corpus — freeze tag grammar, match tiers, geometry contract, export fidelity policy, adversarial corpus, benchmark libraries/OCR |
| **Phase 1** | Intake & inventory — upload sessions, streaming hash, quarantine, immutable versions, page inventory, routes, jobs/outbox, tenant model/RLS/audit/reconciler |
| **Phase 2** | Extraction & coverage — native/OCR workers with budgets, page/tile state machine, partial coverage, retries/cancel, provenance-rich regions and transforms |
| **Phase 3** | Search & reviewer — grammar parser, tiered matching, candidate retrieval + verifier, evidence overlays, coverage UI, corrections/audit, SSE replay/snapshot |
| **Phase 4** | Export & hardening — frozen selection revision, validated export and manifest, tenant/network/parser security tests, signed offline bundle, load/recovery/retention/backup tests |
