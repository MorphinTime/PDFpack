# PostgreSQL 16 Staging Cutover Guide

Use this guide when moving PDFpack from single-node SQLite WAL to PostgreSQL 16 for 200 concurrent users × 1,000 pages.

## Before you switch

- Keep `USE_POSTGRES=false` on production until staging passes every check below.
- Back up `/data/vault/pdfpack_store.db` before running any migration.

## 1. Apply the parity schema on staging

```bash
psql "$DATABASE_URL_SYNC" -v ON_ERROR_STOP=1 -f services/common/migrations/001_postgres_schema.sql
```

Confirm all tables and `pg_trgm` GIN indexes exist:

```sql
SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
SELECT indexname FROM pg_indexes WHERE tablename = 'text_regions';
```

## 2. Verify repository adapter and indexes

- Use `AsyncPostgresRepository` in `services/common/src/pdfpack_common/repositories/postgres.py`.
- Run `EXPLAIN ANALYZE` on a realistic 200,000-page dataset for:
  - `list_documents` filtered by `(organization_id, workstation_id)`
  - `text_regions` lookup using `normalized_text ILIKE '%PT-001%'` (confirm `idx_regions_norm_trgm` bitmap scan)
  - `idempotency_keys` concurrent inserts (confirm unique constraint prevents duplicates)

## 3. Load and quota checks

- Verify `MAX_SESSION_STORAGE_BYTES` and `MIN_FREE_DISK_BYTES` return HTTP `507` with clear messages before disk exhaustion.
- Verify 200 concurrent uploads queue cleanly through Redis Streams without dropping jobs or stalling worker heartbeats.

## 4. Cutover and instant rollback

1. Put the app in brief read-only/maintenance mode and copy SQLite rows into PostgreSQL.
2. Verify row counts match for `documents`, `pages`, `text_regions`, `exports`, and `audit_logs`.
3. Set `USE_POSTGRES=true` on `api` and `worker` and restart both services.
4. Confirm `GET /api/v1/health/ready` reports `"database": true`.
5. **Rollback:** set `USE_POSTGRES=false` and restart `api` and `worker` to return immediately to SQLite WAL.
