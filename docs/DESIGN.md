# PDFpack Design System

A calm, drafting-table interface for searching engineering PDFs and building lossless WorkPacks locally.

Every value below is taken from the stylesheets and components in `frontend/src/`. The stylesheet manifest is [globals.css](../frontend/src/app/globals.css), which loads files in cascade order: `01-base-tokens.css`, `06-ui-controls.css`, `02-header-and-status.css`, `03-panes-and-overlays.css`, `04-cover-page-studio.css`, `05-workflow-modals.css`, and `07-motion-effects.css`.

## Direction

- **Character:** Exact, calm, tactile, drafting-table plain.
- **World:** Vellum drawings, steel straightedges, ink linework, and red-pencil callout boxes.
- **Focus:** The PDF viewport with tier-coded callout boxes and the Cover Page Studio A4 preview stay front and center. Surrounding chrome stays neutral.
- **Signature:** A crisp hairline rectangle paired with a monospaced tag/coordinate readout marks active hits, active sheet selection, and editable cover-sheet regions.
- **Canonical terms:** Use `WorkPack` (one word) and `Matches` (right pane).

## Design Tokens

Defined in [01-base-tokens.css](../frontend/src/app/styles/01-base-tokens.css).

### Neutral Palette & Workspace Surfaces

| Token | Value | Role |
| :--- | :--- | :--- |
| `--canvas` / `--bg-app` / `--bg-canvas-rail` | `#F5F5FA` | App background, secondary panels, resting chip/control fills |
| `--surface` / `--surface-alt` / `--bg-header` / `--bg-panel` | `#FFFFFF` | Sheets, modals, headers, primary cards |
| `--bg-surface-raised` | `#F5F5FA` | Raised neutral fill (table headers, detail items, badges) |
| `--surface-subtle` | `#FAF9FB` | Subtle header/footer tint, disabled header button fill |
| `--surface-hover-alt` | `#F5F4F8` | Alternate quiet hover fill |
| `--surface-card-quiet` | `#FAFAFC` | Quiet resting card surface |
| `--bg-surface-hover` | `#EFEFF5` | Quiet hover step |
| `--bg-surface-active` | `#E5E5ED` | Pressed/active neutral surface |
| `--neutral-1` / `--border-hairline` / `--border-subtle` | `#D6D6DF` | 1px hairlines and dividers |
| `--neutral-2` / `--border-hover` | `#B8B8C6` | Scrollbar thumbs and hover borders |
| `--border-control` | `#8C8C99` | Control edges (3.31:1 on white, WCAG 1.4.11) |
| `--border-control-hover` | `#5C5C66` | Hovered control border |
| `--border-disabled` | `#E2E2EA` | Disabled border |
| `--bg-disabled` | `#F5F5FA` | Disabled fill |
| `--bg-readonly` | `#FAF9FB` | Read-only fill |
| `--border-readonly` | `#D6D6DF` | Read-only dashed border |
| `--ink` / `--text-primary` | `#161616` | Primary headings and critical text |
| `--body` / `--ink-2` / `--text-secondary` | `#33333B` | Secondary headings and body copy |
| `--muted` / `--text-tertiary` | `#47474F` | Meta text, labels, icons (8.47:1 on canvas) |
| `--faint` / `--text-muted` / `--text-disabled` | `#707078` | Placeholders, captions, disabled text (4.52:1 on canvas) |
| `--accent-1` | `#292931` | Dark tone for filled dark badges and active toggle buttons |

### Brand & Semantic Tokens

