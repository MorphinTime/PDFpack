# PDFpack architecture

This document reflects the current repository configuration and runtime code. Optional or planned items are labeled explicitly.

## System overview

```mermaid
flowchart LR
    Client([Browser / client]) -->|HTTPS optional| CF["cloudflared\n(optional --profile tunnel)"]
    Client --> Nginx["reverse-proxy\n(Nginx, loopback only)"]
    CF -.->|shared netns| Nginx

    subgraph edge["pdfpack_edge_net (172.28.10.0/24)"]
        Nginx --> Frontend["frontend\nNext.js 16 + src/proxy.ts"]
        Nginx --> API["api\nFastAPI + Uvicorn"]
    end

    subgraph data["pdfpack_data_net (172.28.20.0/24)"]
        Redis["redis\nRedis 7"]
        PG[("postgres\nPostgreSQL 16\n(USE_POSTGRES=false)")]
    end

    subgraph worker_net["pdfpack_worker_net (172.28.30.0/24, internal: true)"]
        Worker["worker\nPyMuPDF + Tesseract 5 + QPDF"]
    end

    API --> Redis
    API --> PG
    Worker --> Redis
    Worker --> PG

    API --> Vault[("api_vault volume\n/data/vault")]
    Worker --> Vault
```

## Services

Defined in [docker-compose.yml](../docker-compose.yml):

| Service | Runtime / role | Networks | Notes |
| --- | --- | --- | --- |
| `reverse-proxy` | Nginx ingress, gzip, security headers, SSE and export streaming | `pdfpack_edge_net` | Binds `127.0.0.1` only (`80`, `443`, `3000`); `read_only: true`; blocks `/metrics` with `404` |
| `frontend` | Next.js 16 UI, server-side auth gate in [proxy.ts](../frontend/src/proxy.ts) | `pdfpack_edge_net` | Exposes `3000` internally; renders server-generated page images |
| `api` | FastAPI gateway (`Uvicorn`, default 4 workers) | `pdfpack_edge_net`, `pdfpack_data_net` | Mounts `api_vault` at `/data/vault`; runs Redis event relay and leader-locked sweepers |
| `worker` | Background indexing pipeline (PyMuPDF, Tesseract 5, QPDF) | `pdfpack_worker_net`, `pdfpack_data_net` | Mounts `api_vault` at `/data/vault`; `15s` heartbeat loop; concurrency capped by semaphore |
| `postgres` | PostgreSQL 16 (`pg_trgm` init) | `pdfpack_data_net` | Running for health dependency and cutover; unused by live repo while `USE_POSTGRES=false` |
| `redis` | Redis 7 (`appendonly yes`, `noeviction`, `maxmemory 384mb`) | `pdfpack_data_net` | Password-protected; powers queues, pub/sub, locks, revocation, rate limits, and L2 search cache |
| `cloudflared` | Cloudflare Tunnel remote ingress (optional) | `network_mode: "service:reverse-proxy"` | Disabled unless started with `--profile tunnel` |

## Auth, admin, and audit

Implementation lives in [auth.py](../services/api/src/pdfpack_api/auth.py), [routes/auth.py](../services/api/src/pdfpack_api/routes/auth.py), and [routes/admin.py](../services/api/src/pdfpack_api/routes/admin.py).

- **Roles:** Two roles exist in `ROLE_PERMISSIONS`: `admin` (`read`, `write`, `delete`, `override_safety`, `cross_org`, `admin`) and `user` (`read`, `write`, `delete`). Every workspace belongs to one user; cross-workspace access, admin routes, and safety overrides require `admin`.
- **Setup and login:**
  - `GET /api/v1/auth/bootstrap` reports `needsSetup` and `requireApproval`.
  - `POST /api/v1/auth/setup` creates the first `admin` atomically and closes once an admin exists.
  - `POST /api/v1/auth/register` creates `user` accounts (`pending` when approval is required, auto-approved otherwise). Supports optional `Idempotency-Key`.
  - `POST /api/v1/auth/login` authenticates with email + Argon2id PIN. Legacy shared-password login is disabled.
