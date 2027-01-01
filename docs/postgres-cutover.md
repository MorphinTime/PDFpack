# PostgreSQL 16 Cutover Checklist

> [!IMPORTANT]
> **Current repository status:** PDFpack still runs on SQLite WAL (`/data/vault/pdfpack_store.db`) by default.
> [`AsyncPostgresRepository`](../services/common/src/pdfpack_common/repositories/postgres.py) exists and has unit tests in [`tests/test_postgres_adapter.py`](../tests/test_postgres_adapter.py), but it is **not yet wired** into [`services/api/src/pdfpack_api/repository.py`](../services/api/src/pdfpack_api/repository.py) or [`services/worker/src/pdfpack_worker/processor.py`](../services/worker/src/pdfpack_worker/processor.py).
> Today, setting `USE_POSTGRES=true` only changes the `GET /api/v1/health/ready` database check in [`services/api/src/pdfpack_api/routes/health.py`](../services/api/src/pdfpack_api/routes/health.py) to run `SELECT 1` against PostgreSQL. It does **not** move reads or writes off SQLite, and [`docker-compose.yml`](../docker-compose.yml) does not pass `USE_POSTGRES` to `worker`.

Use this checklist for staging preparation once the repository wiring and a data-copy script are in place.

## Safety & Backups First

> [!CAUTION]
> - Never run `docker compose down -v` in production; it deletes the `pg_data`, `redis_data`, and `api_vault` volumes.
> - Do not publish PostgreSQL port `5432` to the host or internet. Keep `postgres` on the internal `pdfpack_data_net` network.
> - Stop remote access before cutover work and restart it only after local verification passes.

1. Keep `USE_POSTGRES=false` in `.env` until staging passes every check below.
2. Stop remote access (if enabled):

   ```bash
   docker compose --profile tunnel stop cloudflared
   ```

3. Back up and verify the live SQLite database (stop `api` and `worker` first for a quiescent copy):

   ```bash
   docker compose stop api worker
   docker compose run --rm --no-deps --entrypoint python api -c "
   import sqlite3
   src = sqlite3.connect('/data/vault/pdfpack_store.db')
   dst = sqlite3.connect('/data/vault/pdfpack_store.db.pre-pg.bak')
   src.backup(dst)
   dst.close(); src.close()
   chk = sqlite3.connect('/data/vault/pdfpack_store.db.pre-pg.bak')
   print('integrity_check:', chk.execute('PRAGMA integrity_check;').fetchone()[0])
   chk.close()
   "
   ```

   Confirm `integrity_check: ok`.

4. If PostgreSQL already holds data, dump it before applying migrations:

   ```bash
   docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > postgres_backup.sql
   ```

## Schema Divergence to Know Before Migrating

The repo currently contains two different PostgreSQL schemas:

- [`docker/postgres/init.sql`](../docker/postgres/init.sql) (auto-run on first boot of an empty `pg_data` volume) creates `document_pages`, `page_text_regions`, `search_runs`, `search_results`, `users`, `workspaces`, and `app_settings`.
- [`services/common/migrations/001_postgres_schema.sql`](../services/common/migrations/001_postgres_schema.sql) and [`002_search_upgrade.sql`](../services/common/migrations/002_search_upgrade.sql) create/alter `pages` and `text_regions` (matching SQLite table names) and `search_term_deletes`, `search_specs`, and `doc_search_stats`.

Do **not** apply `001`–`003` on top of an un-reconciled `init.sql` database expecting full parity without resolving the table-name difference first.

## 1. Apply Migrations on a Clean Staging Database

The migrations in `services/common/migrations/` run in order:

1. [`001_postgres_schema.sql`](../services/common/migrations/001_postgres_schema.sql) — parity tables and `pg_trgm` GIN indexes (`idx_regions_norm_trgm`, `idx_regions_raw_trgm`).
2. [`002_search_upgrade.sql`](../services/common/migrations/002_search_upgrade.sql) — adds `pages.token_count`, `text_regions.search_tsv` GIN index, `search_term_deletes`, `search_specs`, and `doc_search_stats`.
3. [`003_drop_credentials_table.sql`](../services/common/migrations/003_drop_credentials_table.sql) — drops retired legacy `web*_credentials` tables/indexes if present.

Example using the `postgres` container (no host `DATABASE_URL_SYNC` variable is defined by this repo):

```bash
docker compose up -d postgres
for f in \
  services/common/migrations/001_postgres_schema.sql \
  services/common/migrations/002_search_upgrade.sql \
  services/common/migrations/003_drop_credentials_table.sql; do
  docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$f"
done
```

Confirm tables and `text_regions` indexes:

```bash
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt" -c "\di *regions*"'
```

## 2. Verify Repository Adapter & Query Plans

- Validate [`AsyncPostgresRepository`](../services/common/src/pdfpack_common/repositories/postgres.py) tests:

  ```bash
  pytest -v tests/test_postgres_adapter.py
  ```

- On a representative staging dataset, run `EXPLAIN ANALYZE` for:
  - `documents` lookup filtered by `(organization_id, workstation_id)` (`idx_docs_org_ws_created`)
  - `text_regions` substring lookup with `normalized_text ILIKE '%<TERM>%'` (confirm `idx_regions_norm_trgm`)
  - `text_regions` full-text lookup using `search_tsv` (confirm `idx_regions_tsv_gin`)
  - `idempotency_keys` concurrent inserts (confirm primary key prevents duplicates)

## 3. Quota & Queue Checks

- Confirm `MAX_SESSION_STORAGE_BYTES` (default `2147483648` / 2 GB) and `MIN_FREE_DISK_BYTES` (default `1073741824` / 1 GB) in [`services/api/src/pdfpack_api/config.py`](../services/api/src/pdfpack_api/config.py) return HTTP `507` (`InsufficientStorageError` in [`errors.py`](../services/api/src/pdfpack_api/errors.py)) before disk exhaustion.
- Confirm concurrent uploads queue cleanly through Redis Streams (`redis`) without stalling worker heartbeats.

## 4. Cutover (Once Repository Wiring Exists)

> [!WARNING]
> This repo does not include a built-in SQLite-to-PostgreSQL data-copy script. Prepare and test one on staging before running a production cutover.

1. Keep `cloudflared` stopped and stop `api` and `worker` for a clean copy window.
2. Copy SQLite rows into PostgreSQL and verify matching row counts for `documents`, `pages`, `text_regions`, `exports`, and `audit_logs`.
3. Set `USE_POSTGRES=true` in `.env` and ensure both `api` and `worker` are wired to use it.
4. Start `api` and `worker`, then verify local readiness:

   ```bash
   docker compose up -d api worker
   curl -sf http://127.0.0.1/api/v1/health/ready
   ```

   Confirm `"database": true` in the response and test sign-in, upload, search, and export locally.

## Rollback

If anything fails during or after cutover:

1. Set `USE_POSTGRES=false` in `.env`.
2. Recreate `api` and `worker`:

   ```bash
   docker compose up -d api worker
   ```

3. If the SQLite file was modified, stop `api` and `worker`, restore `/data/vault/pdfpack_store.db.pre-pg.bak` to `/data/vault/pdfpack_store.db`, and start them again.
4. Verify `curl -sf http://127.0.0.1/api/v1/health/ready` reports `"status": "ready"` and `"database": true`.

## Last Step — Restart Remote Access

Only after all local verification passes:

```bash
docker compose --profile tunnel up -d cloudflared
```
