# Access & PIN Reset Guide

## Workstation Access

| Item | Value |
| :--- | :--- |
| Local URL | `http://localhost:80` or `http://localhost:3000` (both route through `reverse-proxy` to Nginx port 80) |
| Sign-in method | Email and PIN (6–64 characters, Argon2id-hashed in `users.pin_hash`) |
| Database | SQLite WAL at `/data/vault/pdfpack_store.db` on the `api_vault` volume (default) |

> [!WARNING]
> **Changing `APP_ACCESS_PASSWORD` does not change user sign-in credentials.**
> The legacy shared-password login path in [`services/api/src/pdfpack_api/routes/auth.py`](../services/api/src/pdfpack_api/routes/auth.py) is disabled. All users sign in with their email and PIN.

## Normal PIN Change

If you know your current PIN, change it in the UI under Account Settings, or call `PATCH /api/v1/auth/account/pin` with your active session.

- New PINs must be 6–64 characters (`validate_pin` in [`services/api/src/pdfpack_api/services/auth_service.py`](../services/api/src/pdfpack_api/services/auth_service.py)).
- Changing your PIN clears `failed_pin_attempts` and `locked_until` for your account.
- To sign out of all active devices, use Account Settings or call `POST /api/v1/auth/account/logout-all`.

There is an in-app **Forgot PIN or email?** flow on `/login`, admin-issued one-time reset codes and account unlocks in **Admin → Users**, and a break-glass CLI command inside the `api` container:

```bash
docker compose exec api python -m pdfpack_api.cli reset-pin user@example.com
```

### Standard Forgotten PIN Flow (No Email Required)

1. On `/login`, click **Forgot PIN or email?**, enter your email, and submit. (PDFpack returns the same confirmation message whether or not the account exists.)
2. An admin opens **Admin → Users**, finds the account (marked **Reset requested**), clicks **Reset PIN**, and copies the one-time 24-hour code. (The code is shown only once.)
3. The user opens **Forgot PIN or email?** → **I already have a reset code**, enters their email, the code, and a new PIN. All existing sessions for that user are signed out automatically.
4. If an account is only temporarily locked after 5 failed attempts, an admin can click **Unlock** in **Admin → Users** to clear the lockout without changing the PIN.

### Forgotten Email (Sign-In ID)

PDFpack uses your email as your sign-in ID. If you forget it, give your full name to an admin so they can check it in **Admin → Users**.

## Recover a Forgotten or Locked-Out PIN (SQLite — Last-Admin Fallback)

> [!CAUTION]
> **Direct database edits can lock out all users or corrupt the store if done carelessly.**
> Make and verify a backup before modifying `/data/vault/pdfpack_store.db`. Keep remote access stopped until local sign-in passes.

1. **Stop remote access first (if enabled):**

   ```bash
   docker compose --profile tunnel stop cloudflared
   ```

2. **Stop writers (`api` and `worker`) so the SQLite file is quiescent:**

   ```bash
   docker compose stop api worker
   ```

3. **Create and verify a backup on the `api_vault` volume:**

   ```bash
   docker compose run --rm --no-deps --entrypoint python api -c "
   import sqlite3, pathlib
   src = sqlite3.connect('/data/vault/pdfpack_store.db')
   dst_path = '/data/vault/pdfpack_store.db.bak'
   dst = sqlite3.connect(dst_path)
   src.backup(dst)
   dst.close(); src.close()
   chk = sqlite3.connect(dst_path)
   print('integrity_check:', chk.execute('PRAGMA integrity_check;').fetchone()[0])
   print('users:', chk.execute('SELECT COUNT(*) FROM users;').fetchone()[0])
   chk.close()
   "
   ```

   Confirm the output prints `integrity_check: ok` and the expected user count before continuing. (The `api` image does not ship the `sqlite3` CLI; use Python's `sqlite3` module.)

4. **Reset the target user's PIN and clear any lockout.**
   This prompts without echoing so the PIN never enters shell history or process arguments:

   ```bash
   docker compose run --rm --no-deps --entrypoint python api -c "
   import getpass, sqlite3
   from datetime import datetime, timezone
   from pdfpack_api.services.auth_service import hash_pin, validate_pin

   email = input('Account email: ').strip().lower()
   new_pin = validate_pin(getpass.getpass('New PIN (6-64 chars): '))
   confirm = getpass.getpass('Confirm new PIN: ').strip()
   if new_pin != confirm:
       raise SystemExit('PINs do not match; no changes made.')

   conn = sqlite3.connect('/data/vault/pdfpack_store.db')
   cur = conn.execute(
       'UPDATE users SET pin_hash = ?, failed_pin_attempts = 0, locked_until = NULL, updated_at = ? WHERE lower(email) = ?',
       (hash_pin(new_pin), datetime.now(timezone.utc).isoformat(), email),
   )
   if cur.rowcount != 1:
       conn.rollback()
       raise SystemExit(f'Expected 1 matching user, found {cur.rowcount}; rolled back.')
   conn.commit()
   conn.close()
   print('PIN updated and lockout cleared.')
   "
   ```

5. **Restart `api` and `worker` and verify locally:**

   ```bash
   docker compose up -d api worker
   curl -sf http://127.0.0.1/api/v1/health/ready
   ```

   Sign in at `http://localhost` with the updated email and PIN before re-enabling remote access.

6. **Optional — invalidate existing sessions:**
   After signing in, call `POST /api/v1/auth/account/logout-all`, or rotate `JWT_SECRET` in `.env` (leave `JWT_PREVIOUS_SECRET` unset to force every user to sign in again; set it to allow existing cookies during rotation) and recreate `api` and `frontend`.

7. **Rollback (if anything goes wrong):**

   ```bash
   docker compose stop api worker
   docker compose run --rm --no-deps --entrypoint python api -c "
   import shutil
   shutil.copy2('/data/vault/pdfpack_store.db.bak', '/data/vault/pdfpack_store.db')
   print('Restored backup.')
   "
   docker compose up -d api worker
   ```

   Remove `/data/vault/pdfpack_store.db.bak` once you have verified sign-in and no longer need the rollback snapshot.

8. **Last step — restart remote access (only after local checks pass):**

   ```bash
   docker compose --profile tunnel up -d cloudflared
   ```

## Rotating `APP_ACCESS_PASSWORD` in `.env`

Although `APP_ACCESS_PASSWORD` is no longer used for login, [`docker-compose.yml`](../docker-compose.yml) still requires it on `api` and `frontend`, and [`services/api/src/pdfpack_api/main.py`](../services/api/src/pdfpack_api/main.py) fails startup in non-`development`/non-`test` environments if it is shorter than 8 characters or set to a known default (`pdfpack2026`, `2026`, `password`, `admin`).

1. Stop the tunnel if enabled:

   ```bash
   docker compose --profile tunnel stop cloudflared
   ```

2. Back up `.env` securely (do not commit it).
3. Update `APP_ACCESS_PASSWORD=<STRONG_RANDOM_VALUE>` in `.env`.
4. Recreate `api` and `frontend`:

   ```bash
   docker compose up -d api frontend
   ```

5. Verify locally:

   ```bash
   curl -sf http://127.0.0.1/healthz
   curl -sf http://127.0.0.1/api/v1/health/ready
   ```

6. **Last step — restart the tunnel (only after local checks pass):**

   ```bash
   docker compose --profile tunnel up -d cloudflared
   ```

> [!NOTE]
> PostgreSQL PIN-recovery steps are not included here because `api` and `worker` still use SQLite WAL by default; see [postgres-cutover.md](postgres-cutover.md).
