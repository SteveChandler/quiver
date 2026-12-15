/** Standalone, no-send replay. All outputs are review candidates, not authorizations. */
const weight = {
  visit: 1,
  app_open: 2,
  native_intent: 5,
  email_click: 3,
  social_comment: 4,
  email_reply: 6,
  subscription: 6,
} as const;

type Kind = keyof typeof weight;
type Channel = "email" | "native_push";
const nativeIntents = ["alert_rule_created", "session_log_submit", "decision_loop_completed"] as const;
type NativeIntent = (typeof nativeIntents)[number];
type Perk = "local_surf_plan" | "one_break_alert" | "surf_log_template";
type Instant = string;
type Contact = {
  contactId: string;
  consent: boolean;
  // Explicit channel choice. Never substitute another channel when eligibility fails.
  preferredChannel?: Channel;
  email?: { optedIn: boolean; verifiedAddress: boolean; suppressed?: boolean };
  nativePush?: { optedIn: boolean; permissionGranted: boolean; activeRegistration: boolean; suppressed?: boolean };
  paidOfferAlreadyShown?: boolean;
  suppressed?: boolean;
  confirmedTimeZone?: string;
  interests?: readonly Perk[];
  // Only a canonical billing entitlement adapter can populate this in a future live lane.
  billing: "verified_free" | "paid_or_trial" | "unknown";
};

type Touch = {
  contactId: string;
  eventId: string;
  timestamp: Instant;
  kind: Kind | "email_open" | "native_alert_tap" | "perk_engaged";
  verifiedIdentity: boolean;
  // Verified human action, independent organic entry, or a confirmed provider event.
  evidence: "human" | "provider_confirmed" | "uncertain" | "scanner";
  surface?: "web" | "native";
  channelEntry?: "direct" | "organic" | "campaign" | "unknown";
  entryVerified?: boolean;
  nativeIntent?: NativeIntent;
  offerId?: string;
  messageInstanceId?: string;
  // For a matched first-party perk action, not for provider acceptance/open impressions.
  campaignChannel?: Channel;
};

type Delivery = {
  contactId: string;
  offerId: string;
  channel: Channel;
  status: "confirmed" | "queued" | "attempted" | "failed" | "unknown";
  messageInstanceId?: string;
  timestamp: Instant;
  slot: number;
  week: string; // Authoritative local Monday YYYY-MM-DD from delivery ledger.
};

type Replay = {
  asOf: Instant;
  currentWeek: string;
  previousWeek: string;
  contacts: readonly Contact[];
  touches: readonly Touch[];
  deliveries: readonly Delivery[];
  paused?: boolean;
  paidOffer?: { key: string; active: boolean };
};

const oneHour = 3_600_000;
const MS_90_DAYS = 90 * 24 * oneHour;
const independentEntry = (e: Touch) => e.entryVerified === true && !e.offerId && !e.campaignChannel && !e.messageInstanceId &&
  (e.channelEntry === "direct" || e.channelEntry === "organic") && e.evidence === "human";
const independentReturn = (e: Touch) => independentEntry(e) &&
  ((e.kind === "visit" && e.surface === "web") || (e.kind === "app_open" && e.surface === "native"));

function eligibleChannel(contact: Contact): Channel | null {
  if (contact.preferredChannel === "native_push") {
    const state = contact.nativePush;
    return state?.optedIn && state.permissionGranted && state.activeRegistration && !state.suppressed ? "native_push" : null;
  }
  if (contact.preferredChannel === "email") {
    const state = contact.email;
    return state?.optedIn && state.verifiedAddress && !state.suppressed ? "email" : null;
  }
  return null;
}

function safeMessageId(value?: string): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

function engagementChannel(e: Touch): Channel | null {
  if (!e.offerId || e.evidence !== "human") return null;
  if (e.kind === "email_click" || e.kind === "email_reply") return e.campaignChannel === "email" ? "email" : null;
  if (e.kind === "native_alert_tap") return e.surface === "native" && e.campaignChannel === "native_push" &&
    safeMessageId(e.messageInstanceId) ? "native_push" : null;
  if (e.kind === "perk_engaged" && (e.surface === "web" || e.surface === "native") &&
      (e.campaignChannel === "email" || (e.campaignChannel === "native_push" &&
        safeMessageId(e.messageInstanceId)))) return e.campaignChannel;
  return null;
}

