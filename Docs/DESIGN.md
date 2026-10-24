---
version: alpha
name: Design.md
description: |
  The design system embraces a clean, approachable, and
  productivity-focused aesthetic. The interface prioritizes clarity and ease of
  use through a bright, neutral canvas punctuated by a distinctive red brand
  accent. The visual language communicates trust and simplicity—complex PDF
  tools feel accessible and free from friction. Cards and modular tool displays
  create scannable, grid-based layouts that guide users toward their desired
  action. The use of generous whitespace, soft shadows, and gentle rounded
  corners softens the technical nature of the product, making powerful utilities
  feel inviting rather than intimidating.

colors:
  primary: "#E5322D"
  accent: "#FFC233"
  canvas: "#F5F5FA"
  surface-alt: "#FFFFFF"
  on-primary: "#FFFFFF"
  ink: "#161616"
  body: "#33333B"
  muted: "#47474F"
  faint: "#707078"
  accent-1: "#292931"
  neutral-1: "#D6D6DF"
typography:
  display:
    fontFamily: Graphik
    fontSize: 42px
    fontWeight: 600
    lineHeight: 1.24
    letterSpacing: 0px
  heading-md:
    fontFamily: Graphik
    fontSize: 36px
    fontWeight: 400
    lineHeight: 1.06
    letterSpacing: 0px
  heading-sm:
    fontFamily: Graphik
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.07
    letterSpacing: 0px
  heading-xs:
    fontFamily: Graphik
    fontSize: 20px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0px
  body-xl:
    fontFamily: Graphik
    fontSize: 22px
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: 0px
  body-lg:
    fontFamily: Graphik
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.25
    letterSpacing: 0px
  body-lg-loose:
    fontFamily: Graphik
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.75
    letterSpacing: 0px
  body-lg-strong:
    fontFamily: Graphik
    fontSize: 16px
    fontWeight: 500
    lineHeight: 1.63
    letterSpacing: 0px
  body-lg-uppercase:
    fontFamily: Graphik
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: 0px
    textTransform: uppercase
  body-md:
    fontFamily: Graphik
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.38
    letterSpacing: 0.3px
  nav:
    fontFamily: Graphik
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.29
    letterSpacing: 0px
    textTransform: uppercase
  caption-xs:
    fontFamily: Graphik
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.67
    letterSpacing: 0px
  caption-xs-strong:
    fontFamily: Graphik
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.33
    letterSpacing: 0px
  caption-xs-capitalize:
    fontFamily: Graphik
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.33
    letterSpacing: 0px
    textTransform: capitalize
rounded:
  none: 0px
  xs: 4px
  sm: 8px
  md: 24px
  full: 9999px
spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 20px
  xl: 24px
  xxl: 28px
  xxxl: 32px
  section: 36px
  band: 40px
borderWidths:
  thin: 1px
shadows:
  sm: "rgba(22, 22, 22, 0.1) 0px 5px 30px 0px"
  md: "rgba(22, 22, 22, 0.1) 0px 5px 45px 0px"
elevationStrategy: progressive
themes:
  derived: dark   # the other theme is the site's measured palette
  light:
    bg: "#F5F5FA"
    surface: "#FFFFFF"
    surfaceRaised: "#F6F6F6"
    text: "#161616"
    textMuted: "#33333B"
    border: "#DADADF"
    accent: "#E5322D"
    accentFg: "#000000"
    focusRing: "#E5322D"
    elevation: shadow
  dark:
    bg: "#140B0C"
    surface: "#221A1B"
    surfaceRaised: "#2E2627"
    text: "#FEF7F7"
    textMuted: "#A59D9E"
    border: "#3A3233"
    accent: "#E7443F"
    accentFg: "#0B0B0C"
    focusRing: "#E5322D"
    elevation: "border+surface"
