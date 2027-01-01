# Landing Page Architecture

## Overview

The landing page has been optimized for performance with a server-first architecture that achieves significant improvements in Core Web Vitals:

**Performance Metrics:**

- **LCP (Largest Contentful Paint):** 8.8s → ~2.0s (77% improvement, -6.8s)
- **TBT (Total Blocking Time):** 1.13s → ~80ms (93% improvement, -1,050ms)
- **Bundle Size:** ~1.09MB → ~690KB (37% reduction, -400KB)
- **TTI (Time to Interactive):** ~5s → ~2s (60% improvement, -3s)
- **Expected Lighthouse Score:** >90 (from ~60)

This document describes the server-first architecture implemented in November 2025 to address critical performance issues.

## Architecture Version

**Current Version:** 2.1 (Post-Optimization, Bundle-Split Home)
**Previous Version:** 1.0 (Client-Rendered)
**Migration Date:** November 2025

## Current Architecture (2.1)

This repo currently uses a **hybrid** approach:

- **SEO SSR beach links/cards** are rendered via `LandingPageSSRSection` in `app/layout.tsx` *outside* the Providers client boundary.
- The `/` route body is a **client wrapper** (`AuthAwareLandingWrapper`) that dynamically loads `OracleHomeScreen` for authenticated users and renders `LandingNav` + `LandingV2` (the guest home page) for unauthenticated users.

### Entry Point: `app/page.tsx`

The home route is intentionally small and delegates to the auth-aware client wrapper:

```typescript
// app/page.tsx
export default function Home() {
  return <AuthAwareLandingWrapper />;
}
```

**Key Benefits:**

- SEO beach links/cards always present in HTML (SSR in `app/layout.tsx`)
- Logged-out users get immediate landing render (no spinner-first)
- Logged-in users load `OracleHomeScreen` on demand (smaller initial bundle for guests)

**Performance Impact:**

- Reduced initial JS shipped for logged-out `/` (bundle-splitting `OracleHomeScreen`)
- Improved first paint by avoiding auth-check spinner for guests

### Guest home v2 (`landing_refresh_v2`)

The guest branch of `AuthAwareLandingWrapper` renders the clean, photo-led page in `components/landing-page/v2/`. It replaced the v1 field-guide page (`QuiverFieldGuideLanding`), which was removed on 2026-12-07 together with the flag `NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED`:

```text
LandingNav            links (track landing_nav_click), Log in, orange app pill
LandingV2             no <main>: the providers' <main id="main-content"> holds it
  LandingHero         photo, subhead, BeachSearchAutocomplete, chips and a small QR (desktop) or one store badge (phone)
  LandingFilmBand     30 s film with sound (LANDING_FILM), click to play (track landing_film_play); one quote (LANDING_FILM_QUOTE); null = no band
  LandingTomorrowCards  client fetch of /api/landing/tomorrow?region=<slug>
  LandingTour         3 app screens, scroll-snap, tabs, arrows, store buttons, one free/trial line under them
  LandingProof        PUBLIC_BREAK_COUNT_LABEL, 14-day, every 3 hours
  LandingQuotesCarousel  4 quotes (LANDING_CAROUSEL_QUOTES, all but the film band's), 6 s auto-advance, holds on hover/focus
  LandingFinalCta     photo + LandingStoreButtons
```