| Token | Value | Role |
| :--- | :--- | :--- |
| `--primary` / `--status-danger` / `--link-color` | `#C82823` | Brand red for primary CTAs, active callout borders, links |
| `--primary-hover` / `--link-hover` | `#A61D19` | Hover red |
| `--primary-active` | `#161616` | Pressed primary button background |
| `--link-visited` | `#7A2320` | Visited link color |
| `--on-primary` | `#FFFFFF` | Text on primary red surfaces |
| `--accent` | `#FFC233` | Secondary yellow highlight accent |
| `--accent-hover` | `#EF9E02` | Hover yellow |
| `--status-success` / `--success-text` | `#047857` | Verified / indexed state, ON switch track |
| `--success-surface` | `#ECFDF5` | Success pill/banner fill |
| `--success-surface-hover` | `#E0F7EE` | Success button hover fill |
| `--success-border` | `rgba(4, 120, 87, 0.42)` | Success border |
| `--status-warning` | `#B45309` | Warning icon/accent |
| `--warning-text` | `#92400E` | Warning text |
| `--warning-surface` | `#FEF9E7` | Warning pill/banner fill |
| `--warning-border` | `rgba(180, 83, 9, 0.42)` | Warning border |
| `--warning-border-strong` | `#FCD34D` | Strong warning border |
| `--danger-text` | `#B91C1C` | Error / destructive text |
| `--danger-text-strong` | `#991B1B` | Hover danger menu text |
| `--danger-surface` / `--primary-surface` | `#FEF2F2` | Danger/active red-tint surface |
| `--danger-surface-soft` | `#FFF5F5` | Soft danger hover surface |
| `--danger-surface-tint` | `#FFF9F9` | Subtle red-tint hover surface |
| `--danger-border` / `--primary-border` | `rgba(200, 40, 35, 0.34)` | Danger/active border |
| `--danger-border-strong` | `rgba(200, 40, 35, 0.68)` | Strong danger border |
| `--switch-track-off` | `#8C8C99` | OFF switch track (3.31:1 on white) |
| `--switch-track-off-hover` | `#707078` | Hovered OFF switch track |
| `--toast-bg` / `--toast-border` / `--toast-text` | `#161616` / `#33333B` / `#F8FAFC` | Dark toast & tooltip surface |
| `--toast-success` | `#10B981` | Toast success icon |

### Match Tier Colors

Reserved for viewport match boxes, the tier legend, search-suggest badges, and semantic category pills (such as audit area pills). Keep general chrome neutral plus `--primary`.

| Tier | Token | Value | Surface | Text | Border |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Exact native | `--tier-1-native` | `#059669` | `var(--success-surface)` | `var(--success-text)` | `var(--success-border)` |
| Exact OCR | `--tier-2-ocr` | `#0284C7` | `#F0F9FF` | `#0369A1` | `rgba(2, 132, 199, 0.3)` |
| Normalized variant | `--tier-3-norm` | `#D97706` | `var(--warning-surface)` | `#B45309` | `rgba(217, 119, 6, 0.3)` |
| OCR lookalike | `--tier-4-conf` | `#7C3AED` | `#F5F3FF` | `#6D28D9` | `rgba(124, 58, 237, 0.3)` |
| Fuzzy candidate | `--tier-5-fuzzy` | `#EA580C` | `#FFF7ED` | `#C2410C` | `rgba(234, 88, 12, 0.3)` |

### Radii, Shadows & Z-Index Ladder

- **Radii:** `--radius-none` (`0px`), `--radius-xs` (`4px`: keycaps, badges, compact chips), `--radius-sm` (`8px`: buttons, inputs, rows, cards), `--radius-md` (`12px`: modals, admin panels), `--radius-lg` (`16px`: large shells), `--radius-full` (`9999px`: pills, avatars, switches).
- **Shadows:** `--shadow-sm`, `--shadow-card`, `--shadow-hover`, `--shadow-md`, `--shadow-popover`, plus button depth tokens (`--shadow-btn-rest`, `--shadow-btn-hover`, `--shadow-btn-primary`, `--shadow-btn-primary-hover`, `--shadow-btn-primary-press`, `--shadow-btn-accent`, `--shadow-btn-accent-hover`).
- **Z-index ladder:** `--z-base` (`0`), `--z-header` (`100`), `--z-dropdown` (`120`), `--z-modal` (`1041`), `--z-menu-portal` (`1200`), `--z-popover` (`1250`), `--z-tooltip` (`1280`), `--z-confirm` (`1300`), `--z-toast` (`1320`), `--z-overlay` (`9998`), `--z-flight` (`9999`).

## Typography

Variable fonts (`font-weight: 100 900`) are bundled locally in `frontend/public/fonts/` (`woff2`, zero outbound CDN requests) so builds and runtime stay air-gapped.