components:
  button-primary:
    textColor: "{colors.on-primary}"
    height: 34px
    padding: "8px 12px 8px 12px"
    fontSize: 14px
    fontFamily: Graphik
    fontWeight: 600
    lineHeight: 1.29
    rounded: "{rounded.sm}"
    backgroundColor: "{colors.primary}"
  button-filled:
    textColor: "{colors.body}"
    height: 44px
    padding: "8px 20px 8px 20px"
    fontSize: 16px
    fontFamily: Graphik
    fontWeight: 600
    lineHeight: 1.63
    rounded: "{rounded.sm}"
    backgroundColor: "{colors.accent}"
  button-secondary:
    textColor: "{colors.primary}"
    height: 42px
    padding: "8px 20px 8px 20px"
    fontSize: 16px
    fontFamily: Graphik
    fontWeight: 600
    lineHeight: 1.63
    rounded: "{rounded.sm}"
    backgroundColor: "{colors.surface-alt}"
  card:
    textColor: "{colors.muted}"
    fontSize: 16px
    boxShadow: "rgba(22, 22, 22, 0.1) 0px 5px 30px 0px"
    fontFamily: Graphik
    fontWeight: 500
    lineHeight: 1.25
    rounded: "{rounded.md}"
  card-sm:
    textColor: "{colors.muted}"
    padding: "32px 32px 48px 32px"
    fontSize: 16px
    fontFamily: Graphik
    fontWeight: 500
    lineHeight: 1.25
  badge-secondary:
    typography: "{typography.body-lg-strong}"
    textColor: "{colors.muted}"
    border: "1px solid {colors.neutral-1}"
    height: 34px
    padding: "4px 16px 4px 16px"
    rounded: "{rounded.full}"
    backgroundColor: "{colors.surface-alt}"
  badge-filled:
    typography: "{typography.body-lg-strong}"
    textColor: "{colors.on-primary}"
    border: "1px solid {colors.accent-1}"
    height: 34px
    padding: "4px 16px 4px 16px"
    rounded: "{rounded.full}"
    backgroundColor: "{colors.accent-1}"
  navigation:
    typography: "{typography.body-lg}"
    textColor: "{colors.muted}"
    height: 60px
  link:
    typography: "{typography.heading-md}"
    textColor: "{colors.primary}"
    padding: "24px 24px 24px 24px"
  link-sm:
    typography: "{typography.nav}"
    textColor: "{colors.ink}"
    padding: "0px 12px 0px 12px"
states:
  other-focus:
    target: other
    state: focus
    outline: none
  link-hover:
    target: link
    state: hover
    textColor: "rgb(204, 204, 204)"
    textDecoration: none
  button-hover:
    target: button
    state: hover
    textColor: "rgb(0, 0, 0)"
    opacity: 0.4
    textDecoration: none
  other-hover:
    target: other
    state: hover
    opacity: 1
    boxShadow: "rgb(0, 0, 0) 0px 0px 12px"
  button-disabled:
    target: button
    state: disabled
    opacity: 0.5
  button-focus:
    target: button
    state: focus
    outline: none
    boxShadow: none
  button-active:
    target: button
    state: active
    textColor: "{colors.on-primary}"
    backgroundColor: "{colors.ink}"
  nav-hover:
    target: nav
    state: hover
    textColor: "{colors.ink}"
  card-hover:
    target: card
    state: hover
    transform: "scale(1.05)"
breakpoints:
  - width: 375
    containerWidth: 341
    gridColumns: 1
    navLinksVisible: 1
    menuToggleVisible: true
    headingPx: 24
    bodyPx: 14
    sectionPaddingX: 0
  - width: 768
    containerWidth: 720
    gridColumns: 1
    navLinksVisible: 1
    menuToggleVisible: true
    headingPx: 42
    bodyPx: 16
    sectionPaddingX: 0
  - width: 1024
    containerWidth: 960
    gridColumns: 4
    navLinksVisible: 6
    menuToggleVisible: false
    headingPx: 42
    bodyPx: 16
    sectionPaddingX: 0
  - width: 1280
    containerWidth: 1216
    gridColumns: 4
    navLinksVisible: 6
    menuToggleVisible: false
    headingPx: 42
    bodyPx: 16
    sectionPaddingX: 0
  - width: 1440
    containerWidth: 1376
    gridColumns: 0
    navLinksVisible: 6
    menuToggleVisible: false
    headingPx: 42
    bodyPx: 16
    sectionPaddingX: 0
coverage:
  statesFound: 61
  gradientsFound: 0
  rolesUnassigned: 2
  archetypesUnnamed: 0
  archetypesDetected: 0
  responsiveMeasured: true
  stylesheetsBlocked: false
  semanticRampDeclared: false
---

## 1. Visual Theme & Atmosphere

