# PDFpack Architecture
**Version:** 2.0.0  
**Status:** Proposed implementation baseline; deployment values and performance targets require validation  
**Scope:** Private/local engineering PDF search, review, and work-pack export

> This revision replaces unsupported absolutes in the earlier architecture. Parsing, OCR, export fidelity, and network isolation are bounded and testable capabilities, not magic guarantees. Release acceptance depends on the tests in this document.

## 1. Purpose, scope, and invariants

PDFpack lets an authorized user upload a large engineering PDF, search equipment identifiers such as `PT 001A`, inspect evidence on the original page, select pages, and export a reviewed work pack.

### Non-goals
- No LLM or cloud OCR in the critical search, selection, or export path.
- No automatic interpretation of engineering intent or approval of OCR-only results.
- No claim that a PDF is harmless because it passed a parser.
- No claim of byte-identical output when pages are reconstructed or merged.
- No claim of zero data-exfiltration risk. Controls reduce and test egress paths; they do not mathematically eliminate risk.

### Core invariants
1. **Immutable source:** uploaded bytes are retained as the source of truth and identified by SHA-256.
2. **Deterministic search:** same query + processing run + search policy yields the same ordered candidates.
3. **Traceable evidence:** every result identifies document version, run, page, region, extraction method, and geometry.
4. **Exact means exact:** OCR/fuzzy candidates are never silently promoted to exact matches.
5. **Visible incompleteness:** failed, skipped, and low-confidence pages appear in coverage and UI status.
6. **Review-gated export:** only authorized selected pages enter an export; output is validated before download.
7. **Server-side boundaries:** tenant/document authorization is enforced by API and database, not UI filters
8. **Bounded resources:** bytes, pages, pixels, processes, time, scratch, and output size have explicit limits
9. **Durable state:** PostgreSQL is authoritative; Redis/broker is transport, not the sole job ledger
10. **Tested offline profile:** air-gap behavior is verified at host/network layer, not inferred from a network name

## 2. System topology

```text
Browser (Next.js + PDF.js)
  | HTTPS, authenticated API, SSE
  v
Reverse proxy -> API / control plane
                 |-- AuthN/AuthZ, upload sessions, quotas, search, selection, export requests
                 |-- PostgreSQL: metadata, jobs, audit, outbox
                 |-- Private object storage: source, derivatives, exports
                 |-- Durable broker/dispatcher
                 v
           Processing plane
             |-- inventory/native extraction workers
             |-- raster/OCR/tile workers
             |-- indexing/normalization workers
             |-- export assembly/validation workers

Host firewall / cluster policy: deny worker egress by default; allow only narrow service paths
```

### Component responsibilities
| Component | Responsibility | Must not do |
|---|---|---|
| Web client | Upload, viewer, evidence overlays, page selection, progress | Decide authorization or claim complete coverage |
| Reverse proxy | TLS, request limits, routing, headers | Expose DB, broker, or object-store admin ports |
| API | Auth, tenant checks, upload lifecycle, search, selection, export orchestration | Parse untrusted PDFs in request process |
| PostgreSQL | Durable metadata, state, audit, outbox | Be the only source-file store or transient queue |
| Broker | Job delivery and wakeups | Be authoritative lifecycle state |
| Native worker | Inventory and native text extraction | Access unrelated documents or general internet |
| OCR worker | Bounded local raster/OCR | Promote guesses to exact matches |
| Export worker | Assemble selected source pages and validate | Modify the immutable source |
| Reconciler | Recover stale leases and compare DB/object state | Invent successful completion for missing artifacts |

Use one broker framework consistently. Celery + Redis is acceptable only with durable delivery, acknowledgements, bounded retries, lease/recovery semantics, and dead-letter handling. Redis Pub/Sub alone is not a durable queue. If these semantics cannot be demonstrated, use a broker with native durable queues.

## 3.1 Network segmentation and verified egress controls

Do not attach parser/OCR workers to a general bridge with outbound routing and then call them air-gapped.

- **Ingress:** reverse proxy only; publish only configured HTTPS ports.
- **Application:** API connects to PostgreSQL, broker, and object storage through narrow policies.
- **Worker data access:** workers receive only the endpoints and credentials required for their assigned task.
- **Worker execution:** parser/OCR subprocesses run in a sandbox with no general egress. Prefer separate worker namespace/VM or Kubernetes NetworkPolicy plus host firewall enforcement.
- **Management:** separate authenticated, logged administrative path; not reachable from parser processes.

