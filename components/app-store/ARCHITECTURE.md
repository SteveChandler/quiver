# App Store Components Architecture

## Purpose

`components/app-store/` owns iPhone-specific web install surfaces that route visitors to Apple's native install surfaces without mixing them into web checkout or pricing flows.

## Source Of Truth

- `lib/constants/app-store.ts` owns the shared App Store app id, App Store URL, CTA text, destination status, smart banner argument, and Android beta landing/group/contact constants.
- Browser install CTAs use the shared `https://go.quiversurf.app/app/handoff` URL with a per-click `handoff_id`. `/app-store?ct=...` remains a bookmark-compatible alias that server-mints an ID before redirecting to the handoff route. The handoff route and server-rendered Smart App Banner metadata use `IOS_APP_STORE_PROVIDER_TOKEN`; client bundles never read that environment variable directly.
- Apple campaign labels are deliberately few: `email`, `partner_qr`, `share` (one label for every shared beach or forecast-window link; the share id rides in `utm_content`), and three web labels split by how the visitor reached the App Store: `web_banner` (Safari Smart App Banner, including its `affiliate-data`), `web_app_links` (App Links metadata opened from another app), and `web_page` (a button on one of our pages). `web` is the fallback when a link carries no page signal. App Store Connect only shows a campaign once it has five first-time downloads in the selected range, so splitting by page type would leave most buckets hidden; Quiver source/surface/placement/UTM fields retain their own higher-resolution attribution.
- New installs cannot be joined to a web handoff in `growth_app_handoff_v1`: iOS drops the handoff URL across the App Store install, so `app_handoff_native_open` only fires when the app is already installed. Read new-install attribution per campaign in App Store Connect (Acquisition, Campaigns), not from that view.
- Landing, forecast, final CTA, iPhone banner, and iOS CTA analytics read these constants instead of hardcoding destination copy.
- With `NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED` on, public Android CTAs go through `/app`, which sends Android visitors in every country to the Google Play listing. Invite, partner, redeem and tester journeys keep `/android-beta`. With the flag off, every Android CTA falls back to `/android-beta`. Static public copy says iPhone and Android unconditionally; the flag only switches link targets and CTA labels.

## Install Tap Event Contract

Route hits are not taps. A request to `/app` or `/app/handoff` is logged for measurement, but only a click event counts as a visitor choosing to install.

| Layer | Event | Written by | Means |
|---|---|---|---|
| `user_events` | `cta_click` (`cta_family` `ios_app` or `app_handoff`) | every install anchor `onClick`, via `trackIosAppCtaClick` | A tap on a web install CTA. This is the canonical tap |
| `user_events` | `invite_app_store_clicked` | invite and partner QR landing pages | Same, different surface |
| `user_events` | `app_handoff_link_opened` with `source = 'exact_call'` | `trackExactCallHandoffLinkOpened` | Exact-call tap. Unchanged |
| `user_events` | `app_handoff_link_opened` with `metadata.hit_kind = 'route_hit'` | `/app` server route | A request reached the route. Not a tap. `bot_flagged = true` for known bots, link-preview fetchers and prefetch |
| PostHog | `app_handoff_link_opened` (server) | `/app` server route | Same route hit, now carrying `traffic_class`, `hit_kind` and `bot_flagged`. The name is unchanged on purpose so existing insights keep receiving it; filter on `traffic_class` |
| `user_events` | `app_handoff_native_open` | native app | Joined to the tap by `handoff_id` |

Rules:

- The stored `user_events` event name `app_handoff_link_opened` is kept. No migration, CHECK-constraint change or view change is needed: `growth_app_handoff_v1` already excludes `bot_flagged` rows.
- Route-hit `traffic_class` is `known_bot`, `preview_fetcher`, `prefetch`, `human_candidate` or `unverified`. Only the first three set `bot_flagged`. `unverified` is stored but not flagged until a few days of data show whether it matches the daily crawler burst.
- Verified-tap rule: an iOS route hit is a confirmed store redirect only when its `handoff_id` equals the `handoff_id` of a click row. Click handlers mint the id in the browser at click time, so crawlers fetching the server-rendered href cannot match.
- Clicks include people who already have the app (universal links open it directly), so a tap is install intent or app open intent, not a confirmed install.
- Apple comparison is one-sided: our click-confirmed taps should be at or below App Store Connect Web Referrer product page views. Smart App Banner taps on Safari are visible to Apple but not to us, so the gap is expected and is reported, not alarmed on.
- New install anchors must write a click event. `__tests__/lib/analytics/install-cta-click-coverage.test.ts` fails when a file builds a handoff link without one.
- Known gap (server-rendered anchor, no click row yet): the redeem install fallback. `/best-surf-forecast-app` and `/vs/surfline/free` render their install links through `IosAppStoreCta` (`surface = 'comparison'`).

Weekly queries: `docs/analytics/app-handoff-weekly-funnel.sql`.

## Current Status Check

Last checked: 2026-06-29 UTC from the 2026-06-28 SEO weekly report and live App Store URL spot-check.

