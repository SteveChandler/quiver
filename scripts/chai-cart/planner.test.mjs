import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { previewChaiCart } from "./planner.mts";

const id = "opaque";
const contact = { contactId: id, consent: true, preferredChannel: "email", email: { optedIn: true, verifiedAddress: true }, confirmedTimeZone: "America/Los_Angeles", billing: "verified_free",
  interests: ["one_break_alert"] };
const event = (eventId, timestamp, kind, extras = {}) => ({
  contactId: id, eventId, timestamp, kind, verifiedIdentity: true, evidence: "human",
  ...(kind === "visit" ? { surface: "web", channelEntry: "organic", entryVerified: true } : {}),
  ...(kind === "app_open" || kind === "native_intent" ? { surface: "native", channelEntry: "direct", entryVerified: true } : {}),
  ...extras,
});
const mon = [
  event("a", "2026-11-16T14:11:00Z", "email_reply"),
  event("b", "2026-11-23T14:25:00Z", "visit"),
];
const tue = [
  event("c", "2026-11-17T14:11:00Z", "app_open"),
  event("d", "2026-11-24T14:25:00Z", "app_open"),
];
const delivery = { contactId: id, offerId: "perk", channel: "email", status: "confirmed", timestamp: "2026-11-30T14:00:00Z", week: "2026-11-30", slot: 6 };
const draft = opts => previewChaiCart({
  asOf: "2026-12-12T03:00:00Z", paidOffer: { key: "demo-offer-only", active: true }, previousWeek: "2026-11-30", currentWeek: "2026-12-07",
  contacts: [contact], touches: [...mon, ...tue], deliveries: [], ...opts,
})[0];

test("weights signals, returns the best time and the requested interest, never says not sent failed", () => {
  const r = draft();
  assert.equal(r.bestTime, "Mon 06:00");
  assert.equal(r.nextTime, "Mon 06:00");
  assert.equal(r.lastWeek, "not_sent");
  assert.equal(r.freePerk, "one_break_alert");
});

test("dedup, scanner, email open, unofficial subscription and unlinked social exclusions", () => {
  const noise = [
    ...Array.from({ length: 15 }, (_, i) => event("spam" + i, "2026-11-17T14:20:00Z", "app_open")),
    event("open", "2026-11-24T14:09:00Z", "email_open"),
    event("scanner", "2026-11-24T14:09:00Z", "email_click", { evidence: "scanner" }),
    event("unknown", "2026-11-24T14:09:00Z", "social_comment", { verifiedIdentity: false }),
    event("not-billing", "2026-11-24T14:09:00Z", "subscription"),
    event("campaign", "2026-11-24T14:09:00Z", "email_reply", { offerId: "other" }),
  ];
  assert.deepEqual(draft({ touches: [...noise, ...tue, ...mon, ...mon] }), draft());
});

test("DST matches locally equivalent hours and timing needs two distinct dates", () => {
  const events = [event("first", "2026-10-26T13:13:00Z", "app_open"), event("last", "2026-11-02T14:12:00Z", "visit")];
  assert.equal(draft({ touches: events }).bestTime, "Mon 06:00");
  assert.equal(draft({ touches: [events[0], { ...events[0], eventId: "same" }] }).status, "not_enough_signal");
});

test("past retention window and future records do not affect profiles", () => {
  assert.equal(draft({ touches: [
    mon[0],
    event("old", "2026-08-10T13:10:00Z", "email_reply"),
    event("future", "2026-12-14T14:10:00Z", "email_reply"),
    event("nonutc", "2026-11-23T06:00:00-08:00", "email_reply"),
  ] }).status, "not_enough_signal");
});

test("missing response rotates the next weekly slot but no alternate holds", () => {
  const r = draft({ deliveries: [delivery] });
  assert.equal(r.lastWeek, "no_action_within_2h");
  assert.equal(r.nextTime, "Tue 06:00");
  assert.equal(draft({ deliveries: [delivery], touches: mon }).status, "no_alternate_slot");
});