- **Sessions and tokens:**
  - Signed HS256 JWTs (`kid` header, `iss`/`aud` checks, optional `JWT_PREVIOUS_SECRET` rotation) stored in `HttpOnly`, `SameSite=Lax` cookie `pdfpack_session` (plus `Bearer` token and optional `SERVICE_API_KEY` via `X-API-Key`).
  - Tokens bind `ws_id` to prevent workstation header spoofing.
  - Logout (`POST /api/v1/auth/logout`), role downgrade, rejection, and deletion revoke sessions via Redis (`pdfpack:jwt:revoked:{jti}` and `pdfpack:user:revoked_after:{user_id}`).
  - In production-like environments (`ENVIRONMENT` not `development` or `test`), Redis revocation checks fail closed.
  - Next.js [proxy.ts](../frontend/src/proxy.ts) validates the cookie signature and calls `/api/v1/auth/status` before allowing access to protected routes or `/admin`.
- **Rate limits and CSRF:** Login (5 attempts / 300s per IP) and register (10 attempts / 900s per IP) rate limits use Redis with bounded in-memory fallback, plus per-account exponential PIN lockout. Mutating auth and admin routes enforce `enforce_same_origin`.
- **Admin routes (`/api/v1/admin/*`, `admin` only):** Manage users (list, approve, reject, role change, delete; `disable`/`enable` map to `reject`/`approve`), pending requests, approval-required setting, workspaces (list, delete), and paginated audit logs with facets and day counts.
- **Audit logs:** Security and lifecycle actions write to `audit_logs` via `repo.record_audit_event` (login failures/successes, logout, admin actions, overrides).
- **Safety override gate:** Exporting documents with `COMPLETED_WITH_WARNINGS` or unindexed pages returns `409 UNINDEXED_COVERAGE_HAZARD` unless `override_unindexed_warning=true` is supplied by an `admin` with a logged reason ([export.py](../services/api/src/pdfpack_api/routes/export.py)).

## Core data flow

`upload -> index -> search -> viewport -> WorkPack`

1. **Upload:** Clients upload via `POST /api/v1/documents/upload`, chunked endpoints (`/upload/init`, `/upload/chunk`, `/upload/complete`), or resumable `tus` (`/api/v1/documents/tus`). [storage.py](../services/api/src/pdfpack_api/storage.py) enforces `%PDF-` magic bytes, computes SHA-256 while streaming, checks disk reserve (`MIN_FREE_DISK_BYTES`), and stores the file read-only (`0400`) in the vault.
2. **Index:** API publishes a versioned job to Redis Stream `pdfpack:streams:document_pipeline` ([tasks.py](../services/common/src/pdfpack_common/tasks.py)). `worker` consumes via consumer group `pdfpack_workers` (`XREADGROUP`, lease keys, orphan reclaim, `XACK`, max 3 attempts, dead-letter stream `pdfpack:streams:document_pipeline:dlq`), extracts native text and OCR (PyMuPDF + Tesseract 5), writes pages/regions/search indexes to the database, and publishes progress to `pdfpack:events:{document_id}`. The API relays those events to SSE clients on `GET /api/v1/documents/{id}/events`.
3. **Search:** `POST /api/v1/documents/{id}/search`, `POST /api/v1/vault/search`, and suggest endpoints query the database indexes (SQLite FTS5 trigram, `search_terms`, `search_bigrams`, `search_term_deletes`, `search_specs`, and `doc_search_stats`). Paginated snapshots use an L1 in-process LRU and optional L2 Redis cache (`pdfpack:search:snap:*`) with O(1) version-key invalidation.
4. **Viewport:** `GET /api/v1/documents/{id}/pages/{n}/preview` and `/thumbnail` serve PyMuPDF-rendered images directly from the API (no client PDF.js viewer), paired with `/words` coordinates for highlighting hits.
5. **WorkPack export:** `POST /api/v1/workpack/export` and `POST /api/v1/documents/{id}/export` verify coverage (or `admin` override), assemble lossless sliced PDFs into `/data/vault/exports/{export_id}.pdf`, and stream downloads via `GET /api/v1/exports/{id}/download` with Nginx proxy buffering disabled.

