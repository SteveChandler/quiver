# City/Location Listing Page — Architecture

## Overview

Displays all ranked surf beaches for a given city, with three rendering paths:
- **Coast layout** — selected by `lib/data/city-coast-pages.ts`. The route renders the hero, forecast, SSR break links, water and tide, alert and FAQ. Remove the city entry to restore its previous layout.
- **Editorial layout** — curated cities with hand-written editorial content (map, quick actions, session timing, about accordion, guides, planning checklist)
- **Standard layout** — data-driven pages with beach list grid, sticky map, intent guides, and FAQ section

## File Structure

```
[city]/
├── page.tsx                  # Entry point (~120 LOC) — validate, fetch, resolve, branch
├── city-page-utils.ts        # Shared utilities: resolveDisplayCityName, resolveMetroConfig,
│                              #   resolveIslandDisplayName, buildItemListItems, SITE_ORIGIN
├── city-page-metadata.ts     # generateMetadata (re-exported from page.tsx)
├── coast-layout.tsx          # Configured coast pages and SSR break links
├── coast-details.ts          # Shared tide and water readings, plus city cams
├── editorial-layout.tsx      # Editorial render path component
├── standard-layout.tsx       # Standard render path component
├── location-map-client.tsx   # Client wrapper for Mapbox LocationMap (dynamic import, no SSR)
├── error.tsx                 # Error boundary
├── not-found.tsx             # 404 page
└── ARCHITECTURE.md           # This file
```

## Data Flow

```
page.tsx
  ├── isValidCountrySlug() → notFound()
  ├── getLocationPageData(city, state, country)
  │     └── returns { location, stats, beaches }
  ├── resolveDisplayCityName() ← Hawaii island suffix handling
  ├── resolveMetroConfig() ← Metro area detection
  ├── getCityEditorialContent() → editorial | null
  ├── buildLocationPlaceStructuredData() → jsonLd
  ├── buildItemListItems() → itemListItems
  │
  ├── coast config ? → <CoastLayout />
  ├── editorial ? → <EditorialLayout />
  └── else       → <StandardLayout />
```

## SEO Considerations

- `generateMetadata` **must** be a named export from `page.tsx` (Next.js App Router requirement). It is re-exported from `city-page-metadata.ts`.
- All layouts render Place, ItemList, WebPage and Breadcrumb JSON-LD. The coast layout also renders FAQPage from its visible answers.
- The editorial and standard layouts use the shared FAQ component.
- Canonical URLs for US cities use `/{state}/{city}`.
- The route uses `force-static` with a 3,600-second revalidation interval.

## Coast forecast and motion

The coast layout reads the best break’s hourly rows from the city report and shares the tide route’s representative beach and stored tide series. It uses the water route’s shared current reading. Break labels are server-rendered links in both views. CSS switches the projection at 820px. The canvas loads near the viewport, caches the land and pier offscreen, and draws the sea only while visible and playing. The chart shares the same motion control.

San Diego uses the same coast layout with eight configured areas. The report reads the page’s full metro beach set in batches of six. Each area draws the first open break in report order, names that break when the area has another name, and links to its directory group. The server renders every beach link, including breaks outside the configured groups under More breaks. Current closures stay in the directory and do not supply a peak, a best pick, or an alert. A height for another day than the page heading shows its day beside it.

All three layouts take closures from the city report. A closed beach stays in the beach lists, marked "closed", and is not named in the editorial guides, the summary or the FAQ picks.

## Hawaii Island Handling

Cities in Hawaii (state slug `hi`) may have island-suffixed slugs like `waimea-big-island`. The `resolveDisplayCityName` and `resolveIslandDisplayName` utilities in `city-page-utils.ts` handle parsing these slugs and producing display names like "Waimea (Big Island)".

## Metro Areas

Metro area pages aggregate beaches from multiple cities (e.g., "San Diego" metro includes La Jolla, Pacific Beach, etc.). Detection uses `isMetroArea()` / `getMetroConfig()` from `lib/constants/metro-areas.ts`.
