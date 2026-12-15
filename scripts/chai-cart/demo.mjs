import { previewChaiCart } from "./planner.mts";

const LA = "America/Los_Angeles";
const contact = (contactId, interests = [], extras = {}) => ({
  contactId, consent: true, preferredChannel: "email", email: { optedIn: true, verifiedAddress: true }, confirmedTimeZone: LA, billing: "verified_free", interests, ...extras,
});
const hit = (contactId, eventId, timestamp, kind, extras = {}) => ({
  contactId, eventId, timestamp, kind, verifiedIdentity: true, evidence: "human",
  ...(kind === "visit" ? { surface: "web", channelEntry: "organic", entryVerified: true } : {}),
  ...(kind === "app_open" || kind === "native_intent" ? { surface: "native", channelEntry: "direct", entryVerified: true } : {}),
  ...extras,
});

const contacts = [
  contact("demo-dawn", ["one_break_alert"]),
  contact("demo-weekend", ["local_surf_plan"], { preferredChannel: "native_push",
    nativePush: { optedIn: true, permissionGranted: true, activeRegistration: true } }),
  contact("demo-new"),
  contact("demo-opt-out", [], { suppressed: true }),
  contact("demo-no-time-zone", [], { confirmedTimeZone: undefined }),
];
const touches = [
  hit("demo-dawn", "d1", "2026-11-09T14:24:00Z", "app_open"),
  hit("demo-dawn", "d2", "2026-11-16T14:07:00Z", "email_reply"),
  hit("demo-dawn", "d3", "2026-11-10T14:02:00Z", "visit"),
  hit("demo-dawn", "d4", "2026-11-17T14:19:00Z", "app_open"),
  hit("demo-dawn", "d5", "2026-11-30T14:22:00Z", "email_click", { offerId: "dawn-perk", campaignChannel: "email", evidence: "scanner" }),
  hit("demo-dawn", "d6", "2026-12-01T14:26:00Z", "app_open", { channelEntry: "direct" }),
  hit("demo-weekend", "w1", "2026-11-07T17:12:00Z", "visit"),
  hit("demo-weekend", "w2", "2026-11-14T17:31:00Z", "social_comment"),
  hit("demo-weekend", "w3", "2026-12-05T17:09:00Z", "native_alert_tap", { offerId: "weekend-perk", campaignChannel: "native_push", surface: "native", messageInstanceId: "demo-notification-1" }),
  hit("demo-new", "n1", "2026-12-07T16:25:00Z", "visit"),
];
const rows = previewChaiCart({
  asOf: "2026-12-12T03:00:00Z", paidOffer: { key: "demo-offer-only", active: true }, previousWeek: "2026-11-30", currentWeek: "2026-12-07",
  contacts, touches,
  deliveries: [
    { contactId: "demo-dawn", offerId: "dawn-perk", channel: "email", status: "confirmed", timestamp: "2026-11-30T14:00:00Z", week: "2026-11-30", slot: 6 },
    { contactId: "demo-weekend", offerId: "weekend-perk", channel: "native_push", messageInstanceId: "demo-notification-1", status: "confirmed", timestamp: "2026-12-05T17:00:00Z", week: "2026-11-30", slot: 129 },
  ],
});

const labels = {
  suppressed: "Suppressed", needs_confirmed_timezone: "Needs time zone", dry_run_candidate: "Preview only",
  not_enough_signal: "Not enough timing evidence", not_assessed: "Not assessed", not_sent: "No perk sent",
  no_action_within_2h: "No action within 2h", acted_within_2h: "Acted within 2h",
  email: "Email", native_push: "Native push", no_eligible_channel: "No eligible channel",
  current_week_claimed: "This week already reserved",
};
const output = rows.map(row => ({
  "Sample contact": row.contactId, "Time zone": row.timeZone ?? "—", "Best time": row.bestTime ?? "—",
  "Next weekly slot": row.nextTime ?? "—", "Last week": labels[row.lastWeek] ?? row.lastWeek, "Next channel": labels[row.proposedChannel] ?? "—",
  "Free perk": row.freePerk?.replaceAll("_", " ") ?? "—", "Paid candidate": row.paidCandidate ? "Review" : "—",
  "Status": labels[row.status] ?? row.status,
}));
if (process.argv.includes("--csv")) {
  const quote = value => '"' + String(value).replaceAll('"', '""') + '"';
  const row = values => values.map(quote).join(",");
  console.log(row(Object.keys(output[0])));
  for (const item of output) console.log(row(Object.values(item)));
} else {
  console.log("Quiver Chai Cart • synthetic dry run • no messages sent");
  console.table(output);
}