## Database

- **Live runtime store (SQLite WAL):** [repository.py](../services/common/src/pdfpack_common/repository.py) instantiates `DurableRepository` backed by `/data/vault/pdfpack_store.db` in WAL mode with in-memory caches. It stores `documents`, `pages`, `text_regions`, `idempotency_keys`, `audit_logs`, `users`, `workspaces`, `app_settings`, `jobs`, `exports`, `hit_verifications`, `schema_meta`, and search index tables (`search_terms`, `search_term_pages`, `search_bigrams`, `search_bigram_pages`, `search_term_deletes`, `search_specs`, `doc_search_stats`).
- **PostgreSQL 16 (configured, cutover pending):** `postgres:16-alpine` runs in Compose, and `USE_POSTGRES` defaults to `false`. [AsyncPostgresRepository](../services/common/src/pdfpack_common/repositories/postgres.py) and migrations [001_postgres_schema.sql](../services/common/migrations/001_postgres_schema.sql) and [002_search_upgrade.sql](../services/common/migrations/002_search_upgrade.sql) define the core document/search/audit schema with `pg_trgm` GIN and `tsvector` indexes. Note that `users`, `workspaces`, and `app_settings` exist in the SQLite schema and are not yet in those PostgreSQL SQL files; see [postgres-cutover.md](postgres-cutover.md).

## Redis

Redis 7 is shared between `api` and `worker` with AOF persistence and `noeviction`:

| Purpose | Key / channel pattern |
| --- | --- |
| Pipeline task stream & DLQ | `pdfpack:streams:document_pipeline`, `pdfpack:streams:document_pipeline:dlq` |
| Worker heartbeat & leases | `pdfpack:worker:fleet:heartbeat`, `pdfpack:stream:lease:{msg_id}` |
| Task cancellation flags | `pdfpack:cancelled:{document_id}` |
| Live progress pub/sub | `pdfpack:events:{document_id}` |
| JWT & user session revocation | `pdfpack:jwt:revoked:{jti}`, `pdfpack:user:revoked_after:{user_id}` |
| Auth rate limiting | `pdfpack:ratelimit:login:{ip}`, `pdfpack:ratelimit:register:{ip}` |
| Sweeper leader lock | `pdfpack:lock:sweeper` |
| L2 search snapshot cache | `pdfpack:search:snap:*`, `pdfpack:search:ver:*`, `pdfpack:search:fp:*` |
| Wipe operation state | `pdfpack:wipe:op:*`, `active:*`, `idem:*`, `cancel:*`, `hb:*` |

## Vault storage

The `api_vault` Docker volume is mounted at `/data/vault` in both `api` and `worker` ([storage.py](../services/api/src/pdfpack_api/storage.py)):

- `/{aa}/{bb}/{sha256}.pdf` — content-addressed PDFs sharded by the first two hex pairs, saved read-only (`0400`).
- `/pdfpack_store.db` (+ `-wal`/`-shm`) — SQLite WAL database.
- `/chunks/{upload_id}/` and `/tus/{upload_id}/` — temporary upload staging directories, cleaned up after assembly or after 2 hours by the periodic sweeper.
- `/exports/{export_id}.pdf` — generated WorkPack PDFs, expired after 7 days by the sweeper.

Deletions check reference counts before calling `secure_unlink` (zero-overwrite head and tail before unlink, pruning empty shard folders).

## Cloudflare Tunnel