- **Interface:** `Geist` (`--font-sans`), with system sans fallbacks.
- **Figures, tags, hashes, shortcuts:** `Geist Mono` (`--font-mono`), with system monospace fallbacks.
- **Weights:** `400` and `500` by default; `600` for key titles, active states, and primary buttons.
- **Type scale:**

| Token | Size | Typical Use |
| :--- | :--- | :--- |
| `--text-micro` | `11px` | Floor for real UI chrome — chips, badges, keycaps, micro-labels |
| `--text-sm` | `12px` | Meta copy, captions, field labels, helper text |
| `--text-base` | `13px` | Dense controls, menu items, table cells |
| `--text-md` | `14px` | Primary inputs, default buttons, body copy |
| `--text-lg` | `16px` | Modal and header titles |
| `--text-xl` | `20px` | Empty-state headings |
| `--text-display` | `28px` | Login title |

- **Rules:** Sentence case everywhere, no italic emphasis in chrome, `tabular-nums` for changing counts, timestamps, and coordinates. Scaled A4 print previews and miniature illustrations are exempt from the `11px` floor.
- **Copy voice:** Plain, direct, sentence case, no exclamation marks, no trailing periods on short labels.
- **General icons:** `lucide-react`, `14–16px`, `strokeWidth={1.5}` (buttons use `1.75`, see below), inheriting text color. No emojis or `Sparkles`.

## Spacing

Base grid is `4px`, defined in [01-base-tokens.css](../frontend/src/app/styles/01-base-tokens.css):

| Token | Value |
| :--- | :--- |
| `--space-xxs` | `4px` |
| `--space-xs` | `8px` |
| `--space-sm` | `12px` |
| `--space-md` | `16px` |
| `--space-lg` | `20px` |
| `--space-xl` | `24px` |
| `--space-xxl` | `28px` |
| `--space-xxxl` | `32px` |
| `--space-section` | `36px` |
| `--space-band` | `40px` |

## Button System

Button tokens and classes live in [01-base-tokens.css](../frontend/src/app/styles/01-base-tokens.css); the React wrapper lives in [Button.tsx](../frontend/src/components/ui/Button.tsx). Contract tests live in [buttonTokens.test.mts](../frontend/src/lib/__tests__/buttonTokens.test.mts).

### Shared Tokens

| Token | Value | Role |
| :--- | :--- | :--- |
| `--btn-gap` | `8px` | Icon-to-label gap (default size) |
| `--btn-gap-sm` | `6px` | Icon-to-label gap (`sm` size / `.btn-muted`) |
| `--btn-pad` | `10px 16px` | Default padding |
| `--btn-pad-sm` | `8px 14px` | Compact padding (`.btn-sm` / `.btn-muted`) |
| `--btn-radius` | `var(--radius-sm)` (`8px`) | Standard corner radius |
| `--btn-radius-pill` | `var(--radius-full)` (`9999px`) | Pill modifier (`.btn-pill`) |
| `--btn-border` | `var(--border-control)` (`#8C8C99`) | Border on `.btn-secondary` and `.btn-ghost` |
| `--btn-border-hover` | `var(--border-control-hover)` (`#5C5C66`) | Hover border |
| `--btn-icon-size` | `16px` | Default icon size |
| `--btn-icon-stroke` | `1.75` | Default icon stroke width |

### Variants & Modifiers

All shared button classes use `display: inline-flex`, `align-items: center`, `justify-content: center`, and `line-height: 1`.

- **`.btn-primary`:** `--primary` fill, `--on-primary` text, `min-height: 38px`, `14px`, `font-weight: 600`, no border. Hover switches to `--primary-hover`; active switches to `--primary-active` (`#161616`).
- **`.btn-secondary`:** `--surface-alt` fill, `--primary` text, `min-height: 38px`, `14px`, `font-weight: 600`, `1px solid var(--btn-border)`. Hover shifts border/text to `--primary-hover` and fill to `--danger-surface-tint`.
- **`.btn-ghost`:** Transparent fill, `--ink` text, `min-height: 38px`, `14px`, `font-weight: 500`, `1px solid var(--btn-border)`. Hover fills `--canvas` with `--btn-border-hover`.
- **`.btn-muted`:** Transparent fill, `--muted` text, `min-height: 34px`, `13px`, `font-weight: 500`, `padding: var(--btn-pad-sm)`, `gap: var(--btn-gap-sm)`, no border.
- **Modifiers:** `.btn-sm` (`min-height: 34px`, `padding: var(--btn-pad-sm)`, `gap: var(--btn-gap-sm)`, `13px`), `.btn-pill` (`border-radius: var(--btn-radius-pill)`), `.btn-icon` (inline-flex centered icon wrapper).
- **Disabled state:** Shared `.btn-*` classes use `opacity: 0.5`, `cursor: not-allowed`, and remove box shadow. (Header buttons `.header-btn:disabled` keep `opacity: 1` and switch to `--surface-subtle`, `--border-disabled`, and `--text-disabled`.)

