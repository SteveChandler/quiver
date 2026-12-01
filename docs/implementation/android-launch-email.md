# Android launch email (one time)

Feature key: `android-launch-email`. Campaign id: `android-launch-2026-12`.

This lane sends one email, one time, to a fixed list of existing accounts. It ships dark. It uses the managed email machinery of the lifecycle lane, but it has its own campaign, content hash, flag, list and claim.

## How it works

- `lib/mailer/android-launch-email.tsx` renders two variants with `LifecycleEmail`: `web` ("Quiver is on Google Play") and `app` ("Quiver for Android is out of testing"). It also computes `ANDROID_LAUNCH_CONTENT_HASH`. A test pins the hash.
- `public.user_android_launch_recipients` holds `user_id` and `variant`. The migration creates it empty.
- `GET /api/cron/android-launch-email?mode=dry-run|live` runs the lane. It needs the cron secret. It is not in `vercel.json`; you run it by hand.
- `mode=dry-run` calls `android_launch_email_preview` only, one page of 25 pending rows at a time. It writes nothing and calls no provider. It returns the gate result and the counts by reason. It stops after 240 s; then `complete` is `false` and the counts cover only part of the list.
- `mode=live` writes one `cron_runs` row (route `/api/cron/android-launch-email`, job `android-launch-email`) with the counts and any error. Then it repeats these steps up to the per-run cap:
  1. `claim_android_launch_email` takes the lifecycle lock. It cancels this lane's `reserved` attempts older than 5 minutes (`reservation_expired`). It checks the gate. Then it takes the next pending recipient and checks the rules. A final reason becomes a skip on the row. A deferral stamps `evaluated_at` and the row stays pending. An eligible user gets a `reserved` attempt.
  2. `begin_android_launch_email` checks the gate and the rules again. A final reason becomes a skip; a deferral keeps the row pending. It checks the payload (recipient, subject, html, text, both unsubscribe headers). Then it moves the attempt to `handoff_started`.
  3. Resend gets the email with idempotency key = attempt id.
  4. `finish_email_lifecycle` records the provider id and writes `email_send_log` (`email_type='android_launch'`). The bounce and suppression handling reads that row.
  5. Between steps 1 and 2: if the stored address is not one the provider can take, `skip_android_launch_email` cancels the reservation and records `invalid_email`. The run goes on.
  6. Between steps 1 and 2: if sending is switched off after the claim, `release_android_launch_email` cancels the reservation (`run_disabled`). The row stays pending. The run returns `status: "disabled"`.
  7. If the provider result is not clear, `mark_email_lifecycle_unknown` keeps the attempt `unknown` and turns `lifecycle_enabled` off. The run stops. Nothing retries.

Gate (run level, no row changes): `email_contact_controls.enabled` and `lifecycle_enabled` are on, an `email_campaigns` row for `android-launch-2026-12` is `approved`, inside its dates, and its `content_hash` equals the code hash.

Rules (per user, also at begin), in this order:

| Reason | Kind | Meaning |
| --- | --- | --- |
| `not_listed` | final | No recipient row. |
| `already_attempted` | final | This campaign already has a live, accepted or unknown attempt for the user. |
| `ineligible_profile` | final skip | Not a real user (`analytics_is_real_user`), deleted, `notif_email_enabled` off, or the auth email is unconfirmed or not equal to the profile email. |
| `ambiguous_identity` | final skip | More than one profile has that email. |
| `suppressed` | final skip | On `email_suppression_list`, or `user_email_prefs.email_frequency = 'off'`. |
| `paused` | final skip | `email_contact_state.paused_at` is set (reply, bounce, complaint or unsubscribe). |
| `permission_unverified` | final skip | `lifecycle_permission_verified(state)` is false or there is no state row. |
| `has_email_alert` | final skip | The user has an `alert_rules` row with `enabled AND notify_email`. |
| `unresolved_handoff` | deferral | Another email to the user has no provider id yet (for example, another lane is mid-send). |
| `recent_contact` | deferral | The user has a contact attempt (not cancelled or failed) claimed in the last 72 hours, or an `email_send_log` row sent in the last 72 hours. |
| `invalid_email` | final skip | Set by the app: the stored address is not one the provider can take. |

