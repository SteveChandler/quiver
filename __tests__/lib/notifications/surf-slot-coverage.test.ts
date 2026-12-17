/**
 * @jest-environment node
 */

// One surf push a day: every registry type is either a surf push that takes the worker's slot
// (surfAlertPriority) or is exempt for a stated reason. A new type fails here until someone classifies it.
import { NOTIFICATION_REGISTRY } from "@/lib/notifications/registry";

const SURF_TYPES: readonly string[] = ["daily_call", "forecast_alert", "swell_watch", "weekend_window"];

const EXEMPT_TYPES: Readonly<Record<string, string>> = {
  like: "Social activity, not a surf call.",
  follow: "Social activity, not a surf call.",
  watched_call_update: "No producer since watched calls stopped pushing; only already queued rows deliver.",
  trial_ending: "Billing notice.",
  log_session_nudge: "Asks the surfer to log a session that already happened.",
  watch_session_ready: "Watch session sync result.",
  watch_session_needs_beach: "Watch session sync result.",
  weekly_streak_reminder: "Engagement reminder, not a surf call.",
  water_quality: "Rain and water-quality safety advisory; stays outside the surf slot (Steven, 2026-12-17).",
  daily_digest: "Disabled: no channels.",
  home_break_ask: "Onboarding question.",
  admin_test: "Admin test send.",
  admin_broadcast: "Admin broadcast.",
};

type SlotEntry = { surfAlertPriority?: number };

/** Each way the registry breaks the classification, one line per type. */
function slotCoverageProblems(registry: Readonly<Record<string, SlotEntry>>): string[] {
  const problems: string[] = [];
  for (const [type, entry] of Object.entries(registry)) {
    const surf = SURF_TYPES.includes(type);
    const exempt = Object.hasOwn(EXEMPT_TYPES, type);
    if (!surf && !exempt) problems.push(`${type}: unclassified`);
    if (surf && exempt) problems.push(`${type}: both surf and exempt`);
    if (surf && entry.surfAlertPriority === undefined) problems.push(`${type}: surf type without surfAlertPriority`);
    if (exempt && entry.surfAlertPriority !== undefined) problems.push(`${type}: exempt type with surfAlertPriority`);
  }
  for (const type of [...SURF_TYPES, ...Object.keys(EXEMPT_TYPES)]) {
    if (!Object.hasOwn(registry, type)) problems.push(`${type}: classified but not in the registry`);
  }
  return problems;
}

const registry = NOTIFICATION_REGISTRY as Readonly<Record<string, SlotEntry>>;

describe("one-surf-push-a-day slot coverage", () => {
  it("classifies every registry type as a slot-taking surf push or an exempt type", () => {
    expect(slotCoverageProblems(registry)).toEqual([]);
  });

  it("gives every exemption a one-line reason", () => {
    for (const reason of Object.values(EXEMPT_TYPES)) {
      expect(reason.trim()).not.toBe("");
      expect(reason).not.toContain("\n");
    }
  });

  it("fails for a new registry type until someone classifies it", () => {
    expect(slotCoverageProblems({ ...registry, surf_report: { surfAlertPriority: 1 } }))
      .toEqual(["surf_report: unclassified"]);
  });

  it("fails for a surf type that loses its priority, or an exempt type that gains one", () => {
    expect(slotCoverageProblems({
      ...registry,
      swell_watch: {},
      water_quality: { surfAlertPriority: 1 },
    })).toEqual([
      "swell_watch: surf type without surfAlertPriority",
      "water_quality: exempt type with surfAlertPriority",
    ]);
  });

  it("fails for a classified type that left the registry", () => {
    const { admin_test: _removed, ...rest } = registry;

    expect(slotCoverageProblems(rest)).toEqual(["admin_test: classified but not in the registry"]);
  });
});
