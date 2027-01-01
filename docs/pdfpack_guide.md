# PDFpack User Guide

A practical manual for using and administering PDFpack. For installation and developer setup, see the [project README](../README.md). For other project docs, see the [documentation index](README.md).

## Contents

1. [What PDFpack Is](#1-what-pdfpack-is)
2. [Setup, Accounts, and Sign-In](#2-setup-accounts-and-sign-in)
3. [Uploading PDFs and Indexing](#3-uploading-pdfs-and-indexing)
4. [Searching and Verifying Results](#4-searching-and-verifying-results)
5. [Selecting Pages and Exporting a WorkPack](#5-selecting-pages-and-exporting-a-workpack)
6. [Selecting Text in the Viewer](#6-selecting-text-in-the-viewer)
7. [Markup and Annotation Colours](#7-markup-and-annotation-colours)
8. [Duplicate Handling](#8-duplicate-handling)
9. [Admin Console and Audit Log](#9-admin-console-and-audit-log)
10. [Troubleshooting](#10-troubleshooting)
11. [FAQ](#11-faq)

---

## 1. What PDFpack Is

PDFpack is a self-hosted web app for reviewing, searching, and assembling engineering drawings, P&IDs, schematics, and technical PDFs. It extracts vector text and runs local Tesseract OCR so you can find equipment tags, phrases, specs, and notes directly inside your browser—then compile selected sheets into a single lossless **WorkPack** PDF with optional markups and a cover page.

It is built for engineers, reviewers, and document-control teams who work with large technical PDFs and want everything kept on their own server without calling external cloud services.

---

## 2. Setup, Accounts, and Sign-In

### First-time Admin setup

When PDFpack starts with no accounts yet, visiting the app opens the **Set up admin account** screen:

1. Enter your **Full name**, **Email**, **PIN** (6–64 characters), and **Confirm PIN**.
2. Leave **Keep me signed in (7 days)** checked if you want a 7-day session.
3. Select **Create admin account**.

Once the first admin account is created, setup closes permanently. All future accounts are created through sign-up.

### Requesting access or registering

On the sign-in screen, switch to the **Request access** tab (or **Register** when admin approval is turned off):

1. Fill in **Full name**, **Email**, and **PIN** (at least 6 characters).
2. Click **Submit request** (or **Create account**).

What happens next depends on the admin approval setting:

- **Approval required (default):** Your request is saved and you see the **Request sent** screen with the note *Waiting for admin approval*. You cannot sign in until an admin approves your account.
- **Approval turned off:** Your account is approved immediately and opens your own workspace.

### Signing in with email and PIN

On the **Sign in** tab:

1. Enter your **Email** and **PIN**.
2. Use the eye button to show or hide your PIN. A **Caps Lock is on** hint appears automatically if needed.
3. Optionally keep **Keep me signed in (7 days)** checked.
4. Click **Sign in**.

### What pending, rejected, and disabled users see

If you try to sign in before your account is active, PDFpack blocks access with a clear message:

- **Waiting (`pending`):** *"Your account is waiting for admin approval."* Ask an admin to approve your account in `/admin`.
- **Rejected (`rejected`):** *"Your account request was declined."* Contact an admin if you still need access.
- **Disabled (`disabled`):** *"Your account has been disabled."* Contact an admin to restore access.

### Account settings

Open the top-right account menu and select **Account** (*Profile, PIN and devices*) to view your profile, change your PIN (enter current PIN, new PIN of at least 6 characters, and confirm), or sign out from all devices.

To rotate the deployment access secret (`APP_ACCESS_PASSWORD`), see the [Access Secret Reset Guide](password-reset-guide.md).

---

## 3. Uploading PDFs and Indexing

Use the header upload buttons to add PDFs to your vault: **Upload PDF to Vault** for a single file, or **Open Batch Upload** to queue multiple files at once.

### Single PDF upload and orientation check

Selecting a single PDF opens the orientation confirmation dialog with a fast preview:

- Rotate pages globally or per page (`0°`, `90°`, `180°`, `270°`), zoom (`Z`), or flip before indexing.
- Click **Confirm & index** (or press `Enter`) to apply rotation and run full text extraction and OCR so every page is searchable.
- Click **Quick open** to open the PDF immediately for viewing and manual markup without running OCR.

If you used **Quick open**, search stays disabled until the file is indexed. You can trigger full indexing anytime without re-uploading by clicking **Index now** in the header, the search results pane, the footer indexing bubble, or the indexing status modal.

### Batch Upload

The **Batch Upload** dialog lets you upload multiple PDFs together, add more files while uploads are running, and track progress per file with filters for `All`, `Active`, `Ready`, `Queued`, `Skipped`, and `Failed`.

Typical per-file stage labels include:

| Stage / Status | Meaning |
| :--- | :--- |
| `Waiting in queue` | Waiting for an upload slot |
| `Uploading` / `Uploading part X of Y` | Transferring 5 MB chunks (shows MB/s) |
| `Checking file` | Assembling and verifying the PDF |
| `Scanning pages` | Detecting page count and sheet geometry |
| `Indexing page X of Y` | Extracting vector text and running OCR |
| `Ready` | Finished and searchable |
| `Stopped` / `Skipped` / `Failed` | Cancelled, skipped, or hit an error |

### Indexing status and what to do while waiting

PDFpack unlocks viewing as soon as page scanning finishes, while text extraction and OCR continue in the background. While indexing runs:

- You can browse pages, zoom, pan, add manual markups, and build a WorkPack.
- Open the indexing status modal from the footer bubble to check overall health, filter pages (`All`, `Native`, `OCR`, `Pending`, `Warning`), jump to a specific page, inspect warnings, or stop indexing.
- Search becomes complete once the document status settles as indexed. If some pages could not be indexed or carry partial warnings, they are listed under the **Warning** filter so you can review them before exporting.

---

## 4. Searching and Verifying Results

Use the search bar in the header to find text across your drawings.

### Choosing search scope

Use the segmented toggle next to the search bar:

- **Active PDF** — searches only the document currently open in the viewer.
- **All vault** — searches every indexed PDF in your vault.

### Supported query types

Click the search guide icon beside the search bar for interactive examples. All of the following work out of the box:

| Mode | Syntax | Example | Best for |
| :--- | :--- | :--- | :--- |
| Word / number / spec | Plain text | `sample` | Exact words, numbers, or symbols (`"`, `%`, `#`, `+`, `/`) |
| Equipment tag | `AA-000A` | `PT-001A` | Tags with hyphens, spaces, underscores, or stacked instrument bubbles |
| Exact phrase | Multiple words or `"..."` | `FEEDWATER CONTROL` | Words sitting next to each other (handles line-break hyphens) |
| Spec range / unit | `..`, `>=`, `<=`, `±` | `>=20 BAR`, `10..30`, `25 BAR ±5%` | Numeric ranges and unit-aware comparisons |
| Wildcard | `*`, `?` | `PT-*`, `TI-?001` | Partial tags or codes (does not cross spaces) |
| Boolean | `AND`, `NOT`, `( )` | `AB-123 AND item NOT draft` | Multiple terms on the same page or exclusions |
| Proximity | `NEAR/N` | `FEEDWATER NEAR/72 CONTROL` | Two terms within `N` PDF points (`72 pt = 1 inch`) |
| Fuzzy | Enable in filter menu | `sampl` | Typos, swapped letters, and rough scan text (1 or 2 edits) |
| Regex | `/pattern/` or `regex:` | `/PID-\d+/` | Strict numbering rules (up to 128 chars, 1.5 s timeout) |

By default, searches ignore case and automatically check common OCR lookalikes (`O`/`0`, `I`/`1`/`L`, `S`/`5`, `B`/`8`). Turn on **Case sensitive** or **Exact only** in the filter menu when you need stricter matching.

### Verifying matches in the viewer

Results appear in the right-side matches list grouped by match confidence (exact matches first, then variants, lookalikes, and fuzzy candidates):

- Click any result card to jump straight to that sheet and center the highlight box.
- Click **Highlights** in the viewer top toolbar (or press `H`) to toggle highlight boxes on or off.
- Use the batch toolbar (**All** / **None**) beneath the matches header to control which search markups are included when exporting.
- If a search returns zero matches, the panel suggests one-click alternatives—such as trying `AND` / `NEAR/150`, adding a `*` wildcard, turning on fuzzy matching, or expanding scope to all vault PDFs.
- To compare documents with optional semantic related-page matching, an operator must enable `ENABLE_SEMANTIC_SEARCH=true` in the environment.

---

## 5. Selecting Pages and Exporting a WorkPack

### Selecting sheets

Open the **Pages** rail on the left to browse page thumbnails for the active document. Tick the pages you want to include in your **WorkPack**. Selected sheets appear in the right-side WorkPack manifest and persist as you switch between PDFs, so a single WorkPack can combine pages from multiple documents.

Use the manifest toolbar to organize your pack before exporting:

- Drag cards to reorder sheets manually.
- Click **Sort 1-9** to sort naturally by document name and sheet number.
- Click **Reverse** to flip the sheet order.
- Click **Clear** to remove all compiled sheets (asks for confirmation).

### Cover page and export markup options

Above the export button in the WorkPack manifest:

- Click **Edit cover page** to open Cover Page Studio and customize the cover sheet (fields, banner, header, audit info, sign-off, and templates).
- Use the toggle switch next to it to turn the cover page **ON** or **OFF**. When ON, it is prepended to the exported PDF.

In the viewer top toolbar, click the **Markup** button to cycle the export markup format:

- **Markup: CAD Box** — outlines matches with vector callout boxes.
- **Markup: Highlight** — applies translucent highlights over matches.
- **Markup: Clean** — exports sheets without search markups.

### Exporting, renaming, and downloading

1. Click **Export WorkPack** at the bottom of the manifest.
2. When export finishes, the result dialog opens showing page count, file size, embedded markup count, and a lossless indicator.
3. Click the filename or **Rename** to change the download name (`Enter` saves, `Esc` cancels; invalid path characters become underscores). Use the restore icon to reset to the default name, or copy the filename with the copy button.
4. Click **Preview** to inspect the PDF in the browser, or **Download PDF** to save it locally.

If any selected sheet was only partially indexed or exported with an admin override, the dialog displays a notice confirming that a warning banner is stamped on those sheets.

---

## 6. Selecting Text in the Viewer

Text selection is built directly into the **Pointer / Select text tool** on the viewer's right-side markup rail:

1. Make sure **Pointer / Select text tool** is selected (default).
2. Click and drag across indexed words on the current page.
3. Release to open the floating action bar above your selection:
   - **Copy text** — copies the selected words to your clipboard (button briefly confirms `Copied`).
   - **Search this** — runs a search for the selected text right away.
   - **×** (*Clear selection*) — dismisses the selection and toolbar.

Note that text selection works on indexed text (native vector text or completed OCR). If a file was opened with **Quick open**, run **Index now** first.

---

## 7. Markup and Annotation Colours

The vertical markup rail on the right edge of the viewer provides navigation, drawing, and colour controls:

- **Tools:** **Pointer / Select text tool**, **Pan hand tool**, and **Draw Manual CAD Markup Box (B)** (click and drag on the drawing to create a box or highlight).
- **Styles:** **Box Border style** or **Translucent Vector Highlight style**.
- **Colour presets:**
  - **CAD Callout (Safety Red)** — `#DC2626`
  - **Attention / Review (Amber)** — `#F59E0B`
  - **Engineering Note (Cobalt Blue)** — `#2563EB`
  - **Verified / As-Built (Emerald Green)** — `#10B981`
- **Layer controls:** Shows the manual markup count for the active page, toggles visibility (*Manual Markups Visible / Hidden*), deletes the selected markup (`Delete` / `Backspace`), or clears all manual markups on the current page.

### Where the chosen colour applies

Selecting a colour updates the active annotation colour used for:

- New manual markups you draw on the canvas.
- Active and attached search markup overlays in the viewer.
- Accent indicators on search hit cards in the matches list.
- Attached markup previews and counts in the WorkPack manifest.
- Embedded callout boxes and highlights in exported WorkPack PDFs.

---

## 8. Duplicate Handling

PDFpack identifies PDFs by their **SHA-256 content hash**, so identical files are detected even when they have different filenames.

### During upload

When client-side hash prechecking is enabled (`ENABLE_HASH_PRECHECK=true`, the default), uploading a PDF that already exists in your vault opens the **File already in your vault** dialog showing the existing filename, page count, file size, date added, copy count (if more than one), and a short SHA-256 fingerprint:

- **Open existing** — cancels the upload and jumps directly to the file already in your vault.
- **Upload copy** — adds a separate vault entry under your new filename without re-storing the underlying file bytes.
- Close / `Esc` — cancels the upload.

### In PDF Vault

In the Vault pane, identical files are grouped and display an **`N copies`** badge. From any document's menu you can choose:

- **Open in viewer** — loads the PDF into the main viewport.
- **Download original PDF** — downloads the unaltered source file.
- **Delete** — removes that entry (with confirmation). You can also select multiple files and use **Delete selected files** for bulk cleanup.

---

## 9. Admin Console and Audit Log

Admin users see **Admin console** (*Users, workspaces and audit log*) in the top-right account menu, which opens `/admin`. It has four tabs:

### Users

Manage every account with status filter chips (`All`, `Waiting`, `Approved`, `Rejected`) and a search box for name or email. The **Users** tab shows a badge count when requests are waiting.

Available row actions depend on account status and role:

- **Waiting (`pending`):** **Approve**, **Reject**, **Delete request**.
- **Approved (`user`):** **Make admin**, **Reject**, **Delete user**.
- **Approved (`admin`):** **Remove admin** (not on yourself or the last active admin), **Reject**, **Delete user** (protected against self-action and removing the last active admin).
- **Rejected (`rejected`):** **Approve**, **Delete request**.

### Workspaces

Shows each workspace with its name, owner, role, status, PDF count, creation date, and a **Delete workspace** button. You cannot delete your own workspace or an active admin's workspace.

### Settings

Contains the approval policy toggle:

- **Require admin approval for new users** (`On` / `Off`) — when ON, new registrations stay waiting until an admin approves them; when OFF, new users get a workspace immediately.

### Audit log

Displays activity grouped by day with:

- Filter chips: `All`, `Sign-ins`, `Users`, `Documents`, `Workspaces`, and `Admin` (with counts).
- Free-text search and refresh.
- Page size options: `10`, `25`, `50`, or `100` entries per page.
- Expandable event details drawer with exact timestamps, human-readable fields, and **Copy** buttons.

---

## 10. Troubleshooting

### Health checks and service status

Verify that containers are running and healthy:

```bash
docker compose ps
docker compose logs -f api worker reverse-proxy
```

Check the built-in health endpoints:

| Endpoint | Purpose |
| :--- | :--- |
| `http://localhost/api/health` (or `http://localhost:3000/api/health`) | Frontend liveness probe (`status: "healthy"`) |
| `http://localhost/api/v1/health` | API minimal liveness probe (`status: "healthy"`) |
| `http://localhost/api/v1/health/ready` | API readiness probe checking `vault`, `database`, `redis`, and `worker_fleet` (returns `HTTP 503` if degraded) |

From inside the container network, `frontend` listens on port `3000` and `api` listens on port `8000`. On the host, `reverse-proxy` binds `127.0.0.1:${NGINX_PORT:-80}`, `127.0.0.1:${NGINX_SSL_PORT:-443}`, and `127.0.0.1:3000`.

### Remote access with Cloudflare Tunnel

The `cloudflared` service is disabled by default. To enable it, set `CLOUDFLARE_TUNNEL_TOKEN` in `.env` and start the tunnel profile:

```bash
docker compose --profile tunnel up -d
```

Check tunnel logs if remote requests fail:

```bash
docker compose --profile tunnel logs -f cloudflared
```

If sign-in or state-changing requests fail with a cross-origin error behind a tunnel or proxy, confirm `PUBLIC_BASE_URL` in `.env` matches the exact public origin (scheme and host).

### Common issues

- **API refuses to start on boot:** In production (`ENVIRONMENT` other than `development` or `test`), `JWT_SECRET` must be non-default and at least 32 characters, and `APP_ACCESS_PASSWORD` must be non-default and at least 8 characters.
- **Locked out of sign-in:** Repeated failed PIN attempts trigger rate limiting (*"Too many failed login attempts. Try again in X minute(s)."*). Wait for the cooldown window to expire or check the account email/PIN.
- **Search is disabled after upload:** The PDF was opened with **Quick open**. Click **Index now** to run OCR and enable search.
- **Export blocked (`HTTP 409`):** One or more selected sheets are not yet indexed. Wait for indexing to finish, remove those sheets, or have an admin override with a logged reason.
- **Resetting the access secret:** Follow the [Access Secret Reset Guide](password-reset-guide.md).
- **Database architecture or PostgreSQL migration:** See [Architecture.md](Architecture.md) and [postgres-cutover.md](postgres-cutover.md).
- **Design tokens and UI guidelines:** See [DESIGN.md](DESIGN.md).

---

## 11. FAQ

**Does PDFpack send my PDFs to the cloud or any external AI service?**
No. PDFpack runs locally with `AIRGAP_STRICT_MODE=true` by default, and OCR workers run on an internal Docker network (`pdfpack_worker_net`) with no outbound internet access.

**What happens if I upload the exact same PDF twice?**
PDFpack detects the matching SHA-256 hash and asks whether to **Open existing** or **Upload copy**. Choosing **Upload copy** creates a separate entry with your new name without duplicating the stored file bytes.

**What is the maximum PDF size or page count?**
By default, `MAX_FILE_SIZE_BYTES` is `524288000` (500 MB) and `MAX_PAGE_COUNT` is `2000`. Both are configurable in `.env`.

**Can I use PDFpack before OCR finishes?**
Yes. Once page scanning completes, you can view pages, pan/zoom, add manual markups, and select sheets for a WorkPack while OCR finishes in the background.

**Can I recover a deleted user or workspace?**
Deletions from the Admin console are confirmed via a modal and remove the selected record. Use the **Audit log** tab to review who performed any deletion and when.

**Which database is active by default?**
SQLite WAL with FTS5 trigram indexing is active by default (`USE_POSTGRES=false`). To switch to PostgreSQL 16, see the [PostgreSQL cutover checklist](postgres-cutover.md).