test("positive two-hour response must be human and match the offer", () => {
  const e = event("acted", "2026-11-30T15:59:59Z", "email_reply", { offerId: "perk", campaignChannel: "email" });
  assert.equal(draft({ deliveries: [delivery], touches: [...mon, e] }).lastWeek, "acted_within_2h");
  assert.equal(draft({ deliveries: [delivery], touches: [...mon, { ...e, timestamp: "2026-11-30T16:00:00Z" }] }).lastWeek, "no_action_within_2h");
  assert.equal(draft({ deliveries: [delivery], touches: [...mon, { ...e, offerId: "another" }] }).lastWeek, "no_action_within_2h");
  assert.equal(draft({ deliveries: [delivery], touches: [...mon, { ...e, evidence: "scanner" }] }).lastWeek, "no_action_within_2h");
});

test("open window does not mark a miss or retry; current-week sent always holds", () => {
  assert.equal(draft({ asOf: "2026-11-30T15:00:00Z", deliveries: [delivery] }).status, "awaiting_response_window");
  const r = draft({ deliveries: [delivery, { ...delivery, week: "2026-12-07" }] });
  assert.equal(r.status, "current_week_claimed");
  assert.equal(r.nextTime, null);
});

test("paid candidate requires attributable organic return after the two-hour window and verified free account", () => {
  const returnEvent = event("return", "2026-11-30T18:00:00Z", "app_open", { channelEntry: "direct" });
  const replay = { touches: [...mon, returnEvent], deliveries: [delivery] };
  assert.equal(draft(replay).paidCandidate, true);
  assert.equal(draft({ ...replay, contacts: [{ ...contact, billing: "unknown" }] }).paidCandidate, false);
  assert.equal(draft({ ...replay, touches: [...mon, { ...returnEvent, channelEntry: "unknown" }] }).paidCandidate, false);
  assert.equal(draft({ ...replay, touches: [...mon, { ...returnEvent, offerId: "perk" }] }).paidCandidate, false);
  assert.equal(draft({ ...replay, paused: true }).paidCandidate, false);
});

test("opt-out, lack of opt-in, invalid timezone, and pause all stop proposals", () => {
  for (const extra of [{ consent: false }, { suppressed: true }, { confirmedTimeZone: "UTC fake" }]) {
    const row = draft({ contacts: [{ ...contact, ...extra }] });
    assert.equal(row.bestTime, null);
    assert.equal(row.freePerk, null);
  }
  assert.equal(draft({ paused: true }).status, "paused");
  assert.equal(draft({ paused: true }).nextTime, null);
});

test("duplicate/conflicting event or offer logs fail closed and ties are stable", () => {
  assert.equal(draft({ touches: [...mon, { ...mon[0], kind: "app_open" }] }).status, "conflicting_events");
  assert.equal(draft({ deliveries: [delivery, delivery] }).status, "conflicting_delivery_ledger");
  const ties = [...mon.map(e => ({ ...e, kind: "app_open", surface: "native", channelEntry: "direct", entryVerified: true })), ...tue].reverse();
  assert.equal(draft({ touches: ties }).bestTime, "Mon 06:00");
});

test("CLI yields complete synthetic CSV with distinct no-send and acted outcomes", () => {
  const cli = fileURLToPath(new URL("./demo.mjs", import.meta.url));
  const output = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", cli, "--csv"], { encoding: "utf8" });
  assert.equal(output.status, 0, output.stderr);
  assert.equal(output.stdout.trim().split("\n").length, 6);
  assert.match(output.stdout, /"demo-dawn".*"No action within 2h"/);
  assert.match(output.stdout, /"demo-weekend".*"Acted within 2h"/);
  assert.match(output.stdout, /"demo-new".*"No perk sent"/);
});

const nativeContact = { ...contact, preferredChannel: "native_push",
  nativePush: { optedIn: true, permissionGranted: true, activeRegistration: true } };
const nativeDelivery = { ...delivery, channel: "native_push", messageInstanceId: "verified-message-1" };
const verifiedTap = event("native-tap", "2026-11-30T14:10:00Z", "native_alert_tap",
  { surface: "native", offerId: "perk", campaignChannel: "native_push", messageInstanceId: "verified-message-1" });

test("only explicit eligible native push is proposed; app telemetry cannot opt in or trigger email fallback", () => {
  assert.equal(draft({ contacts: [nativeContact] }).proposedChannel, "native_push");
  for (const state of [{ optedIn: false }, { permissionGranted: false }, { activeRegistration: false }, { suppressed: true }]) {
    const r = draft({ contacts: [{ ...nativeContact, nativePush: { ...nativeContact.nativePush, ...state } }] });
    assert.equal(r.bestTime, "Mon 06:00");
    assert.equal(r.status, "no_eligible_channel");
    assert.equal(r.proposedChannel, null);
  }
  assert.equal(draft({ contacts: [{ ...nativeContact, preferredChannel: undefined }] }).proposedChannel, null);
});