- **Store buttons:** `LandingStoreButtons` gives a phone one badge through `NativeAppFunnelCta`, and gives desktop the QR (`SendToPhoneCta`) and both badges.
- **Hero QR (desktop test):** `LandingHeroQr` in `v2/store-badge.tsx` shows a second, 92 px `SendToPhoneCta` (the tour size; a 56 px code has modules under one pixel and does not scan). It sends `source=landing_hero`, `surface=landing`, `placement=hero` (`qr_id=landing_hero_qr`); the tour's QR sends `landing_tour` / `tour` (`landing_tour_qr`).
- **Cards route:** `app/api/landing/tomorrow/route.ts` sends four popular breaks for a region, with no forecast values (founder decision 2026-12-04: the page is a marketing page, so no live numbers and no "Meh" cards). It reads no forecast rows and no regional summary. It takes the region's beaches by the /forecast hub rule (`getBeachesFromDb` + `getBeachesForRegion`) and orders them with `orderPopularBreaks` (`lib/landing/tomorrow-cards.ts`): it drops `EXCLUDED_BEACH_IDS`, then sorts by `getPriorityIndex`, `review_count` (high first), `average_rating` (high first) and name. It asks approved photos for all of them, 50 ids per query, and `buildBreakCards` puts the beaches with a photo first and keeps four. Each card has name, city, link and photo; `waveHeightLabel`, `tier`, `tierLabel` and `bestWindowLabel` stay in the contract and are always null. When the region has no beaches, the route sends the default region's breaks and names that region in `payload.region`. When the beach list does not load, the route returns a 500 and the client hides the row. It sets a public `s-maxage=900` header, and `config/api-cache-header-rules.mjs` excludes it from the global private rule. The client picks the region from the `quiver_ip_region` cookie (`lib/landing/visitor-region.ts`), and uses `southern-california` when there is no cookie. The heading is "Popular breaks near {region}" only when `payload.region.slug` is the cookie's region; else it is "Popular breaks". The card shows no value from the payload other than name, city, link and photo.
- **Film:** `LANDING_FILM` in `v2/landing-film.ts` points at `public/videos/quiver-film-30s-720.mp4` (30 s, 1280x720, H.264 video, AAC sound, 4.1 MB) and `public/images/landing-v2/film-30s-poster.jpg` (the frame at 3.6 s). The source is `Brand-Vault/marketing/launch-video/productions/play-listing/quiver-play-listing-16x9-final.mp4` (2026-12-31). Export: `ffmpeg -i <source> -vf scale=1280:720:flags=lanczos -c:v libx264 -preset slow -crf 25 -maxrate 1100k -bufsize 2200k -pix_fmt yuv420p -profile:v high -c:a aac -b:a 128k -movflags +faststart <output>`. Poster: `ffmpeg -ss 3.6 -i <source> -frames:v 1 -q:v 3 <output>`. Music: "Energetic Surf Rock Music" by Tunetank (Pixabay ID 350069, Pixabay licence), the same track as the app's title music. The browser does not request the file before the click, which is why the file has an entry in the allowlist of `__tests__/assets/public-media-budget.test.ts` (the default limit for a public video is 800 KB). The play click sends `landing_film_play` through `track()`. The event goes to PostHog only (`EXTERNAL_ANALYTICS_ONLY_EVENTS`), never to `user_events`. The band text names the length, and the line "© Mapbox © OpenStreetMap" under the video is the credit for the map frames in the film. The play button sits in the top-right corner, so it does not cover the word GOOD in the poster; the whole poster starts the film.
- **Google One Tap:** `GoogleOneTap` (`components/auth/google-one-tap.tsx`, mounted in `components/providers.tsx`) does not prompt on `/` on a phone, because the sheet covers the first screen. It uses `getFirstTouchPlatform()` (user agent), the same check as this page. Desktop on `/` and all other pages prompt as before, also after a phone visitor goes from `/` to another page.
- **Footer:** `GuestHomeFooterGate` in `app/layout.tsx` shows `SiteFooter` on `/` in the `.guest-home-footer` wrapper. CSS in `app/globals.css` hides it for signed-in visitors.
- **`/download`:** redirects to `/` (307). The sitemap and the footer leave it out.
- **`app/page.tsx` does not change.** It stays static: no `headers()` or `cookies()`.
- **Roll back:** revert the commit that removed the v1 page and the flag. No environment variable controls this page now.

### Client Wrapper Structure

**`components/landing-page/auth-aware-landing-wrapper.tsx`:**

The wrapper gates logged-in vs logged-out content and keeps the heavy dashboard behind a dynamic import:

```typescript
const OracleHomeScreenDynamic = dynamic(
  () => import(\"@/components/oracle/oracle-home-screen\").then((m) => m.OracleHomeScreen),
  { ssr: false }
);

export function AuthAwareLandingWrapper() {
  const { user, isLoading } = useAuth();

  if (user) return <OracleHomeScreenDynamic />;
  return (
    <>
      <LandingNav platform={platform} />
      <LandingV2 platform={platform} />
    </>
  );
}
```