### Leading & Trailing Icon Rules

In [Button.tsx](../frontend/src/components/ui/Button.tsx):

- Defaults: `variant="secondary"`, `size="default"`, `pill={false}`, `type="button"`.
- **`leadingIcon`** renders before `children` (used for action icons such as refresh, delete, sign out, or previous chevron).
- **`trailingIcon`** renders after `children` (used for directional, dropdown, or external icons such as next chevron).
- Both slots run through `decorateIcon`, which clones valid React elements with `'aria-hidden': true`. For component icons (such as `lucide-react`), it fills in `size={16}` and `strokeWidth={1.75}` if the caller did not pass them explicitly.
- Direct `<svg>` children inside `.btn-*` get `flex-shrink: 0` so icons never compress next to long labels.

For destructive actions that need deliberate confirmation (such as Empty Vault, Delete Account, or Reset Cover Page), use `HoldToConfirmButton` instead of a standard button.

## Shell & Panes

The workstation layout is composed in [page.tsx](../frontend/src/app/page.tsx) and styled in [03-panes-and-overlays.css](../frontend/src/app/styles/03-panes-and-overlays.css).

- **Chrome heights:** `--header-height` (`60px`), `--pane-header-height` (`56px`), `--footer-height` (`36px`). Pane header icon buttons use `--pane-header-btn-size` (`30px`).
- **Five panes in DOM order:**
  1. `VaultPane` (left) — vault file explorer.
  2. `ThumbnailRail` (left) — sheet thumbnails ("Pages").
  3. `PdfViewport` (center, fluid `flex: 1`) — high-DPI canvas with SVG overlay, `56px` top toolbar, and `44px` right-edge markup rail.
  4. `EvidenceMatrix` (right) — search results ("Matches").
  5. `WorkPackManifest` (right) — export builder ("WorkPack").
- **Side-pane widths:** All four collapsible side panes share `--side-pane-width: clamp(232px, 18vw, 260px)` (aliased to `--left-rail-width` and `--right-panel-width`). When collapsed, each pane becomes a `44px` vertical strip (`.side-pane--collapsed`).
- **Pairing rule & initial state:** Defined in [layoutAndMarkupSlice.ts](../frontend/src/store/slices/layoutAndMarkupSlice.ts). At most two side panes stay open at once — one on the left (Vault or Pages) and one on the right (Matches or WorkPack). Opening a pane automatically collapses its sibling on the same side. Default initial state opens Vault and keeps Pages, Matches, and WorkPack collapsed.
- **Empty-state offset:** `--pane-empty-top: clamp(72px, 17vh, 180px)`.

## Viewport Tools & Markup Rail

### Top Toolbar

Implemented in [ViewportTopToolbar.tsx](../frontend/src/components/viewport/ViewportTopToolbar.tsx) (`--pane-header-height: 56px`):

- **Zoom stepper:** Zoom out, reset to `100%` readout, zoom in (range `25%`–`500%`).
- **View presets:** `Fit Window` and rotate 90° clockwise (shows current effective rotation angle).
- **Preview resolution:** Dropdown with options from [constants.ts](../frontend/src/components/viewport/constants.ts) — `72 DPI` (Draft), `100 DPI` (Compact), `150 DPI` (Default), `200 DPI` (High Quality), `300 DPI` (Max). Preference auto-saves.
- **Highlights toggle:** Shows/hides search hit boxes (`H` hotkey) with current page hit count.
- **Export markup cycle:** Cycles `CAD Box` → `Highlight` → `Clean`.
- **Focus Mode toggle:** Collapses or restores side panes.

### Markup Rail Tools

