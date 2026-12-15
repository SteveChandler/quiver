# Private native visit measurement (staged, disabled)

The native app (`quiver-native`, behind its build flag) writes to the
authenticated `record_native_analytics_visit_event_v1` RPC. This is separate from
the weekly Chai Cart perks and does not change notifications, paywall behavior,
billing attribution, existing analytics or offer delivery. Neither switch is
enabled: the native build flag is `EXPO_PUBLIC_CHAI_CART_NATIVE_VISITS_V1` and
the server singleton `native_analytics_visit_control.enabled` defaults to
`false`. A schema migration alone will not enable collection.

## What is measured

Once authenticated, foregrounded and analytics-consent-confirmed, the phone
assigns one session UUID. It sums elapsed **foreground milliseconds** from
monotonic `performance.now()`. Wall time is stored independently as the
observed timestamp, never subtracted to estimate foreground duration. iOS
inactive and Android blur pause the timer (for example, Control Center or a
notification drawer), and an OS background transition closes the visit. A new
foreground after background gets a new ID. Mobile OS throttling can delay
lifecycle callbacks; confirm behavior on representative hardware before use.

Idle time with the app visibly active contributes to foreground time but not
product-action count. Only beach view, forecast interaction, alert rule creation,
session log submission, and decision loop completion can be linked, with their
type, observed timestamp and ordinal. There are no payload contents, searches,
location, beach identifiers, free text, advertising identifiers or device
identifiers. This does not determine how the user launched the app and is
never evidence of an organic return.

The send order is open, up to 200 allowlisted action records, then close. No
offline persistent queue or replay. Network suspension at background, a force
kill, failure, withdrawal of analytics permission, logout or account switch can
leave an opened visit without a close. Those rows report **incomplete (duration
NULL)**, not zero; even an ongoing opened visit shows incomplete until a close
is received. The report is a lower-bound set of observed records, not a complete
behavioral trace: unsupported actions, actions past the cap, and actions lost
to suspension/transport/consent can be missing. No duration is reconstructed
from the first and last recorded actions. The correct denominator for duration
averages is measured visits only; always show the measured and incomplete
counts next to duration. The privacy gate may retain historical rows while
immediately excluding opted-out accounts from these views; set and implement
a reviewed retention and deletion policy before production activation. Views
use a rolling 90-day window; a view filter is not deletion.

## Private report and contract

- `public.native_analytics_visit_report_v1`: one row per account/visit,
  platform and timestamps, nullable measured foreground ms, measurement status.
- `public.native_analytics_visit_action_report_v1`: observed action rows joined
  by **both** canonical account ID and visit ID. No client access. View access is
  only for the service role through an authenticated owner-only reporting path.
  An interactive owner dashboard is not deployed by this change.
- The RPC independently verifies the authenticated account, the default-off
  server gate and the current consent/profile. Stale sends under another
  account, actions without a visit, unrecognized types, post-close writes,
  conflicting retries and invalid time bounds cannot change data. Exact
  repeated writes are idempotent; close is immutable. Supabase derives account
  ownership from auth UID, not the session payload.

Owner report example (private service role; never run in a client or share the
user ID or visit ID externally):

```sql
SELECT v.user_id, v.visit_id, v.platform, v.opened_at, v.closed_at,
       v.measurement_status, v.foreground_ms, count(a.action_sequence) AS recorded_actions
FROM public.native_analytics_visit_report_v1 v
LEFT JOIN public.native_analytics_visit_action_report_v1 a USING (user_id, visit_id)
GROUP BY v.user_id, v.visit_id, v.platform, v.opened_at, v.closed_at,
         v.measurement_status, v.foreground_ms
ORDER BY v.opened_at DESC;
```

The migration test is `bash scripts/test-native-analytics-visit-postgres.sh`
(socket-only disposable PostgreSQL 15 cluster; optional portable
`NATIVE_VISIT_TEST_PG_BIN`). It does not use a Supabase connection or any
existing database. Native Jest fixtures cover controller, visibility hook and
wire contract. Before activation: review consent and deletion/retention; through
separate approved gates stage both switches in sandbox only; use one iOS and one
Android physical device and dedicated test accounts; compare stopwatch time
over idle, inactive/blur, background/reopen, remove permissions, auth switch,
offline and force-kill; verify owner-only rows and absence of a duration after
a lost close; confirm there is no PostHog, paywall or sender effect. No physical
or production test, deployment, build, or backfill was performed here.

## Turn on, turn off, roll back

- Migration: `supabase/migrations/20261215183000_add_native_analytics_visit_measurement.sql`.
  It adds tables, one RPC and two views. The only change to an existing object is one
  trigger on `profiles.deleted_at`, which removes an account's visits when the account is deleted.
- Limits: one account can open 500 visits in 24 hours; more return `rate_limited`. An event
  with a timestamp more than 5 minutes ahead of the server or more than 24 hours old returns
  `invalid`, so a phone with a wrong clock is absent from the report.
- Turn on (owner SQL, after the checks above): `UPDATE public.native_analytics_visit_control SET enabled = true WHERE singleton;`
  and a native build with `EXPO_PUBLIC_CHAI_CART_NATIVE_VISITS_V1=true`.
- Turn off: set `enabled = false`. The RPC then returns `disabled` and writes nothing.
- Roll back, in this order: drop the trigger `purge_native_analytics_visits_on_profile_delete`
  on `profiles` and its function, then the two views, the RPC and the three
  `native_analytics_visit*` tables. If the tables go first, account deletion fails.