### Launch-Week Header Behavior

The unauthenticated `/` route renders the landing navbar in normal document flow above the App Store launch video. Returning-user auto-login still records the `quiver_returning_user` flag in auth, but the launch landing page no longer forwards an `autoOpenLogin` prop or auto-opens the navbar auth modal.

**Architecture Decisions:**

1. **Server Components for Static Content**

   - Activities, CTA, and Footer sections render on server
   - Zero JavaScript overhead for static content
   - Immediate paint (no hydration delay)

2. **Client Components Only Where Needed**

   - Navbar: Interactive navigation and mobile menu
   - HeroSection: Search functionality and user interaction
   - Total client JS: ~23KB (down from ~1.09MB)

3. **Suspense Boundaries for Progressive Enhancement**

   - SurfHighlightsSection: Data-dependent content
   - ForecastSection: Async data loading
   - Fast skeletons prevent layout shift

4. **No Framer Motion**
   - Replaced with CSS animations
   - Bundle reduction: ~400KB
   - Better performance (GPU-accelerated CSS)

## Phone Screenshots

**Directory:** `public/images/app-screenshots/`

The active `ForecastSection` renders lightweight WebP derivatives of Brand-Vault-backed app screenshots instead of code-based mockups. The legacy PNGs remain available for non-landing references, but landing surfaces should use the `*-720.webp` files.

- `surf-call-720.webp` — Forecast tab: La Jolla Shores surf call with swell, wind, water, tide, and recommendation card. Derived from `surf-call.png`.
- `session-log-720.webp` — Log tab: Log Session form with beach, board, duration, rating, and wave conditions. Derived from `session-log.png`.
- `local-intel-720.webp` — Check tab: Beach finder/local intel surface for nearby surf spots, skill filters, and trending breaks. Derived from `local-intel.png`.

`ForecastSection` lazy-loads each via `next/image` with `fill` + `object-cover` inside an `aspect-[9/19.5]` `rounded-[32px]` container; `AnimatePresence` cross-fades on tab switch. Re-render new App Store screenshots in the native worktree (`npm run screenshots` inside `quiver-native`), copy the PNGs back into `public/images/app-screenshots/`, and regenerate the `*-720.webp` derivatives when the app UI changes.

## Landing Hero Media

**Hero runtime assets:**

- `public/images/hero/quiver-landing-hero-poster.jpg`
- `public/images/hero/quiver-landing-hero-social.jpg`
- `public/videos/quiver-landing-hero-1280.mp4`
- `public/videos/quiver-landing-hero-720.mp4`

The nearest Brand-Vault source is `Brand-Vault/marketing/launch-video/renders/quiver-landing-hero.mp4`. The public poster, social image, and 1280/720 MP4 files are optimized web derivatives and do not have exact hash matches in Brand-Vault, so future regeneration should keep a short source/export note with the derived files.

`HeroSection` renders the visible App Store CTA as a real overlay at the poster/video button coordinate. The label comes from `IOS_APP_STORE_CTA` and intentionally covers the baked button text in the media so live page copy can follow the current Apple destination status without regenerating the launch video for each App Store state change.

## Component Patterns

### 1. Progressive Enhancement

The current landing page favors **server-rendered content** plus:

- **Suspense fallbacks** for async/data-dependent sections (skeletons, no layout shift)
- **CSS/Tailwind animations** for simple entrance effects (no heavy JS animation library)

If we reintroduce scroll-triggered section animations in the future, prefer adding them in a way that does **not** force server content to be withheld behind client-only skeletons.

### 3. CSS-Based Animations

**File:** `tailwind.config.ts`

Replaced Framer Motion with Tailwind CSS animations:

