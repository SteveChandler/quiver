# API Directory Architecture

## Overview

The `/app/api` directory implements a comprehensive REST API layer using Next.js 16 App Router conventions. This API serves as the backend for the Quiver surf community platform, providing data access, authentication, real-time integrations, and automated services across multiple domains.

## Android Install Attribution

- `POST /api/install-attribution/issue` creates a 30-day Google Play referrer token for the public Google Play handoff page (`app/app/android-play-handoff.tsx`) and for the `/android-beta` tester page. The database stores only the token's SHA-256 hash and bounded acquisition dimensions.
- `POST /api/install-attribution/redeem` is intentionally public so Android can resolve the Play Install Referrer before authentication. It ignores optional bearer credentials, uses only the static rate limiter, and atomically consumes tokens through the service-role RPC.
- Install attribution issuance and redemption are always on (their env flags were retired in Nov 2026). Turning either off now means a code change; keep redemption live for 30 days after issuance stops so issued tokens can drain.
- Both routes and their explicit Next.js header override use `private, no-store, no-cache, must-revalidate`.
- Schema, replay behavior, rollout approval, and production monitoring are documented in [`docs/install-attribution-runbook.md`](../../docs/install-attribution-runbook.md).

## Android Private Tester Roster

- `POST /api/android-tester-roster/join` is an authenticated, no-store,
  analytics-consent-independent native join. Its strict body contains only the
  native install UUID and a 43-character idempotency key.
- `POST /api/android-tester-roster/first-open` records an explicit server-time
  first-open receipt. `POST /api/android-tester-roster/install` separately
  records bounded install attribution when it exists. Both are authenticated,
  no-store, strict, idempotent, and remain retryable until account join.
- Admin-only no-store routes provide aggregate summary, manual Directory sync,
  one-row audited identity reveal, non-PII export, and explicit manual Play
  evidence. Manual Play evidence is a bounded code plus opaque internal UUID;
  free-form or raw external identity references are rejected. Mandatory audit
  failure blocks the underlying read or change.
- Direct active USER membership in the fixed Google Group is the only automatic
  eligibility source. Directory sync is fail-closed, complete-snapshot-only,
  and database-claimed before Directory fetch through atomic apply.
- See [`docs/android-tester-roster-runbook.md`](../../docs/android-tester-roster-runbook.md)
  for encryption, retention, provisioning, monitoring, and rollout.

## Core Architecture Patterns

### 🔧 **Response Utilities**

- **Centralized Error Handling**: All endpoints use standardized error response utilities
- **Success Response Patterns**: Consistent JSON response structure across all endpoints
- **Validation Helpers**: Reusable validation functions for common patterns
- **Status Code Standards**: HTTP status codes follow REST conventions

### 🔒 **Authentication Strategies**

- **User Authentication**: Supabase JWT token validation for protected routes
- **Admin Authentication**: Role-based access control for administrative endpoints
- **Service Role Authentication**: Internal service-to-service communication
- **Cron Authentication**: Secure token-based authentication for scheduled jobs

### 🚀 **Performance Optimizations**

- **Rate Limiting**: External API rate limiting (NOAA, CDIP) with request tracking
- **Batch Processing**: Optimized batch operations for bulk data updates
- **Caching Strategies**: Multi-level caching for forecast and beach data
- **Database Optimization**: Timeout handling and connection pooling

---

## API Middleware Wrappers

All API routes should use the centralized middleware wrappers from `lib/middleware/api-wrappers/`. These provide authentication, rate limiting, bot blocking, and error handling in a composable pattern.

### Next.js 16 Async Params (CRITICAL)

**Breaking Change:** In Next.js 16, route `params` is a **Promise** that must be awaited before accessing properties like `params.id`.

The API wrappers handle this automatically. When using `withAuth`, `withProtection`, or `createApiHandler`:

- **Handler functions receive already-resolved params** (not a Promise)
- **You can safely access `params.id`** directly in your handler
- **No manual awaiting required** - the wrapper does this for you

