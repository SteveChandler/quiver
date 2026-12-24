import withPWA from "@ducanh2912/next-pwa";
import { withSentryConfig } from "@sentry/nextjs";
import { validateEnvironment } from "./config/environment-validation.mjs";
import { apiCacheHeaderRules } from "./config/api-cache-header-rules.mjs";
import { withoutPerRenderTraceMeta } from "./config/per-render-trace-meta.mjs";

validateEnvironment();

// Extract Supabase project ID from URL for image patterns
const getSupabaseHostname = () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (supabaseUrl) {
    try {
      const url = new URL(supabaseUrl);
      return url.hostname;
    } catch (error) {
      console.warn("Invalid NEXT_PUBLIC_SUPABASE_URL:", error);
    }
  }
  return null;
};

const supabaseHostname = getSupabaseHostname();

// Determine if we're in production mode for PWA and caching purposes.
// On Vercel, NODE_ENV is always "production" for both preview and production deployments,
// so we use VERCEL_ENV to distinguish between them.
const isProd =
  process.env.VERCEL_ENV === "production" ||
  (process.env.NODE_ENV === "production" && !process.env.VERCEL_ENV);

/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  // Native dev clients load /embed/map from http://127.0.0.1:<port>; Next 16 blocks
  // dev resources for origins it does not recognize, leaving the WebView on "Loading map".
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // Expose VERCEL_ENV to client-side code for PWA/preview detection
  env: {
    NEXT_PUBLIC_VERCEL_ENV: process.env.VERCEL_ENV,
    // Lets browser errors carry the same Sentry release as server errors
    NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: process.env.VERCEL_GIT_COMMIT_SHA,
  },

  // Required to support PostHog trailing slash API requests
  skipTrailingSlashRedirect: true,

  // Enable compression for better performance
  compress: true,

  // Empty turbopack config silences the Next.js 16 "webpack config without
  // turbopack config" error when @ducanh2912/next-pwa is wrapping nextConfig
  // but `withSentryConfig` is gated off (Preview deploys). Sentry's wrapper
  // injects its own turbopack config in Production, so this is only
  // load-bearing when the Sentry gate is closed.
  turbopack: {},

  // External packages for server components (moved from experimental)
  serverExternalPackages: ["@supabase/supabase-js", "geo-tz", "firebase-admin", "h5wasm"],

  // @vercel/og only uses sharp when it is installed and otherwise renders with
  // resvg. With geo-tz already traced, sharp's libvips pushed this function past
  // Vercel's 250 MB limit after Next 16.3.3 / sharp 0.35.4 (deploy Error).
  outputFileTracingExcludes: {
    "/api/og/surf-call": ["node_modules/sharp/**", "node_modules/@img/**"],
  },
  // The session share card reads its fonts, wordmark and checked break photos from disk, so it
  // never depends on which host (or which build) serves public/. The route keeps a fixed folder in
  // each read path; this list keeps the files in the bundle if the build stops finding those reads.
  outputFileTracingIncludes: {
    "/api/og/session": [
      "./public/fonts/SpaceGrotesk/*.ttf",
      "./public/fonts/DMSans/*.ttf",
      "./public/fonts/SpaceMono/*.ttf",
      "./public/images/share-cards/*",
    ],
  },

  // Power pack optimizations
  poweredByHeader: false, // Remove X-Powered-By header
  reactStrictMode: true, // Better development experience

  async headers() {
    return [
      // Beach detail pages render per request, which Next marks private/no-store
      // for browsers. Vercel's CDN honors its own targeted header instead, so each
      // document response is shared for at most 15 minutes: no stale serving past
      // that bound. RSC and prefetch requests vary by router state and stay
      // uncached. Values mirror lib/seo/beach-detail-cdn-cache.ts; the state list
      // mirrors getValidStateSlugs(). Major-event holds purge the held pages' tags.
      ...[
        {
          source:
            "/:state(ca|de|fl|ga|hi|ma|md|me|nc|nh|nj|ny|or|pr|ri|sc|tx|va|wa)/:city/:beachSlug",
          tag: "beach-detail/:state/:city/:beachSlug",
        },
        {
          source: "/mexico/:region/:city/:beachSlug",
          tag: "beach-detail/mexico/:region/:city/:beachSlug",
        },
        {
          // The Spanish version shares the English page's tag, so a hold purge drops both.
          source: "/es/mexico/:region/:city/:beachSlug",
          tag: "beach-detail/mexico/:region/:city/:beachSlug",
        },
      ].map(({ source, tag }) => ({
        source,
        missing: [
          { type: "header", key: "rsc" },
          { type: "header", key: "next-router-prefetch" },
        ],
        headers: [
          { key: "Vercel-CDN-Cache-Control", value: "public, max-age=900" },
          // Params interpolate, so each page is tagged with its own path and a
          // purge drops that beach only.
          { key: "Vercel-Cache-Tag", value: tag },
        ],
      })),
      {
        source: "/(.*)",
        headers: [
          {
            key: "Permissions-Policy",
            value: "geolocation=(self)",
          },
          // Performance headers
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          // Security headers that don't impact performance
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
        ],
      },
      // Next.js owns immutable caching for build assets under /_next/static.
      // Custom headers there trigger a Next 16 build warning and can interfere
      // with development cache invalidation.
      // The surf game (public/surf-game): hashed bundles are immutable, sprite atlases a day
      {
        source: "/surf-game/assets/(.*)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/surf-game/sprites/(.*)",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=3600" }],
      },
      // Cache optimization for images
      {
        source: "/images/(.*)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=3600",
          },
          {
            key: "Vary",
            value: "Accept, Accept-Encoding",
          },
        ],
      },
      // API route caching — default blanket.
      //
      // `private` (not `public`) because many /api/* routes return per-user
      // data (follow status, likedByMe enrichment, friends feed, etc.).
      // Shared caches (CDN, corporate proxy) MUST NOT store these responses
      // or they leak user A's state to user B. Browsers / NSURLCache can
      // still cache within session.
      //
      // Precedence: on Vercel a Cache-Control the handler sets WINS over this
      // rule (measured Nov 12 2026 on dev and www); the rule only fills
      // responses that set none. Self-hosted Next 16 does the opposite. Error
      // responses must not be kept: every GET export goes through
      // `withErrorNoStore` (lib/middleware/api-wrappers/error-cache-wrapper.ts),
      // which marks status >= 400 no-store, and app/api/[...unknown] does the
      // same for unknown paths.
      //
      // Routes that are intentionally public and benefit from shared caches
      // (OG images, forecasts) should set `Cache-Control: public, ...`
      // explicitly — but be aware that header precedence is a Next.js-
      // version-dependent behavior, so prefer moving truly-cacheable routes
      // to a more specific source pattern here if you need CDN caching.
      // Experiment assignment and eligibility responses vary by authenticated
      // user. The ordered rules put their no-store header after the blanket
      // API rule, matching Next's final-matching-header behavior.
      ...apiCacheHeaderRules,
      ...["/api/offers/:path*", "/api/email/:path*", "/api/cron/swell-watch-evaluate", "/api/geo/region"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "private, no-store, no-cache, must-revalidate" }],
      })),
      {
        source: "/api/forecasts/update-enhanced",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/install-attribution/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/android-tester-roster/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/admin/android-tester-roster/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/community-photos/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/admin/community-photos/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/admin/community-photo-contributors/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/cron/community-photo-retention",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/surf/discover",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/surf/call",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/surf/week-scout",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        // The exact rule above is kept for __tests__/app/api/major-event-hold-routes.test.ts;
        // this one covers snapshots/[id].
        source: "/api/surf/week-scout/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/forecasts/bulk",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/forecasts/scored/:beachId",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/beach-daily-intel",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/og/surf-call",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/og/weekend-wave-check",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/og/forecast-window",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/og/water-quality",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
          },
        ],
      },
      {
        source: "/api/forecasts/current",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/api/sessions/public",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
    ];
  },

  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://us-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/array/:path*",
        destination: "https://us-assets.i.posthog.com/array/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://us.i.posthog.com/:path*",
      },
    ];
  },

  async redirects() {
    return [
      { source: "/auth", destination: "/auth/sign-in", permanent: false },
      {
        source: "/tiktok",
        destination: "/pbsc?utm_source=tiktok&utm_medium=bio",
        permanent: false,
      },
      {
        source: "/settings",
        destination: "/profile?openSettings=true",
        permanent: false, // 302 for flexibility
      },
      {
        source: "/embed-for-surf-schools",
        destination: "/for-surf-schools",
        permanent: true,
      },
      {
        source: "/embed-for-surf-schools&source=:source",
        destination: "/for-surf-schools?source=:source",
        permanent: true,
      },
      {
        source: "/embed-for-businesses",
        destination: "/for-businesses",
        permanent: true,
      },
      {
        source: "/embed-for-businesses&source=:source",
        destination: "/for-businesses?source=:source",
        permanent: true,
      },
      {
        source: "/water-temp",
        destination: "/beaches/usa",
        permanent: true,
      },
      {
        source: "/surf-cams",
        destination: "/cams",
        permanent: true,
      },
      // Consolidated 2026-09-09: regional cam pages have one canonical family.
      {
        source: "/cams/:region",
        destination: "/surf-cams/:region",
        permanent: true,
      },
      {
        // Consolidated 2026-08-19: near-duplicate of /learn/best-time-of-day-to-surf
        // (same thermal-wind topic, same section structure). The surviving page was
        // the indexed one; this page's unique material was merged into it.
        source: "/learn/why-waves-better-in-morning",
        destination: "/learn/best-time-of-day-to-surf",
        permanent: true,
      },
      {
        // Consolidated 2026-08-19: this page and /best-surf-forecast-app were
        // cannibalizing each other in search. /best-surf-forecast-app already
        // outranked this page for its own target query, so it survives and
        // absorbed the free-tier content.
        source: "/best-free-surf-forecast-app",
        destination: "/best-surf-forecast-app",
        permanent: true,
      },
      {
        source: "/surfline-alternative",
        destination: "/vs/surfline",
        permanent: true,
      },
      {
        source: "/free-surfline-alternative",
        destination: "/vs/surfline/free",
        permanent: true,
      },
      {
        source: "/seo-pages/vs-surfline-free",
        destination: "/vs/surfline/free",
        permanent: true,
      },
      {
        source: "/magicseaweed-alternative",
        destination: "/vs/surfline/free",
        permanent: true,
      },
      {
        source: "/free-surf-forecast",
        destination: "/free-surf-reports",
        permanent: true,
      },
      {
        source: "/learn/ml-surf-forecast",
        destination: "/learn/how-quiver-calibrates-your-beach",
        permanent: true,
      },
      {
        source: "/fl/cocoa-beach/cocoa-beach-pier",
        destination: "/fl/cocoa-beach/cocoa-beach-pier-cocoa-beach-fl",
        permanent: true,
      },
      {
        source: "/fl/cocoa-beach/cocoa-beach-pier/tides",
        destination: "/fl/cocoa-beach/cocoa-beach-pier-cocoa-beach-fl/tides",
        permanent: true,
      },
      {
        source: "/fl/cocoa-beach/cocoa-beach-pier/water-temp",
        destination: "/fl/cocoa-beach/cocoa-beach-pier-cocoa-beach-fl/water-temp",
        permanent: true,
      },
      {
        source: "/mexico/baja-california/rosarito/el-morro",
        destination: "/mexico/baja-california/rosarito/el-morro-point-k375",
        permanent: true,
      },
    ];
  },

  images: {
    maximumRedirects: 0,
    // CRITICAL FIX: Enable image optimization in production
    unoptimized: false,

    // Crawlers fetch every srcset candidate, and each width is a separate paid
    // transformation. Most sources are Openverse thumbs (600px) and cam stills
    // (<=640px), and next/image never upscales, so every rung above the source
    // width returns identical bytes. These are a subset of the default ladder:
    // a slot rounds up to the next kept width, never down.
    deviceSizes: [640, 828, 1200, 1920],

    // One output format per image: AVIF-capable browsers shared no cache entries
    // with WebP ones, so the same photo paid for both. Clients that send no
    // Accept header (crawlers) still get the source format.
    formats: ["image/webp"],
    // Not raised: this is a floor, and cam stills (img.youtube.com mqdefault,
    // camstills.cdn-surfline.com latest_small) keep one URL while the
    // frame changes. Long-lived sources set their own TTL (/api/image-proxy).
    minimumCacheTTL: 86400, // 24 hours

    // Allow image proxy with query strings (Next.js 16+ requirement)
    localPatterns: [
      {
        pathname: "/api/image-proxy",
      },
      {
        pathname: "/**", // Allow all static images from /public
      },
    ],

    remotePatterns: [
      {
        protocol: "https",
        hostname: "staticmap.openstreetmap.de",
        pathname: "/staticmap.php",
      },
      {
        protocol: "https",
        hostname: "api.mapbox.com",
      },
      {
        protocol: "https",
        hostname: "maps.googleapis.com",
      },
      {
        protocol: "https",
        hostname: "maps.geoapify.com",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "live.staticflickr.com",
        pathname: "/**",
      },
      // api.openverse.org is deliberately absent. Every curated row renders its
      // original via pickPhotoThumbUrl, and crawlers replaying old indexed
      // /_next/image?url=…openverse…/thumb/ URLs made the optimizer fail over to
      // the Node launcher (MODULE_NOT_FOUND _next/image.js) whenever Openverse
      // was slow. Unlisted hosts get a clean 400 instead.
      {
        protocol: "https",
        hostname: "upload.wikimedia.org",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "*.files.wordpress.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "i0.wp.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "i1.wp.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "i2.wp.com",
        pathname: "/**",
      },
      // Camera thumbnails
      {
        protocol: "https",
        hostname: "g1.ipcamlive.com",
        pathname: "/player/snapshot.php",
      },
      {
        protocol: "https",
        hostname: "img.youtube.com",
        pathname: "/vi/**",
      },
      {
        protocol: "https",
        hostname: "camstills.cdn-surfline.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "ccn-media.coastalcameranetwork.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "cdn.target-video.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "splash.thesurfersview.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "thesurfersview.com",
        pathname: "/wp-content/uploads/**",
      },
      {
        protocol: "https",
        hostname: "www.earthcam.com",
        pathname: "/cams/includes/image.php",
      },
      {
        protocol: "https",
        hostname: "images.squarespace-cdn.com",
        pathname: "/content/v1/5ca78ffcd745624ff5378568/**",
      },
      {
        protocol: "https",
        hostname: "static-1.redstone.net",
        pathname: "/images/cameras/**",
      },
      {
        protocol: "https",
        hostname: "auth.quiversurf.app",
        pathname: "/storage/v1/object/**",
      },
      // Add specific Supabase hostname if available
      ...(supabaseHostname
        ? [
            {
              protocol: "https",
              hostname: supabaseHostname,
              pathname: "/storage/v1/object/**",
            },
          ]
        : []),
      // Fallback patterns for Supabase storage
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/**",
      },
    ],
    // Security for SVGs
    dangerouslyAllowSVG: true,
    contentDispositionType: "attachment",
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
  experimental: {
    // Enable performance optimizations (removed optimizeCss due to critters dependency)
    optimizePackageImports: [
      "@radix-ui/react-icons",
      "lucide-react",
      "recharts",
      "zod",
      "react-hook-form",
    ],

    // Enable external directory support
    externalDir: true,

    // Server Actions configuration for file uploads
    // Supports 5 photos × 10MB (pre-compression) + FormData overhead
    serverActions: {
      bodySizeLimit: '60mb',
      // Next compares the Origin header to x-forwarded-host and rejects a
      // mismatch ("Invalid Server Actions request"). Behind Vercel's apex ->
      // www redirect and proxies, www.quiversurf.app requests arrive with an
      // origin on the other host, so both are allowed.
      allowedOrigins: ['quiversurf.app', 'www.quiversurf.app'],
    },
  },

  // Reduce bundle size by rewriting common libs to per-module imports
  modularizeImports: {
    "date-fns": {
      transform: "date-fns/{{member}}",
    },
  },

  // Dev server page caching — keep more pages in memory to reduce recompilation
  onDemandEntries: {
    maxInactiveAge: 120 * 1000,
    pagesBufferLength: 10,
  },
};

// Configure PWA with Workbox
const pwaConfig = withPWA({
  dest: "public",
  disable: !isProd,
  // IMPORTANT:
  // Disable next-pwa's auto-registration so runtime code can decide whether
  // to register/unregister based on hostname (e.g. never register on localhost).
  register: false,

  // Exclude files that don't exist or shouldn't be precached
  workboxOptions: {
    importScripts: ["/camera-cache-policy.js"],
    skipWaiting: true,
    exclude: [
      /app-build-manifest\.json$/,
      /middleware-manifest\.json$/,
      /build-manifest\.json$/,
      /react-loadable-manifest\.json$/,
      /server\/middleware-manifest\.json$/,
    ],
    cleanupOutdatedCaches: true,
    runtimeCaching: [
      // Forecast API - NetworkFirst with 3s timeout (fresh data priority, short cache for offline).
      // Source-backed current conditions can trigger refreshes and must never be cached.
      {
        urlPattern: ({ url }) => /^\/api\/forecasts(?!\/(?:current|bulk|update-enhanced)$|\/scored\/)/.test(url.pathname),
        handler: "NetworkFirst",
        options: {
          cacheName: "forecast-api",
          networkTimeoutSeconds: 3,
          expiration: {
            maxEntries: 60,
            maxAgeSeconds: 60 * 30, // 30 minutes - respects anti-stale-data policy
          },
        },
      },
      // Beach API (PUBLIC ONLY) - StaleWhileRevalidate for fast back/forward
      {
        urlPattern: ({ url }) => /^\/api\/beaches(?:\/(?!favorites$)[^/]+)?$/.test(url.pathname),
        handler: "StaleWhileRevalidate",
        options: {
          cacheName: "beaches-api",
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 60 * 60, // 1 hour
          },
        },
      },
      // Buoy API - NetworkFirst with short cache
      {
        urlPattern: ({ url }) => url.pathname.startsWith("/api/buoys"),
        handler: "NetworkFirst",
        options: {
          cacheName: "buoy-api",
          networkTimeoutSeconds: 3,
          expiration: {
            maxEntries: 50,
            maxAgeSeconds: 60 * 15, // 15 minutes (real-time data)
          },
        },
      },
      // Images - StaleWhileRevalidate (serve fast, update in background)
      {
        urlPattern: ({ request, url }) =>
          request.destination === "image" && !url.pathname.startsWith("/api/"),
        handler: "StaleWhileRevalidate",
        options: {
          cacheName: "images",
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 60 * 60 * 24 * 7, // 7 days
          },
        },
      },
      // Static assets - CacheFirst (immutable assets)
      {
        urlPattern: ({ url }) => url.pathname.startsWith("/_next/static"),
        handler: "CacheFirst",
        options: {
          cacheName: "next-static",
          expiration: {
            maxEntries: 200,
            maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
          },
        },
      },
    ],
  },
});

// Sentry options — only applied to Production builds.
// Skipping the entire wrap on Preview deployments removes ~19–20s of
// post-compile sourcemap bundling that runs even when dryRun is true.
// See `turbopack: {}` above — required to silence the Next.js 16 webpack
// config warning when this gate is closed.
const sentryOptions = {
  org: "quiver-z4",

  project: "javascript-nextjs",

  // Local builds/dev often don't have SENTRY_AUTH_TOKEN; avoid noisy warnings + uploads.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  dryRun: !process.env.SENTRY_AUTH_TOKEN || process.env.VERCEL_ENV !== "production",

  // Suppress verbose source map listing in build logs (saves ~220 log events on Vercel)
  silent: true,

  // Reduced source map upload for faster builds (set to true for prettier stack traces)
  widenClientFileUpload: false,

  // Route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  tunnelRoute: "/monitoring",

  // Automatically tree-shake Sentry logger statements to reduce bundle size
  disableLogger: true,

  // Disable automatic middleware instrumentation to reduce bundle size
  autoInstrumentMiddleware: false,

  // Exclude heavy Replay artifacts from the initial bundle
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
    excludeReplayWorker: true,
  },

  // Enables automatic instrumentation of Vercel Cron Monitors.
  automaticVercelMonitors: false,
};

export default isProd
  ? withoutPerRenderTraceMeta(withSentryConfig(pwaConfig(nextConfig), sentryOptions))
  : pwaConfig(nextConfig);
