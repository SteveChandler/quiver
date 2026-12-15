# Chai Cart: rewards and offers
Planning draft · December 11, 2026 · No launch or sends · Dry-run scripts: `scripts/chai-cart/`

## Product decision
Chai Cart decides the next useful thing to show. It is not a new points system, a second push service, or a second onboarding paywall. Start with two contextual in-app moments: Tide Book on a tide check and an earned-reward receipt after a first surf log. No repeat-use requirement, no location permission, no guessed send time. The existing onboarding paywall stays as is.

## Earned progression (already in Quiver)
Native reads the same badge definitions, user badge awards and XP status through the gamification APIs. Treat server award records as the source of truth. XP measures actions, not surfing ability. Do not display pending/offline rewards as earned. No XP for app opens, background time, forecast refreshes or opening a perk.

| Verified milestone | What to show | Existing examples from the canonical award rules |
|---|---|---|
| First completed surf log | A single in-context receipt with server-recorded XP and newly unlocked badges | Surf log action +50 XP; First Ride after one logged session. Show any badge bonus only if actually recorded. |
| Added a board or tagged it in a session | Progress in the journal/board flow, not another popup | Add board +30 XP; tag board in a session +20 XP; Quiver Starter after one board. |
| Developed a habit or contributed | Quiet milestone on Profile/Journal; no pressure to surf unsafe days | A second distinct break unlocks New Break Logged; ten logged sessions at a home break qualifies for Home Break Regular; beach intel action +50 XP. |

## Offer catalog
| Offer | When and where | What the surfer actually gets | Priority |
|---|---|---|---|
| Tide Book | First intentional tide check at Tourmaline; show inline on the forecast | Seven days of local high/low tides and a rising/falling indicator, with station, local timezone, datum, and forecast date. Save/share a compact card; no invented times or claimed ideal tide without validated break context. If coverage is missing, fall back to a public forecast link. | 1 |
| Surf-log receipt + quick log | After a successful first log, show earned rewards; on future journal use, give the quick-log template | XP and badges earned now, plus a low-friction way to log the next surf. Private by default; no duplicate awards. | 1 (reuse) |
| Free one-break Watch | After checking a forecast or saving a public break; one opt-in action, tied to that break | The existing alert at that break under the existing rules and preferences. Not an additional send stream. | 2 |
| Home-break Weekend Snapshot | After a saved or repeated break check, while forecast is fresh | Two useful windows for that one break or an honest “nothing clear.” Does not rank routes or compare ten breaks. | 2 |
| Board Match Lite | After adding one or more boards and viewing a forecast | One recommendation from boards they own with one reason, only when known board data and conditions support it. Otherwise show a short board-selection checklist. No new points. | 3 |
| Surf Replay | After enough real logged surfs to make a useful comparison | A private “what worked last time” card using actual logs; keep facts separate from stale forecasts. No deep personalization from sparse input. | 3 |
| Pro Before Work / Weekend Swell Chase | After the surfer has used the free value and subsequently returns independently, on a relevant comparison/route action, for an account verified free and eligible | Compare reachable breaks, leave-by time, backup or skip. Show the current lowest-priced eligible store offer from live configuration. No forced upsell, invented discount, manual Pro grants or second paywall in onboarding. | After free value works |

Don't relaunch the five-log free-month giveaway. Avoid sign-up requirements solely to see a useful free forecast if the existing product permits it; save/earn and any marketing participation use the appropriate verified account and permissions. An organic return cannot be assumed from an unidentified foreground.

## Delivery and evidence
- First value: allowlisted, intentional action → deterministic eligibility check → at most one contextual inline card. No learned slot required. Use an atomic per-account offer/edition receipt where a claim or one-time card is recorded.
- Win-back: pick one relevant free tool, not a generic XP bonus. Previously active users whose activity drops can be reviewed separately. If no in-app view, hold outreach until preferences and campaign approval permit it; reuse existing notification rails, one contact per week across channels, no email fallback from a missed push. With no action in two hours, use a different eligible slot next week, not a second message now. Forecast timeliness and explicit quiet hours win over guesses.
- Record eligible impressions, verified claims/use, next meaningful return (24 hours and 7 days), and provider-verified paid starts separately. Do not count an email open, anonymous social like or clock tick as use. Report numbers alongside denominators and keep unverified outcomes blank.
- Start on one verified public break. Run fixture and device QA for missing/stale tide data, timezone/DST, no consent, offline log and account changes, duplicate earn/claim, real use event and purchase eligibility. Launch as a small cohort only after QA. Same-account control when there is enough volume; otherwise use directional evidence only.
- Gates: direct claim/usage works and does not double-award; then improved return vs comparison; then incremental paid net revenue. App minutes are not a launch prerequisite. Do not block the day-one free offer on three weeks of timing.

Verified code references: lib/gamification/constants.ts; lib/gamification/badge-service.ts; native src/hooks/use-badges.ts; lib/services/noaa-coops/; existing saved-break alert pipeline.