```typescript
// CORRECT - params are pre-resolved by the wrapper
const handleGet = withAuth(async (request, { user, supabase, params }) => {
  const sessionId = params.id; // Safe - already resolved
  // ...
});
export const GET = withErrorNoStore(handleGet, "/api/sessions/[id]");

// INCORRECT - DO NOT access params outside the wrapper
async function handleGet(request: NextRequest, { params }: RouteContext) {
  const id = params.id; // DANGER: params.id may be undefined in Next.js 16
  // ...
}
```

**Implementation Details:**

The wrappers detect Promise params and resolve them before passing to handlers:

```typescript
// In withAuth and createApiHandler (lib/middleware/api-wrappers/auth-wrapper.ts)
const resolvedParams = context?.params
  ? typeof context.params === "object" && "then" in context.params
    ? await context.params
    : (context.params as Record<string, string>)
  : {};
```

**Type Definitions:**

```typescript
// RouteContext accepts both formats for Next.js compatibility
interface RouteContext {
  params: Record<string, string> | Promise<Record<string, string>>;
}

// Handler context always has resolved params
interface AuthenticatedContext {
  params: ResolvedParams; // Record<string, string> - already resolved
  user: User;
  supabase: SupabaseClient<Database>;
}
```

### Recommended Pattern

```typescript
import { withAuth, type AuthenticatedContext } from "@/lib/middleware/api-wrappers";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

async function handler(
  request: NextRequest,
  { user, supabase, params }: AuthenticatedContext
) {
  // params.id is safe to use - already resolved by wrapper
  const { data } = await supabase
    .from("sessions")
    .select("*")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();

  return createSuccessResponse({ session: data });
}

export const GET = withErrorNoStore(withAuth(handler), "/api/sessions/[id]");
```

### GET errors are never cached

Every exported GET goes through `withErrorNoStore(handler, routePath)` as the
outermost wrapper; `__tests__/config/api-get-error-no-store.test.ts` fails a
route that does not. `next.config.mjs` gives every `/api/*` response without
its own Cache-Control `private, max-age=60, stale-while-revalidate=120`, and
browsers and iOS would otherwise replay a 401, 404 or 500 for up to three
minutes. The wrapper marks status >= 400 `no-store`, turns a thrown error into
a reported `no-store` 500, and leaves 1xx-3xx responses untouched.
`routePath` is the route as Next names it (`/api/beaches/[id]`), so Sentry
reports keep the route context. Only GET is wrapped: browsers and NSURLCache
store only GET (HEAD is answered from GET).

**See Also:**
- `/docs/API_MIDDLEWARE.md` - Developer guide with patterns and usage
- `/docs/API_MIDDLEWARE.md#technical-reference-appendix` - Technical architecture and type definitions

---

## Directory Structure & Endpoint Mapping

### 📁 `/admin` - Administrative Operations

**Access Level**: Admin-only
**Authentication**: Role-based admin verification


### 📊 `/analytics` - User Analytics & Insights

#### `/analytics/sessions/route.ts`

- **Methods**: `GET`, `PATCH`
- **Authentication**: User session validation
- **Function**: Provides session analytics and privacy controls
- **Implementation**: Reads analytics and calendar data from `lib/analytics/session-analytics.ts`
- **Features**:
  - User-specific data isolation (`userId=me` pattern)
  - Calendar heatmap data generation
  - Session privacy controls
  - Aggregated statistics

**Query Parameters**:

- `userId`: User identifier (`me` for current user)
- `type`: `analytics` | `calendar`
- `year`, `month`: For calendar data filtering

---

### 🔐 `/auth` - Authentication System

**Provider**: Supabase Auth
**Runtime**: Edge functions for optimal performance

**Cookie Migration (February 2026)**: All auth routes have been migrated from the deprecated `get`/`set`/`remove` cookie interface to `getAll`/`setAll` per `@supabase/ssr` v0.8.0. This ensures atomic read/write of chunked session cookies and prevents silent session corruption. See `lib/supabase/ARCHITECTURE.md` for the full migration inventory.

#### `/auth/[...supabase]/route.ts`