`cloudflared` is optional and only starts with `--profile tunnel` and `CLOUDFLARE_TUNNEL_TOKEN` set in `.env`:

```bash
docker compose --profile tunnel up -d
```

> [!WARNING]
> `cloudflared` uses `network_mode: "service:reverse-proxy"`, so it shares `reverse-proxy`'s Linux network namespace. If `reverse-proxy` is recreated, `cloudflared` stays attached to the old namespace and stops routing traffic. Always recreate `cloudflared` **last**, after `reverse-proxy` is recreated and running.

```bash
docker compose --profile tunnel up -d --force-recreate reverse-proxy
docker compose --profile tunnel up -d --force-recreate cloudflared
```

Nginx preserves HTTPS scheme via `CF-Visitor` and forwards `CF-Connecting-IP` ([nginx.conf](../docker/nginx/nginx.conf)). The API only trusts forwarding headers from `TRUSTED_PROXY_CIDRS` (`127.0.0.1/32`, `::1/128`, `172.28.0.0/16` by default).

## Security and trust boundaries

- **Ingress:** Only `reverse-proxy` publishes host ports, and only on `127.0.0.1`. Upload body limit is `500M` globally, tightened to `16k` on `/api/v1/auth/` and `/api/v1/vault/wipe`. `/metrics` is denied externally (`404`).
- **Network isolation:** `pdfpack_worker_net` is `internal: true` (no external routing). Note that `worker` also attaches to `pdfpack_data_net` (`internal: false`) to reach `redis` and `postgres`.
- **Container hardening:** `no-new-privileges:true` on application and data services; `cap_drop: ALL` on `reverse-proxy` (with minimal re-adds), `api`, and `worker`; `reverse-proxy` uses a read-only root filesystem with bounded `tmpfs`.
- **Tenant isolation:** `assert_resource_access` returns `404` on org/workstation mismatches to prevent IDOR probing. Non-`admin` users cannot view or modify another workspace.
- **Production fail-closed guards:** Weak/default `JWT_SECRET` or `APP_ACCESS_PASSWORD` abort API startup outside `development`/`test`. OpenAPI docs (`/docs`, `/redoc`, `/openapi.json`) are disabled outside `development`/`test`. Redis revocation checks fail closed in production-like environments.

## Observability

- **Logs:** `structlog` JSON logs tagged with `service` (`pdfpack-api` or `pdfpack-worker`), `request_id`, optional `correlation_id`, duration, and status.
- **Health:** `GET /api/v1/health` (minimal liveness) and `GET /api/v1/health/ready` (boolean checks for vault writability, active DB `SELECT 1`, Redis ping, and worker heartbeat).
- **Metrics:** Internal `GET /metrics` exposes Prometheus counters, latency histograms, `pdfpack_queue_depth`, and `pdfpack_queue_dlq_depth`. HTTP metrics are per-Uvicorn-worker until multiprocess collection is added.

## API prefixes

- `/api/v1/health`, `/api/v1/health/ready`
- `/api/v1/auth/*` (`bootstrap`, `setup`, `register`, `login`, `logout`, `status`, `account`, `account/pin`, `account/logout-all`)
- `/api/v1/admin/*` (`users`, `requests`, `settings`, `audit-logs`, `workspaces`)
- `/api/v1/documents/*` (upload, chunked, `tus`, check-hash, quick-preview, progress, SSE events, preview/thumbnail/words, index, cancel, offload, download)
- `/api/v1/documents/{id}/search`, `/suggest`, `/verify-hit`, `/semantic-search`
- `/api/v1/vault/*` (`stats`, `suggest`, `search`, `bulk-delete`, `empty`, `wipe`, `wipe/operations`)
- `/api/v1/compare`
- `/api/v1/workpack/export`, `/api/v1/documents/{id}/export`, `/api/v1/exports/{id}/download`, `/api/v1/exports/{id}/filename`

For deep-dive implementation details, see [pdfpack_guide.md](pdfpack_guide.md).