Final reasons the run itself returns:

- `disabled`, `campaign_unapproved`, `version_mismatch`: the gate failed. No row changes.
- `only_deferred_left`: every pending row was deferred in the last 10 minutes. Run again later.
- `in_flight`: no pending row, but a reservation or handoff of this lane is still open. Run again in 5 minutes.
- `list_done`: no pending row and nothing open. The list is finished.

Users with email alerts are left out. `claim_requested_email_alert` holds a requested condition alert for 24 hours after any contact attempt or send log row. A launch email would therefore silence the alert that the surfer asked for. These users already get email from Quiver.

How deferral works: a deferral stamps `evaluated_at` and leaves `skip_reason` empty. The claim does not take a row whose `evaluated_at` is less than 10 minutes old. It takes unchecked rows first, then the oldest deferred rows. So one run cannot loop on the same deferred rows; it stops with `only_deferred_left`. A successful claim does not change `evaluated_at`.

One email per user: the attempt uses `lifecycle_job='android_launch'` and `episode='android-launch-2026-12'`. The existing unique index `email_lifecycle_once` allows one live attempt per user. The claim runs under advisory lock 739301, as the other lanes do.

## Flags and limits

- `ANDROID_LAUNCH_EMAIL_ENABLED=true` turns on live mode. Default: off.
- `EMAIL_LIFECYCLE_ENABLED=true` is also necessary (master switch). The E2E send suppression also stops the lane.
- `ANDROID_LAUNCH_EMAIL_MAX_PER_RUN` sets the accepted emails per run: an integer from 1 to 200, default 5. The lifecycle variable `EMAIL_LIFECYCLE_MAX_PER_RUN` has no effect on this lane.
- One run also stops after 200 claims, sends included.
- Runs needed: with N eligible users and the default cap, at least ceil(N / 5) live runs, plus one run that returns `list_done`. For example, 200 eligible users need at least 41 runs. A higher cap needs fewer runs. Deferred users need more runs after their 72 hours end.
- The Resend rate limiter spaces the sends.

## Off switch

Use one of these:

- Unset `ANDROID_LAUNCH_EMAIL_ENABLED`.
- `UPDATE public.email_campaigns SET status='paused' WHERE id='android-launch-2026-12';`

## Effects on other lanes

- Each attempt counts as a contact. The lifecycle 72-hour spacing, the alert 24-hour cooldown and `daily_cap` (when set) see it.
- A launch send delays that user's next lifecycle email by at least 72 hours.
- On a day with many launch sends, lifecycle and alert emails can wait for the next day.
- The lifecycle cron (`reconcile_email_lifecycle`) also reconciles this lane: it cancels reservations older than 5 minutes, and it marks handoffs older than 5 minutes `unknown`.
- An `unknown` attempt turns `lifecycle_enabled` off. This stops lifecycle and alert email too, until someone resolves it.

## After an `unknown`

An `unknown` attempt means the app does not know if Resend accepted the email. `mark_email_lifecycle_unknown` (and `reconcile_email_lifecycle` for a handoff older than 5 minutes) turns `email_contact_controls.lifecycle_enabled` off. That stops lifecycle, alert and launch email.

The existing lifecycle docs give the rule, not a procedure: an operator resolves each unknown against provider evidence before resume, and no unknown goes back to a sendable state without independent provider evidence (`docs/implementation/email-lifecycle-startup.md`, `docs/implementation/email-automation-completion.md`). The repository has no tool or runbook for the steps. What the code allows:

