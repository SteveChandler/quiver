# Android Install Attribution Runbook

## Contract

Scope: this runbook covers the `/android-beta` path, which invite, partner,
redeem and tester journeys still use. Since 2026-12-03 public Android journeys
go to the Google Play handoff page in every country; see "Android destination"
in `docs/WEB_APP_HANDOFF_GO_HOST.md`.

The `/android-beta` acquisition path keeps Google Group membership, closed-test
opt-in, attributed install, first open, and authenticated join as separate
evidence stages. After the existing handoff is unlocked, the page requests a
30-day link from `POST /api/install-attribution/issue`. The Play URL contains
only a 32-byte base64url token as its `referrer`.

The server stores only the token's SHA-256 hash. The referrer contains no email
address, Quiver or Google user ID, native install ID, coordinate, precise
timestamp, arbitrary UTM value, IP address, or user agent, and redemption
returns lifecycle dates only. Token lifecycle and audit rows retain exact
server timestamps for expiry, replay protection, and operations, but those
timestamps are not tied to PII, a device, or an account identity.

Native redeems through `POST /api/install-attribution/redeem` with:

```json
{
  "token": "<43-character base64url token>",
  "redemptionId": "<43-character base64url retry key>"
}
```

`redemptionId` is a cryptographically random retry key for this redemption,
not a native install identifier. Native must persist it before the first
request and reuse it after a timeout or lost response.

Successful responses use:

```json
{
  "outcome": "attributed",
  "retryable": false,
  "attribution": {
    "source": "landing_hero",
    "surface": "landing-page",
    "placement": "hero_primary",
    "campaign": "app_first_v1",
    "createdOn": "2026-07-25",
    "expiresOn": "2026-08-24"
  }
}
```

Unknown, malformed, expired, or different-key replay responses are HTTP 200
with `outcome: "unattributed_terminal"`. Transient resolution failures are HTTP
200 with `outcome: "unattributed_retryable"`. The static rate limiter may
return 429; native treats it as retryable and never blocks launch. Every route
and Next header path is `private, no-store, no-cache, must-revalidate`.

## Analytics and identity

Web and native both identify PostHog people with the Supabase Auth user ID:
web uses `identifyPostHogUser(user.id)` and native uses the same `user.id`
through its PostHog bridge. The durable authenticated join event is
`native_install_attribution_joined`; it is not anonymous-allowed or pre-auth.
Its metadata is limited to source, surface, placement, campaign, created-on,
expires-on, attribution outcome, and the existing native install ID.

Use this implemented funnel:

1. `android_waitlist_cta_click`
2. `android_install_cta_click`
3. `native_app_first_open`
4. `native_install_attribution_joined`
5. `first_session_logged`

`app_handoff_link_opened` remains an implemented route event, but it has not
been observed in live PostHog and must not be used as rollout evidence until
production telemetry confirms it.

## Rollout

1. Review `20260725200000_create_install_attribution_tokens.sql`.
2. Obtain migration approval under `docs/MIGRATION_SAFETY.md`; back up first.
3. Apply the migration through the tracked production owner connection.
4. Regenerate `types/database.generated.ts` from the applied schema.
5. Deploy web issue/redeem routes and the Android handoff together.
6. Validate the browser flow and Android simulator contract.
7. Redemption and issuance are live in production. Both env controls were
   `true` when they were retired in Nov 2026; the routes are now always on.

## Rollback

There is no env switch any more. To stop issuing tokens, ship a change that
returns the ordinary Play listing from `/api/install-attribution/issue`. Keep
`/api/install-attribution/redeem` live until either the 30-day token lifetime
passes or the monitoring query reports zero live tokens, and only then stop
redemption. Stopping redemption first strands issued tokens and prevents the
required drain.

## Monitoring

The audit contains only a 12-character token-hash prefix, action, outcome, and
server timestamp. It intentionally excludes IP, user agent, auth identity, and
device identity.

```sql
SELECT
  date_trunc('hour', created_at) AS hour,
  action,
  outcome,
  count(*) AS attempts
FROM public.install_attribution_audit
WHERE created_at >= now() - interval '24 hours'
GROUP BY 1, 2, 3
ORDER BY 1 DESC, 2, 3;
```

```sql
SELECT
  count(*) FILTER (WHERE consumed_at IS NULL AND expires_at > now()) AS live,
  count(*) FILTER (WHERE consumed_at IS NOT NULL) AS consumed,
  count(*) FILTER (WHERE consumed_at IS NULL AND expires_at <= now()) AS expired
FROM public.install_attribution_tokens;
```

Alert when redemption `unavailable` exceeds 10% over an hour with at least 20
attempts, when issue-route 5xx exceeds 2%, or when
`native_install_attribution_joined` disappears while
`android_install_cta_click` continues. Simulator validation plus production
monitoring is the normal release gate; use a physical device only for a defect
that the simulator and production telemetry cannot represent.

## Retention

Expired unconsumed rows and consumed rows older than the approved analytics
retention window may be deleted by a separately reviewed cleanup change. This
migration intentionally creates no unapproved production cron or destructive
operation.