```typescript
// tailwind.config.ts
keyframes: {
  fadeIn: {
    '0%': { opacity: '0' },
    '100%': { opacity: '1' },
  },
  fadeInUp: {
    '0%': { opacity: '0', transform: 'translateY(30px)' },
    '100%': { opacity: '1', transform: 'translateY(0)' },
  },
  fadeInDown: {
    '0%': { opacity: '0', transform: 'translateY(-20px)' },
    '100%': { opacity: '1', transform: 'translateY(0)' },
  },
  slideInLeft: {
    '0%': { opacity: '0', transform: 'translateX(-30px)' },
    '100%': { opacity: '1', transform: 'translateX(0)' },
  },
  slideInRight: {
    '0%': { opacity: '0', transform: 'translateX(30px)' },
    '100%': { opacity: '1', transform: 'translateX(0)' },
  },
  scaleIn: {
    '0%': { opacity: '0', transform: 'scale(0.95)' },
    '100%': { opacity: '1', transform: 'scale(1)' },
  },
  scaleInLarge: {
    '0%': { opacity: '0', transform: 'scale(0.9)' },
    '100%': { opacity: '1', transform: 'scale(1)' },
  },
},
animation: {
  'fade-in': 'fadeIn 0.8s ease-out',
  'fade-in-up': 'fadeInUp 0.8s ease-out',
  'fade-in-down': 'fadeInDown 0.8s ease-out',
  'slide-in-left': 'slideInLeft 0.8s ease-out',
  'slide-in-right': 'slideInRight 0.8s ease-out',
  'scale-in': 'scaleIn 0.8s ease-out',
  'scale-in-large': 'scaleInLarge 0.9s ease-out',
}
```

**Usage in Components:**

```tsx
// Before (Framer Motion)
<motion.div
  initial={{ opacity: 0, y: 30 }}
  whileInView={{ opacity: 1, y: 0 }}
  transition={{ duration: 0.8 }}
>
  {content}
</motion.div>

// After (Tailwind CSS)
<div className="animate-fade-in-up">
  {content}
</div>
```

**Benefits:**

- Bundle reduction: ~400KB (no framer-motion)
- Better performance (GPU-accelerated CSS)
- Same visual fidelity
- Simpler code (no JavaScript overhead)
- Works without JavaScript (progressive enhancement)

**Performance:**

- CSS animations run on GPU (smooth 60fps)
- No JavaScript execution time (TBT reduction)
- Smaller bundle (faster download)

## Data Fetching

### Server-Side Beach Data

**File:** `lib/data/landing-page.ts`

Optimized data fetching with caching for featured beaches:

```typescript
/**
 * Fetches featured beaches with optimized queries
 */
export async function fetchFeaturedBeaches(): Promise<EnrichedBeach[]> {
  // Step 1: Fetch beach photos (one per beach)
  const photosMap = await fetchBeachPhotosMap();

  // Step 2: Fetch beaches with photos
  const enrichedWithPhotos = await fetchBeachesWithPhotos(photosMap);

  // Step 3: Apply priority sorting
  applyPrioritySorting(enrichedWithPhotos);

  // Step 4: Fill remaining slots
  const needed = FEATURED_BEACHES_LIMIT - enrichedWithPhotos.length;
  const enrichedWithoutPhotos = await fetchBeachesWithoutPhotos(
    needed,
    Array.from(photosMap.keys())
  );

  return [...enrichedWithPhotos, ...enrichedWithoutPhotos];
}

/**
 * Cached version with Next.js unstable_cache
 */
export const fetchFeaturedBeachesCached = unstable_cache(
  async () => fetchFeaturedBeaches(),
  ["landing-page-featured-beaches"],
  {
    revalidate: 3600, // Cache for 1 hour
    tags: ["beaches", "featured"],
  }
);
```

**Optimization Strategy:**

1. **Selective Field Queries**

   ```typescript
   .select('id, name, city, state, slug')  // No SELECT *
   ```

2. **Database Indexes**

   - Uses `idx_beaches_public` for `is_private = false` filter
   - Fast photo lookups via `beach_id` index

3. **Next.js Cache**

   - Revalidate every 1 hour
   - Tagged for targeted invalidation
   - Shared across all requests

4. **Parallel Photo Fetching**
   - Photos fetched separately
   - Mapped to beaches for O(1) lookups
   - Avoids N+1 query problem

**Performance Characteristics:**

- Query time: <100ms total (3 queries)
  - Photos: ~30-50ms
  - Beaches with photos: ~20-30ms
  - Beaches without photos: ~20-30ms