Implemented in [ViewportMarkupRail.tsx](../frontend/src/components/viewport/ViewportMarkupRail.tsx) (`44px` wide, right edge of viewport), with interaction and cursor logic in [PdfViewport.tsx](../frontend/src/components/PdfViewport.tsx) and state defaults in [layoutAndMarkupSlice.ts](../frontend/src/store/slices/layoutAndMarkupSlice.ts).

| Tool | `canvasTool` | Icon / Title | Cursor | Behaviour |
| :--- | :--- | :--- | :--- | :--- |
| Pan hand tool (default) | `'pan'` | `Hand` (`14px`) — `Pan hand tool` | `grab` at rest, `grabbing` while dragging | Left-drag scrolls the viewport. Middle-mouse drag also pans from any tool. |
| Pointer / Select text tool | `'select'` | `MousePointer` (`14px`) — `Pointer / Select text tool` | `text` over a word or while selecting; `move` when dragging an annotation; `crosshair` when resizing; `default` otherwise | Fetches indexed native + OCR page words (`fetchPageWords`). Supports click/drag word-range selection (dragging from empty space snaps to the nearest word after `5px` movement) and selecting/resizing manual annotations. |
| Draw Manual CAD Markup Box | `'box'` | `Square` (`14px`) — `Draw Manual CAD Markup Box (B) - Click & drag on drawing` | `crosshair` | Hotkey `B`. Left-drag draws a rectangle (`>= 8 × 8` PDF points) using the active colour and style. Releasing commits the box, selects it, and switches `canvasTool` back to `'select'`. |

- **Text selection overlay & bar:** Selected words render in [ViewportSvgOverlay.tsx](../frontend/src/components/viewport/ViewportSvgOverlay.tsx) with `fill="var(--primary)"` (`fillOpacity: 0.28`), `stroke="var(--primary)"` (`strokeOpacity: 0.45`, `strokeWidth: 0.5`), and `mixBlendMode: 'multiply'`. [TextSelectionBar.tsx](../frontend/src/components/viewport/TextSelectionBar.tsx) floats below the selection with `Copy text` (`Copied` confirmation), `Search this` (runs search and opens Matches), and clear (`X`). Pressing `Escape` clears the selection.
- **Colour presets (`COLOR_PRESETS`):**
  - `#DC2626` — `CAD Callout (Safety Red)` (default `activeAnnotationColor`)
  - `#F59E0B` — `Attention / Review (Amber)`
  - `#2563EB` — `Engineering Note (Cobalt Blue)`
  - `#10B981` — `Verified / As-Built (Emerald Green)`
  - Changing colour calls `applyAnnotationColorChange` in [workstationHelpers.ts](../frontend/src/store/workstationHelpers.ts): it updates `activeAnnotationColor`, recolours the currently selected manual annotation (if any), and updates all attached export markups (persisting them when non-empty).
- **Markup style (`activeAnnotationStyle`):** `Box Border style` (`'BOX'`, default) or `Translucent Vector Highlight style` (`'HIGHLIGHT'`).
- **Layer controls:** Page markup count badge, visibility toggle (`Eye` / `EyeOff`), and delete selected (`Delete` / `Backspace`) or clear all markups on the active page.

## Admin & Audit Chips

### Admin Users View

Styled in [admin.module.css](../frontend/src/app/admin/admin.module.css), rendered in [page.tsx](../frontend/src/app/admin/page.tsx).

- **Filter chips (`.filterChip`):** `All`, `Waiting`, `Approved`, `Rejected` (`aria-pressed`), each with a tabular count span (`.filterCount`, showing `.ui-skeleton` while loading). `min-height: 36px` (`44px` on `<= 640px`), `--radius-sm` (`8px`). Active state (`.filterChipActive`) uses `--primary` border, `--primary-surface` fill, and `--primary` text.
- **Status & role pills (`.statusPill`):** `--radius-xs` (`4px`), `--text-micro` (`11px`), `font-weight: 600`, `padding: 2px 8px`.
  - `.statusPending`: warning surface/border/text.
  - `.statusApproved`: success surface/border/text (also used for the `admin` role pill).
  - `.statusRejected`: danger surface/border/text.
  - `.statusNeutral`: `--canvas` fill, `--neutral-1` border, `--muted` text (used for non-admin role).

