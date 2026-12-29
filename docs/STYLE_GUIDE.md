# Quiver Style Guide

Practical reference for maintaining visual consistency. Use semantic tokens (CSS variables, Tailwind theme, shadcn/ui components) rather than hardcoded values.

**Source of truth:** `soul.md` (Visual and brand direction) sets the direction. The tokens are in `app/styles/zine.css` (zine palette and type), `app/globals.css` (theme CSS variables), and `tailwind.config.ts` (theme extensions). The primitives are in `components/zine/` and `components/ui/`. When this file and the code disagree, the code is correct; update this file.

---

## 0. Page Design Rules

These rules come from Steven's review of the Huntington Beach page (2026-12-29) and his earlier reviews. They apply to every web page and state. If another section of this guide disagrees, these rules win. Check each rule before you open a PR for a visible change.

| # | Rule | Fails when |
|---|---|---|
| 1 | **No boxes in boxes.** Separate content with space, type size, a rule line or a full-width band. Use a card only for an object that a user opens or moves. | A bordered, tinted or shadowed container holds another one. A section is a stack or grid of equal cards. |
| 2 | **A visual leads.** Each page opens with a real photo, a live cam, a map or a drawing made from its own data. | The first screen has only text and boxes. |
| 3 | **Draw the data.** Show size, time, direction and comparison as a picture. Keep the exact number beside it. | A table or a row of stat tiles shows values that a chart or drawing can compare. |
| 4 | **One thing has priority.** Make one value large. Put the rest in a quiet line. | Three or more stats have the same size and box. |
| 5 | **Say it once.** Show a rating, time or fact one time for each surface. | A pill, a tile and a sentence repeat the same rating. |
| 6 | **Label alone.** Show GOOD, FAIR or MEH with no paired phrase and no label above it. | "Best Today" or "Worth planning" sits beside a rating. |
| 7 | **Headings name the content.** Write "Water and tide", not a slogan. | A heading works on any page of any site ("Same beach, different surf"). |
| 8 | **Less text.** Delete text that repeats the picture or explains the interface. Write as a surfer talks, with wave heights. Do not write "the call". | A section needs a paragraph to say what it is. Several items have near-identical descriptions. |
| 9 | **Motion shows the data.** Give a key drawing slow, natural motion that comes from its values. Loop without a jump. Stop it off screen, add a pause control, and show a still picture for reduced motion. | A key drawing is static. Motion is fast, decorative or changes what a value means. |
| 10 | **No blue on blue.** On the navy stage, use white or paper controls with ink text and an ink edge. | An input, chip or button is a second shade of blue. |
| 11 | **Real photos only.** Check the place by eye and the licence at its source, and show the credit. | The page uses an AI picture, a diorama, a stock wave, or a Google Places photo. |
| 12 | **Local time.** Show the time at the beach, in 12-hour form. | A user sees UTC. |
| 13 | **One main action.** Give each screen one main button. Do not put an ad for the app between the parts of a forecast. | Two sections ask the user to do the same thing. |

A low-poly drawing that code makes from forecast values is a data graphic. Rule 11 permits it.

---

## 1. Status Colors

Four semantic status colors are defined as CSS custom properties and extended into Tailwind.

| Token         | HSL (light mode)       | Use for                                      |
|---------------|------------------------|----------------------------------------------|
| `destructive` | `0 84.2% 60.2%`       | Errors, failures, critical alerts            |
| `success`     | `142 71% 29%`         | Confirmations, healthy states, positive data |
| `warning`     | `38 92% 32%`          | Cautions, rate limits, stale data            |
| `info`        | `217 91% 43%`         | Informational, loading states, neutral tips  |

### Usage pattern

Pair the base color with opacity modifiers for backgrounds and borders:

```tsx
// Text
<span className="text-success">Healthy</span>

// Tinted background with border
<div className="bg-warning/10 border border-warning/20 text-warning">
  Stale data
</div>

// Icon coloring
<AlertCircle className="h-4 w-4 text-destructive" />
```

### Do / Don't

- **Do** use `text-success`, `bg-info/10`, `border-destructive/20` for status indicators.
- **Don't** replace decorative or brand colors (primary action links, amber star ratings) with status tokens.

---

## 2. Shadow Scale

Use Tailwind's built-in shadow utilities. Do not invent custom `box-shadow` values.

