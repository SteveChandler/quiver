# Web → app handoff via `go.quiversurf.app`

## Flow

In words: a web CTA creates a fresh UUID, sends the user to
`https://go.quiversurf.app/app/handoff`, and records the same `handoff_id` in
the web click event. Installed iOS builds open the universal link and emit
`app_handoff_native_open`. Without the app, the web handoff page records the
redirect and sends iOS visitors to the App Store. Android visitors on a public
journey get the Google Play handoff page regardless of country; the Play storefront
controls whether the app can be installed. Invite, partner,
redeem and tester journeys keep the `/android-beta` page. Desktop visitors see
the QR/email handoff page.

### Android destination (2026-12-03)

Quiver for Android is in U.S. production. On 2026-12-08, the
[U.S. Google Play listing](https://play.google.com/store/apps/details?id=app.quiversurf.surf&hl=en_US&gl=US)
showed **Install**, five screenshots, and the public **10+ downloads** bucket
(not an exact count). A recheck on 2026-12-15 found the U.S. web listing still
public in the same bucket. Mexico was configured for pre-registration at the
last Play Console check and is not confirmed as production. On 2026-12-15 the
Mexico web listing (`gl=MX`, opened from a U.S. session) showed an install
button and no pre-register button, which does not settle it; verify the public
CTA with an eligible Mexico Play account before promoting it
([native #849](https://github.com/SteveChandler/quiver-native/issues/849), open).
`/app` (`app/app/page.tsx`) picks
the Android destination with `isAndroidPlayHandoffEligible`
(`lib/flags/android-play-handoff.ts`):

- `NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED=true` and a public journey: the
  `AndroidPlayHandoff` page, whose button opens the Play listing and fires
  `android_install_cta_click`. There is no country rule in the web handoff;
  the event is a click, not an install or registration. Before 2026-12-03 only
  US visitors got this page.
- A beta-only `target` (`android_beta`, `invite`, `partner`, `redeem`), `surface`
  or `campaign`: `/android-beta`, with the flag on or off.
- Flag off: each Android journey goes to `/android-beta`. This is the switch
  that turns the public Play handoff off. Public copy says "iPhone and Android"
  with the flag on or off, so turn the flag off only for a Play outage.

For the `android-play-handoff` factory signal (web PR #1609), count
`android_install_cta_click` in PostHog with `pathname = "/app"` and
`destination_type = "google_play_store_listing"`. The beta install button
uses the same event on `/android-beta`. Include both `attributed_outbound` and
`unattributed_outbound` clicks. This measures taps on the public Play button.

To read demand by country, break down `android_install_cta_click`,
`android_waitlist_cta_click` and `ios_app_cta_click` by `$geoip_country_code`
in PostHog.

The join key across web click, web redirect, and native open is `handoff_id`.

### Beach pages: keep the beach (2026-12-18)

A public page about one canonical beach opens that beach's app landing,
`/app/spot/<slug>?source=…&surface=…&placement=…`, not the generic
`/app/handoff`. `lib/app-store/beach-app-handoff.ts` builds and parses this
contract; `surface` must be `surf_report_today` or `beach_detail`.

- Covered: the `/surf-report/[slug]` Today template, hero and footer
  (`SeoLocationPage`, any page whose `decision.primarySpotSlug` resolves to
  exactly one public beach at render), and the beach detail
  `ContentPageAppHandoffCta` (`beachSlug` prop).
- No unique beach (missing, private, duplicate slug, failed lookup): the CTA
  is "Choose a beach on the map" (`/map?search=<place>`). It never guesses.
- The landing names the beach, offers Open in Quiver (go host) on iPhone, a
  store button whose label names the real destination per platform, and the
  web beach page. iOS loses the link across an App Store install, so the page
  asks the visitor to come back and tap again. It does not promise a deferred
  open and does not start a Watch.
- Beach install asks: on beach detail and its tide/water-temp sub-pages, the
  iPhone `InstallBar` (`bar.beachRef`), the iOS button of the install section
  (`BeachDetailInstallCta`, `BeachSubPageCtaSwitch`), and the iPhone cam
  install sheet open the same landing. `getBeachHandoffRef` gives the slug only
  when no other public beach shares it, else the beach id; sub-pages always use
  the id. Android, desktop, the desktop cam QR, and place pages (city hub,
  cams, forecast region, best time, water-temp city) keep their paths.
- Measurement: every one of these taps keeps its existing click row
  (`cta_click`, same surface and placement) and mints a `handoff_id` that rides
  in the landing URL. The landing's store button reuses that id on
  `/app/handoff` (`target = beach:<ref>`), so the tap-to-redirect join holds.
  Native does not record `app_handoff_native_open` for these non-exact
  `/app/spot` opens.
- Not changed: the iPhone banner (the bar owns beach pages), Safari's Smart App
  Banner, region pages (`/beginner/*`, `/longboard/*`, `/surf-cams/*`), and
  signup asks.

## W5 inventory (2026-09-18)

The source inventory was checked with:

```bash
rg -n -S --glob '!node_modules/**' --glob '!__tests__/**' --glob '!e2e/**' \
  '(apps\.apple\.com|play\.google\.com|quiver://|/app-store|app/handoff)' \
  app components lib actions scripts config
```

| Surface | Entry point | W5 status | Attribution path |
| --- | --- | --- | --- |
| Shared iOS CTA spine | `NativeAppFunnelCta` → `IosAppStoreCta` | Tracked | Click mints `handoff_id` and opens `go.quiversurf.app/app/handoff`; Android uses its beta attribution path; desktop uses the QR/email handoff. |
| Landing hero, nav, platform strip, interactive sections, download page | `NativeAppFunnelCta` | Tracked before W5 | All device-aware CTAs use the shared spine. |
| Landing final CTA and forecast section | `CTASection`, `ForecastSection` | Fixed in W5 | Existing `createClientAppHandoffLink` now supplies the click URL and the same ID to `ios_app_cta_click`. |
| Features, SEO content, city/beach pages, learn pages, session/post-session surfaces | `IosAppStoreCta`, `ContentPageAppHandoffCta`, `InstallAppCtaSection` | Tracked | Shared builder and per-click `handoff_id`; no direct store CTA remains in these components. |
| Plans/founding offer and `/app/spot/[slug]` fallback | `FoundingOfferSurface`, `AppSpotHandoffPage` | Fixed in W5 | Uses `IosAppStoreCta`; click opens the go-host handoff with source/surface/placement. |
| Desktop QR and email handoff | `SendToPhoneCta`, `/app/handoff`, `/api/app-link-email` | Tracked before W5 | QR/email share the generated ID; the “Open App Store anyway” fallback now uses the go-host builder and mints a fresh click ID. |
| Legacy `/app-store` bookmark/shortcut | `app/app-store/route.ts` | Fixed in W5 | Keeps the URL working, but server-mints a UUID and redirects to `/app/handoff` with source/surface/placement and normalized campaign. |
| iPhone custom banner | `IphoneAppBanner` | Fixed in W5 | Click mints a UUID and sends it in the banner event and go-host URL. |
| Safari Smart App Banner | `app/layout.tsx` → `apple-itunes-app` | Platform limitation retained | `app-argument` is now `https://go.quiversurf.app/app/handoff?...&surface=smart_banner`; Safari controls the click and cannot carry a per-click ID. |
| App Links metadata | `app/page.tsx` → `appLinks.ios.url` | Fixed in W5 | Points at a go-host handoff URL with `surface=metadata`; metadata itself cannot mint a click ID, while a request to the URL is handled by the tracked route. |
| Comparison-page Quiver source link | `/best-surf-forecast-app` | Fixed in W5 | Visible source link uses `/app-store` compatibility routing; JSON-LD keeps the canonical App Store listing URL for search metadata. |
| Android handoff/install | `AndroidWaitlistCta`, `/app/handoff` Android branch, `/android-beta` | Preserved; public journeys changed 2026-11-30 and 2026-12-03 (see "Android destination") | Beta-only journeys land on `/android-beta`; the install action calls `/api/install-attribution/issue` and adds the existing short-lived token as Play `referrer`. |
| Android tester group and closed-test opt-in | `/android-beta`, Android beta email | Intentional exception | These are prerequisite Google Group/closed-test links, not the final Play install listing; they remain direct so tester access continues to work. The final install link remains tokenized. |
| Partner/invite QR landing pages | `/p/[partnerCode]`, `/invite/[token]` | iOS path fixed in W5 | QR opens the landing page; its iOS CTA uses the shared go-host builder. The “already have the app” action remains a route-specific `quiver://` deep link so partner/invite context is not lost. |
| Route-specific native links | invite/partner deep links, session bridge, offer/settings links | Preserved intentionally | These carry native-only payloads (`invite`, partner code, session data, or settings). Replacing them with generic `/app/handoff` would drop context; changing them requires a native handoff payload contract. |
| Store destination constants and server consumers | `lib/constants/app-store.ts`, install-attribution server, Android mailer | Source of truth | The iOS listing URL and Play URLs remain centralized. They are final destinations or Play attribution inputs, not client-side generic CTA shortcuts. |

Hard-coded third-party competitor/store-reference URLs in SEO audit tooling and
comparison evidence are not Quiver acquisition CTAs and are excluded from the
handoff funnel. The remaining direct Quiver native schemes are the
route-specific exceptions listed above.

## Events and funnel

- Web CTA: `cta_click` or the existing `ios_app_cta_click`, with
  `handoff_id`; QR/email surfaces also emit their existing
  `app_handoff_*` events with the same ID.
- Redirect: `app_handoff_link_opened`, server-side in PostHog and Supabase,
  with `handoff_id`, `source`, `surface`, `placement`, `host`, `platform`,
  `ua_family`, and any `utm_*` values.
- Native: `app_handoff_native_open`, with `handoff_id`, `source`, `surface`,
  `placement`, `utm_campaign`, and `native_install_id`.

PostHog funnel: count unique `handoff_id` on web CTA events →
`app_handoff_link_opened` → `app_handoff_native_open`, split by `source`,
`surface`, `placement`, and `platform`. Do not treat App Store campaign totals
as person-level joins.

## Production steps

1. Add `go.quiversurf.app` to the Vercel production project
   `v0-prd-design-concept`.
2. Add the DNS record for `go.quiversurf.app`.
3. Verify
   `https://go.quiversurf.app/.well-known/apple-app-site-association` returns
   HTTP 200, `application/json`, and no redirect.
4. Verify Apple's CDN check at
   `https://app-site-association.cdn-apple.com/a/v1/go.quiversurf.app`.