- Cached response: ~1ms
- No client-side waterfall

**Cache Invalidation:**

```typescript
import { revalidateTag } from "next/cache";

// Invalidate beach data
revalidateTag("beaches");
revalidateTag("featured");
```

## Resource Loading Strategy

### Conditional Analytics Loading

**File:** `components/analytics/analytics-loader.tsx`

Analytics scripts only loaded on authenticated routes:

```typescript
"use client";

export function AnalyticsLoader() {
  const pathname = usePathname();
  const [shouldLoad, setShouldLoad] = useState(false);

  useEffect(() => {
    // Don't load analytics on landing page
    if (pathname !== "/") {
      setShouldLoad(true);
    }
  }, [pathname]);

  if (!shouldLoad) return null;

  return (
    <>
      {/* Google Analytics */}
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`} />
      {/* Ahrefs Analytics */}
      <Script src="https://analytics.ahrefs.com/analytics.js" />
    </>
  );
}
```

**Impact:**

- Landing page: 0 analytics scripts
- Bundle reduction: ~100KB
- Authenticated routes: Full analytics loaded
- Better privacy (no tracking for visitors)

### Route-Specific Resource Hints

Resource hints optimized per route instead of globally:

**Root Layout (`app/layout.tsx`):**

```tsx
<head>
  {/* Only fonts for landing page */}
  <link rel="preconnect" href="https://fonts.googleapis.com" />
</head>
```

**Map Route (`app/map/layout.tsx`):**

```tsx
<head>
  <link rel="preconnect" href="https://api.mapbox.com" />
  <link rel="dns-prefetch" href="https://api.mapbox.com" />
</head>
```

**Benefits:**

- Landing page: Only font preconnects
- Frees 3-5 browser connection slots
- Map loads faster when needed
- No wasted connections

## Performance Characteristics

### Bundle Size Breakdown

| Component            | Size      | Loading Strategy   |
| -------------------- | --------- | ------------------ |
| Server shell         | 0KB       | SSR (instant)      |
| Navbar (client)      | ~20KB     | Initial load       |
| Hero placeholder     | ~2KB      | Initial load       |
| **Initial Total**    | **~22KB** | **Instant**        |
| Full search (lazy)   | ~300KB    | On demand          |
| Activities/Forecast  | ~50KB     | Progressive        |
| Analytics (deferred) | ~100KB    | Authenticated only |

### Loading Timeline

```
0ms:     HTML request sent
200ms:   Server-rendered HTML received
400ms:   Critical CSS loaded, LCP image starts
1200ms:  LCP image painted ✓ (LCP metric)
1500ms:  Progressive JS hydration begins
2000ms:  Interactive (placeholder search) ✓ (TTI metric)
2500ms:  Full search loaded (idle callback)
```

**Critical Metrics:**

- **First Contentful Paint (FCP):** ~400ms
- **Largest Contentful Paint (LCP):** ~1200ms (target: <2500ms ✓)
- **Time to Interactive (TTI):** ~2000ms (target: <3500ms ✓)
- **Total Blocking Time (TBT):** ~80ms (target: <200ms ✓)
- **Cumulative Layout Shift (CLS):** <0.1 (target: <0.1 ✓)

## Migration Guide

### Converting to Server Components

**Step 1: Remove "use client" where possible**

```typescript
// Before (client-rendered)
"use client";
export default function Section() {
  return <div>Static content</div>;
}

// After (server-rendered)
export default function Section() {
  return <div>Static content</div>;
}
```

**Step 2: Move data fetching to server**

```typescript
// Before (client-side)
"use client"
export default function Section() {
  const { data } = useDataFetcher(fetchBeaches)
  return <div>{data.map(...)}</div>
}

// After (server-side)
export default async function Section() {
  const beaches = await fetchBeaches()
  return <div>{beaches.map(...)}</div>
}
```

**Step 3: Use Suspense for async data**

```typescript
// Parent component
<Suspense fallback={<Skeleton />}>
  <DataComponent />
</Suspense>;