| Class       | Use for                                |
|-------------|----------------------------------------|
| `shadow-sm` | Inputs, badges, small interactive bits |
| `shadow`    | Cards, panels                          |
| `shadow-md` | Hover states, elevated cards           |
| `shadow-lg` | Modals, popovers, overlays             |

```tsx
// Card with hover elevation
<div className="shadow transition-shadow hover:shadow-md">...</div>
```

---

## 3. Z-Index Layers

Named z-index values are defined in `tailwind.config.ts`. Use these instead of arbitrary numbers.

| Class          | Value | Use for                         |
|----------------|-------|---------------------------------|
| `z-overlay`    | 60    | Full-screen overlays, drawers   |
| `z-toast`      | 70    | Toast notifications             |
| `z-auth-wall`  | 80    | Authentication wall (topmost)   |

Common Tailwind z-index values also in use:

| Class   | Value | Use for                        |
|---------|-------|--------------------------------|
| `z-10`  | 10    | Sticky elements within content |
| `z-50`  | 50    | Navbar                         |

**Rule:** Never use arbitrary `z-[999]` values. If the existing scale doesn't cover a case, add a named token to `tailwind.config.ts`.

---

## 4. Typography Hierarchy

Font families loaded via CSS variables: DM Sans (default sans), Space Grotesk (headings), Space Mono (monospace).

| Role              | Classes                                           |
|-------------------|---------------------------------------------------|
| Page title        | `text-2xl font-bold` (mobile) / `text-3xl` (md+)  |
| Section heading   | `text-xl font-semibold`                            |
| Subsection / Card | `text-lg font-medium`                              |
| Body text         | `text-sm` or `text-base`                           |
| Caption / Helper  | `text-xs text-muted-foreground`                    |

The Space Grotesk / DM Sans / Space Mono trio above is the core hierarchy. On **zine surfaces** the zine layer adds one display cut of Space Grotesk Bold for headings. There is no handwritten or marker face. See §5.

---

## 5. Font Family Rules

Three font families are loaded through `next/font/google` and configured as CSS variables:

| Font | Tailwind Class | CSS Variable | Usage |
|------|---------------|-------------|-------|
| **DM Sans** | `font-sans` (default) | `--font-sans` | Body text, navigation, UI elements, form inputs |
| **Space Grotesk** | `font-heading` | `--font-heading` | All headings (h1-h4), CTAs, brand-prominent text |
| **Space Mono** | `font-mono` | `--font-mono` | Code blocks, data tables, technical content |

**Rule:** h1–h3 render in Space Grotesk **Bold** under `.theme-retro-dark` (`app/globals.css`), as every native heading helper (`Display`, `H1`, `H2`, `ComicTitle`) does. Other heading-like text must use `font-heading` with `font-bold`; native has no Regular-weight headings.

**Tailwind arbitrary fonts:** write `font-[family-name:var(--font-…)]`. Tailwind 3 reads a bare `font-[var(--font-…)]` as a font-weight, so the family is silently dropped and the text falls back to DM Sans.

**Local font copies** in `public/fonts/` are used exclusively by Satori for OG image rendering (see `scripts/fetch-fonts.mjs`). Web pages load fonts through `next/font`: Google Fonts, plus the display cut in `app/fonts/` (below).

### Zine layer display font

The trio above stays canonical. On **zine surfaces** headings use one extra token (defined in `app/layout.tsx`):

| Token | Fonts | Usage |
|-------|-------|-------|
| `--font-zine-display` | Space Grotesk Bold (`app/fonts/space-grotesk-700-latin.woff2`, declared for weights 100–900) | Display type: headings, tier words, deck values. Always reads bold, like native `Fonts.displayBold` |

There is no handwritten or marker face. Native sets only Space Grotesk, Space Mono, DM Sans and Inter, so a note that used to be hand-lettered is either a Space Mono eyebrow (11px, bold, caps, 0.16em tracking) or DM Sans body text.

---

## 6. Logo Usage

- **Primary logo:** `public/quiver-app-icon.png` (1024×1024 app icon, mirrors `quiver-native/assets/icon.png`)
- **No SVG version exists** -- flagged as future work
- **Canonical name in product UI:** "Quiver"
- **Canonical name in copyright/marketing:** "Quiver Surf"

---

## 7. Naming Conventions

| Context | Name |
|---------|------|
| Product UI | Quiver |
| Copyright / Marketing | Quiver Surf |
| Legal entity | Quiver Surf Technologies |
| SEO alternate name | Quiver Surf App |
| App Store | Surf Forecast: Quiver |