function isWeighted(kind: Touch["kind"]): kind is Kind {
  return Object.hasOwn(weight, kind);
}

function timingEvidence(e: Touch): boolean {
  if (e.channelEntry === "campaign" || e.offerId || e.campaignChannel || e.messageInstanceId) return false;
  if (e.kind === "visit" || e.kind === "app_open") return independentReturn(e);
  if (e.kind === "native_intent") return independentEntry(e);
  return isWeighted(e.kind);
}
const datePart = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type Ranked = { slot: number; points: number; days: number };

function time(timestamp: Instant): number {
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(timestamp)
    ? Date.parse(timestamp) : Number.NaN;
}

function calendar(timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", hourCycle: "h23" });
}

function keys(ts: string, fmt: Intl.DateTimeFormat) {
  const fields = Object.fromEntries(fmt.formatToParts(new Date(ts)).map(x => [x.type, x.value]));
  return { day: `${fields.year}-${fields.month}-${fields.day}`,
    slot: ((datePart.indexOf(fields.weekday) + 6) % 7) * 24 + Number(fields.hour) };
}

function ranked(events: readonly Touch[], fmt: Intl.DateTimeFormat): Ranked[] {
  const bins = new Map<number, Map<string, number>>();
  for (const e of events) {
    if (!isWeighted(e.kind) || !timingEvidence(e)) continue;
    const { day, slot } = keys(e.timestamp, fmt);
    const days = bins.get(slot) ?? new Map<string, number>();
    // One strongest touch per local date-and-hour; don't let noisy opens or refreshes dominate.
    days.set(day, Math.max(days.get(day) ?? 0, weight[e.kind]));
    bins.set(slot, days);
  }
  return [...bins.entries()]
    .map(([slot, days]) => ({ slot, days: days.size, points: [...days.values()].reduce((a, b) => a + b, 0) }))
    .filter(x => x.days >= 2)
    .sort((a, b) => b.points - a.points || b.days - a.days || a.slot - b.slot);
}

function slotName(slot: number | undefined): string | null {
  return slot === undefined ? null : `${DAYS[Math.floor(slot / 24)]} ${String(slot % 24).padStart(2, "0")}:00`;
}

function accepted(e: Touch): boolean {
  if (!e.verifiedIdentity) return false;
  if (e.kind === "subscription") return e.evidence === "provider_confirmed";
  if (e.evidence !== "human") return false;
  if (e.kind === "native_intent") return e.surface === "native" && nativeIntents.some(intent => intent === e.nativeIntent);
  if (e.kind === "native_alert_tap" || e.kind === "perk_engaged") return engagementChannel(e) !== null;
  return isWeighted(e.kind);
}