- **Methods**: `GET`, `POST`, `DELETE`
- **Function**: Core authentication operations
- **Features**:
  - Session management with secure cookies
  - Sign-in/sign-out operations
  - Token refresh handling
- **Edge Runtime**: Optimized for global distribution

#### `/auth/check-session/route.ts`

- **Methods**: `GET`
- **Function**: Session validation endpoint
- **Usage**: Client-side authentication state verification
- **Response**: Session existence and basic user data

### 🏖️ `/beaches` - Location Data Management

#### `/beaches/route.ts`

- **Methods**: `GET`, `POST`
- **Function**: Beach location CRUD operations
- **Features**:
  - Public beach listing (GET)
  - Admin-only creation/updates (POST)
  - Geospatial data management

#### `/beaches/nearby/route.ts`

- **Methods**: `GET`
- **Authentication**: Admin-only access
- **Function**: Geospatial beach queries
- **Features**:
  - Distance-based filtering
  - Configurable radius and limits
  - Geographic coordinate validation
- **Usage**: Internal API for location services

**Query Parameters**:

- `latitude`, `longitude`: Required coordinates
- `maxDistance`: Search radius (default: 30 miles)
- `limit`: Result count (default: 20)

---

### 🏄‍♂️ `/boards` - Surfboard Management

#### `/boards/route.ts`

- **Methods**: `POST`
- **Authentication**: User session required
- **Function**: User surfboard creation and management
- **Features**:
  - User-specific board data
  - Session count tracking
  - Automatic profile page revalidation
- **Integration**: Session logging system

---

### ⏰ `/cron` - Scheduled Job Management

**Authentication**: Vercel Cron header or cron token
**Usage**: Automated data synchronization

#### `/cron/enhanced-forecast-sync/route.ts`

- **Methods**: `POST`, `GET`
- **Function**: Comprehensive NOAA data synchronization
- **Features**:
  - Multi-source data integration (CDIP, NOAA)
  - Rate limiting compliance
  - Batch processing with delays
  - Geographic filtering (Southern California focus)
  - Health check endpoint
- **Performance**:
  - 2-beach batch size to prevent database timeouts
  - 2-second inter-batch delays
  - Timeout handling and recovery

**Invocation & Security**:

- Triggered exclusively via Vercel Cron as configured in `vercel.json`
- Authorization uses centralized validator `validateCronRequest(request)` from `@/lib/middleware/api-wrappers`
  - Accepts `x-vercel-cron` header (added by Vercel) OR `Authorization: Bearer <CRON_SECRET>`
  - Keep `CRON_SECRET` in Vercel env if you need to trigger manually

### 🔮 `/forecasts` - Surf Forecast System

**Data Sources**: NOAA WaveWatch III, CO-OPS, Weather Service, NDBC

#### `/forecasts/update-enhanced/route.ts`

- **Methods**: `POST`, `GET`
- **Function**: Advanced forecast generation and retrieval
- **Features**:
  - Automatic staleness detection (6-hour threshold)
  - Fresh data generation when needed
  - CDIP integration for enhanced accuracy
  - Comprehensive error handling
- **Caching Strategy**: Intelligent refresh based on NOAA update cycles

---

### 🏥 `/health` - System Health Monitoring

#### `/health/route.ts`

- **Methods**: `GET`
- **Function**: Basic health check endpoint
- **Usage**: Load balancer health checks, uptime monitoring
- **Response**: Service status and timestamp

---

### Shared camera playback

The app and web player use `GET /api/beaches/[id]/sources` and, for supported partner pages, `GET /api/cam-resolve`. In shared mode both receive absolute first-party HLS URLs for eligible streams. The web player uses `resolve_hls` for eligible Surfline embed pages. The recorded Brownrice, Surfchex, Pelican and StreamLock playlists play directly. Their exact paths in `DIRECT_PLAYLISTS` do not grant the proxy permission to fetch them. Existing clients must refresh cached sources. Third-party players, external links and stills use separate paths.