---

## 8. Spacing Rules

Use Tailwind `gap-*` and `space-*` utilities consistently.

| Gap        | Use for                              |
|------------|--------------------------------------|
| `gap-1`    | Badge groups, icon + label pairs     |
| `gap-1.5`  | Tight inline groups                  |
| `gap-2`    | Form fields, list items (default)    |
| `gap-3`    | Slightly roomier lists               |
| `gap-4`    | Sections within a card               |
| `gap-6`    | Major card sections                  |
| `gap-8`    | Page-level sections                  |

**Containers:** Use `.home-container` (max 1280px, responsive padding) or `.centered-container` (max 1100px) from `globals.css`. Do not hardcode container widths.

---

## 9. Component Patterns

### Buttons

Always use `<Button>` from `components/ui/button.tsx`. Never hand-code button styles.

| Variant       | Use for                                  |
|---------------|------------------------------------------|
| `default`     | Primary actions (submit, save, CTA)      |
| `destructive` | Delete, remove, dangerous actions        |
| `outline`     | Secondary actions, cancel                |
| `secondary`   | Lower-emphasis alternatives              |
| `ghost`       | Toolbar actions, inline triggers         |
| `link`        | Text-style navigation                   |

Sizes: `xs` (h-9), `sm` (h-10), `default` (h-11), `lg` (h-12), `icon` (h-11 w-11).

```tsx
import { Button } from "@/components/ui/button";

<Button variant="outline" size="sm">Cancel</Button>
<Button>Save Changes</Button>
<Button variant="destructive">Delete</Button>
```

### Skeletons

Use `<Skeleton>` from `components/ui/skeleton.tsx` for loading placeholders. Never hardcode `bg-gray-200 animate-pulse`.

```tsx
import { Skeleton } from "@/components/ui/skeleton";

<Skeleton className="h-4 w-[200px]" />       // Text line
<Skeleton className="h-12 w-12 rounded-full" /> // Avatar
<Skeleton className="h-[200px] w-full" />     // Card placeholder
```

### Empty States

Use `<ZeroState>` from `components/ui/zero-state.tsx` for empty / zero-data screens.

```tsx
import { ZeroState } from "@/components/ui/zero-state";
import { Waves } from "lucide-react";

<ZeroState
  icon={Waves}
  title="No sessions yet"
  description="Log your first surf session to start tracking."
  action={{ label: "Log Session", href: "/sessions/new" }}
  proTip="Sessions are visible only to you until you share them."
/>
```

Props: `icon` (Lucide), `title`, `description`, `action?`, `secondaryAction?`, `proTip?`, `className?`.

---

### Surf calls

New work shows the rating label alone (section 0, rule 6). The paired calls below stay only on surfaces that already have them, until web and native change those surfaces together. On those surfaces, build the call with `getCanonicalVerdictCall()`, or `getSurfCallVerdictCall()` for a surf report's `YES` / `MAYBE` / `NO` (`components/forecast/score-band-call.ts`); never render the internal verdicts as copy. Colour call type with `SCORE_LABEL_INK` and wash its panel with `SCORE_LABEL_PAPER_WASH` from the same file. A call that is the point of the page takes native's call-caption treatment: sticker corners, a 2.5 px ink outline and a hard ink drop, never tilted.

| Tier | Call | Over media (dark band) | On paper |
|---|---|---|---|
| GOOD (EPIC while rare days are off) | "Worth a surf" ("Worth planning" when the window is later) | teal `#00D4AA` | tealInk `#06765F` on paperTeal `#E6EAD4` |
| FAIR / RIDEABLE | "Could be fun" / "Fair shot" / "Decent shot" (rotates by beach and surf day) / "Slim pickings" | gold `#FDB84B` | goldInk `#8A5E00` on paperGold `#F6E9CE` |
| MEH | "Skip it" | cream `#F4EBD8` | ink `#11100D` on paper `#F4EBD8` |

- Score badges and fills come from `getScoreColorClasses()` (`lib/utils/score-color-utils.ts`) in native's paper inks: teal ink `#06765F` for GOOD, gold ink `#8A5E00` for FAIR and RIDEABLE, ink for MEH. A positive call is never orange or success green.
- State the best window once per surface. The call's band owns it; other modules show the timeline, not a restatement.
- Empty readings say `no data` or show `—`, never "No data available". No emoji in interface chrome (titles, labels, buttons); shared post text may carry one.
- Zine display headings (tier words, stencil headings) need the `zine-display` class, because `globals.css` forces the heading font onto h1–h3 with `!important`.