- App Store page: HTTP 200 at `https://apps.apple.com/us/app/surf-forecast-report-quiver/id6759300320`.
- SEO report snapshot: live title is `Surf Forecast: Quiver`, current iOS version is `1.0.1`, and the listing is live.
- Brand Vault now treats `Surf Forecast: Quiver` as the canonical iOS title. `Quiver: Personal Surf Forecast` is archived as a future ASO test candidate, not active listing copy.
- App Store page metadata serves live app state (`offerType=app`, `isPreorder=false`, button title `Get`), so public web CTAs use `Open App Store` with `app_store_live` analytics status.
- iOS is no longer routed through TestFlight prompts in web UX.
- Android closed testing (flag off, or an invite, partner, redeem or tester journey) routes through `/android-beta`, which shows the ordered Google Group → Play opt-in → install steps and can email a copy on request. Public Android journeys go to the Google Play handoff page in every country (see `docs/WEB_APP_HANDOFF_GO_HOST.md`, "Android destination"). The contact path remains available for access problems.

## Component Boundaries

- `IphoneAppBanner` renders only for eligible iPhone non-Safari browsers and suppresses itself for Safari so Apple's native smart banner can own the install affordance.
- Apple's native Smart App Banner owns Safari on iPhone and iPad; `IphoneAppBanner` owns non-Safari iPhone. The flagged beach sub-page `InstallAppCtaSection` serves only Safari iOS visitors with no in-page ask, derived from `getIphoneAppBannerDecision` so the two custom surfaces cannot both fire on that page.
- That exclusion is enforced by `shouldShowBeachSubPageInstallCta` (sub-pages, flag-gated + iOS-only) and by `iphoneBannerOwnsInstallAsk` (beach detail's after-tabs section, ungated, decided in the browser by `BeachDetailInstallCta` because beach detail HTML is shared at the CDN). Both derive from the same `getIphoneAppBannerDecision` call, so a change to the banner's browser rules moves both surfaces together. The beach-detail section is deliberately **not** flag-gated and **not** iOS-only — Android and desktop still receive it; only the non-Safari iPhone duplicate is suppressed.
- `InstallBar` (`install-bar.tsx`, mounted lazily by `StickyInstallAsk`) is the fixed-bottom install ask for **every iPhone visitor on any browser** on beach detail, beach tides (`/{state}/{city}/{beach}/tides`), `/water-temp/[city]`, city hub (the visible `/{state}/{city}` URL that `proxy.ts` rewrites, and `/beaches/[country]/[state]/[city]`), `/surf-cams/[region]`, `/forecast/[region]` and `/best-time-to-surf/[city]` pages. Path matching uses the real state-slug list, so `/vs/surfline`, intent routes and the static `/hi/waimea-*` pages are never bar surfaces (a matched path also turns the banner and in-page asks off). It is always on (the `NEXT_PUBLIC_INSTALL_BAR_ENABLED` flag was retired in Nov 2026); the CDN-shared HTML never depends on it. There is no split test: every eligible visitor gets the bar.
- **One install ask at a time.** `lib/app-store/install-bar.ts` holds the shared client-side predicates (`getInstallBarOwnedSurface`, `installBarOwnsInstallAsk`, `iphoneInstallAskOwnedElsewhere`). Where the bar owns a page for a visitor it replaces the page's `StickySignupBar` (`StickyInstallAsk`; after dismissal the signup bar returns, sequentially), `IphoneAppBannerGate` stops mounting `IphoneAppBanner`, `BeachDetailInstallCta` renders nothing, and `HideWhenInstallBarOwns` drops the server-rendered `ContentPageAppHandoffCta`. All of these decide after mount, so the server HTML is identical for every visitor. As a safety net the bar also hides while any in-flow ask matching `INSTALL_ASK_SELECTORS` is on screen. Apple's Smart App Banner (Safari) is a meta tag we do not suppress.
- Clicks go through `trackIosAppCtaClick` with `placement=install_bar` and `surface` = `beach_detail | beach_tides | water_temp | city_hub | surf_cams | forecast_region | best_time` (a `cta_click` row in `user_events` plus PostHog `ios_app_cta_click`), with `variant` = `a | b | place`; `install_bar_view` and `install_bar_dismiss` are PostHog-only.
- Bar copy (approved 2026-11-27, `lib/app-store/spot-ask-copy.ts`): spot pages (beach detail, beach tides) use A `Make {Spot} your home break` / `Free alerts` / `Get free alerts`, or B `{H} at {Spot} tomorrow` / `Dawn ping` / `Ping me at dawn` when tomorrow is bigger. Place pages use `Free alerts for your home break` / `Pick a spot near {Place}. We ping you when it turns on.` / `Get free alerts`. Free alerts are home-beach only, so copy never promises more.
- B rule (`lib/app-store/spot-ask-tomorrow-height.ts`): `buildRequestSurfReport` builds tomorrow's figures from the rows the hero read (the hero's resolver and context builder in tomorrow mode, plus the day strip's tomorrow card). B shows only when the hero shows today, both labels are fresh, tomorrow's upper bound is above today's, and the day card agrees on that upper bound. Signed-in visitors always get A, because their hero can show a personal value. Beach tide pages are force-static and read no forecast, so they always get A.

### Cam install sheet (`cam_install_sheet`)

- `CamInstallSheetMount` (beach detail pages with a live cam only) counts real playback that the cam players report (`useCamPlaybackReport` on the HLS player and the direct `<video>` cam; `timeupdate` while playing, jumps over 1.5 s ignored). At 45 s it opens `CamInstallSheet` (lazy, so `qrcode.react` stays out of the shared bundle): an iPhone bottom sheet, or a desktop corner card with the desktop handoff QR (`buildSmartQrHandoffUrl`, `trackAppHandoffQrRendered`). Android and iPad get nothing. Iframe and click-out cams cannot report playback, so they never trigger it.
- Once per 7 days per browser (`localStorage` `quiver_cam_install_sheet_shown_at`); when storage fails, at most once per page load.
- One ask per visit: when the sheet opens it claims the visit (`lib/app-store/install-ask-claim.ts`, `sessionStorage` plus memory). The install bar, `IphoneAppBannerGate`, `ContentPageAppHandoffCta` and `InstallAppCtaSection` subscribe and leave at once; after the sheet closes the sticky slot falls back to the signup bar. A bar dismissal earlier in the visit does not block the sheet.
- Analytics: taps are `cta_click` via `trackIosAppCtaClick` (`surface=beach_detail`, `placement=cam_sheet`, `variant=a|b`); PostHog-only `cam_install_sheet_view` and `cam_install_sheet_dismiss` (`method=not_now|escape`).
- Off switch: `NEXT_PUBLIC_CAM_INSTALL_SHEET=false` (build-time). It turns off the sheet only; the bar copy and reach changes have no flag.
- `/[intent]/[city]` pages (tide, water-temp, sunset, dawn-patrol, beginner, longboard, least-crowded) carry exactly one ask: `IntentAppHandoffCta` (`components/intent/intent-app-handoff-cta.tsx`), placed right after the page's own data with `placement=after_intent_data`. Surface is `intent` with source `content-intent-<intent>-<city>`; water temp keeps `surface=water_temp` and source `content-water-temp-<city>`. The alert capture box, bottom `CTASection`, `StickySignupBar` and the log teaser were removed there on 2026-10-22: 90 days gave 8 signups (6 via Google One Tap) and 7 never returned. On water-temp, `StickyInstallAsk` mounts with `bar` only, so no signup bar comes back after the install bar is dismissed. Curated `/beginner/*` and `/longboard/*` funnel pages (`SeoLocationPage`) follow the same rule: the intent card after the decision block, a map link instead of the hero's sign-up button, no `QuiverSeoCta`, and no signup bar.
- Every `/surf-cams/[region]` page mounts `StickyInstallAsk`, because the surface is matched by path and the iPhone banner gate steps aside on every match. Curated region pages (`SeoLocationPage`) also render `ContentPageAppHandoffCta` with `surface=surf_cams`, `placement=after_cam_grid` right after the cam grid; Android and desktop reach the same device-aware handoff (Google Play with the Play flag on, else Android beta; desktop QR) from it.

### Install bar readout (before/after, not a split test)

Pick a flag-flip timestamp and compare equal windows before and after (at least 4 weeks each; volume is small, so report counts, not rates):

- Taps: `cta_click` rows with `metadata->>'cta_family' = 'ios_app'` by `metadata->>'surface'` and `metadata->>'placement'`. Judge the sum over all install surfaces, so taps the bar takes from the in-page sections or the iPhone banner are netted out; `placement = 'install_bar'` shows how much came from the bar itself.
- Corroboration: App Store Connect, Analytics > Acquisition > Sources > Web Referrer, weekly Product Page Views and First-Time Downloads, same windows.
- Rule: a tap lift with no movement in web-referrer first-time downloads stays `shipped_unvalidated`. Safari taps on Apple's own banner are invisible to us, so the bar can look like a lift by absorbing them. Do not claim a return or retention effect: iOS installs cannot be tied back to a web visitor.
- Guardrails: signup bar views/clicks on the same pages (the bar displaces it for iPhone visitors), `install_bar_dismiss` rate, route p75 CLS/INP/LCP, JS errors.

- `HeroSection`, `ForecastSection`, and `CTASection` are landing components, but they share the same App Store constants and iOS CTA analytics helper.

## Asset Guidance

Use Brand-Vault before generating new app-store visuals:

- 6.7 App Store screenshots: `/Users/stevenchandler/Desktop/dev/Brand-Vault/marketing/quiver-native/docs/app-store-screenshots/6.7/*.png`
- 6.1 fallback screenshots: `/Users/stevenchandler/Desktop/dev/Brand-Vault/marketing/quiver-native/docs/app-store-screenshots/6.1/*.png`
- Landing hero source render: `/Users/stevenchandler/Desktop/dev/Brand-Vault/marketing/launch-video/renders/quiver-landing-hero.mp4`
- App icon source: `/Users/stevenchandler/Desktop/dev/Brand-Vault/logos/web/quiver-app-icon.png`

Recheck the live App Store page and iTunes lookup before changing `IOS_APP_STORE_DESTINATION_STATUS`.
