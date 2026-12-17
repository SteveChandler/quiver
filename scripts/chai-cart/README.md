# Chai Cart local prototype

Quiver's weekly surf-perk offer, evaluated without sending. The dashboard describes
**observed engagement times**, not the recipient's free time. No dependency install,
account connection, production access, email client, social DM, billing call or job
scheduler is involved. The CLI cannot read contact records from a file; it prints
five hard-coded fictional contacts.

## Status (2026-12-15)

Planning draft. Nothing here sends, schedules or collects. Two parts of the
contract below describe client work that is not built:

- No app writes `native_app_foreground`. The SQL files keep the event name, so
  the foreground columns stay empty. Native visit measurement
  (`docs/native-analytics-visit-measurement.md`) is the planned replacement.
- No app handles a `chai_cart_perk` push, and no sender exists.

```sh
node --disable-warning=ExperimentalWarning scripts/chai-cart/demo.mjs
node --disable-warning=ExperimentalWarning scripts/chai-cart/demo.mjs --csv
node --disable-warning=ExperimentalWarning --test scripts/chai-cart/planner.test.mjs
```

## Replay contract

- Require campaign opt-in, a confirmed IANA timezone, opaque canonical Quiver ID
  and no global suppression before scoring. Require explicit email opt-in and
  verified address for email eligibility; explicit campaign push opt-in, OS
  permission and active registration for native push eligibility. Honor selected
  channel suppression, and never choose the other channel as a fallback. Never infer identity from a
  social handle, anonymous cookie, untrusted email reply header or IP. Unknown
  consent does not qualify; never publish contact-level rows.
- Eligible touch types: logged-in web visit (1), app open (2), verified human email
  click (3), human comment from an explicitly verified linked social account (4),
  positively sourced native `alert_rule_created`, `session_log_submit` or
  `decision_loop_completed` (5), human email reply (6), and billing-provider-confirmed
  subscription change (6). Native activity is a timing signal, not push permission.
  Never use email opens. Provider click delivery alone is not human evidence.
  Do not ingest message bodies, public comment text, minutes of location data, or
  precise surf locations. The pure replay assumes adapter warranty of those checks.
- Window: last 90 elapsed days against an explicit UTC clock. Convert to local
  weekday/hour, cap repeat volume to the strongest event per local date/hour,
  require the same slot on at least two local dates, then sort by total points,
  number of dates, and earliest Monday-first slot. Campaign-linked touches count
  only toward outcomes, not timing. Web visits, app opens and native intent need
  a positively verified direct/organic first-party entry; unknown is not organic.
  Without repeated evidence, hold.
- Select a free perk from a confirmed priority list; the prototype default is a
  generic surf log template, not a generated forecast, perk URL or alert sign-up.
- Credit a verified human email click/reply, native alert tap, or first-party
  perk action matched to the exact originating channel and offer ID in
  [confirmed receipt time, receipt time + two hours). Native additionally needs
  the exact same safe 1–64-character `message_instance_id`. The native
  `chai_cart_perk` notification carries a UUID `beach_id` and message ID;
  map only a matching, identity-verified `native_open_from_push` event with
  `notification_type=chai_cart_perk` and `surface=push_tap` to the planner's
  `native_alert_tap`. A signed-in open with no classified source is not an
  independent return. A push acknowledgment alone is not confirmed receipt.
  Hold unresolved windows. A miss advances one slot from the slot actually used,
  for the next weekly cycle only. If there's no alternate, hold. An already-served
  week never sends again, regardless of channel changes, queue or failure status.
  A known terminal failure is “not sent,” not a failed perk; pending or
  contradictory ledger records hold for reconciliation.
  Next time is a planning label, not a scheduled send timestamp.
- A confirmed free account can become a paid candidate only after a trusted
  direct/organic app open or web visit without a campaign marker, after last
  week's receipt's outcome window. Require an active configured offer key and
  no previous show. This isn't proof the free perk caused the return; the
  dry run returns an offer key for review, not a price, CTA or message.
- Tool sends are impossible in this module. A pause stops eligibility previews.

## Live lane requirements (not implemented)

Verify consent, unsubscribe/suppression, channel terms and date/region policy;
make offer copy and smallest eligible price reviewable; verify source IDs,
attribution, coverage, retention/deletion and billing parity. Use the existing
Quiver event and lifecycle infrastructure, not a new parallel email provider.
Connect allowed social APIs only with first-party opt-in identity linkage;
report unmatched commenters in aggregate. Don't turn direct/open events into
paid eligibility unless attribution has been explicitly verified. An authenticated
owner-only dashboard should never export email, social handles, raw event payloads
or production IDs into a general-purpose document or client cache.

A production scheduler needs one account/week idempotency plus retry safety,
UTC send-time resolution with DST/quiet hours and no catch-up bursts, a separate
provider-side and app-side sending stop switch, a durable experiment assignment,
checks at enqueue and send, and tests using suppressed, paid, unknown and opted-in
sandbox accounts. Add a control group before claiming that the perk drove a
return or a purchase. Until these gates are met, no job or outreach is scheduled.

### Owner-only first-party reporting
- Run the single read-only SELECT in `live-evidence.sql` against Quiver. Edit its explicit inclusive lower/exclusive upper endpoints. Feed the one JSON result array into `python3 scripts/chai-cart/render-evidence.py` locally; don't check live exports into git. The CSV uses stable opaque labels, not customer names, addresses or identifiers.
- `touch-timeline.sql` is a read-only per-account activity timeline. Start with an exact opaque label from the CSV. It returns UTC timestamps, event types and evidence quality, never reply bodies. Verified positive-price store renewals describe billing, not contemporaneous engagement. Raw email link clicks may be scanners. Social handles are not stitched and no in-app duration is inferred from gaps.
- Timing uses the highest-weight touch in each local date/hour, requires two distinct weeks in the same weekday/hour, and never uses attributed push/email opens for timing or organic-offer qualification. Compare two complete local 14-day windows for win-back review; the first-perk policy has no repeat-use or timing prerequisite.
- `first-value.mts` is a sender-free policy. The first verified forecast check, beach view, surf log or alert save for a participating account with no prior perk is an immediate contextual in-app offer candidate. First-perk and later win-back delivery are distinct; reserve first-perk eligibility atomically before showing it. Until production opt-in, suppression, ownership, ledger and deployment are verified, all results are review only and no campaign sends.

### Saved-break push outcomes
`push-outcomes.sql` reads the existing saved-break delivery ledger; it does not send or schedule anything. Refresh the UTC as-of timestamp explicitly. It counts distinct account/message pairs marked sent, then joins measured returns by exact same account and message ID within two hours. A return without a matched message is not attributable. A row marked sent is not proof of display on-device. For account timing it looks only at preceding web visits or native actions, ignores recognized prompted sources and requires one clear matching local weekday/hour across three separate dates. Compare the forecast window separately; where one message contains multiple rules, the linked window shown is for the first rule receipt. Do not shift time-sensitive alerts solely to chase inferred engagement; use explicit quiet hours or a preferred time, and only send while the forecast remains useful.