## 10. Brand Colors

**Direction:** Quiver is zine-first — cream paper content on a twilight stage. See `app/styles/zine.css` (canonical tokens) and Visual and brand direction in `soul.md`. The dark card surfaces below are legacy stage-layer values.

The app uses a **cream-paper-on-twilight model**: a deep twilight gradient is the page **stage** (backdrop only), and cream paper with ink text is the **default content surface** — content lives on paper, not on the dark stage. Charming Orange remains the **primary action color**. The Tailwind token `ocean-blue` still exists in `tailwind.config.ts` and maps to `#9E5010` (dark orange); `.theme-retro-dark` paints filled `bg-ocean-blue` buttons `#F78E42` — do not assume it is blue or pink. Accents tuned for dark backgrounds do not survive on cream: orange on paper is for fills/marks/stamps, not small body text, and secondary text on paper uses reduced-opacity ink, never the white-on-dark tiers.

| Token | Hex | Role |
|-------|-----|------|
| `ocean-blue` | `#9E5010` | **Primary action color** -- CTAs, links, active states, buttons. `.theme-retro-dark` paints filled `bg-ocean-blue` buttons Charming Orange `#F78E42` (see CSS custom property below) |
| `ocean-blue-decorative` | `#F78E42` | Charming Orange fills and marks |
| `sunset-orange` | `#FDB84B` | Secondary accent (Paradise Gold value) -- warm highlights, badges |
| `sandy-beige` | `#2D357D` | Legacy dark card value despite the name; do not use for new work |
| `dark-grey` | `#333333` | High-contrast text |

### Zine palette: stage vs. paper

The page is built in two layers. The twilight stage is the backdrop only; cream paper is the default content surface. Inside a zine surface (`.zine-tab`), use the `app/styles/zine.css` custom properties, for example `var(--paper)` and `var(--ink)`. Those properties are declared only under `.zine-tab`. Outside it, use the Tailwind tokens (`bg-paper`, `text-ink`, `text-kicker-ink`). Use a raw `bg-[#...]` value only when no token exists, and name the token it copies.

**(a) Twilight stage (backdrop only)**

These are the stage, **not** content surfaces.

| Role | Hex | Notes |
|------|-----|-------|
| Stage | `#252D6B` | Deep Twilight -- the zine stage (`.zine-stage`), with a soft top glow and grain. Every native screen sits on this colour |
| Chrome | `#0D1020` | Deepest twilight -- footer and other chrome below or around the stage, like the native tab bar |
| Hairline | `#404C92` | Border between stage and chrome |

The brand's `BgStops` gradient (`#0D1020 → #1A1535 → #1E1040 → #252D6B`) is for hero and marketing art, not the page stage. Do not place body content directly on the stage — content belongs on cream paper.

**(b) Cream paper (default content surface)**

The default surface for cards, panels, and content blocks. Ink text on paper, not white.

| Token | Hex | Role |
|-------|-----|------|
| `--paper` | `#F4EBD8` | Default paper content surface |
| `--q-cream` | `#F5EEDC` | Cream paper variant |
| paper shadow | `#E5D4B3` | Paper edge shadow / inner depth |
| paper deep | `#D9C49C` | Deep paper tone for layered edges |
| `--ink` | `#11100D` | Ink text on paper (primary) |