test("current-week claim uses the account, blocks both channels, and applies even to failed attempts", () => {
  for (const status of ["queued", "attempted", "failed", "unknown", "confirmed"]) {
    const claimed = { ...nativeDelivery, status, week: "2026-12-07" };
    const r = draft({ contacts: [contact], deliveries: [claimed] });
    assert.equal(r.status, "current_week_claimed");
    assert.equal(r.proposedChannel, null);
  }
});

test("native intent is an allowlisted authenticated first-party organic signal only", () => {
  const intent = (id2, timestamp, extras) => event(id2, timestamp, "native_intent", {
    nativeIntent: "alert_rule_created", ...extras,
  });
  const intended = [
    intent("i1", "2026-11-17T14:08:00Z"),
    intent("i2", "2026-11-24T14:09:00Z"),
  ];
  assert.equal(draft({ touches: [...mon, ...intended] }).bestTime, "Tue 06:00");
  for (const extra of [{ nativeIntent: "subscription_clicked" }, { surface: "web" }, { verifiedIdentity: false },
    { channelEntry: "unknown" }, { channelEntry: "campaign" }, { entryVerified: false }]) {
    assert.equal(draft({ touches: [...mon, ...intended.map(e => ({ ...e, ...extra }))] }).bestTime, "Mon 06:00");
  }
});

test("matched native tap or neutral first-party engagement credits the originating delivery only", () => {
  const opts = { contacts: [nativeContact], deliveries: [nativeDelivery] };
  assert.equal(draft({ ...opts, touches: [...mon, verifiedTap] }).lastWeek, "acted_within_2h");
  const neutral = { ...verifiedTap, kind: "perk_engaged", surface: "web" };
  assert.equal(draft({ ...opts, touches: [...mon, neutral] }).lastWeek, "acted_within_2h");
  for (const extra of [{ evidence: "scanner" }, { verifiedIdentity: false }, { offerId: "other" },
    { surface: "web" }, { campaignChannel: "email" }, { messageInstanceId: "unmatched" },
    { messageInstanceId: undefined }, { messageInstanceId: "not safe" }]) {
    assert.equal(draft({ ...opts, touches: [...mon, { ...verifiedTap, ...extra }] }).lastWeek, "no_action_within_2h");
  }
  assert.equal(draft({ contacts: [contact], deliveries: [delivery], touches: [...mon, verifiedTap] }).lastWeek,
    "no_action_within_2h");
});

test("provider attempt is not confirmed receipt or a failed perk", () => {
  assert.equal(draft({ deliveries: [{ ...nativeDelivery, status: "attempted" }], touches: [...mon, verifiedTap] }).lastWeek,
    "held_conflict");
  assert.equal(draft({ deliveries: [{ ...nativeDelivery, status: "failed" }] }).lastWeek, "not_sent");
  assert.equal(draft({ deliveries: [{ ...nativeDelivery, messageInstanceId: undefined }] }).lastWeek, "held_conflict");
});

test("paid review requires positively classified organic entry, verified free, active configured offer and no prior show", () => {
  const returned = event("returned", "2026-11-30T18:00:00Z", "app_open");
  const replay = { contacts: [nativeContact], deliveries: [nativeDelivery], touches: [...mon, returned] };
  assert.equal(draft(replay).paidOfferKey, "demo-offer-only");
  for (const extra of [{ channelEntry: "unknown" }, { channelEntry: "campaign" }, { entryVerified: false },
    { campaignChannel: "native_push" }, { offerId: "perk" }, { messageInstanceId: "verified-message-1" },
    { surface: "web" }]) {
    assert.equal(draft({ ...replay, touches: [...mon, { ...returned, ...extra }] }).paidOfferKey, null);
  }
  assert.equal(draft({ ...replay, paidOffer: undefined }).paidCandidate, false);
  assert.equal(draft({ ...replay, paidOffer: { key: "demo-offer-only", active: false } }).paidCandidate, false);
  assert.equal(draft({ ...replay, contacts: [{ ...nativeContact, paidOfferAlreadyShown: true }] }).paidCandidate, false);
});