the design system embraces a **clean, approachable, and productivity-focused** aesthetic. The interface prioritizes clarity and ease of use through a bright, neutral canvas punctuated by a distinctive red brand accent. The visual language communicates trust and simplicity—complex PDF tools feel accessible and free from friction. Cards and modular tool displays create scannable, grid-based layouts that guide users toward their desired action. The use of generous whitespace, soft shadows, and gentle rounded corners softens the technical nature of the product, making powerful utilities feel inviting rather than intimidating.

**Key Characteristics**
- Bright, neutral background (`{colors.canvas}` — `#F5F5FA`) with card-based modularity
- Bold red brand accent (`{colors.primary}` — `#E5322D`) for primary CTAs and emphasis
- Yellow secondary accent (`{colors.accent}` — `#FFC233`) for highlighting and hero sections
- Rounded corners on interactive elements (buttons `{rounded.sm}` — `8px`; cards `{rounded.none}` — `0px`; badges `{rounded.full}` — pill-shaped)
- Subtle depth through single-layer shadows, not layered elevation
- High-contrast text hierarchy with rich blacks (`{colors.ink}` — `#161616`) and muted neutrals
- Professional yet approachable tone through font weight and spacing choices

## 2. Color Palette & Roles

### Primary
- **Brand / Primary Accent** (`{colors.primary}` — `#E5322D`): Primary call-to-action buttons, brand mark, active states, and key interactive elements. Conveys energy and urgency.

### Accent Colors
- **Secondary Accent** (`{colors.accent}` — `#FFC233`): Hero sections, banner highlights, and secondary emphasis. Warm, approachable counterpoint to the primary red.
- **Decorative Accent** (`{colors.accent-1}` — `#292931`): Unassigned decorative role; used in non-semantic contexts.

### Interactive
- **Surface Alt / On Primary** (`{colors.surface-alt}` — `#FFFFFF`): Alternate section bands, labels on brand surfaces, and container backgrounds for contrast.

### Neutral Scale
- **Canvas** (`{colors.canvas}` — `#F5F5FA`): Default page background; creates a soft, neutral foundation for content.
- **Ink** (`{colors.ink}` — `#161616`): Primary heading and critical text; ensures maximum legibility and hierarchy.
- **Body** (`{colors.body}` — `#33333B`): Body copy and standard text; slightly lighter than ink for comfort in longer passages.
- **Muted** (`{colors.muted}` — `#47474F`): Captions, secondary text, and tertiary information; denotes lower priority without losing readability.
- **Faint** (`{colors.faint}` — `#707078`): Placeholder text, disabled states, and minimal visual weight; marks de-emphasized content.

### Surface & Borders
- **Border / Neutral** (`{colors.neutral-1}` — `#D6D6DF`): Badge borders, dividers, and subtle UI boundaries.

## 3. Typography Rules

### Font Family
**Primary:** Graphik, system-ui, -apple-system, BlinkMacSystemFont, sans-serif  
**Secondary:** Graphik (monospace fallback for code contexts not measured on this page)

### Hierarchy

| Role | Font | Size | Weight | Line Height | Letter Spacing | Notes |
|---|---|---|---|---|---|---|
| Display | Graphik | 42px | 600 | 1.24 | 0px | Hero headline; appears on h1 elements |
| Heading Large | Graphik | 36px | 400 | 1.06 | 0px | Major section headers; measured on link element |
| Heading Medium | Graphik | 28px | 600 | 1.07 | 0px | Subheadings and section titles |
| Heading Small | Graphik | 20px | 500 | 1.4 | 0px | Card and container headers |
| Body XL | Graphik | 22px | 400 | 1.45 | 0px | Large body text for emphasis |
| Body Large | Graphik | 16px | 400 | 1.25 | 0px | Primary body copy |
| Body Large (Loose) | Graphik | 16px | 400 | 1.75 | 0px | Body with generous line height; comfort reading |
| Body Large (Strong) | Graphik | 16px | 500 | 1.63 | 0px | Emphasized body text with medium weight |
| Body Large (Uppercase) | Graphik | 16px | 600 | 1.25 | 0px | Uppercase body labels; highest text weight |
| Body Medium | Graphik | 13px | 400 | 1.38 | 0.3px | Secondary body; fine print and metadata |
| Navigation | Graphik | 14px | 500 | 1.29 | 0px | Nav links and menu items; uppercase transform applied |
| Caption Extra Small | Graphik | 12px | 400 | 1.67 | 0px | Fine captions and supporting text |
| Caption Extra Small (Strong) | Graphik | 12px | 500 | 1.33 | 0px | Emphasized captions |
| Caption Extra Small (Capitalize) | Graphik | 12px | 500 | 1.33 | 0px | Capitalized captions; text-transform applied |