Required controls:
- Default-deny outbound IPv4 **and IPv6** for processing workloads at host firewall or cluster policy.
- No host networking, privileged mode, Docker socket, host PID/IPC, or broad host mounts.
- Do not rely on `internal: true` alone. Verify routes and packet behavior in the actual runtime.
- Permit only narrow broker/storage paths. Use job-scoped credentials, read-only source access, and no admin object-store credentials in workers.
- Test DNS, IPv4/IPv6, host gateway, WAN, metadata endpoints, and unauthorized ports from every worker class. Unexpected egress is a release blocker.
- Offline installation also requires host egress controls, offline image/package transfer, verified signatures/checksums, and disabled external telemetry.

## 4. Data model, tenancy, and provenance

PostgreSQL is the source of truth. User-owned rows carry `tenant_id`; authorization is checked against document ownership/membership. Enable row-level security as defense in depth and test pooled-connection tenant context switching.

### Main entities
- `tenants`, `users`, `tenant_memberships`, `roles`
- `documents`: logical identity, tenant, display name, lifecycle
- `document_versions`: immutable source key, SHA-256, bytes, upload metadata, parser result
- `processing_runs`: source version, pipeline/config hash, status, timestamps, coverage
- `document_pages`: per-run inventory, geometry, route, page status
- `text_regions`: page/run/region, raw and normalized text, source kind, engine/version, confidence metadata, bbox and coordinate-space version
- `tag_candidates`: extracted tag, candidate canonical form, match method, evidence region, review state
- `jobs`: type, idempotency key, attempt, lease, retry schedule, error classification
- `selections` / `selection_items`: ordered pages, source version, revision
- `exports`: request, source/run, frozen selection, state, object key, checksum, validation report
- `audit_events`: append-only actor/action/object/time/context
- `outbox_events`: committed domain events awaiting broker/SSE delivery

### Integrity and versioning
- Composite constraints prevent a region or selection item from referencing a page from another document/version/run.
- Tenant consistency is enforced in foreign keys or equivalent constraints, not just application code.
- A deduplicated blob never transfers authorization between tenants.
- Soft delete is distinct from retention deletion. Retention covers source, derivatives, exports, and backups.
- A completed processing run is immutable. Reprocessing creates a new run; search/export always name the run.
- Provenance records source version/hash, extractor/renderer/OCR versions, normalization/tag grammar version, image digest, config hash, language packs, DPI/tile settings, per-page states, warnings, and timestamps.

## 5. Upload and PDF intake

### Upload protocol
1. API creates an authorized upload session after quota checks.
2. Client streams chunks to private quarantine; a trusted upload service computes SHA-256 incrementally.
3. Finalization verifies byte count, hash, signature, and stored-object integrity.
4. A bounded sandbox validates/parses the file and records warnings.
5. A validated immutable `document_version` is committed; processing jobs are created via transactional outbox.
6. Retries use idempotency keys and resumable session state; duplicate finalization returns the existing result.

Never buffer a huge upload in API RAM. Apply backpressure, per-tenant storage quotas, and concurrent-upload limits.

### Intake validation
- Check PDF signature and parse structure in isolation.
- Detect encryption. If supported, request password through secure flow and never log it; otherwise reject clearly.
- Quarantine malformed, polyglot, unsupported, or policy-disallowed files. Parser validation is not a malware-free certificate.
- Bound CPU, wall time, memory, file descriptors, object count, recursion, decompressed bytes, pages, and output size.
- Treat embedded actions, attachments, forms, annotations, fonts, images, JBIG2, and PostScript-like content as untrusted. Never execute embedded actions.
- Record parser warnings and unsupported features; do not silently discard features that may affect review/export.
- Source becomes immutable after finalization; verify hash when retrieved for processing/export

## 6. Page inventory and route classification

Inventory each page before heavy processing. Store MediaBox, CropBox, rotation, UserUnit, visible dimensions, native text count/quality signals, image coverage, vector density, inventory engine/version, and warnings.

Routes are heuristics, not truth:
- `NATIVE_TEXT`: meaningful native text is available
- `SCANNED`: little/no useful text and raster dominates
- `HYBRID`: native text plus raster or missing regions
- `LARGE_DRAWING`: page dimensions or estimated render cost require tiling
- `UNKNOWN/REVIEW`: conflicting signals or inventory failure

