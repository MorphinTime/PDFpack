# PDFpack Architecture

This document matches the code currently running in the repository.

## Runtime components

```mermaid
flowchart LR
    Browser([Browser]) --> Nginx[Nginx reverse proxy]
    Nginx --> Frontend["Next.js 16 workstation\n(src/proxy.ts auth gate)"]
    Nginx --> API["FastAPI API gateway\n(Uvicorn multi-worker)"]
    API --> SQLite[("SQLite WAL\n/data/vault/pdfpack_store.db")]
    API --> Vault[("Local SHA-256 PDF vault\n/data/vault/{aa}/{bb}/{sha}.pdf")]
    API --> Redis["Redis 7\n(Streams queue, pub/sub, rate limits, locks)"]
    Redis --> Worker["pdfpack_worker\n(internal network, no egress)"]
    Worker --> SQLite
    Worker --> Vault
```

- **Frontend (`frontend/`):** Next.js 16, React 19, Zustand, locally bundled Geist and Geist Mono fonts, and `src/proxy.ts` for session verification (supporting `JWT_PREVIOUS_SECRET` rotation). Pages are displayed using server-rendered PyMuPDF PNG/JPEG images rather than a client-side PDF.js bundle.
- **API gateway (`services/api/`):** FastAPI with unified error envelopes (`{ error: { code, message, details } }`, plus transitional `detail`), atomic `Idempotency-Key` support, per-session storage quota checks (`MAX_SESSION_STORAGE_BYTES`), free-disk reserve checks (`MIN_FREE_DISK_BYTES`), and SSE live progress streaming.
- **Worker (`services/worker/`):** Standalone Redis Streams consumer (`XADD` / `XREADGROUP` / `XAUTOCLAIM` / `XACK` + dead-letter stream). A background heartbeat task runs every 15 seconds so long OCR jobs do not look stalled, and a semaphore limits concurrent documents (`WORKER_MAX_CONCURRENT_DOCS`).
- **Shared library (`services/common/`):** Domain models, coordinate math, normalization, matching, lossless slicing/cover-page export, shared config helpers (`settings.py`), structured logging (`logger.py`), Redis pooling, task queue helpers, and the SQLite WAL repository (`repository.py`).

## Data storage and scaling path

- **Current single-node store:** SQLite in WAL mode stored on the shared `/data/vault` volume with FTS5 trigram indexing, SymSpell deletion keys (`search_term_deletes`), canonical engineering specs B-tree (`search_specs`), BM25 length stats (`pages.token_count`, `doc_search_stats`), and explicit column lists across all read queries.
- **PostgreSQL 16 scale-out path:** `docker-compose.yml` includes a `postgres:16-alpine` service, and `services/common/migrations/001_postgres_schema.sql` plus `002_search_upgrade.sql` match the live SQLite schema with `pg_trgm` GIN indexes, stored `tsvector` GIN (`search_tsv`), SymSpell deletes, canonical specs B-tree, and `(organization_id, workstation_id, created_at)` composite indexes. `services/common/src/pdfpack_common/repositories/protocol.py` defines the shared `RepositoryProtocol` interface implemented by `AsyncPostgresRepository` for multi-replica scale-out. `USE_POSTGRES` stays `false` until staging cutover verification completes.

## Isolation and security model

- **Single-user isolated sessions:** Each browser workstation session gets a cryptographically random `workstation_id` (`ws_...`). Engineers can upload, search, export, delete, and wipe files inside their own session, but cannot see or modify another workstation's documents, exports, or preview sessions (missing/foreign lookups return `404`).
- **Safety overrides:** Unindexed pages block export (`409 UNINDEXED_COVERAGE_HAZARD`) unless a `safety_officer` or `admin` provides a logged override reason.
- **Air-gap queuing:** In production-like environments (`ENVIRONMENT` other than `development` or `test`) with `REDIS_URL` configured, indexing jobs are always placed on Redis Streams so heavy OCR stays inside the `pdfpack_worker_net` (`internal: true`) worker tier. If the queue is unreachable, uploads return `503` instead of dropping jobs or running OCR in the API container.
- **Auth fail-closed:** When `REDIS_URL` is set in production/staging, token revocation checks fail closed if Redis cannot be reached.
- **Docs lockdown:** `/docs`, `/redoc`, and `/openapi.json` are disabled when `ENVIRONMENT` is not `development` or `test`. In dev/test, mounted `/api/v1/*` routes are merged into the root OpenAPI schema.

## Observability

- **Structured logs:** JSON logs emitted by `structlog` with `service` (`pdfpack-api` / `pdfpack-worker`), `request_id`, `LOG_LEVEL`, duration, and outcome.
- **Health endpoints:** `GET /api/v1/health` (minimal liveness) and `GET /api/v1/health/ready` (checks vault writability, active database via `SELECT 1`, Redis ping, and worker heartbeat).
- **Metrics:** Internal `GET /metrics` (blocked externally by Nginx) exports request counters, latency histograms, active SSE stream counts, `pdfpack_queue_depth`, and `pdfpack_queue_dlq_depth`. Note: HTTP counters are currently per-Uvicorn-worker process until multiprocess Prometheus storage is wired.

## Key API prefixes

- `/api/v1/health`, `/api/v1/health/ready`
- `/api/v1/auth/login`, `/api/v1/auth/logout`, `/api/v1/auth/status`
- `/api/v1/documents` (upload, chunked upload, quick-preview-session, progress, SSE events, preview/thumbnail, search, suggest, verify-hit, index, cancel, offload, delete, download)
- `/api/v1/vault` (stats, search, suggest, bulk-delete, empty, wipe)
- `/api/v1/workpack/export`, `/api/v1/documents/{id}/export`, `/api/v1/exports/{id}/download`, `/api/v1/exports/{id}/filename`