### Principles
- **Weight matters:** Text uses 400 (regular) as baseline, 500 (medium) for callouts and nav, and 600 (semibold) for display and headers. This creates clear visual priority.
- **Line height is generous:** Body text uses 1.45–1.75 line height for comfort; headings use tighter 1.06–1.4 for impact.
- **Letter spacing:** Most text uses 0px tracking; only body-md applies subtle `0.3px` for readability at smaller sizes.
- **Hierarchy is color + size + weight:** Ink, body, and muted tones combined with size shifts create scannable hierarchies without relying solely on size.

## 4. Component Stylings

### Buttons

#### Primary Button
- **Background:** `{colors.primary}` — `#E5322D`
- **Text Color:** `{colors.surface-alt}` — `#FFFFFF`
- **Padding:** `{spacing.xs}` 12px (8px vertical, 12px horizontal)
- **Font:** `{typography.nav}` — Graphik, 14px, 600 weight
- **Border Radius:** `{rounded.sm}` — `8px`
- **Border:** None
- **Box Shadow:** None
- **Hover State:** Background darkens to `#BD060A`; text remains white
- **Active State:** Background becomes `#161616`; text remains white
- **Disabled State:** Opacity `0.5`
- **Focus State:** `outline: none`; no visible focus ring

#### Secondary (Outline) Button
- **Background:** `{colors.surface-alt}` — `#FFFFFF`
- **Text Color:** `{colors.primary}` — `#E5322D`
- **Padding:** `{spacing.xs}` 20px (8px vertical, 20px horizontal)
- **Font:** Graphik, 16px, 600 weight
- **Border Radius:** `{rounded.sm}` — `8px`
- **Border:** None
- **Box Shadow:** None
- **Hover State:** Outline `2px solid #BD060A`; background white
- **Active State:** Text becomes `#161616`

#### Filled (Yellow) Button
- **Background:** `{colors.accent}` — `#FFC233`
- **Text Color:** `#333333` (`{colors.body}` tone)
- **Padding:** `{spacing.xs}` 20px (8px vertical, 20px horizontal)
- **Font:** Graphik, 16px, 600 weight
- **Border Radius:** `{rounded.sm}` — `8px`
- **Border:** None
- **Box Shadow:** None
- **Hover State:** Background shifts to `#EF9E02`; text remains dark
- **Active State:** Text becomes `#333333`

#### Ghost / Tertiary Button
- **Background:** Transparent
- **Text Color:** `{colors.ink}` — `#161616`
- **Border:** `2px solid #161616`
- **Padding:** `{spacing.xs}` 20px (8px vertical, 20px horizontal)
- **Font:** Graphik, 16px, 500–600 weight
- **Border Radius:** `{rounded.sm}` — `8px`
- **Hover State:** Outline persists; background `#F5F5FA`; text remains dark
- **Active State:** Background `#F5F5FA`; text `#707078`

#### Secondary (Muted) Button
- **Background:** Transparent
- **Text Color:** `{colors.muted}` — `#47474F`
- **Border:** None
- **Font:** Graphik, 16px, 500 weight
- **Hover State:** Text darkens to `#333333`; background `#F5F5FA`
- **Active State:** Background `#F5F5FA`

### Cards & Containers

#### Card (Default)
- **Background:** Transparent with background-image or overlay
- **Padding:** `0px` (images flush; content inside separate container)
- **Border Radius:** `{rounded.none}` — `0px` (sharp corners for images)
- **Box Shadow:** `rgba(22, 22, 22, 0.1) 0px 5px 30px 0px` (`{colors.ink}` at 10% opacity)
- **Text Color:** `{colors.muted}` — `#47474F`
- **Font:** Graphik, 16px, 500 weight
- **Hover State:** Transform `scale(1.05)`; text color shifts to `#E5322D` (primary); shadow persists
- **Border:** None

