# PDFpack Design System

A calm, drafting-table interface for searching engineering PDFs and building lossless WorkPacks locally.

## Direction

- **Character:** Exact, calm, tactile, drafting-table plain.
- **World:** Vellum drawings, steel straightedges, ink linework, and red-pencil callout boxes.
- **Moments:** The high-DPI PDF viewport with tier-coded callout boxes and the Cover Page Studio A4 preview on its dark drafting mat. Everything around them stays quiet and neutral.
- **Signature:** The red-pencil vector callout box (crisp hairline rectangle paired with a monospaced coordinate/tag readout) marks active hits, active sheet selection, and editable cover-sheet regions.

## Color Tokens

Defined in [globals.css](file:///Users/janakrathod/AppDev/PDFpack/frontend/src/app/globals.css).

### Neutral Ramp (Light Canvas)

| Token | Value | Role |
| :--- | :--- | :--- |
| `--canvas` | `#F5F5FA` | App background, secondary panels, input resting fills |
| `--surface` / `--surface-alt` | `#FFFFFF` | Sheets, modals, headers, primary cards |
| `--bg-surface-hover` | `#EFEFF5` | Quiet hover step |
| `--bg-surface-active` | `#E5E5ED` | Pressed/active neutral surface |
| `--neutral-1` | `#D6D6DF` | 1px hairlines and dividers |
| `--ink` | `#161616` | Primary text |
| `--body` | `#33333B` | Secondary body copy |
| `--muted` | `#47474F` | Meta text, labels, icons (8.47:1 on canvas) |
| `--faint` | `#707078` | Placeholders and captions (4.52:1 on canvas) |

### Brand Accent & Semantic Roles

All text/background combinations meet WCAG AA `4.5:1` contrast.

| Token | Value | Role |
| :--- | :--- | :--- |
| `--primary` | `#C82823` | Brand red for primary CTA and active callout border (5.55:1 on white, 5.11:1 on canvas) |
| `--primary-hover` | `#A61D19` | Hover red (7.47:1 with white text) |
| `--status-success` / `--success-text` | `#047857` | Verified / indexed state (5.21:1 on `--success-surface`) |
| `--status-warning` | `#B45309` | Partial / unindexed warning state (4.76:1 on `#FEF9E7`) |
| `--danger-text` | `#B91C1C` | Error / destructive text (5.91:1 on `--danger-surface`) |

## Match Tier Colors (Viewport & Tier Legend Only)

| Tier | Token | Value |
| :--- | :--- | :--- |
| Exact native | `--tier-1-native` | `#059669` |
| Exact OCR | `--tier-2-ocr` | `#0284C7` |
| Normalized variant | `--tier-3-norm` | `#D97706` |
| OCR lookalike | `--tier-4-conf` | `#7C3AED` |
| Fuzzy candidate | `--tier-5-fuzzy` | `#EA580C` |

Keep chrome strictly neutral + `--primary`; reserve tier hues for match boxes and tier indicators.

## Typography

Fonts are bundled locally in `frontend/public/fonts/` (`woff2`, zero outbound CDN calls) so builds and runtime stay air-gapped.

- **Interface:** `Geist`, system-ui fallbacks (`--font-sans`).
- **Figures, tags, hashes, shortcuts:** `Geist Mono`, ui-monospace fallbacks (`--font-mono`).
- **Weights:** `400` and `500` by default; `600` for key titles/active marks only.
- **Scale:** `11px` floor (`--text-micro`: chips, badges, keycaps), `12px` (`--text-sm`: meta, captions, field labels), `13px` (`--text-base`: dense controls, menu items), `14px` (`--text-md`: primary inputs, buttons, body), `16px` (`--text-lg`: modal/header titles), `20px` (`--text-xl`: empty-state headings), `28px` (`--text-display`: login title). Never use sub-`11px` text in real UI chrome (scaled A4 print previews and miniature illustrations are exempt).
- **Rules:** Sentence case everywhere, zero negative tracking below `16px`, no italic emphasis in chrome, `tabular-nums` for changing counts and coordinates.

## Spacing, Shell & Radii

- **Grid:** 4px base (`4, 8, 12, 16, 20, 24, 32`).
- **App shell:** Full viewport (`100vw × 100vh`), `60px` header, `56px` pane headers, `36px` footer, `240px` left Pages rail, fluid viewport with `44px` markup rail, `340px` Matches pane, `340px` WorkPack pane (`44px` when collapsed).
- **Radii:** Nested scale — `4px` (`--radius-xs`) keycaps/badges/chips, `8px` (`--radius-sm`) buttons/inputs/rows, `12px` (`--radius-md`) cards/modals, `16px` (`--radius-lg`) large shells. No `0px` sharp cards mixed inside rounded modals.
- **Depth:** Light theme uses 1px hairlines plus quiet neutral shadows (`--shadow-sm`, `--shadow-hover`, `--shadow-popover`). No colored glows, hue gradients, or `backdrop-filter` blurs.

## Icons & Copy

- **Icons:** `lucide-react`, `14–16px`, `strokeWidth={1.5}`, inheriting secondary/muted text color. No emojis or `Sparkles`.
- **Canonical terms:** Use `WorkPack` (single word) and `Matches` (Pane 3).
- **Voice:** Plain, direct, sentence case, no exclamation marks, no ellipses in placeholders, no trailing periods on short labels.

## Motion

Three semantic curves live in `01-base-tokens.css` and `src/lib/motion.ts`:

- **Standard / UI:** `cubic-bezier(0.22, 1, 0.36, 1)` (`--ease-standard`) for entrances, state transitions, and snaps.
- **Exit:** `cubic-bezier(0.4, 0, 1, 1)` (`--ease-exit`) for closing modals, menus, and popovers.
- **Celebrate (rare only):** `cubic-bezier(0.34, 1.56, 0.64, 1)` (`--ease-celebrate`) reserved strictly for rare moments (export success, sheet landing).

- **Durations:** `--dur-instant` `120ms` (press snap), `--dur-fast` `150ms` (hover/border/color/chip dismiss), `--dur-exit` `180ms` (all modal/drawer/popover/menu/toast exits, synced with `useModalPresence`), `--dur-normal` `200ms` (switches/tabs/chevrons/menus/popovers/backdrops), `--dur-emphasis` `280ms` (modals/drawers/accordions/reveals).
- **Press scales:** `--press-scale-control` `0.92` (compact checkboxes/radios/swatches/dots), `--press-scale` `0.96` (standard buttons/chips/pills/thumbnails), `--press-scale-soft` `0.98` (wide cards/rows/tabs/menu items).
- **Rules:** No decorative hover lifts/rotations on buttons or icons, animate only `transform` and `opacity` (progress bars use `scaleX`, holds use `clip-path`). Single consolidated `prefers-reduced-motion: reduce` guard (keeps short opacity fades, removes movement) and `prefers-contrast: more` guard live in `01-base-tokens.css`. Wrap hover-only motion in `@media (hover: hover) and (pointer: fine)`.
- **Destructive actions:** Use `HoldToConfirmButton` (`clip-path` linear fill, fast ease-out reset) on Wipe Data and Reset Cover Page.
- **Interruptibility:** Modals and menus use CSS transitions with `@starting-style` so closing mid-open reverses smoothly.
- **Keyboard focus:** Solid `2px solid var(--primary)` (`5.55:1` on white; `var(--ink)` on solid-red primary buttons) with `outline-offset: 2px` on every interactive control (`:focus-visible`, instant); all modals use `useModalFocusTrap` + `useModalPresence`, support `Escape`, mark background siblings `inert`, and use `.ui-modal-close` (`34px × 34px`, `90deg` hover rotate) for their header close button.
- **Controls & states:** Centralized in `src/app/styles/06-ui-controls.css` and `src/components/ui/`. Switches use `--status-success` emerald when ON and `--switch-track-off` (`#8C8C99`, `3.31:1`) when OFF; control edges use `--border-control` (`#8C8C99`, `3.31:1`). Disabled uses `opacity: 0.55`, `cursor: not-allowed`, and native `disabled` (or `aria-disabled="true"`). Read-only uses `--bg-readonly`, dashed `--border-readonly`, `cursor: default`, and stays focusable (`aria-readonly="true"`).