Allow native extraction and OCR on the same page. Store route and reasons. Do not use character-count thresholds as the sole classifier.

## 7. Extraction, OCR, and coverage

### Processing stages
1. Inventory and route.
2. Native extraction with span/word text and source bboxes.
3. OCR only for pages/regions requiring it, using local pinned language packs.
4. Optional orientation/deskew/contrast variants within a page budget.
5. Region merge/deduplication while retaining provenance.
6. Page index commit.
7. Coverage and run status recalculation.

Native and OCR evidence are separate records. OCR never overwrites native text or loses raw engine output.

### Resource governance
Set per-job and global limits for:
- raster DPI and total pixels
- tile width/height and overlap
- total rendered/OCRed pixels per page/document
- concurrent OCR processes and weighted memory permits
- CPU and wall-clock deadlines per page/tile
- scratch quota and max bytes
- OCR variants/rotations per page
- queue depth, tenant concurrency, and backpressure

For large A0 pages, estimate memory before rendering. Use bounded tiles (2048×2048 is an initial benchmark value, not a universal optimum); validate OCR accuracy and memory. Tile overlap must avoid cutting tags, and duplicate hits must merge deterministically.

Tmpfs is volatile storage, not guaranteed secure erase. Cleanup must run on success, failure, timeout, and cancellation. Consider host swap/core dumps, container logs, and encrypted scratch/volume for confidential installations.

### Coverage and lifecycle
Page states include `PENDING`, `INVENTORYING`, `NATIVE_DONE`, `OCR_PENDING`, `OCR_DONE`, `INDEXED_COMPLETE`, `PARTIAL`, `FAILED`, `SKIPPED_POLICY`, and `CANCELLED`. Track tile/region states too. A page with a failed tile is `PARTIAL`, not complete.

Run/document states include `UPLOADED`, `VALIDATING`, `QUEUED`, `PROCESSING`, `READY`, `COMPLETED_WITH_WARNINGS`, `FAILED`, `CANCEL_REQUESTED`, `CANCELLED`, `RETENTION_PENDING`, and `DELETED`.

Coverage response must report total, fully indexed, partial, failed/skipped, route counts, pending work, and update time. UI lists incomplete pages. No-hit on an incomplete document means **“no indexed match found”**, never “tag absent.”

## 8. Normalization and identifier grammar

Retain `raw_text`, `normalized_text`, optional `canonical_tag`, `match_method`, `source_kind` (`NATIVE`, `OCR`, `USER_CORRECTED`), engine/config version, and region geometry.

### Search tiers
1. `EXACT_RAW`: exact sequence in raw text with identifier boundaries.
2. `EXACT_NORMALIZED`: exact match after documented Unicode NFKC, case, and whitespace normalization. This is not byte-identical text.
3. `GRAMMAR_EXACT`: parse supported tag family and compare complete structured identifier.
4. `OCR_ALTERNATIVE`: bounded alternatives for known confusions (`O/0`, `I/1`, `S/5`), displayed as candidates and never silently substituted.
5. `FUZZY_DISCOVERY`: optional separate discovery tier; never exact and never auto-selected for export.

### Identifier boundary rule
Define a versioned grammar for supported tag families, including separators and suffixes. Parse into components (prefix, number, suffix, separator policy) and compare full identifiers. Do not use a regex whose lookarounds accidentally allow punctuation that is a valid continuation.

For example, if hyphen is a valid continuation, `PT 001A` must not match `PT 001A-1`. If a hyphen is a delimiter in a particular family, make that an explicit grammar rule. Do not globally normalize lookalikes into one tag. Ambiguous OCR alternatives return all candidates and require review.

Use indexes (GIN/trigram) to retrieve candidates, then a deterministic verifier to enforce grammar/boundaries. Stable ordering: tier, page number, region position, stable region ID. Never hide tier distinctions behind a score. Benchmark latency before claiming a target such as sub-50ms.

Search results include document version, processing run, page, region, excerpt, match method, source kind, confidence/evidence metadata, bbox, coordinate-space version, and coverage warning.

## 9. Coordinate geometry and viewer overlays

Every bbox declares a coordinate-space ID/version. Preserve the transform chain:
1. PDF user space, including page boxes and UserUnit
2. canonical visible page space, with CropBox offset and rotation applied
3. render pixel space, with DPI and raster scale
4. tile pixel space, with tile origin and overlap
5. viewer CSS/device pixel space