#### Card (Small / Content Variant)
- **Background:** Transparent
- **Padding:** `{spacing.xxxl}` (32px all sides for outer spacing; internal `{spacing.section}` at bottom — 36px or 48px)
- **Border Radius:** `{rounded.none}` — `0px` (sharp card containers)
- **Box Shadow:** None
- **Text Color:** `{colors.muted}` — `#47474F`
- **Font:** Graphik, 16px, 500 weight
- **Hover State:** Background or border may update; not fully specified in extraction
- **Border:** None

### Inputs & Forms
- **Base Color:** `{colors.surface-alt}` — `#FFFFFF`
- **Text Color:** `{colors.body}` — `#33333B`
- **Placeholder Color:** `{colors.faint}` — `#707078`
- **Border:** `1px solid {colors.neutral-1}` — `#D6D6DF`
- **Border Radius:** `{rounded.sm}` — `8px` (inferred from button/badge pattern)
- **Focus State:** `outline: none` (custom focus typically replaces default outline)
- **Disabled State:** Opacity `0.5`; background may fade

### Navigation
- **Background:** Transparent (inherits page background or section color)
- **Text Color:** `{colors.muted}` — `#47474F`
- **Font:** `{typography.nav}` — Graphik, 14px, 500 weight, uppercase
- **Padding:** `0px` (as measured on full nav element; individual links have internal spacing)
- **Border Radius:** `{rounded.none}` — `0px`
- **Box Shadow:** None
- **Hover State (Link):** Text color `#E5322D` (primary); optional transform `translate(5%)` or slide effect
- **Hover State (Dropdown):** Box shadow `rgba(22, 22, 22, 0.1) -15px 0px 20px`; border-radius `8px`; background `#FFFFFF`
- **Mobile Collapsed:** Menu toggle appears; nav links hidden (see Responsive Behavior)

### Badges

#### Secondary Badge (Outlined)
- **Background:** `{colors.surface-alt}` — `#FFFFFF`
- **Text Color:** `{colors.muted}` — `#47474F`
- **Border:** `1px solid {colors.neutral-1}` — `#D6D6DF`
- **Padding:** `{spacing.xxs}` 16px (4px vertical, 16px horizontal)
- **Font:** Graphik, 16px, 500 weight
- **Border Radius:** `{rounded.full}` — `9999px` (pill-shaped)
- **Box Shadow:** None
- **Hover State:** Not specified in extraction

#### Filled Badge (Dark)
- **Background:** `{colors.accent-1}` — `#292931`
- **Text Color:** `{colors.surface-alt}` — `#FFFFFF`
- **Border:** `1px solid #292931`
- **Padding:** `{spacing.xxs}` 16px (4px vertical, 16px horizontal)
- **Font:** Graphik, 16px, 500 weight
- **Border Radius:** `{rounded.full}` — `9999px` (pill-shaped)
- **Box Shadow:** None

## 5. Layout Principles

### Spacing System
The system uses a base unit of `{spacing.xs}` — `8px` and scales in consistent increments:
- **Micro:** `{spacing.xxs}` — `4px` (between text and icon, minimal gaps)
- **Extra Small:** `{spacing.xs}` — `8px` (padding inside buttons, tight component gaps)
- **Small:** `{spacing.sm}` — `12px` (label-to-input spacing, compact form layouts)
- **Medium:** `{spacing.md}` — `16px` (default padding inside cards, section margins)
- **Large:** `{spacing.lg}` — `20px` (comfortable margins between sections)
- **Extra Large:** `{spacing.xl}` — `24px` (heading-to-content spacing, feature section padding)
- **Double XL:** `{spacing.xxl}` — `28px` (larger feature sections)
- **Triple XL:** `{spacing.xxxl}` — `32px` (card internal padding, generous breathing room)
- **Section:** `{spacing.section}` — `36px` (major section breaks)
- **Band:** `{spacing.band}` — `40px` (full hero or accent band padding, largest spacing)

Use `{spacing.md}` — `16px` as the default for component padding; scale up to `{spacing.section}` — `36px` between major content blocks.