### Audit Log Panel

Styled in [AuditLogPanel.module.css](../frontend/src/app/admin/AuditLogPanel.module.css), rendered in [AuditLogPanel.tsx](../frontend/src/app/admin/AuditLogPanel.tsx), with chip definitions in [auditFormat.ts](../frontend/src/lib/auditFormat.ts).

- **Filter chips:** Uses the shared [Chip.tsx](../frontend/src/components/ui/Chip.tsx) component with `.filterChip` inside a horizontally scrollable strip (`.chipsScroll`). Labels: `All`, `Sign-ins`, `Users`, `Documents`, `Workspaces`, `Admin`. Pill shape (`--radius-full`), `height: 32px` (`34px` on `<= 767px`), with a circular count badge (`.chipCount`) that swaps to `--surface` fill and `--primary` text when selected.
- **Area pills (`.pill`) & status badges (`.statusBadge`):** Area pills use `--radius-xs` (`4px`), `--text-micro` (`11px`), `font-weight: 600`. Status badges are `22px × 22px` circles matching the same six categories:
  - `auth`: `--tier-2-surface` / `--tier-2-border` / `--tier-2-text`
  - `admin`: `--success-surface` / `--success-border` / `--success-text`
  - `document`: `--tier-4-surface` / `--tier-4-border` / `--tier-4-text`
  - `settings`: `--bg-surface-raised` / `--neutral-2` / `--ink`
  - `warning`: `--warning-surface` / `--warning-border` / `--warning-text`
  - `neutral`: `--bg-surface-raised` / `--neutral-1` / `--muted` (status badge) or `--body` (area pill)

## Motion & States

Core motion tokens live in [01-base-tokens.css](../frontend/src/app/styles/01-base-tokens.css) and are mirrored in [motion.ts](../frontend/src/lib/motion.ts). Additional interaction polish and the 10 loaders live in [07-motion-effects.css](../frontend/src/app/styles/07-motion-effects.css). Control families (23 total) live in [06-ui-controls.css](../frontend/src/app/styles/06-ui-controls.css).

### Curves, Durations & Press Scales

- **Easing curves (`01-base-tokens.css`):**
  - `--ease-standard`: `cubic-bezier(0.22, 1, 0.36, 1)` (entrances, state transitions)
  - `--ease-exit`: `cubic-bezier(0.4, 0, 1, 1)` (closing modals, menus, popovers, toasts)
  - `--ease-drawer`: `cubic-bezier(0.32, 0.72, 0, 1)` (slide-over drawers)
  - `--ease-celebrate` / `--ease-spring`: `cubic-bezier(0.34, 1.56, 0.64, 1)` (rare celebration moments and switch squash)
  - `--ease-spring-soft`: `cubic-bezier(0.28, 1.32, 0.52, 1)`
  - `--ease-press`: `cubic-bezier(0.2, 0, 0, 1)`
  - Extended in `07-motion-effects.css`: `--ease-spring-punch` (`cubic-bezier(0.28, 1.42, 0.44, 1)`), `--ease-spring-settle` (`cubic-bezier(0.22, 1.24, 0.42, 1)`), `--dur-press-in` (`95ms`).
- **Durations:** `--dur-instant` (`120ms`), `--dur-fast` (`150ms`), `--dur-exit` (`180ms`), `--dur-normal` (`200ms`), `--dur-emphasis` (`280ms`).
- **Press scales:** `--press-scale-control` (`0.92`: checkboxes, radios, swatches, dots), `--press-scale` (`0.96`: buttons, chips, pills, thumbnails), `--press-scale-soft` (`0.98`: wide cards, rows, tabs, menu items).

### Hover, Focus, Disabled & Read-Only States