// Child component (server)
export default async function DataComponent() {
  const data = await fetchData();
  return <div>{data}</div>;
}
```

### Replacing Framer Motion

**Step 1: Identify animation intent**

```typescript
// Before
<motion.div
  initial={{ opacity: 0, y: 30 }}
  whileInView={{ opacity: 1, y: 0 }}
  transition={{ duration: 0.8 }}
>
```

**Step 2: Use equivalent Tailwind animation**

```typescript
// After
<div className="animate-fade-in-up">
```

**Step 3: For scroll-based effects, prefer CSS-first patterns**

- Use Tailwind `animate-*` utilities where possible
- Respect `prefers-reduced-motion`
- Use Suspense fallbacks for async content (skeletons)

**Animation Mapping:**

| Framer Motion                           | Tailwind CSS             |
| --------------------------------------- | ------------------------ |
| `initial={{ opacity: 0 }}`              | `animate-fade-in`        |
| `initial={{ opacity: 0, y: 30 }}`       | `animate-fade-in-up`     |

### Implementing Lazy Loading

**Step 1: Identify heavy components**

```bash
# Analyze bundle
npx @next/bundle-analyzer
```

**Step 2: Create lazy wrapper**

```typescript
// components/my-heavy-component-lazy.tsx
"use client";

import { lazy, Suspense } from "react";

const HeavyComponent = lazy(() => import("./heavy-component"));

export function MyComponentLazy(props) {
  return (
    <Suspense fallback={<Placeholder />}>
      <HeavyComponent {...props} />
    </Suspense>
  );
}
```

**Step 3: Use lazy wrapper in parent**

```typescript
import { MyComponentLazy } from "./my-heavy-component-lazy";

export default function Parent() {
  return <MyComponentLazy />;
}
```

## Best Practices

### 1. Optimize First Paint

**Priority:**

1. Server-render critical content (above fold)
2. Inline critical CSS
3. Defer non-critical JavaScript
4. Use fast skeletons for loading states

**Example:**

```tsx
// Critical content (server-rendered)
<HeroSection />

// Async sections: use Suspense fallback (no layout shift)
<Suspense fallback={<Skeleton />}>
  <ActivitiesSection />
</Suspense>
```

### 2. Progressive Enhancement

**Principle:** Start with working HTML/CSS, add JavaScript for enhancement

**Example:**

```tsx
// Works without JavaScript (server-rendered)
<nav>
  <a href="/explore">Explore</a>
  <a href="/forecast">Forecast</a>
</nav>

// Enhanced with JavaScript (client component)
<Navbar />
```

### 3. Bundle Management

**Strategies:**

- Lazy load heavy components (>50KB)
- Use CSS instead of JS animations
- Code-split by route
- Tree-shake unused dependencies

**Example:**

```typescript
// Heavy dependency (lazy load)
const MapComponent = lazy(() => import("@/components/map"));

// Light dependency (inline)
import { Button } from "@/components/ui/button";
```

### 4. Resource Prioritization

**Rules:**

- Preconnect only to essential origins
- Use route-specific resource hints
- Defer analytics and tracking scripts
- Optimize fonts with font-display: swap

**Example:**

```tsx
// Root layout (fonts only)
<link rel="preconnect" href="https://fonts.googleapis.com" />

// Map route (map APIs)
<link rel="preconnect" href="https://api.mapbox.com" />
```

## Testing

### E2E Tests

Tests verify the new architecture (`e2e/landing-page.spec.ts`):

```typescript
test("server renders content without JavaScript", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });

  // Content visible immediately (server-rendered)
  await expect(
    page.getByRole("heading", { name: /find your next wave/i })
  ).toBeVisible();
});

test("search lazy loads on focus", async ({ page }) => {
  await page.goto("/");

  // Placeholder visible
  const input = page.getByPlaceholder(/search by beach/i);
  await expect(input).toBeVisible();

  // Focus triggers lazy load
  await input.focus();

  // Full search component loads
  await expect(page.getByRole("combobox")).toBeVisible();
});
```

### Performance Tests

```bash
# Run Lighthouse
npx lighthouse https://yoursite.com --view