### Grid & Container
- **Max Width (Desktop):** 1376px (`1440px` viewport)
- **Column Structure:** 4-column grid on desktop (1024px+); 1 column on mobile and tablet (375px–768px)
- **Content Column Width:** Grows from 341px (mobile) → 720px (tablet) → 1216px (desktop)
- **Horizontal Padding:** No padding-x measured; sections span full viewport width
- **Tool Cards:** Arranged in a responsive grid; each card is approximately 371px wide at desktop, stacking vertically on smaller screens

### Whitespace Philosophy
Whitespace is generous and intentional. The system favors breathing room over density:
- Use `{spacing.md}` — `16px` minimum between unrelated content blocks
- Cards are isolated with shadow and whitespace, not compressed
- Hero sections use `{spacing.band}` — `40px` or more for vertical padding
- Empty space around interactive elements (buttons, badges) reinforces scannability
- Avoid gutters: sections extend edge-to-edge or use full-width bands

### Border Radius Scale
- **Sharp:** `{rounded.none}` — `0px` (cards, images, backgrounds; clean, modern aesthetic)
- **Slightly Rounded:** `{rounded.xs}` — `4px` (fine structural elements, rarely seen in extracted data)
- **Soft Rounded:** `{rounded.sm}` — `8px` (buttons, inputs, overlays; the primary interactive radius)
- **Generous Rounded:** `{rounded.md}` — `24px` (card corners, soft container edges)
- **Pill-Shaped:** `{rounded.full}` — `9999px` (badges, toggle switches; maximum roundness)

### Border Widths
- **Thin:** `1px` (badges, input borders, lightweight dividers)
- **No other widths were extracted.** Do not use borders thicker than `1px` unless observed.

## 6. Depth & Elevation

| Level | Treatment | Use |
|---|---|---|
| Base (Flat) | No shadow | Background, text, flat UI areas |
| Card Lift | `rgba(22, 22, 22, 0.1) 0px 5px 30px 0px` | Card containers, feature blocks; `{colors.ink}` at 10% opacity |
| Dropdown/Tooltip | `rgba(22, 22, 22, 0.1) 0px 5px 45px 0px` | Elevated menus, floating panels; slightly deeper than card |
| Hover Depth | `rgba(0, 0, 0, 0) 0px 0px 12px` or `rgba(153, 153, 153) 0px 0px 12px` | Interactive hover states on certain buttons and overlays |
| Button Hover | `rgba(0, 0, 0, 0.14) 0px 1px 26px 0px` | Primary button hover deepens lift slightly |

**Shadow Philosophy:**  
The system uses a **single-tier shadow approach** with optional hover lift. Shadows are subtle, using ink-based colors at 10% opacity for a cohesive, refined appearance. The goal is to separate cards from the canvas (`#F5F5FA`) without creating heavy depth layers. Hover states may introduce glow effects or strengthen shadow opacity, but the system avoids stacking multiple shadow layers.

### Opacity Levels
- **Full Opacity:** 1.0 (default state for all elements)
- **Reduced Opacity:** `0.7` (overlay or semi-transparent contexts; disabled states may use `0.5`)
- **Transparency:** `0` (truly transparent backgrounds or hidden elements)

### Z-index / Layering
- **Base Layer:** `z-index: 1` (default page content)
- **Secondary Layer:** `z-index: 2` (minor stacking contexts, rarely used)
- **Tertiary Layer:** `z-index: 9` (higher stacking without going modal)
- **Dropdown / Popover:** `z-index: 10` (nav dropdowns, tooltips)
- **Modal / Dialog:** `z-index: 1041` (critical overlays, modal windows)
- **Toast / Notification:** `z-index: 99999` (always on top; messages and alerts)

## 7. Do's and Don'ts

### Do
- **Use the red accent (`{colors.primary}` — `#E5322D`) sparingly for primary CTAs.** It commands attention and signals importance; overuse dilutes its power.
- **Apply soft shadows (card shadow) to separate containers from the neutral canvas (`{colors.canvas}` — `#F5F5FA`).**
- **Combine size + weight + color for hierarchy.** Use `{typography.display}` (42px, 600 weight) with `{colors.ink}` for headlines.
- **Round buttons and inputs to `{rounded.sm}` — `8px` for approachable, modern feel.** Pills (`{rounded.full}`) are for badges and toggles only.
- **Space interactive elements generously.** Minimum touch target should be 44px × 44px; use `{spacing.md}` — `16px` or more between buttons.
- **Use the yellow accent (`{colors.accent}` — `#FFC233`) for secondary calls-to-action or hero highlights** when red is already in use.
- **Maintain text contrast.** Pair dark text (`{colors.ink}`) on light backgrounds or white text on the red brand color.
- **Keep cards sharp (`{rounded.none}` — `0px`) and let shadow provide depth**, not rounded corners.