**Ink accents on paper** (native's paper tokens): gold ink `#8A5E00` (`--kicker-ink`, Tailwind `kicker-ink`) for eyebrows, kickers, labels and decorative marks; orange ink `#AA4918` for links; full ink `#11100D` for solid plates, borders and focus rings; paper gold `#F6E9CE` for tinted chip washes. Gold and orange ink are 4.8:1 on paper but fall under 4.5:1 on darker or tinted paper, so put body-size text on plain paper or `#F6E9CE`. There is no blue on paper: the old stamp blue `#0B3A75` was retired to match the app.

**Craft accents** (on paper, sparingly): stamp red `#B91C1C`, tape `#C8A46B`, hi-yellow `#F2C94C`, ocean `#7FA7B8`. Primary accent Charming Orange `#F78E42` is shared across both layers.

**Legacy (stage-layer only, not default content):** the old dark card surfaces `#2D357D` (card surface) and `#354090` (elevated surface) — with border `#404C92`, Twilight Blue `#4A70D9`, Paradise Gold `#FDB84B`, Charming Orange dark `#D57835`, Valentina Pink `#D3408B` — survive only as stage-layer dark values. They are **not** the default content surface; content now lives on cream paper.

**Canonical token source: `app/styles/zine.css`. Do not introduce new hexes — reference these tokens.**

### Hover states

Use Tailwind opacity modifiers instead of separate dark tokens:
- `hover:bg-ocean-blue/90` for primary button hovers
- `hover:text-ocean-blue/80` for link hovers

### CSS custom property

`--primary` in `globals.css` is `#9E5010`, a darker orange kept for `text-primary` links on light surfaces. Filled buttons do not use it: `.theme-retro-dark` paints `bg-primary` / `bg-ocean-blue` buttons as Charming Orange `#F78E42` pills with ink `#11100D` type (8.0:1), matching native's primary actions. Hand-built orange buttons use `rounded-full` too; sticker corners belong to stickers and comic panels, not buttons. Install CTAs on paper are orange pills with a 2 px ink outline; secondary actions on paper are paper buttons with the same outline.

### Do / Don't

- **Do** use `ocean-blue` (rendered Charming Orange `#F78E42` on filled buttons) for all primary actions and CTAs
- **Do** use `#4A70D9` (Twilight Blue) for links and secondary highlights on the stage only, never on paper
- **Do** use `#FDB84B` (Paradise Gold) for badges and rating marks on the stage; on paper use gold ink `#8A5E00`
- **Do** use `#D3408B` (Valentina Pink) only on the stage (legacy, see above)
- **Don't** use `#0077B6` anywhere -- that is the old corporate blue and has been replaced
- **Don't** use `#FF3B8B` (old hot pink) -- replaced by Charming Orange `#F78E42`
- **Don't** use `#0B1426` (old deep navy) -- replaced by Deep Twilight `#252D6B`
- **Don't** use `sunset-orange` as the primary CTA color (it's secondary)
- **Don't** create new `-dark` color tokens -- use `/90`, `/80` opacity modifiers instead

---

## 11. Landing & App Visual Alignment

The landing page and authenticated app share the same visual language:

- **Same font hierarchy:** Space Grotesk for headings, DM Sans for body, Space Mono for monospace
- **Same primary color:** Charming Orange `#F78E42` (`ocean-blue` token) for all CTAs and action buttons
- **Same twilight stage + cream paper content:** Deep Twilight `#252D6B` as the page stage (the colour every native screen sits on), cream paper (`#F4EBD8`) as the default content surface — shared by landing and app via the zine layer (`app/styles/zine.css`, `ZineSurface`). Chrome below the stage (the footer) uses `#0D1020` with a `#404C92` hairline, like the native tab bar.
- **Gradients** only on the twilight stage, or over a photo for contrast. Never fill a content card with one
- **Same shadow scale** (see Shadow Scale section)
- **Same footer component** (`SiteFooter`) with optional brand section for landing
- **Same wordmark:** "QUIVER" in Space Grotesk Bold caps, tracked, cream on the stage (ink on a cream bar), next to the app icon

### Exception: guest home page v2 (approved by Steven 2026-12-03)

The guest home page at `/` (`components/landing-page/v2/`) uses a clean, photo-led look instead of the zine layer. It applies to that page only.

| Token | Value | Use |
|---|---|---|
| Ink | `#11100D` | Text, ink at 72% and 55% for secondary text, 14% for lines |
| White | `#FFFFFF` | Page and nav surface. Write `bg-[#FFFFFF]`: the dark theme turns `bg-white` navy |
| Tint | `#F6F1E6` | Card photo fallback, skeletons, quiet bands |
| Charming Orange | `#F78E42` | Primary pill and underline accents only; hover `#FDB84B` |
| Orange ink | `#AA4918` | Orange text on white (the break count in the proof line), for contrast |
| Navy | `#0D1020` | Hero fallback when the photo fails; the site footer |
| Deep Twilight | `#252D6B` | Phone-screen backing in the tour |
| Bezel | `#101114` | Phone frame around the tour screens (from the mock) |