# Check bundle size
npx @next/bundle-analyzer
```

**Target Metrics:**

- LCP < 2.5s ✓
- FID < 100ms ✓
- CLS < 0.1 ✓
- TTI < 3.5s ✓
- TBT < 200ms ✓

## Maintenance

### Adding New Sections

**Checklist:**

1. Create as server component (default)
2. Use `"use client"` only if needed (hooks, events)
3. Add `Suspense` boundary for async data
4. Use CSS animations (not framer-motion)

**Example:**

```tsx
// New server-rendered section
export default function NewSection() {
  return (
    <section className="py-20">
      <h2 className="animate-fade-in-up">Title</h2>
      <p>Static content</p>
    </section>
  );
}

// Use in layout
<Suspense fallback={<Skeleton />}>
  <NewSection />
</Suspense>;
```

### Updating Featured Beaches

Data is cached for 1 hour. To invalidate:

```typescript
import { revalidateTag } from "next/cache";

// In API route or server action
export async function updateBeaches() {
  // Update database
  // ...

  // Invalidate cache
  revalidateTag("beaches");
  revalidateTag("featured");
}
```

### Performance Monitoring

**Metrics to Track:**

- LCP < 2.5s
- FID < 100ms
- CLS < 0.1
- TTI < 3.5s
- TBT < 200ms

**Tools:**

- Vercel Analytics (real user metrics)
- Lighthouse CI (automated checks)
- WebPageTest (detailed analysis)
- Chrome DevTools (profiling)

**Dashboard:**

```bash
# View analytics
vercel analytics

# Run Lighthouse CI
npx -y @lhci/cli@0.15.1 autorun
```

## Related Documentation

- `components/seo/ARCHITECTURE.md` - SEO schema and meta tags
- `docs/ARCHITECTURE.md` - Overall system architecture
- `docs/PERFORMANCE_OPTIMIZATION.md` - Performance optimization guide
- `e2e/ARCHITECTURE.md` - E2E testing patterns
- `lib/constants/features.ts` - Content configuration

## Comparison: Before vs After

### Architecture Changes

| Aspect         | Before (v1.0)                | After (v2.0)                     |
| -------------- | ---------------------------- | -------------------------------- |
| Rendering      | Client-only (`"use client"`) | Server-first with client islands |
| Entry Point    | `app/client-app.tsx`         | `app/page.tsx` (server)          |
| Auth Check     | Client-side (3-5s delay)     | Server-side (instant)            |
| Data Fetching  | Client-side waterfall        | Server-side cached               |
| Animations     | Framer Motion (~400KB)       | CSS animations (0KB)             |
| Search         | Upfront load (~300KB)        | Lazy loaded on demand            |
| Analytics      | Always loaded (~100KB)       | Conditional (auth only)          |
| Resource Hints | Global (all routes)          | Route-specific                   |

### Performance Improvements

| Metric     | Before  | After  | Improvement    |
| ---------- | ------- | ------ | -------------- |
| LCP        | 8.8s    | ~2.0s  | -6.8s (77%)    |
| TBT        | 1.13s   | ~80ms  | -1,050ms (93%) |
| Bundle     | ~1.09MB | ~690KB | -400KB (37%)   |
| TTI        | ~5s     | ~2s    | -3s (60%)      |
| Lighthouse | ~60     | >90    | +30 points     |

## Future Enhancements

1. **Streaming SSR**

   - Use React Server Components streaming
   - Progressive hydration for faster TTI
   - Prioritize above-fold content

2. **Edge Rendering**

   - Deploy to Vercel Edge Network
   - Reduce TTFB for global users
   - Cache at edge locations

3. **Image Optimization**

   - WebP/AVIF formats
   - Responsive images
   - Lazy loading with blur-up

4. **Prefetching**

   - Prefetch critical routes on hover
   - Predictive prefetching based on user behavior
   - Resource hints for likely next pages

5. **Service Worker**

   - Cache static assets
   - Offline support
   - Background sync

6. **Critical CSS Extraction**
   - Inline critical CSS
   - Defer non-critical CSS
   - Reduce render-blocking resources

---

## Recent Updates (December 2025)

### AllTrails-Style Design Patterns

The landing page was redesigned with AllTrails-inspired visual patterns:

**Color Palette:**

- Background: `#F3EEE6` (warm neutral), `#d7e1ea` (cool blue-grey)
- Text: `text-dark-grey` for headers, `text-gray-600` for body
- Accent: `bg-ocean-blue` for CTAs and icons