1. Find the attempt: `SELECT id, user_id, handoff_at, payload->>'to' FROM public.email_contact_attempts WHERE state='unknown' AND lifecycle_job='android_launch';`
2. In Resend, look for the email to that address near `handoff_at`. Its `message_instance_id` tag equals the attempt id.
3. If Resend has the email: `SELECT public.finish_email_lifecycle('<attempt id>', '<resend email id>');`. That function accepts an `unknown` attempt. It sets `accepted` and writes the `email_send_log` row.
4. If Resend has no email: no documented procedure exists. The attempt stays `unknown`, so the user never gets this email again. `reconcile_email_lifecycle` turns `lifecycle_enabled` off again on each lifecycle run while any `unknown` lifecycle attempt exists. Steven must decide how to close it.
5. When no `unknown` attempt is left: `UPDATE public.email_contact_controls SET lifecycle_enabled=true WHERE singleton;`. Each step is a production write and needs approval.

## Known gap

The lifecycle run calls `checkGmailRepliesBeforeSend` before it sends. This lane does not. It reads `paused_at` as the last lifecycle run left it. Run the lifecycle cron shortly before a live run if fresh reply pauses matter.

## Production steps, in order

Each step is a production action. Each needs Steven's approval.

1. Apply `supabase/migrations/20261201150000_android_launch_email.sql`.
2. Insert the approved campaign row. The hash must equal `ANDROID_LAUNCH_CONTENT_HASH`:

   ```sql
   INSERT INTO public.email_campaigns(id, version, content_hash, status, owner, approved_by, approved_at, expires_at)
   VALUES ('android-launch-2026-12', 1, 'd8bfa4b2f4fab85a7692836bbdce7e9d98fe1bd4c8604d3d1628bb93f00e0df8',
     'approved', 'Steven', 'steven:approved-android-launch-mock:<YYYYMMDD>', now(), now() + interval '14 days')
   ON CONFLICT (id) DO NOTHING;
   ```

3. Load the recipient rows from the private list. Do not commit the list:

   ```sql
   INSERT INTO public.user_android_launch_recipients(user_id, variant)
   VALUES (...)  -- user id, 'web' or 'app'
   ON CONFLICT (user_id) DO NOTHING;
   ```

4. Set `ANDROID_LAUNCH_EMAIL_ENABLED=true` on the deployment.
5. Run `GET /api/cron/android-launch-email?mode=dry-run`. Check `gate` = `ok`, `listed` and the reason counts.
6. Run `GET /api/cron/android-launch-email?mode=live`. Repeat until the result shows `stopped: "list_done"`. On `in_flight` wait 5 minutes; on `only_deferred_left` wait at least 10 minutes (users with `recent_contact` wait up to 72 hours).
7. Unset `ANDROID_LAUNCH_EMAIL_ENABLED`, or set the campaign row to `retired`.

To try a skipped user again, clear the skip: `UPDATE public.user_android_launch_recipients SET skip_reason=NULL WHERE user_id=...;`.

## Rollback

Before any send:

```sql
DROP FUNCTION public.release_android_launch_email(uuid), public.skip_android_launch_email(uuid,text), public.begin_android_launch_email(uuid,jsonb), public.claim_android_launch_email(text),
  public.android_launch_email_preview(text,uuid,integer), public.android_launch_email_gate(text), public.android_launch_email_check(uuid,uuid);
DROP TABLE public.user_android_launch_recipients;
DELETE FROM public.email_campaigns WHERE id='android-launch-2026-12'
  AND NOT EXISTS (SELECT 1 FROM public.email_contact_attempts WHERE campaign_id='android-launch-2026-12');
```

After a send, keep the table, the attempts and the wider `email_send_log` CHECK. Use the off switch instead.

## Tests

- `__tests__/lib/mailer/android-launch-email.test.tsx`: exact copy, links, footer, hash pins.
- `__tests__/lib/email/android-launch-dispatcher.test.ts` and `__tests__/app/api/cron/android-launch-email.test.ts`: flags, dry run, live path, failures, cap, auth.
- `__tests__/integration/email-android-launch.sql` in `scripts/test-email-lifecycle.sh`: the SQL rules, skips and deferrals, the gate, stale reservations, release, one email per user and two overlapping claims, on a disposable local PostgreSQL.