Account for nonzero CropBox origins, MediaBox/CropBox differences, rotations 0/90/180/270, UserUnit, renderer rounding/clipping, tile offsets, browser zoom, and device pixel ratio. Store transforms or enough metadata to reproduce them. Include tile-origin offsets before mapping boxes back to PDF space.

Highlight only source regions. Show OCR/native provenance and match tier. User corrections retain original evidence and create audit events. If transform metadata is missing or invalid, suppress overlay and show a page-level result. No sub-millimeter precision claim without numeric and golden-image tests.

## 10. Durable jobs, retries, and cancellation

Every job stores `job_id`, tenant, source version/run, type, idempotency key, attempt, lease owner/expiry, heartbeat, state, next retry, error code, and timestamps.

State path: `CREATED -> QUEUED -> RUNNING -> SUCCEEDED`, with `RETRY_WAIT`, `FAILED_FINAL`, `CANCEL_REQUESTED`, `CANCELLED`, and `DEAD_LETTER` alternatives.

Rules:
- Commit job row and outbox event in one PostgreSQL transaction.
- Dispatcher publishes outbox events; delivery is at-least-once.
- Worker claims a lease and heartbeats; expired leases are reclaimed.
- Write artifacts to run-scoped temporary keys, verify, then commit metadata atomically.
- Idempotency is unique within a defined scope; re-delivery cannot duplicate regions, exports, or audit effects.
- Retry transient failures only, with exponential backoff + jitter and bounded attempts.
- Invalid input, policy violations, and deterministic unsupported features are not endlessly retried.
- Exhausted jobs enter dead-letter with reason and controlled replay.
- Cancellation is cooperative between pages/tiles and before publish; cancelled exports are never downloadable
- Reconciler detects expired leases, missing objects, orphan artifacts, and DB/object mismatches

Broker loss must not erase job state. Dispatcher rebuilds messages from outbox and queued rows.

## 11. API and realtime contracts

All endpoints are versioned (`/api/v1`), use explicit schemas/error codes, enforce tenant/document/object authorization, and apply quotas/rate limits. Use idempotency keys for upload finalization, processing requests, and export creation. Never expose storage paths, stack traces, parser secrets, or worker credentials.

Suggested endpoints:
- `POST /uploads`; `PUT /uploads/{id}/parts/{part}`; `POST /uploads/{id}/complete`
- `GET /documents/{id}` for lifecycle and coverage
- `POST /documents/{id}/processing-runs`
- `GET /documents/{id}/search?q=...`
- `GET /processing-runs/{id}/events` for SSE
- `POST /selections`; `PATCH /selections/{id}` with revision
- `POST /exports`; `GET /exports/{id}`; `GET /exports/{id}/download`

### SSE
Persist events with monotonic sequence/event ID. Reconnect with `Last-Event-ID`; replay or return current snapshot when event retention has expired. Events carry state/progress and identifiers, not large OCR excerpts. Progress is advisory; DB state is authoritative. Use heartbeat and handle duplicates/out-of-order events by refreshing snapshot on gaps.

### Download authorization
Use authenticated streaming or short-lived signed URLs scoped to one object/method. Document expiry and revocation behavior. Support ranges only if validated. Never expose a temporary or unvalidated export object.

## 12. Selection and export integrity

Selection references a specific source version and processing run. Ordered page items have a revision. Export freezes that revision and its page order.

### Export procedure
1. Authorize actor, tenant, document, source version, and pages.
2. Validate every page belongs to the frozen source version.
3. Create durable export job and snapshot manifest.
4. Retrieve immutable original and verify source hash.
5. Assemble selected pages with a maintained, tested PDF library (QPDF/PyMuPDF or equivalent).
6. Write to temporary private object key.
7. Independently parse output; verify page count/order, geometry, rotation, and source mapping. Render for visual regression where appropriate.
8. Check annotations/forms/layers/links against documented policy. If unsupported, disclose and require acceptance or reject export for that class.
9. Compute output SHA-256 and validation report.
10. Publish metadata/artifact atomically only after checks pass

### Fidelity terms
- **Source-byte preservation:** original upload remains unchanged and hash-identical.
- **Page-content fidelity:** selected pages retain expected visible/vector content within validated library behavior.
- **Feature preservation:** annotations, forms, layers, bookmarks, links, signatures, and metadata may change depending on workflow.