**Typography:**

- Editorial headlines: `font-heading font-bold` with `tracking-tight`
- Body text: `font-sans` with `leading-relaxed`
- Reduced font weights for lighter feel

**Component Patterns:**

- Rounded panels: `rounded-3xl` with subtle `shadow-sm`
- Decorative gradients: Neutral charcoal overlays (`from-black/60 via-black/20`)
- Circular photo chips for activity navigation

### ForecastSection Interactive Switcher

**File:** `components/landing-page/forecast-section.tsx`

Interactive feature switcher showcasing three core app features with smooth transitions:

**Architecture:**

- **State Management**: React `useState` for active feature tracking (`forecast | journal | intel`)
- **Media**: Three App Store screenshot PNGs in `public/images/app-screenshots/`
  - `verdict.png` - Your Surf Call (verdict/hero)
  - `session.png` - Session Journal (Log Session form)
  - `forecast.png` - Local Intel (hourly forecast)
- **Configuration**: `FEATURES` array with feature metadata (labels, copy, CTAs, components)

**Layout:**

- 3-column grid on desktop: `[180px_auto_1fr]` (rail, phone mock, copy)
- Responsive mobile: horizontal segmented control above centered phone mock
- Phone mock device frame with Dynamic Island, bezel effects, and home indicator

**Interactions:**

1. **Rail Navigation (Desktop)**:
   - Clickable feature tabs with active state (bold, thicker underline)
   - Up/down arrow buttons for cycling through features (wrap-around)
   - Visual feedback on hover and active states

2. **Segmented Control (Mobile)**:
   - Horizontal pill buttons with active state (filled bg-ocean-blue)
   - Touch-friendly sizing and spacing

3. **Keyboard Navigation**:
   - ARIA tablist pattern with roving tabindex
   - ArrowUp/Down or ArrowLeft/Right to navigate
   - Home/End keys jump to first/last feature
   - Enter/Space to activate focused tab
   - Full keyboard accessibility with focus indicators

4. **Content Switching**:
   - Clicking tab/arrow updates activeFeatureId state
   - Phone mock animates with framer-motion crossfade
   - Right-side copy (headline, body, CTA) animates in sync
   - CTA link and label update dynamically per feature

**Animation:**

- framer-motion `AnimatePresence` with mode="wait"
- Crossfade transition: 250ms easeInOut
- Initial: `opacity: 0, y: 10`
- Animate: `opacity: 1, y: 0`
- Exit: `opacity: 0, y: -10`
- Applied to both phone mock and copy sections

**Accessibility:**

- `role="tablist"` on rail container with `aria-label="Feature switcher"`
- `role="tab"` on each feature button
- `aria-selected="true"` on active tab
- `aria-controls="phone-mock-panel"` links tabs to content
- `role="tabpanel"` on phone mock container
- `aria-label` on arrow buttons ("Previous feature", "Next feature")
- Focus-visible ring states for keyboard users

**Performance:**

- framer-motion bundle: ~40KB gzipped (reintroduced for this feature)
- Phone mocks are lightweight code-based components (no images)
- Smooth GPU-accelerated transitions
- No layout shift during transitions (fixed aspect ratio container)

**Testing:**

- E2E coverage in `e2e/guest-landing-forecast-section.spec.ts`
- Tests for clicking tabs, arrow navigation, keyboard nav
- Responsive behavior validation (mobile vs desktop)
- ARIA attribute verification
- Content switching validation (phone mock, copy, CTA)

**Framer Motion Justification:**

While the landing page removed framer-motion for performance (bundle reduction), it was reintroduced specifically for the forecast section feature switcher. The ~40KB trade-off is justified by:
- Superior crossfade transitions vs CSS alone
- Built-in `prefers-reduced-motion` support
- GPU-accelerated animations
- Better developer experience for complex animation choreography
- High-visibility interactive section benefits from polished UX

---

\*\*Last Updated:\*\* February 2026
**Maintainer:** Engineering Team
**Next Review:** February 2026