export function previewChaiCart(input: Replay) {
  const now = time(input.asOf);
  const first = now - MS_90_DAYS;
  if (!Number.isFinite(now)) throw new Error("asOf must use a UTC timestamp");
  const monday = (day: string) => /^\d{4}-\d\d-\d\d$/.test(day) && new Date(day + "T00:00:00Z").getUTCDay() === 1;
  if (!monday(input.currentWeek) || !monday(input.previousWeek) ||
      Date.parse(input.currentWeek) - Date.parse(input.previousWeek) !== 7 * 24 * oneHour) {
    throw new Error("Weeks must be consecutive Mondays");
  }

  type LastWeek = "not_sent" | "pending" | "acted_within_2h" | "no_action_within_2h" | "held_conflict";
  const seen = new Set<string>();
  const conflicts = new Set<string>();
  const eventsByIdentity = new Map<string, Map<string, Touch>>();
  for (const e of input.touches) {
    const ts = time(e.timestamp);
    if (!accepted(e) || !(ts >= first && ts <= now) || !e.eventId) continue;
    const personEvents = eventsByIdentity.get(e.contactId) ?? new Map<string, Touch>();
    const prior = personEvents.get(e.eventId);
    if (prior && (prior.timestamp !== e.timestamp || prior.kind !== e.kind ||
        prior.channelEntry !== e.channelEntry || prior.offerId !== e.offerId || prior.surface !== e.surface ||
        prior.entryVerified !== e.entryVerified || prior.nativeIntent !== e.nativeIntent ||
        prior.campaignChannel !== e.campaignChannel || prior.messageInstanceId !== e.messageInstanceId)) {
      conflicts.add(e.contactId);
    } else {
      personEvents.set(e.eventId, e);
      eventsByIdentity.set(e.contactId, personEvents);
    }
  }

  return [...input.contacts].sort((a, b) => a.contactId.localeCompare(b.contactId, "en-US")).map(contact => {
    if (!contact.contactId || seen.has(contact.contactId)) throw new Error("Duplicate or empty contact ID");
    seen.add(contact.contactId);
    const noProfile = (status: string) => ({ contactId: contact.contactId, timeZone: null, bestTime: null,
      nextTime: null, lastWeek: "not_assessed" as const, lastChannel: null, proposedChannel: null,
      freePerk: null, paidCandidate: false, paidOfferKey: null, status });
    if (!contact.consent || contact.suppressed) return noProfile("suppressed");
    if (!contact.confirmedTimeZone) return noProfile("needs_confirmed_timezone");
    let fmt: Intl.DateTimeFormat;
    try { fmt = calendar(contact.confirmedTimeZone); } catch { return noProfile("needs_confirmed_timezone"); }
    if (conflicts.has(contact.contactId)) return noProfile("conflicting_events");

    const history = [...(eventsByIdentity.get(contact.contactId)?.values() ?? [])];
    const slots = ranked(history, fmt);
    const channel = eligibleChannel(contact);
    const last = input.deliveries.filter(d => d.contactId === contact.contactId && d.week === input.previousWeek);
    const validEntry = last.length === 1 && !!last[0].offerId && Number.isInteger(last[0].slot) &&
      (last[0].channel === "email" || (last[0].channel === "native_push" && safeMessageId(last[0].messageInstanceId))) &&
      last[0].slot >= 0 && last[0].slot < 168 && time(last[0].timestamp) >= first && time(last[0].timestamp) <= now;
    // Any claimed, queued, attempted, or completed record means no reroute or automatic fallback this week.
    const currentCount = input.deliveries.filter(d => d.contactId === contact.contactId && d.week === input.currentWeek).length;
    const lastDelivery = validEntry && last[0].status === "confirmed" ? last[0] : null;
    const cutoff = lastDelivery ? time(lastDelivery.timestamp) + 2 * oneHour : 0;
    const related = lastDelivery ? history.some(e => e.offerId === lastDelivery.offerId &&
      engagementChannel(e) === lastDelivery.channel &&
      (lastDelivery.channel !== "native_push" || e.messageInstanceId === lastDelivery.messageInstanceId) &&
      time(e.timestamp) >= time(lastDelivery.timestamp) && time(e.timestamp) < cutoff) : false;
    const lastWeek: LastWeek = lastDelivery
      ? related ? "acted_within_2h" : now < cutoff ? "pending" : "no_action_within_2h"
      : last.length && !(validEntry && last[0].status === "failed") ? "held_conflict" : "not_sent";
    // Rotate from the slot actually used, with stable ties and wraparound. Never retry within a send week.
    const priorIndex = lastDelivery ? slots.findIndex(x => x.slot === lastDelivery.slot) : -1;
    const next = lastWeek === "no_action_within_2h"
      ? slots.length > 1 ? slots[(priorIndex + 1) % slots.length] : undefined
      : slots[0];
    const status = input.paused ? "paused" : currentCount ? "current_week_claimed"
      : lastWeek === "held_conflict" ? "conflicting_delivery_ledger" : lastWeek === "pending" ? "awaiting_response_window"
      : !channel ? "no_eligible_channel" : !slots.length ? "not_enough_signal" : !next ? "no_alternate_slot" : "dry_run_candidate";
    const candidate = status === "dry_run_candidate";
    const offer = input.paidOffer;
    const paidCandidate = !input.paused && channel !== null && currentCount === 0 && lastDelivery !== null &&
      contact.billing === "verified_free" && !contact.paidOfferAlreadyShown && offer?.active === true &&
      !!offer.key.trim() && history.some(e => independentReturn(e) && time(e.timestamp) >= cutoff);
    return {
      contactId: contact.contactId, timeZone: contact.confirmedTimeZone, bestTime: slotName(slots[0]?.slot),
      nextTime: candidate ? slotName(next?.slot) : null, lastWeek, lastChannel: lastDelivery?.channel ?? null,
      proposedChannel: candidate ? channel : null,
      freePerk: candidate ? contact.interests?.[0] ?? "surf_log_template" : null,
      paidCandidate, paidOfferKey: paidCandidate ? offer.key : null,
      status,
    };
  });
}