Never call reconstructed output “byte-level lossless.” A sliced PDF is a new file and usually has a different hash. Signatures may become invalid after extraction/rewrite; warn or reject per policy. For exact original bytes, offer original-file download, not reconstructed pages.

### Export manifest
Include export ID/time, tenant/actor/audit ID, source document/version/hash, processing run and pipeline/config versions, ordered page list, selection revision and evidence reference, export library/runtime version, output hash/size, validation checks/results/warnings, and fidelity limitations.

No export is `READY` until artifact and manifest are committed. Failures leave no downloadable artifact. Reconciler removes orphan temporary exports after a grace period.

## 13. Security, privacy, and operations

Threats include parser/OCR vulnerabilities, decompression bombs, embedded actions, cross-tenant access, credential theft, worker egress, object-store exposure, dependency compromise, and operator mistakes.

Controls:
- gVisor or equivalent sandbox for parser/OCR/export; where unavailable, dedicated hardened VMs/nodes and compensating controls
- non-root, read-only root FS, dropped capabilities, seccomp/AppArmor/SELinux, no privileged mode, host mounts, or Docker socket
- digest-pinned images, dependency/image scans, SBOM, signed artifacts, verified offline bundles
- protected secret delivery, rotation, no secrets in image layers/logs/source/PDF metadata
- encryption at rest and in transit, key rotation and recovery plan
- redact document text, passwords, tokens, and signed URLs from logs; audit content access
- parser patch cadence and vulnerability response SLA
- separate retention for originals, derivatives, exports, audit logs, and backups
- deletion tracks object versions, replicas, and backup expiry; disclose backup retention delays
- external telemetry and package pulls disabled in offline profile
- least-privilege admin access, MFA/SSO where available, logged break-glass process

## 14. Observability and performance

Measure upload time/failures/hash mismatch; pages by route/status; OCR queue and tile latency, timeout/OOM/retries; coverage warnings; search latency by tier; export duration/validation failures/orphan cleanup; lease expiry/outbox lag; storage/scratch/DB capacity; backup health; and denied egress attempts.

Use bounded metric labels, never document IDs or tag strings. Do not log PDF text, passwords, tokens, or signed URLs.

Capacity model includes worker concurrency × measured peak memory, pixels in flight, queue backlog, storage/index growth, DB pool, export scratch/output, and tenant fairness. Use weighted semaphores, separate native/OCR/export queues, tenant quotas, and bounded queues. Under overload, defer/reject with explicit retry information rather than allowing unlimited backlog.

Benchmark p50/p95/p99, CPU, RSS, scratch, queue time, coverage, exact-match precision/recall, and export fidelity against a corpus containing digital PDFs, scans, hybrids, A0/A1 drawings, rotated/cropped pages, unusual UserUnit, vertical/multicolumn text, OCR lookalikes, malformed/encrypted/adversarial PDFs, and annotations/forms/layers/signatures.

Do not publish performance SLOs or fixed replica totals until measurements on target hardware establish them. Initial tile size such as 2048×2048 is a test parameter, not a guarantee.

## 15. Testing and release acceptance

### Search
- Golden tests for `PT 001A`, `PT 001AB`, `1PT 001A`, `PT 001A-1`, punctuation, line breaks, and whitespace variants
- zero exact-tier false positives in approved corpus
- OCR alternatives shown separately and never silently promoted
- same run/query/policy returns stable result order
- every result maps to correct page/region/run

### Coverage and resilience
- OCR tile/page failure yields partial coverage and warning
- kill worker mid-job; lease recovery is idempotent
- broker restart recovers from outbox/DB
- cancel prevents late publish/download
- scratch/storage exhaustion produces bounded failure and cleanup
- retry limits and dead-letter behavior verified

### Geometry and export
- golden overlay tests for CropBox, rotation, UserUnit, zoom, DPR, and tiled coordinates
- selected pages export in requested order; page count, parseability, source version, manifest, and output hash verified
- compare rendering and supported PDF features against expected outputs
- signed/annotated/form PDFs tested against explicit policy

### Security
- Tenant A cannot access Tenant B by changing IDs
- RLS tested with pooled connections and context switching
- worker tests block IPv4/IPv6 egress, host gateway, metadata endpoints, and unauthorized ports
- malicious corpus stays within sandbox/resource limits
- object-store policy, signed URL expiry/revocation, audit, secret redaction, retention/deletion tested