- **Hover gating:** Hover transforms and color shifts are wrapped in `@media (hover: hover) and (pointer: fine)` so touch devices do not get stuck hover states. In `07-motion-effects.css`, primary CTAs (`.btn-primary`, `.cp-ftr-export-btn`, `.erm-download-btn`, etc.) and interactive cards apply a subtle `translate: 0 -1px` lift on fine-pointer hover.
- **Modals & close button:** Modals and menus use CSS transitions with `@starting-style` so closing mid-open reverses smoothly. Note: `.modal-surface` is declared with `--dur-emphasis` (`280ms`) in `01-base-tokens.css` and overridden to `200ms var(--ease-standard)` in `07-motion-effects.css`. All modal headers share `.ui-modal-close` (`34px × 34px`, `90deg` icon hover rotate).
- **Focus:** `:focus-visible` uses a solid `2px solid var(--focus-outline-color)` (`--primary`, `5.55:1` on white, `5.11:1` on canvas) with `outline-offset: 2px` (`-2px` on inset table/input/search controls). Solid-red `.btn-primary` switches to `--focus-outline-on-primary` (`--ink`).
- **Hold to confirm:** `HoldToConfirmButton` fills linearly via `clip-path` (`--hold-duration`, default `1600ms`) and resets with a fast transition on release.
- **Control states (`06-ui-controls.css`):**
  - Switches use `--status-success` when ON and `--switch-track-off` when OFF.
  - Most disabled controls use `opacity: 0.55` and `cursor: not-allowed`; `.btn-*` uses `0.5`, `.ui-select:disabled` uses `0.72`, `.ui-page-item:disabled` uses `0.45`, and `.header-btn:disabled` stays `opacity: 1` with muted tokens (see [Button System](#button-system)).
  - Read-only controls use `--bg-readonly`, dashed `--border-readonly`, `cursor: default`, and remain focusable (`aria-readonly="true"`).

### Reduced Motion & High Contrast

- **`prefers-reduced-motion: reduce`:** Global guard in [01-base-tokens.css](../frontend/src/app/styles/01-base-tokens.css) sets `scroll-behavior: auto`, clamps transitions to `120ms` (`0.01ms` on `.side-pane` collapse, keeping `--hold-duration` on `.hold-confirm-fill`), removes delays and looping iterations, and strips spatial `transform`, `translate`, `scale`, and `rotate`. In [07-motion-effects.css](../frontend/src/app/styles/07-motion-effects.css), loader animations switch to a gentle opacity pulse (`cl-reduced-fade`). Both `admin.module.css` and `AuditLogPanel.module.css` also disable their local animations and transitions.
- **`prefers-contrast: more`:** `01-base-tokens.css` darkens `--border-hairline` / `--border-subtle` to `#8E8E9E`, `--border-hover` to `#47474F`, and increases modal, drawer, popover, menu, tooltip, and toast borders to `2px`.

## Mobile & Responsive Behaviour

- **Workstation gate (`/`)**: Wrapped in [DesktopOnlyGate.tsx](../frontend/src/components/DesktopOnlyGate.tsx). At `max-width: 1023px`, the app replaces the desktop workstation with a centered card reading `Open PDFpack on a desktop`, with `Copy link` and `Sign out` actions. During SSR, `.desktop-only-screen-ssr` prevents flashing the desktop layout before hydration.
- **Admin console ([admin.module.css](../frontend/src/app/admin/admin.module.css)):**
  - `<= 768px`: Search group wraps full width and aligns left.
  - `<= 640px`: Touch targets grow — `.filterChip`, `.searchInput`, and `.backLink` expand to `min-height: 44px`; `.actionBtn` grows to `40px`; `.settingRow` stacks vertically; page padding drops from `24px` to `16px`.
- **Audit Log ([AuditLogPanel.module.css](../frontend/src/app/admin/AuditLogPanel.module.css)):**
  - `<= 1024px`: Toolbar wraps; detail drawer grid drops from 3 columns to 2.
  - `<= 767px`: The data table (`.tableScroll`) hides and the stacked card list (`.cardList`) takes over. Search input grows to `height: 40px` and `font-size: 16px` (prevents mobile zoom on focus), filter chips become a full-width horizontal row (`height: 34px`), `.copyBtn` grows to `min-height: 34px`, the detail grid drops to 1 column, and the footer stacks vertically.
- **Other breakpoints:** Login (`login.module.css` at `1080px`, `900px`, `560px`; `theatre.module.css` at `1220px`, `980px`, `900px`, `560px`), Cover Page Studio (`04-cover-page-studio.css` at `1199px`, `960px`, `780px`), and workflow modals (`05-workflow-modals.css` at `820px`, `640px`, `560px`).