- **Type:** Space Grotesk for headings, DM Sans for body. The global theme forces h1 to h3 to the display font with 0.01em tracking.
- **Photos:** real beach photos only (hero `hero-3-windansea.webp`, final CTA `blacks.webp`, approved `beach_photos` on cards). No illustrations, stickers, grain or scan lines.
- **Store badges:** the official Apple and Google artwork in `public/images/store-badges/`, 44 px high. Do not redraw, recolour or crop the files.
- **Break cards:** photo, break name and city only. No height, tier chip or best time: the page is a marketing page and shows no live forecast values (2026-12-04).

---

## 12. Motion

Standard durations from `lib/constants/animations.ts`:

| Duration   | Value  | Use for                    |
|------------|--------|----------------------------|
| `fast`     | 0.3s   | Hover, active, focus       |
| `standard` | 0.6s   | Entrance animations        |
| `slow`     | 0.8s   | Staggered reveals          |
| `hero`     | 1.0s   | Hero section intros        |

Respect `prefers-reduced-motion` -- all motion is disabled globally in `globals.css` when the user preference is set.

---

## 13. Text Emphasis System

There are two text systems, scoped to the two layers: **white-on-dark** for the twilight stage and masthead, and **ink-on-paper** for cream content surfaces. Pick the system that matches the surface — never use the white-on-dark tiers on cream.

### White-on-dark (twilight stage & masthead only)

On the twilight stage (Deep Twilight `#252D6B`), its `#0D1020` chrome, and the masthead, use the three-tier white opacity system instead of raw `text-white` or arbitrary opacity modifiers. This system is **scoped to the stage layer** — do not apply it to cream content surfaces.

| Class | Opacity | Color value | Use for |
|-------|---------|-------------|---------|
| `text-white` | 100% | `#ffffff` | Headlines, primary labels, strong emphasis |
| `text-high` | 87% | `rgba(255,255,255,0.87)` | High emphasis body text, important descriptions |
| `text-medium` | 60% | `rgba(255,255,255,0.6)` | Secondary text, metadata, timestamps, helper labels |
| `text-white/40` and below | ≤40% | — | Decorative only: dot separators, disabled states, icon placeholders |

Both `text-high` and `text-medium` are CSS utility classes defined in `app/globals.css` under `@layer utilities`. They are not Tailwind theme tokens — use the class names directly.

`text-muted-foreground` (`#B0BFDA` under `.theme-retro-dark`, from `app/globals.css`; the base variable is `#B8C7E0`) is separate from this system. It comes from the shadcn/ui theme and is intended for UI chrome (form labels, helper text inside UI components). Do not substitute it for `text-medium` on dark surfaces.

### Ink-on-paper (cream content surfaces)

On cream paper content surfaces (`--paper #F4EBD8` / `--q-cream #F5EEDC`), use ink, not white. The white-on-dark tiers above are illegible and wrong on cream.

| Role | Color value | Use for |
|------|-------------|---------|
| Primary text | `--ink #11100D` (full) | Headlines, body copy, primary labels on paper |
| Secondary text | reduced-opacity ink (e.g. `rgba(17,16,13,0.6)`) | Metadata, timestamps, helper labels on paper |

**Legibility rule:** Charming Orange on cream is for fills, marks, and stamps — **not** small body text. Never use `text-white`, `text-high`, or `text-medium` on cream surfaces.

```tsx
// Section heading on dark background
<h2 className="text-white font-heading text-xl font-semibold">Forecast</h2>

// Description / body copy
<p className="text-high text-sm">Best window is early morning before the wind picks up.</p>

// Metadata row (location, timestamp, count)
<span className="text-medium text-xs">Updated 10 min ago</span>

// Decorative separator — decorative only, not readable text
<span className="text-white/30">·</span>
```

### Migration rules for legacy opacity modifiers

When editing a component that uses raw `text-white/{n}`, migrate to the semantic class:

| Legacy class | Replace with |
|---|---|
| `text-white/90`, `text-white/80` | `text-high` |
| `text-white/70`, `text-white/60`, `text-white/50` | `text-medium` |
| `text-white/40` and below | Leave as-is (decorative) |

### Do / Don't

- **Do** use `text-white` for headlines and the strongest emphasis elements.
- **Do** use `text-high` for body copy and important descriptions.
- **Do** use `text-medium` for secondary metadata such as timestamps, review counts, and location labels.
- **Don't** use arbitrary `text-white/70` or `text-white/80` modifiers — use the semantic tier class instead.
- **Don't** use `text-muted-foreground` on dark card surfaces — it is for shadcn/ui chrome, not content text.

