# Pricing Components Architecture

## Purpose

Pricing components render the public `/plans` acquisition and purchase surface. They point iPhone surfers to Apple and Android surfers to Google Play for install and subscription details, and expose verified RevenueCat web checkout only after the production configuration is verified.

## Current Rules

- Runtime copy routes iOS to the App Store. Every public Android CTA goes
  through `/app` (Google Play) when `NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED`
  is on, and to the canonical `/android-beta` guided handoff when it is off.
- Trial copy can mention the current 14-day trial on the App Store and Google
  Play when it stays store-managed and does not hardcode plan amounts.
- High-level Pro benefits can appear here, but `/features` remains the fuller
  product marketing page.
- `NEXT_PUBLIC_REVENUECAT_WEB_CHECKOUT_URL` must be an HTTPS production
  RevenueCat Web Purchase Link or published Funnel URL. Purchase Links receive
  the signed-in Supabase user ID as a URL-encoded App User ID path segment;
  Funnels receive the signed-in ID as the encoded `app_user_id` query parameter
  and carry it into checkout. Both modes fail closed for missing, malformed, or
  non-HTTPS configuration.
- Do not render public prices or purchase availability without the
  corresponding verified RevenueCat configuration. Anonymous visitors are
  sent to sign in before an identified web checkout link is exposed.
- Do not imply App Store and web purchases are interchangeable.
- Pre-auth signup analytics must only fire for anonymous users.
- `/android-beta` shows the Google Group and Play opt-in steps directly. The
  Google account email is optional and only sends a copy of the steps.
- The plans page can use Quiver sticker-sheet assets for zine texture, but
  those visuals must stay decorative and must not introduce pricing or checkout
  claims before RevenueCat Web Billing is verified.
- Do not put plan amounts on the web plans page. Point iPhone surfers to the
  App Store for current Apple-managed details.

## Active Components

- `founding-offer-surface.tsx` renders the `/plans` page content.
- `founding-access-cta.tsx` chooses the signed-in vs anonymous Android wrapper.
  With the Play flag on it drops beta copy, except the line for a recorded
  beta signup.
- `android-waitlist-cta.tsx` preserves the shared acquisition CTA API while
  routing public (`publicPlayHandoff`) CTAs through `/app` when the Play flag is
  on, and everything else to `/android-beta`, with source, surface, placement,
  auth-state, and destination analytics.
- `/android-beta` owns the ordered Google Group → Play opt-in → install
  instructions and the optional Google-account email capture. Canonical
  `android_waitlist_entries` records own enrollment state, while
  `android_beta_leads` remains the sendable-address book. Signed-in CTA status
  is read through the private, no-store `/api/android-beta/status` endpoint.
- Once the handoff is unlocked, `/android-beta` requests a short-lived,
  single-use attributed Play Store link. The browser sends only the bounded
  source, surface, placement, and campaign dimensions; identity is not bound to
  the install token.
- Public Android acquisition copy leads with current product value and does not
  promise free Pro, founding pricing, or queue priority. Earlier incentive
  eligibility is handled through
  [`docs/android-beta-legacy-offer-runbook.md`](../../docs/android-beta-legacy-offer-runbook.md),
  not public copy; tester identities remain in the private fulfillment ledger.