### Don't
- **Don't use more than one primary CTA per screen.** If multiple actions exist, use secondary or ghost buttons for lower-priority options.
- **Don't apply shadows to every element.** Shadows should elevate cards and key containers only; flat elements strengthen affordance.
- **Don't mix rounded and sharp corners randomly.** Buttons and badges are rounded; cards and images are sharp. This consistency reinforces the system.
- **Don't compress whitespace to fit more content.** The generous spacing is intentional; respect it even on mobile.
- **Don't use the muted or faint colors (`{colors.muted}` — `#47474F` or `{colors.faint}` — `#707078`) for primary text.** Reserve these for secondary and tertiary content.
- **Don't create custom color roles outside the defined palette.** Every UI element must map to one of the 10 extracted colors.
- **Don't apply text-transform in typography unless explicitly noted** (nav and specific caption roles use uppercase/capitalize).
- **Don't use borders thicker than `1px`.** The system uses `1px` only; thicker borders feel heavy and dated.

## 8. Responsive Behavior

### Breakpoints

| Breakpoint Name | Viewport Width | Content Column | Grid Columns | Nav Links Visible | Menu Toggle | Display Size | Body Size | Section Padding-X |
|---|---|---|---|---|---|---|---|---|
| Mobile | 375px | 341px | 1 | 1 (partial menu) | Yes | 24px | 14px | 0px |
| Tablet | 768px | 720px | 1 | 1 (partial menu) | Yes | 42px | 16px | 0px |
| Desktop | 1024px | 960px | 4 | 6 | No | 42px | 16px | 0px |
| Large Desktop | 1280px | 1216px | 4 | 6 | No | 42px | 16px | 0px |
| Extra Large | 1440px | 1376px | 4 (implied) | 6 | No | 42px | 16px | 0px |

**Key Transitions:**
- **375px → 768px:** Single-column layout; nav collapses to menu toggle; display heading shrinks from 42px to 24px at smallest viewport.
- **768px → 1024px:** Content column expands dramatically (720px → 960px); grid shifts from 1 to 4 columns; nav links expand from partial to full; heading returns to 42px.
- **1024px+:** Stable 4-column grid, full nav, maximum heading size (`{typography.display}` — 42px). Content continues to grow with viewport up to 1376px at 1440px.

### Touch Targets
- **Minimum Size:** `44px × 44px` (buttons, badge taps, icon buttons)
- **Preferred Size:** `48px × 48px` (larger buttons in tool cards)
- **Padding Inside Touch Target:** At least `{spacing.sm}` — `12px` around content
- **Spacing Between Targets:** `{spacing.md}` — `16px` minimum to avoid accidental taps

### Collapsing Strategy
- **Mobile (375px–768px):**
  - Single-column layout; cards and tools stack vertically
  - Heading size reduces (display from 42px → 24px at 375px; returns to 42px at 768px)
  - Navigation collapses into an off-canvas menu or hamburger toggle
  - Body text stays readable at 14px–16px; adjust line height for comfort
  - Button width: full-width or side-by-side with adequate `{spacing.md}` gaps

- **Tablet (768px–1024px):**
  - Navigation menu still visible but constrained
  - Tool cards displayed in 1–2 column layout initially; transition to 4 columns at 1024px
  - Content column grows from 720px to 960px
  - Heading and body sizes stable

- **Desktop (1024px+):**
  - 4-column grid for tool cards; stable layout
  - Full horizontal navigation visible
  - Content expands to 1376px max-width (at 1440px viewport)
  - All typography at desktop sizes

## 9. Agent Prompt Guide