### Release blockers
- any unauthorized egress succeeds
- exact-search false positive exists in golden corpus
- partial coverage is represented as complete
- export is downloadable before validation
- tenant isolation test fails
- source hash changes unexpectedly
- crash recovery creates duplicate/inconsistent state
- manifest/provenance missing
- critical resource limit is unenforced

## 16. Deployment profiles

### Single-host Compose
Prototype/small private installation only. Separate services/networks, host firewall egress deny, encrypted persistent volumes, backup/restore, and resource limits. Compose `deploy` fields may not be enforced in all modes; verify actual cgroup limits.

### Kubernetes/private cluster
Dedicated worker node pools, sandbox runtime, NetworkPolicies, workload identity, storage policies, resource requests/limits, Pod Security Standards, admission policy, and image digest enforcement. Verify CNI policy including IPv6. Separate parser workloads from control plane/API where risk warrants.

### Air-gapped installation
Build in controlled staging. Deliver signed image bundle/checksum, SBOM/vulnerability report, config/migrations, OCR language packs and checksums, backup/restore and rollback runbooks, and network-deny test results. Do not promise a boot time until tested on specified hardware/data.

## 17. Roadmap

**Phase 0: contracts and golden corpus**: freeze tag grammar/match tiers, geometry contract, export fidelity policy, adversarial corpus, and benchmark libraries/OCR.

**Phase 1: intake and inventory**: upload sessions, streaming hash, quarantine, immutable versions, page inventory, routes, jobs/outbox, tenant model/RLS/audit/reconciler.

**Phase 2: extraction and coverage**: native/OCR workers with budgets, page/tile state machine, partial coverage, retries/cancel, provenance-rich regions and transforms.

**Phase 3: search and reviewer**: grammar parser, tiered matching, candidate retrieval + verifier, evidence overlays, coverage UI, corrections/audit, SSE replay/snapshot.

**Phase 4: export and hardening**: frozen selection revision, validated export and manifest, tenant/network/parser security tests, signed offline bundle, load/recovery/retention/backup tests.

## 18. Deployment decisions that must be confirmed

Do not silently hardcode: max bytes/pages and quotas; supported PDF versions/features/encryption; tag grammar and punctuation; OCR languages/DPI/tile overlap/confidence policy; worker runtime/network implementation; storage/encryption/backup; SLOs/hardware; signature/form/annotation/layer/bookmark handling; and retention/deletion timelines.

## 19. Architecture position

PDFpack is a **provenance-first deterministic search and reviewed export system**. It distinguishes exact text from normalized/OCR candidates, complete indexing from partial coverage, original-byte preservation from reconstructed page fidelity, and logical network segmentation from verified egress enforcement.

Production readiness is earned by acceptance-test evidence on the actual deployment profile. “Zero tolerance” belongs in release gates, not unsupported claims.

## 20. Target Monorepo Architecture & Directory Structure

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
│   │   ├── pyproject.toml
│   │   └── src/pdfpack_common/
│   │       ├── coordinates.py           # Affine Transform Engine (PDF Points <-> Pixels)
│   │       ├── normalizer.py            # Tag Tokenizer, Permutation & Boundary Regex
│   │       ├── matching.py              # 5-Tier Result Hierarchy & Confusion Logic
│   │       └── models.py                # Pydantic V2 Schemas & Database Enums
│   ├── api/                             # FastAPI Orchestration Gateway
│   │   ├── pyproject.toml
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
│       ├── pyproject.toml
│       └── src/pdfpack_worker/
│           ├── celery_app.py            # Queue Routing (native, ocr, export)
│           ├── tasks/
│           │   ├── inventory.py         # MediaBox, Route Classifier, Font Analysis
│           │   ├── native.py            # PyMuPDF Vector Text & Span Extraction
│           │   ├── ocr.py               # Tiled Multi-Angle Tesseract Engine (PSM 11/12)
│           │   └── export.py            # Byte-Level Lossless Slicer & Validator
│           └── pipeline.py              # Job Lifecycle Coordinator & Fail-Closed Guard
├── frontend/                            # Next.js 15 Industrial Reviewer Workstation
│   ├── package.json
│   ├── next.config.mjs
│   ├── tsconfig.json
│   ├── tailwind.config.ts / index.css   # Engineering Dark Theme & Design Tokens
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
    ├── test_lossless_export.py          # Byte-Level Stream Preservation Tests
    └── test_fail_closed_pipeline.py     # Worker Crash & Timeout Recovery Tests