---

## 14. Texture & Grain

Texture is split across the two layers: `noise-texture*` grain on the twilight **stage**, and zine paper/halftone/torn-edge/tape texture on cream **content surfaces**.

### Stage grain (`noise-texture*`)

A CSS-only noise texture is available as utility classes defined in `app/globals.css`. The texture is generated via an inline SVG `feTurbulence` filter — no image files are needed. These utilities apply to the **twilight stage layer** (dark backdrop), not to cream content surfaces.

| Class | Overlay opacity | Use for |
|-------|----------------|---------|
| `noise-texture` | 3% | Cards, section containers, elevated surfaces |
| `noise-texture-subtle` | 2% | Page-level backgrounds (body), large surfaces |
| `noise-texture-strong` | 5% | CTA sections, hero areas needing extra depth |

### Zine content-surface texture

Cream content surfaces carry their own zine texture vocabulary — implementations live in `app/styles/zine.css` (reference the tokens; do not reinvent):

- **Paper grain** — subtle fibrous grain on cream paper surfaces, distinct from the stage's `feTurbulence` noise.
- **Halftone** — dot-screen shading for retro print depth.
- **Torn edge** — ragged paper edges on cards and cutouts.
- **Tape** — masking-tape strips (tape `#C8A46B`) anchoring stickers and cards.

Use the zine texture on cream surfaces and the `noise-texture*` grain on the stage — do not mix the two on the same surface.

Cards, panels, photos, labels and buttons sit square: no tilt (`.rot-*` is a no-op). Only the corner tape keeps its angle, along with decorative sticker images and icon turns such as chevrons.

### How it works

Each class sets `position: relative; isolation: isolate` on the element and injects a full-bleed `::after` pseudo-element with `mix-blend-mode: overlay`. The grain layer sits on top of the content at `z-index: 1` with `pointer-events: none`, so it never interferes with interaction.

```tsx
// Stage panel with standard grain (content cards sit on cream paper, see §10)
<div className="noise-texture rounded-xl bg-[#252D6B] p-4">
  ...
</div>

// Hero section with strong grain
<section className="noise-texture-strong bg-[#252D6B] py-24">
  ...
</section>

// Page background with subtle grain
<main className="noise-texture-subtle min-h-screen bg-[#252D6B]">
  ...
</main>
```

### Where NOT to apply

- **Photos and images** — grain on top of a photo degrades quality and looks unintentional.
- **Maps** — Mapbox GL canvases and map containers; the overlay will obscure map tiles.
- **Data tables** — rows and cells; the pseudo-element disrupts row backgrounds.
- **Inline text elements** (`<span>`, `<p>`, `<a>`) — apply texture to the containing block, not individual text nodes.
- **Components that already have a `::after` pseudo-element** — the texture class will conflict.

### Do / Don't

- **Do** apply texture classes to block-level containers (cards, sections, panels).
- **Do** prefer `noise-texture` as the default; only step up to `noise-texture-strong` for focal CTA areas.
- **Don't** stack multiple texture classes on the same element.
- **Don't** add texture to photo cards, map embeds, or data grids.
- **Don't** create custom `::after` grain implementations — use these classes.

---

## Quick Reference: Do / Don't

| Do | Don't |
|----|-------|
| A photo or data drawing first, then open space | Cards inside cards, equal stat tiles |
| `<Button variant="destructive">` | `<button className="bg-red-500 ...">` |
| `<Skeleton className="h-4 w-32" />` | `<div className="bg-gray-200 animate-pulse h-4 w-32" />` |
| `<ZeroState icon={...} title="..." />` | Custom empty-state div with inline styles |
| `text-success`, `bg-warning/10` | `text-green-600`, `bg-yellow-100` for status |
| `z-overlay`, `z-toast` | `z-[999]` |
| `shadow` / `shadow-md` | `shadow-[0_4px_12px_rgba(0,0,0,0.1)]` |

---

## Asset Notes

- `public/fonts/` directories (Inter, Roboto, OpenSans, Montserrat, NotoSans) are used by `scripts/fetch-fonts.mjs` for Satori OG image rendering. Do not delete.
- Fonts for web pages are loaded through `next/font` (configured in `app/layout.tsx`): Google Fonts, plus the local display cut in `app/fonts/`.