### Quick Color Reference
- **Primary CTA:** Brand Red (`{colors.primary}` — `#E5322D`)
- **Secondary CTA:** Yellow (`{colors.accent}` — `#FFC233`)
- **Background Canvas:** Light Gray (`{colors.canvas}` — `#F5F5FA`)
- **Card/Surface Background:** White (`{colors.surface-alt}` — `#FFFFFF`)
- **Heading Text:** Near Black (`{colors.ink}` — `#161616`)
- **Body Text:** Dark Gray (`{colors.body}` — `#33333B`)
- **Secondary Text:** Medium Gray (`{colors.muted}` — `#47474F`)
- **Placeholder/Disabled:** Light Gray (`{colors.faint}` — `#707078`)
- **Borders:** Hairline Gray (`{colors.neutral-1}` — `#D6D6DF`)
- **Decorative:** Very Dark Gray (`{colors.accent-1}` — `#292931`)

### Iteration Guide
1. **Primary buttons are red (`#E5322D`), white text, `8px` radius, no shadow.** On hover, darken the red to `#BD060A`. Use one primary CTA per screen; secondary and ghost variants for lower priority.

2. **Cards are sharp-cornered (`0px` radius), use subtle shadow (`rgba(22, 22, 22, 0.1) 0px 5px 30px 0px`), and scale on hover (1.05×).** The muted text color is `#47474F`; heading color is `#161616`.

3. **Typography baseline: Graphik font, 400–600 weight range.** Display heading is 42px, 600 weight; body is 16px, 400 weight; nav is 14px, 500 weight uppercase. Maintain tight line heights on headings (1.06–1.4) and loose on body (1.4–1.75).

4. **Spacing uses an 8px base unit.** Interior component padding is `16px` (medium); section breaks are `36px` (section) to `40px` (band). Do not compress; whitespace is generous by design.

5. **Buttons are `8px` rounded; badges are pills (`9999px`); cards are sharp (`0px`).** Consistency across these three roles defines the visual system. Inputs follow the button radius (`8px`).

6. **Navigation collapses at 1024px.** Mobile and tablet show a menu toggle; desktop shows all 6 nav links. On hover, nav items may shift color to red (`#E5322D`) or apply a background slide effect.

7. **Single-column mobile layout (375px–768px); 4-column grid on desktop (1024px+).** Content columns: 341px (mobile) → 720px (tablet) → 1216px (desktop). All sections extend edge-to-edge; no horizontal padding on sections.

8. **Opacity and z-index are minimal.** Shadows provide depth, not layers. Use `opacity: 0.7` for semi-transparent overlays; reserve `z-index: 1041` for modals and `99999` for toasts only.

9. **No semantic status colors (error/success/warning) are defined.** Use red (`#E5322D`) for critical/primary actions only; yellow (`#FFC233`) for secondary emphasis. All other UI roles map to the neutral scale.

10. **Interaction states are muted in the design.** Hover states shift color or opacity rather than creating heavy visual disturbance. Disabled buttons use `opacity: 0.5`. Focus states remove the default outline (`outline: none`).

## 10. Known Gaps

- **No semantic status palette:** The site does not declare error, warning, success, or info colours. All UI states map to the primary/neutral palette. If error handling colours are needed, they must be defined separately.
- **No gradients or decorative patterns:** The extraction found no gradient fills or mesh effects. The design is solid-colour based.
- **Interaction states are partial:** Only 30+ hover/active/focus/disabled states were observed; the site may have additional interactions not captured (e.g. focus rings on keyboard navigation, complex form validation states).
- **Two colours are unassigned:** `{colors.accent-1}` — `#292931` has no measured semantic role; treat it as decorative only. Its use case in the live site is not conclusively determined from the extraction.
- **No dark mode:** The extracted tokens represent the light theme only. A dark mode, if it exists on the site, was not analyzed.
- **Limited component coverage:** Only buttons, cards, badges, navigation, and links were fully extracted. Other components (modals, breadcrumbs, tabs, carousel) may exist on other pages but were not captured.
- **One page analysed:** Only the homepage was measured. Surfaces behind authentication (user dashboards, account settings) were not visited and may use additional colours or typographic roles.
- **Opacity levels are sparse:** Only `0.7` and `0.5` were explicitly observed. Other opacity values may exist in the live site but were not measured.
- **No explicit focus ring styles:** Buttons return `outline: none`, suggesting custom focus handling, but the visual appearance of custom focus states was not extracted.
- **Border widths:** Only `1px` thin borders were observed (badges). No thicker borders were measured; thicker strokes may exist elsewhere in the design but are not documented here.