`GET /api/hls-proxy/[...path]` accepts public media only when `hlsProxyPath` approves the host and path. The route rejects retired feeds, untrusted paths, redirects and responses over 10 MiB. The upstream timeout is 15 seconds. Each worker limits shared requests per IP to 40 in five seconds, 300 per minute and 18,000 per hour. A missing or false `CAM_RELAY_ENABLED` retains the original playback path and limits.

#### How sharing works

- The relay chooses one video rendition. It selects the highest advertised bitrate up to 3 Mbps or the lowest available if all exceed that limit. A separate audio track or init map needs its own requests. The relay rejects encrypted playlists, unsupported destinations and incomplete responses. It does not share private responses or media marked `no-store`; see the direct fallback below.
- The existing API groups concurrent requests in one process. Across processes, Supabase Postgres gives one worker a 40-second lease for a SHA-256 digest of the complete upstream URL. The query string is part of the identity. The worker releases the database transaction before it fetches media. Readers wait for up to 30 seconds. Only the current owner can publish before the lease ends.
- Shared discovery checks every page and configuration response. It rejects partial responses. It does not share private, cookie-bearing and non-reusable responses; see the direct fallback below. Discovery and media both refuse to share a response with a wildcard anywhere in combined or repeated `Vary` headers. The earliest upstream expiry caps the 60-second discovery lifetime. Master playlists last up to 30 seconds. Live playlists last half a target duration, bounded to 1–3 seconds before provider limits. The parser rejects delta playlists before filtering low-latency tags.
- The Surfline health result lasts one hour. Home and beach detail retry each sources or partner discovery request once when a 503 includes `Retry-After` of 1–10 whole seconds. Changing cameras, refreshing or unmounting the player cancels pending discovery. The player keeps the connecting state during the wait and uses the existing fallback if the retry fails.
- The directory keeps unaffected cameras and only caches complete results. A failed source query cannot replace the last complete directory. A successful empty query can. An affected static region fails regeneration to preserve the previous page and metadata. `/cams` and `/vs/surfline/free` do the same for any incomplete directory, but a build renders the partial list so a deploy does not fail. A cold request can fail until recovery. Navigation and the sitemap retain pending regions. A failed relay load suppresses retries for 2 seconds. Row level security and grants limit access to the server role.
- Direct fallback: some valid provider 200 responses cannot be shared. Examples are `Set-Cookie`, `Content-Range`, `private`, `no-store` or `no-cache`, `Vary: *`, a malformed `Age` or `Date`, an expired lifetime, and a segment with less than seven seconds of freshness. The worker that loaded such a response serves its body only to its own viewer, with `no-store` and `X-HLS-Proxy-Cache: bypass`. It does not forward provider headers such as `Set-Cookie`. It does not upload the body or sign a URL. It publishes a 2-second bypass marker without content. A viewer that finds the marker fetches the provider once directly and nothing is stored. Each media fallback also counts against the unshared `hls-proxy` limit. A viewer over that limit gets 429. A viewer that found the marker gets the 429 before any provider fetch. Playlists keep the shared validation, so `#EXT-X-SKIP`, keys and unapproved destinations still fail. Discovery returns the first-party path with `no-store`. Non-200 responses, network errors, timeouts and Storage failures keep their current errors. Older workers read the marker as a stored 503.
- Before uploading a segment and again before signing it, the worker requires at least seven seconds of freshness. This allows one second for signing, five seconds for the player to follow the redirect and at least one whole second to issue it. If the upload consumes too much time, cleanup can reclaim the unsigned object.
- The worker uploads each eligible segment to a unique object in the private `camera-relay` bucket. Without an upstream deadline, the worker signs the path for 180 seconds and shares the same 307 redirect for 120 seconds. Storage handles full and single-range reads and can cache this object for 120 seconds. Reusing the same signed URL allows [Smart CDN](https://supabase.com/docs/guides/storage/cdn/smart-cdn) to reuse responses. Treat signed URLs as temporary bearer credentials. Edge copies can persist past token expiry.
- The relay uses the greater of the age from `Date` and the reported `Age`. When the provider limits freshness, the worker sets Storage max-age to zero and limits the signature to the time left after upload. It refuses a signature that could outlast the deadline. The relay stops issuing redirects five seconds before estimated signature expiry so the player has time to request the segment. Postgres caps publication at the absolute deadline. Workers check freshness again before serving a hit or a publication response. Shared playlist responses and redirects use `no-store`.
- The authenticated `/api/cron/cleanup-camera-relay` job runs every two minutes while enabled. It removes up to 2,500 objects older than five minutes via the Storage API, including orphaned uploads. It removes database records five minutes after expiry. At 3 Mbps, five to seven minutes of continuous video takes about 113–158 MB per active camera before overhead. Watch backlog, Storage egress and database traffic. Each viewer still downloads the video.
- A healthy shared database permits one origin loader for a given resource during its lease and cache lifetime. A new segment, a new signature, an expired entry or a failed worker can require another fetch. HLS uses repeated HTTP requests. It does not keep one permanent connection to the camera. Coordination errors return 503 without a direct fallback. A stored failed load, which is not a bypass marker, also returns 503 from `/api/cam-resolve` and `/api/hls-proxy`, with `Retry-After: 2` to match its 2-second cache lifetime. If Storage fails after the first origin fetch, viewers get an error and the failed attempt is cached briefly. If the segment only lacks the freshness to upload or sign, the direct fallback serves it.

#### Verification and rollout

Run `yarn test:camera-relay` with the Supabase CLI and Docker. It creates a disposable local project on ports 57320–57329, applies the migration and exercises two API processes against a counting loopback provider. It checks 100 viewers, full and partial reads, warm replays, expiry, signatures, failed workers, private data, cleanup, service outages and rollback. Add `--playback` with Chrome and FFmpeg installed to verify decoding. Add `--avplayer` on macOS with Swift to check a decoded AVPlayer frame. No test contacts a live camera.

1. Get approval for the migration, configuration and release. Verify that each participating provider permits shared delivery, supplies stable URLs and supports the chosen quality. Keep retired feeds blocked. Check expected video egress against the project's plan.
2. Apply `20261213224407_shared_camera_cache.sql` and then `20261222161000_camera_relay_publish_deadline.sql`. The first creates the service-only table, two RPCs and a private bucket. Production has had it since 2026-12-14 in its first form, so production needs only the second, which replaces `publish_camera_resource` to honor the provider deadline. Preview and Production share one Supabase project, so there is no isolated preview database. Use the existing Supabase URL and server service role key. All instances in one environment must use the same project. Confirm the scheduled cleanup can authenticate with the existing cron secret.
3. Enable `CAM_RELAY_ENABLED=true` on the server after approval. Verify a refreshed physical app and a web player with controlled media. Check advancing video, matching signed destinations and upstream counts. Compare the `[cam-relay] origin load` hashes with the controlled source's counts. Check `X-HLS-Proxy-Cache` for `miss`, `joined`, `hit`, `bypass` or `off`. Each `bypass` response is a direct provider fetch. Redact signed query strings from evidence. Watch for duplicate pulls within TTL, HTTP 503, unbounded storage growth and abnormal egress. See [viewer measurement](../../docs/analytics/camera-playback.md).
4. Repeat in production only with separate approval. For rollback, pause affected feeds first. Leave cleanup enabled until the bucket drains, then disable the flag. Turning it off immediately restores legacy behavior and can increase provider traffic. If an immediate rollback is necessary, remove expired objects through the Storage API. Use the matching rollback SQL only after disabling all workers and deleting the empty bucket through Storage.

---

### 🖼️ `/og` - Open Graph Image Generation

**Access Level**: Public (unauthenticated)
**Runtime**: Edge

#### `/og/beach/route.tsx`

- **Methods**: `GET`
- **Function**: Generates dynamic 1200x630 OG images for beach social sharing
- **Query Parameters**: `slug` (beach slug, lowercase alphanumeric with hyphens)
- **Features**:
  - Fetches beach data from Supabase (name, city, state, average_rating, review_count, break_type)
  - Renders styled PNG with dark gradient, star ratings, break type badge
  - Falls back to generic Quiver-branded image on any error
  - Input validation: slug format (`/^[a-z0-9-]+$/`), max length 200
  - Environment variable validation before Supabase client creation
- **Caching**: `public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800`
- **Dependencies**: `next/og` (ImageResponse), `@supabase/supabase-js`

#### `/og/session/route.tsx`

- **Methods**: `GET`
- **Function**: Generates session share images (1080x1920 portrait)
- **Query Parameters**: `beach`, `rating`, `stars`, `size`, `board`, `date`, `windLabel`, `windSpeed`, `tagline`, `footer`, `bg`
- **Features**: Background image with overlay, star ratings, wave/wind info

---

### 📊 `/events` - User Engagement Tracking

#### `/events/route.ts`

- **Methods**: `POST`
- **Authentication**: Required (user session)
- **Function**: Records user behavioral events for implicit preference learning and analytics
- **Features**:
  - Privacy-aware: Reads `allow_implicit_tracking` through the owner-only `get_my_analytics_tracking_allowed` RPC
  - Per-user rate limiting (60 requests/minute)
  - LRU cache (5000 entries) for denials only; allowed consent is rechecked so revocation is immediate
  - Debounced event processing on client side

**Event Types:**

| Category | Events | Description |
|----------|--------|-------------|
| Implicit Preferences | `beach_view`, `discovery_click`, `discovery_skip`, `forecast_check`, `location_update` | Signals for preference learning |
| Engagement Tracking | `page_view`, `forecast_interaction`, `session_action`, `profile_update`, `onboarding_step`, `cta_click` | Analytics and funnel tracking |

**Request Body:**

```typescript
{
  eventType: ImplicitEventType;   // Required: one of the valid event types
  beachId?: string;               // Optional: associated beach UUID
  metadata?: Record<string, any>; // Optional: additional event context
}
```

**Response:**

```json
// Success
{ "ok": true }

// Tracking disabled by user
{ "ok": true, "status": "tracking_disabled" }

// Rate limited (429)
{
  "ok": false,
  "status": "rate_limited",
  "error": "Too many requests. Please try again later."
}
```

**Rate Limiting Headers (429 response):**

| Header | Description |
|--------|-------------|
| `X-RateLimit-Limit` | Max requests per window (60) |
| `X-RateLimit-Remaining` | Remaining requests (0 when limited) |
| `X-RateLimit-Reset` | Unix timestamp when limit resets |
| `Retry-After` | Seconds until retry allowed |

**Database:**

| Table | Operation | Description |
|-------|-----------|-------------|
| `get_my_analytics_tracking_allowed` | RPC | Check the authenticated owner's private analytics-consent setting |
| `user_events` | INSERT | Store event with user_id, event_type, beach_id, metadata |

**Integration:**

- **PageTracker** component fires `page_view` events on navigation
- **useOnboardingTracking** hook fires `onboarding_step` events
- **useTrackEvent** hook provides debounced event firing

---

### 📍 `/intel` - Community Intelligence System

#### `/intel/route.ts`

- **Methods**: `GET`, `POST`
- **Function**: Location-based community intelligence
- **Features**:
  - Geospatial post discovery
  - Tag-based filtering (parking, hazards, conditions, etc.)
  - Community confirmation system
  - Auto-expiring posts (1-7 days based on type)
- **Validation**: Comprehensive input validation and sanitization

**Intel Post Types**:

- `parking`: Parking availability/restrictions
- `hazard`: Safety hazards and warnings
- `crowd`: Current crowd conditions
- `conditions`: Real-time surf conditions
- `access`: Beach access information
- `other`: General community information

---

### 📸 `/sessions/[id]/photos` - Session Photo Media

#### `/sessions/[id]/photos/route.ts`

- **Methods**: `GET`, `POST`
- **Authentication**: Optional for public-session reads; required for uploads and private-session reads
- **Function**: Lists session media and uploads owner-scoped session photos
- **Policy**: `lib/media/session-photo-policy.ts` owns the accepted MIME types, 10 MiB input limit, and 5 MiB storage limit
- **Behavior**: Upload failures return the established validation or stage-specific HTTP error responses and never return a successful response for a failed write

---

### 🏄‍♀️ `/surf` - Core Surf Forecast API

**Documentation**: Comprehensive README with examples

#### `/surf/route.ts`

- **Methods**: `GET`
- **Function**: Primary surf forecast endpoint
- **Features**:
  - Beach name or coordinate-based queries
  - Multi-source data aggregation
  - Smart data normalization
  - Confidence scoring
- **Flexibility**: Supports both named beaches and arbitrary coordinates

#### `/surf/utils.ts`

- **Function**: Core forecast processing utilities
- **Features**:
  - Beach resolution and caching
  - Distance calculations
  - Forecast data aggregation
- **Caching**: Optimized beach lookup with geographic indexing

**Query Parameters**:

- `beach`: Beach name (e.g., "Ocean Beach")
- `lat`, `lon`: Geographic coordinates (alternative to beach name)

---

## Cross-Cutting Concerns

### 🛡️ **Security Architecture**

#### Authentication Patterns

- **JWT Validation**: Supabase token verification for protected routes
- **Role-Based Access**: Admin role verification for sensitive operations
- **Service Authentication**: Internal service-to-service communication
- **Request Validation**: Comprehensive input sanitization and validation

#### Authorization Levels

- **Public**: No authentication required (health, some forecast data)
- **User**: Standard user authentication (sessions, boards, intel)
- **Admin**: Administrative privileges (beach management, system operations)
- **Service**: Internal service operations (cron jobs, data sync)

### 🚀 **Performance Architecture**

#### Rate Limiting

- **External API Protection**: NOAA and CDIP API rate limiting
- **Request Tracking**: API usage monitoring and throttling
- **Graceful Degradation**: Fallback strategies for rate limit scenarios

#### Caching Strategies

- **Multi-Level Caching**: Database, application, and browser caching
- **Cache Invalidation**: Smart cache refresh based on data staleness
- **Geographic Caching**: Location-based cache optimization

#### Database Optimization

- **Connection Pooling**: Efficient database connection management
- **Batch Processing**: Optimized bulk operations
- **Timeout Handling**: Graceful handling of long-running operations

### 📊 **Data Integration**

#### External Data Sources

- **NOAA APIs**: Weather, oceanographic, and forecast data
- **CDIP**: California Data Information Program wave monitoring
- **Supabase**: Authentication, database, and storage services

#### Data Synchronization

- **Scheduled Updates**: Automated data refresh cycles
- **Real-time Integration**: Live condition monitoring
- **Conflict Resolution**: Data consistency and conflict handling

### 🔧 **Error Handling Patterns**

#### Centralized Error Management

```typescript
// Standardized error response utilities
import {
  createSuccessResponse,
  createValidationError,
  createAuthError,
  handleApiError,
} from "@/lib/middleware/api-wrappers";
```

#### Error Categories

- **Validation Errors**: Input validation and sanitization failures
- **Authentication Errors**: Authorization and access control issues
- **Database Errors**: Data persistence and retrieval failures
- **External API Errors**: Third-party service integration issues
- **System Errors**: Internal server errors and exceptions

### 📈 **Monitoring & Observability**

#### Health Monitoring

- **Health Check Endpoints**: System status verification
- **Performance Metrics**: Response time and throughput tracking
- **Error Rate Monitoring**: Failure detection and alerting

#### Logging Strategies

- **Structured Logging**: Consistent log format across endpoints
- **Debug Information**: Development-mode enhanced logging
- **Error Tracking**: Comprehensive error capture and reporting

## Deployment Considerations

### 🌐 **Serverless Architecture**

- **Auto-Scaling**: Automatic scaling based on request volume
- **Cold Start Optimization**: Edge runtime for critical paths
- **Resource Management**: Efficient memory and CPU utilization

### 🔄 **Continuous Integration**

- **API Testing**: Comprehensive endpoint testing strategies
- **Performance Testing**: Load testing and optimization
- **Security Testing**: Vulnerability scanning and penetration testing

### 📱 **Mobile Optimization**

- **Response Size**: Optimized payload sizes for mobile networks
- **Offline Support**: Caching strategies for offline functionality
- **Progressive Enhancement**: Graceful degradation for limited connectivity

## Future Expansion

### 🎯 **Planned Enhancements**

- **GraphQL Integration**: Advanced query capabilities
- **WebSocket Support**: Real-time data streaming
- **Machine Learning**: Enhanced recommendation algorithms
- **Multi-Region Deployment**: Global content delivery optimization

### 🔧 **Scalability Roadmap**

- **Microservices Migration**: Service decomposition for scale
- **Event-Driven Architecture**: Asynchronous processing patterns
- **Advanced Caching**: Redis integration for high-performance caching
- **API Gateway**: Centralized API management and routing

---

### ⏰ `/cron/forecasts/refresh` - Forecast Table Refresh

#### `/cron/forecasts/refresh/route.ts`

- **Methods**: `GET`
- **Authentication**: `validateCronRequest(request)` accepts `x-vercel-cron` or `Authorization: Bearer <CRON_SECRET>`
- **Function**: Refreshes normalized forecast tables for all beaches (or a single beach via `?beachId=`)
- **Pipeline**:
  1. Beaches query: selects beaches with non-null `latitude/longitude`; optional filter by `beachId`
  2. Marine (Observed + Short-Horizon Persistence):
     - Primary: NDBC nearest station → latest observation upserted into `marine_forecasts` with `is_observed=true`
     - Fallback: CDIP nearest station (≤80km) → last 24h observations (feet→meters) upserted, `is_observed=true`
     - Persistence projection: carry-forward latest observed values hourly for the next 12h with source suffix `ndbc_persistence`/`cdip_persistence`, `is_observed=false`
  3. Tides:
     - Primary: NOAA Tides & Currents hourly predictions (start → +30 days) into `tide_forecasts`; refreshed twice weekly and read from cache by public tide tools
     - Fallback: If hourly empty, fetch CO-OPS hilo extremes and interpolate to hourly heights; source `noaa_hilo_interpolated`
     - After each station or FES2022 write, older other-station rows in the written span are deleted. Direct NOAA hours also delete older same-station hilo fallback rows; a fallback batch skips hours already covered by same-station direct NOAA.
     - Incomplete reconciliation is retried and reported in `tideIngest`; its beaches remain pending across runs. Coverage under 7 days still raises an alarm.
     - Readers go through `selectTideSeries` (`lib/services/tide-forecast-selection.ts`): one station per beach per read (the latest written), then one row per hour with `noaa` over `noaa_hilo_interpolated`.
  4. Sun:
     - Compute sunrise/sunset for the next 5 days using `SunCalc` and upsert into `sun_times` with `source='computed'`
- **Upsert Keys**: `onConflict` by `(beach_id, ts, source)` for marine/tide; `(beach_id, date, source)` for sun
- **Returns**: `{ totals: { marine, tides, sun, beaches } }`
- **Notes**: No Open-Meteo dependency; prioritizes observed data and fills short-term gaps to improve Best Times coverage

---


---

### Weekend Scout Native APIs

- `POST /api/user/location-snapshot` accepts only foreground fixes captured within 15 minutes, derives timezone server-side, rounds coordinates to two decimals, and replaces the authenticated user's one location row. `DELETE` removes that row.
- `POST /api/surf/week-scout/weekend` builds a non-persisted Saturday/Sunday ranking from the latest server location. Clients never send coordinates or candidate IDs to this route.
- `GET /api/surf/week-scout/snapshots/[snapshotId]` returns an immutable alert snapshot scoped by both snapshot ID and authenticated user ID.
- Successful responses are `private, no-store`; both Weekend Scout read routes preserve the existing `WEEKEND_WINDOW_ENABLED` gate and use the `surf-discovery` rate limit.
- `/api/cron/weekend-window` runs hourly Thursday through Saturday UTC and filters eligible users to local Friday at 12 PM. Its payload contains only snapshot ID, weekend dates, count, and lead summary—never coordinates or full ranking evidence.
