/**
 * @jest-environment node
 *
 * Registry contract tests — pin the channel/pref shape so future edits
 * surface as test failures instead of silent regressions.
 */

import { NOTIFICATION_REGISTRY, weekendWindowVariant } from "@/lib/notifications/registry";
import type { BuildCtx } from "@/lib/notifications/types";
import { buildFirstSightingPayload } from "@/lib/alerts/swell-outlook/first-sighting";
import { outlookSwell } from "@/__tests__/helpers/outlook-swell";

describe("Weekend Scout rotating push copy", () => {
  const def = NOTIFICATION_REGISTRY.weekend_window;
  const beachId = "22222222-2222-4222-8222-222222222222";
  const startsAt = "2026-07-25T14:00:00.000Z";
  const payload = {
    snapshot_id: "11111111-1111-4111-8111-111111111111",
    weekend_start: "2026-07-25",
    weekend_end: "2026-07-26",
    qualifying_count: 3,
    beach_id: beachId,
    lead_beach_id: beachId,
    lead_beach_name: "La Jolla Shores",
    lead_window_local: "Saturday morning",
    lead_window_time: "7–9 AM",
    lead_window_part_of_day: "morning",
    lead_wave_height: "5 ft",
    lead_period: "13s",
    lead_wind_speed: "5 mph",
    lead_wind_direction: "E",
    forecast_at: startsAt,
    policy_context: {
      kind: "positive_session_recommendation",
      beach_id: beachId,
      starts_at: startsAt,
      ends_at: "2026-07-25T16:00:00.000Z",
    },
  };

  it.each([
    [0, "Weekend's looking fun near La Jolla Shores", "Sat 7–9 AM: 5 ft at 13s, light wind.", "2 more spots worth a look.", "1 more spot worth a look."],
    [1, "La Jolla Shores is the pick this weekend", "Sat 7–9 AM brings 5 ft at 13s with light wind.", "2 backups lined up.", "1 backup lined up."],
    [2, "Set the alarm for Saturday", "La Jolla Shores, 7–9 AM: 5 ft at 13s, light wind.", "See all 3 picks.", "See all 2 picks."],
    [3, "Good window coming Saturday morning", "La Jolla Shores, 7–9 AM: 5 ft at 13s, light wind.", "2 more spots worth a look.", "1 more spot worth a look."],
    [4, "Your weekend starts at La Jolla Shores", "Sat 7–9 AM: 5 ft at 13s and light wind.", "2 more picks if it gets crowded.", "1 more pick if it gets crowded."],
    [5, "Worth a paddle this weekend", "La Jolla Shores leads Sat 7–9 AM: 5 ft at 13s, light wind.", "2 more spots worth a look.", "1 more spot worth a look."],
  ] as const)("renders variant %i with three, two and one picks", (variant, title, lead, plural, singular) => {
    for (const [qualifyingCount, body] of [[3, `${lead} ${plural}`], [2, `${lead} ${singular}`], [1, lead]] as const) {
      const validated = def.validatePayload({ ...payload, variant_index: variant, qualifying_count: qualifyingCount });
      expect(def.buildPushPayload(validated)).toMatchObject({ title, body });
    }
  });

  it.each([
    { lead_wave_height: undefined },
    { lead_wave_height: "0 ft" },
    { lead_period: null },
    { lead_wind_speed: undefined },
    { lead_wind_speed: "12 mph", lead_wind_direction: null },
  ])("uses the legacy copy when forecast information is missing (%j)", (overrides) => {
    const validated = def.validatePayload({ ...payload, variant_index: 0, ...overrides });
    expect(def.buildPushPayload(validated)).toMatchObject({
      title: "3 spots look promising this weekend",
      body: "La Jolla Shores leads Saturday morning. See your top picks and why.",
    });
  });

  it("rounds the period and wind, preserves the height range and uses the inclusive light-wind threshold", () => {
    const conditions = {
      ...payload,
      variant_index: 3,
      lead_window_part_of_day: "afternoon",
      lead_window_time: "2–4 PM",
      lead_wave_height: "4-5ft",
      lead_period: "12.6s",
    };
    expect(def.buildPushPayload(def.validatePayload({ ...conditions, lead_wind_speed: "8 mph" }))).toMatchObject({
      title: "Good window coming Saturday afternoon",
      body: "La Jolla Shores, 2–4 PM: 4–5 ft at 13s, light wind. 2 more spots worth a look.",
    });
    expect(def.buildPushPayload(def.validatePayload({ ...conditions, lead_wind_speed: "9.6 mph" })).body).toContain("10 mph E");
  });

  it("rotates through all six variants before repeating, including across the year boundary", () => {
    const weekends = ["2026-12-19", "2026-12-26", "2027-01-02", "2027-01-09", "2027-01-16", "2027-01-23", "2027-01-30"];
    for (const userId of ["user-1", "user-2"]) {
      const variants = weekends.map((date) => weekendWindowVariant(userId, date));
      expect([...new Set(variants)].sort()).toEqual([0, 1, 2, 3, 4, 5]);
      expect(variants[6]).toBe(variants[0]);
      expect(variants.slice(1)).toEqual(variants.slice(0, -1).map((index) => (index + 1) % 6));
    }
    expect(weekendWindowVariant("user-1", weekends[0])).not.toBe(weekendWindowVariant("user-2", weekends[0]));
  });
});

describe("NOTIFICATION_REGISTRY — Phase 5h informational consolidation", () => {
  it("serializes first-sighting beach options with the peak timestamp for native chips", () => {
    const swell = outlookSwell({ peakAt: "2026-09-22T18:00:00.000Z", options: [
      { beachId: "22222222-2222-4222-8222-222222222222", beachName: "Scripps", relation: "favorite", faceHeightFt: { min: 3, max: 4 } },
      { beachId: "33333333-3333-4333-8333-333333333333", beachName: "Del Mar", relation: "nearby", faceHeightFt: { min: 2, max: 3 } },
    ] });
    const def = NOTIFICATION_REGISTRY.swell_watch;
    const payload = def.validatePayload!(buildFirstSightingPayload({ swell, timezone: "America/Los_Angeles" }));
    const push = def.buildPushPayload!(payload);
    expect(push.data.type).toBe("swell_watch");
    expect(push.data.forecast_at).toBe(swell.peakAt);
    expect(push.data.beaches).toBe(JSON.stringify([
      { beach_id: swell.beach.id, beach_name: swell.beach.name, rank: 1 },
      { beach_id: "22222222-2222-4222-8222-222222222222", beach_name: "Scripps", rank: 2, forecast_at: swell.peakAt },
      { beach_id: "33333333-3333-4333-8333-333333333333", beach_name: "Del Mar", rank: 3, forecast_at: swell.peakAt },
    ]));
  });

  it("keeps watched-call payloads bounded and category-specific", () => {
    const def = NOTIFICATION_REGISTRY.watched_call_update;
    const payload = def.validatePayload!({
      category: "call_changed",
      cause: "forecast_materially_changed",
      alert_rule_id: "rule-1",
      beach_id: "beach-1",
      beach_name: "Swamis",
      recommendation_id: "recommendation-2",
      prior_recommendation_id: "recommendation-1",
      window_start: "2026-08-25T17:00:00.000Z",
      window_end: "2026-08-25T19:00:00.000Z",
      forecast_at: "2026-08-25T18:00:00.000Z",
      title: "Call changed at Swamis",
      body: "The stronger window is now 10 AM–noon.",
    });

    expect(def.buildPushPayload!(payload).data).toEqual(expect.objectContaining({
      type: "watched_call_update",
      category: "call_changed",
      alert_rule_id: "rule-1",
      recommendation_id: "recommendation-2",
      prior_recommendation_id: "recommendation-1",
      beach_id: "beach-1",
      forecast_at: "2026-08-25T18:00:00.000Z",
    }));
    expect(JSON.stringify(payload)).not.toMatch(/latitude|longitude|evidence|notes|token/i);
    expect(def.channels).toEqual(["push", "in_app"]);
    expect(def.prefs.perType.push).toBe("notif_forecast_alerts");
  });

  it.each([
    ["still_on", 24],
    ["call_changed", 6],
    ["better_nearby", 12],
    ["post_window", 168],
  ] as const)("uses a %sh cooldown for %s updates", (category, hours) => {
    const def = NOTIFICATION_REGISTRY.watched_call_update;
    expect(def.cooldownMs!({ category } as never)).toBe(hours * 60 * 60 * 1000);
  });
  it("assigns the native surf-alert sound only to the approved alert payloads", () => {
    const alertPushes = [
      NOTIFICATION_REGISTRY.forecast_alert.buildPushPayload!({
        alert_date: "2026-07-25",
        title: "Conditions lining up",
        body: "Clean window",
      }),
      NOTIFICATION_REGISTRY.swell_watch.buildPushPayload!(
        NOTIFICATION_REGISTRY.swell_watch.validatePayload!({
          beach_id: "11111111-1111-4111-8111-111111111111",
          beach_name: "Black's",
          event_start_date: "2026-07-25",
          peak_date: "2026-07-26",
          peak_height_ft: 8,
          peak_period_s: 16,
          forecast_at: "2026-07-25T16:00:00.000Z",
          awareness_mode: "shadow",
          awareness_signal: "forecast_trend",
          awareness_severity: "major",
          title: "Major swell incoming",
          body: "Advanced conditions are approaching.",
        }),
      ),
      NOTIFICATION_REGISTRY.weekend_window.buildPushPayload!({
        snapshot_id: "11111111-1111-4111-8111-111111111111",
        weekend_start: "2026-07-25",
        weekend_end: "2026-07-26",
        qualifying_count: 3,
        beach_id: "22222222-2222-4222-8222-222222222222",
        lead_beach_id: "22222222-2222-4222-8222-222222222222",
        lead_beach_name: "Black's",
        lead_window_local: "Saturday morning",
        forecast_at: "2026-07-25T16:00:00.000Z",
        policy_context: {
          kind: "positive_session_recommendation",
          beach_id: "22222222-2222-4222-8222-222222222222",
          starts_at: "2026-07-25T16:00:00.000Z",
          ends_at: "2026-07-25T18:00:00.000Z",
        },
      }),
    ];

    for (const push of alertPushes) {
      expect(push).toMatchObject({
        iosSound: "quiver-alert.wav",
        androidChannelId: "quiver-alerts-v1",
      });
    }

    const ordinaryPush =
      NOTIFICATION_REGISTRY.trial_ending.buildPushPayload!({
        title: "Trial ending",
        body: "Keep your forecast access",
        trial_ends_at: "2026-07-26T16:00:00.000Z",
      });
    expect(ordinaryPush).not.toHaveProperty("iosSound");
    expect(ordinaryPush).not.toHaveProperty("androidChannelId");
  });

  it("retires legacy surf notification types", () => {
    expect(NOTIFICATION_REGISTRY).not.toHaveProperty("similarity_match");
    expect(NOTIFICATION_REGISTRY).not.toHaveProperty("home_morning_call");
  });

  it("home_break_ask is a push-only ask that routes on type alone", () => {
    const def = NOTIFICATION_REGISTRY.home_break_ask;
    expect(def.channels).toEqual(["push"]);
    expect(def.prefs).toEqual({ master: { push: "notif_push_enabled" }, perType: {} });
    expect(def.quietHours).toEqual({ mode: "defer", windowStart: 22, windowEnd: 4 });
    expect(def.suppressSelfNotify).toBe(false);
    expect(def).not.toHaveProperty("surfAlertPriority");
    expect(() => def.validatePayload!({ beach_id: "x" })).toThrow();
    const payload = def.validatePayload!({});
    expect(def.buildPushPayload!(payload)).toEqual({
      title: "Which break is yours?",
      body: "Set it once. We watch swell, wind and tide there and send you the best window.",
      data: { type: "home_break_ask" },
    });
  });

  it("weekend_window is a push-only surf push behind the forecast alerts toggle", () => {
    const def = NOTIFICATION_REGISTRY.weekend_window;
    expect(def.channels).toEqual(["push"]);
    expect(def.prefs.master.push).toBe("notif_push_enabled");
    expect(def.prefs.perType.push).toBe("notif_forecast_alerts");
    expect(def.quietHours.mode).toBe("defer");
    expect(def.suppressSelfNotify).toBe(false);
  });

  it("log_session_nudge is gated by the session reminders toggle", () => {
    const def = NOTIFICATION_REGISTRY.log_session_nudge;
    expect(def.prefs).toEqual({
      master: { push: "notif_push_enabled" },
      perType: { push: "notif_reminders" },
    });
  });

  it("weekend_window rejects location and full-ranking data", () => {
    const def = (NOTIFICATION_REGISTRY as any).weekend_window;
    expect(() => def.validatePayload({
      snapshot_id: "11111111-1111-4111-8111-111111111111",
      weekend_start: "2026-07-25",
      weekend_end: "2026-07-26",
      qualifying_count: 3,
      beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_name: "Black's",
      lead_window_local: "Saturday morning",
      forecast_at: "2026-07-25T16:00:00.000Z",
      policy_context: {
        kind: "positive_session_recommendation",
        beach_id: "22222222-2222-4222-8222-222222222222",
        starts_at: "2026-07-25T16:00:00.000Z",
        ends_at: "2026-07-25T18:00:00.000Z",
      },
      lat: 32.81,
      results: [],
    })).toThrow();
  });

  it("weekend_window owns the snapshot alert copy and routing summary", () => {
    const def = (NOTIFICATION_REGISTRY as any).weekend_window;
    const payload = {
      snapshot_id: "11111111-1111-4111-8111-111111111111",
      weekend_start: "2026-07-25",
      weekend_end: "2026-07-26",
      qualifying_count: 3,
      beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_name: "Black's",
      lead_window_local: "Saturday morning",
      forecast_at: "2026-07-25T16:00:00.000Z",
      policy_context: {
        kind: "positive_session_recommendation",
        beach_id: "22222222-2222-4222-8222-222222222222",
        starts_at: "2026-07-25T16:00:00.000Z",
        ends_at: "2026-07-25T18:00:00.000Z",
      },
    };
    expect(def.buildPushPayload(def.validatePayload(payload))).toEqual({
      iosSound: "quiver-alert.wav",
      androidChannelId: "quiver-alerts-v1",
      title: "3 spots look promising this weekend",
      body: "Black's leads Saturday morning. See your top picks and why.",
      data: {
        type: "weekend_window",
        snapshot_id: payload.snapshot_id,
        weekend_start: payload.weekend_start,
        weekend_end: payload.weekend_end,
        qualifying_count: payload.qualifying_count,
        lead_beach_id: payload.lead_beach_id,
        lead_beach_name: payload.lead_beach_name,
        lead_window_local: payload.lead_window_local,
      },
    });
    expect(def.buildPushPayload({ ...payload, qualifying_count: 1 }).title).toBe(
      "1 spot looks promising this weekend"
    );
  });

  it("weekend_window sends a v2 title and body only when the payload carries both", () => {
    const def = NOTIFICATION_REGISTRY.weekend_window;
    const payload = {
      snapshot_id: "11111111-1111-4111-8111-111111111111",
      weekend_start: "2026-07-25",
      weekend_end: "2026-07-26",
      qualifying_count: 1 as const,
      beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_name: "Black's",
      lead_window_local: "Saturday morning",
      forecast_at: "2026-07-25T16:00:00.000Z",
      policy_context: {
        kind: "positive_session_recommendation" as const,
        beach_id: "22222222-2222-4222-8222-222222222222",
        starts_at: "2026-07-25T16:00:00.000Z",
        ends_at: "2026-07-25T18:00:00.000Z",
      },
    };
    const v2 = def.validatePayload({
      ...payload,
      alert_date: "2026-07-24",
      title: "Saturday morning. Black's 7 to 9:30 AM",
      body: "Chest high, 3–4 ft at 13s, with light offshore wind.",
      body_version: "v2",
    });
    const push = def.buildPushPayload(v2);
    expect({ title: push.title, body: push.body }).toEqual({
      title: "Saturday morning. Black's 7 to 9:30 AM",
      body: "Chest high, 3–4 ft at 13s, with light offshore wind.",
    });
    expect(push.data).not.toHaveProperty("alert_date");
    expect(() => def.validatePayload({ ...payload, body_version: "v2", title: "Saturday morning" })).toThrow();
    expect(() => def.validatePayload({ ...payload, alert_date: "Friday" })).toThrow();
    // A title or body without the v2 tag is not sent.
    expect(def.buildPushPayload(def.validatePayload({ ...payload, title: "x", body: "y" })).title)
      .toBe("1 spot looks promising this weekend");
  });

  it("weekend_window rejects safety context that disagrees with the lead result", () => {
    const def = NOTIFICATION_REGISTRY.weekend_window;
    const payload = {
      snapshot_id: "11111111-1111-4111-8111-111111111111",
      weekend_start: "2026-07-25",
      weekend_end: "2026-07-26",
      qualifying_count: 3,
      beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_name: "Black's",
      lead_window_local: "Saturday morning",
      forecast_at: "2026-07-25T16:00:00.000Z",
      policy_context: {
        kind: "positive_session_recommendation" as const,
        beach_id: "33333333-3333-4333-8333-333333333333",
        starts_at: "2026-07-25T17:00:00.000Z",
        ends_at: "2026-07-25T19:00:00.000Z",
      },
    };

    expect(() => def.validatePayload!(payload)).toThrow(/beach IDs/);
    expect(() => def.validatePayload!({
      ...payload,
      policy_context: {
        ...payload.policy_context,
        beach_id: payload.beach_id,
      },
    })).toThrow(/forecast_at/);
  });

  it("forecast_alert restores push alongside in_app", () => {
    const def = NOTIFICATION_REGISTRY.forecast_alert as unknown as {
      channels: string[];
      prefs: { master: Record<string, unknown>; perType: Record<string, unknown> };
    };
    expect(def.channels).toEqual(["push", "in_app"]);
    expect(def.prefs.master.push).toBe("notif_push_enabled");
    expect(def.prefs.perType.push).toBe("notif_forecast_alerts");
  });

  it("forecast_alert push payload carries forecast_at for native selected-window routing", () => {
    const out = NOTIFICATION_REGISTRY.forecast_alert.buildPushPayload!({
      alert_date: "2026-05-10",
      title: "Conditions lining up today",
      body: "Cardiff 7am-9am",
      beach_id: "beach-1",
      forecast_at: "2026-05-10T14:30:00.000Z",
    });
    expect(out.data).toMatchObject({
      type: "forecast_alert",
      utm_source: "quiver",
      utm_medium: "push",
      utm_campaign: "conditions_alert",
      email_type: "conditions_alert",
      beach_id: "beach-1",
      forecast_at: "2026-05-10T14:30:00.000Z",
    });
  });

  it("daily_call validates and builds the push and in-app contracts", () => {
    const def = NOTIFICATION_REGISTRY.daily_call;
    const payload = def.validatePayload!({
      schema_version: "daily-call.v1",
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_slug: "blacks",
      beach_name: "Black's",
      alert_date: "2026-09-18",
      window_start: "2026-09-18T14:15:00.000Z",
      window_end: "2026-09-18T16:40:00.000Z",
      window_local: "7:15–~9:40",
      drivers: [
        {
          kind: "wind",
          edge: "end",
          at: "2026-09-18T16:40:00.000Z",
          approximate: true,
          label: "Offshore through ~9:40",
        },
      ],
      wave_height_ft: 3,
      wave_period_s: 13,
      swell_dir: "SW",
      wind_label: "Light offshore",
      tide_label: "Rising to a 9:52 high",
      reason: "Offshore through ~9:40, then it turns.",
      title: "Wind stays polite. Blacks 7:15–9:40",
      title_id: "daily-wind-1",
      comparison: null,
      swell_event_key: null,
      decision_id: "decision-1",
      session_decision: { verdict: "go" },
    });

    expect(def.channels).toEqual(["push", "in_app"]);
    expect(def.prefs.perType).toEqual({
      push: "notif_forecast_alerts",
      in_app: "notif_forecast_alerts",
    });
    expect(def.surfAlertPriority).toBe(2);
    expect(() =>
      def.validatePayload!({ ...payload, title: "x".repeat(41) }),
    ).toThrow();
    expect(def.buildPushPayload!(payload)).toMatchObject({
      title: payload.title,
      body: payload.reason,
      data: {
        type: "daily_call",
        reason: payload.reason,
        window_start: payload.window_start,
        drivers: JSON.stringify(payload.drivers),
      },
    });
    expect(def.buildInAppPayload!(payload)).toEqual({
      type: "daily_call",
      data: payload,
    });
    expect(def.buildPushPayload!(payload).data).not.toHaveProperty("call_kind");
    expect(def.buildPushPayload!(def.validatePayload!({ ...payload, call_kind: "fair" })).data)
      .toMatchObject({ call_kind: "fair", window_end: payload.window_end });
    expect(def.buildPushPayload!(payload).data).not.toHaveProperty("options");
    expect(def.buildPushPayload!(payload).data).not.toHaveProperty("beaches");
    expect(def.buildPushPayload!(def.validatePayload!({ ...payload, options: [] })).data)
      .not.toHaveProperty("beaches");
    const options = [{
      beach_id: "22222222-2222-4222-8222-222222222222", beach_slug: "scripps", beach_name: "Scripps",
      window_start: "2026-09-18T16:00:00.000Z", window_end: "2026-09-18T18:00:00.000Z",
      window_local: "9–11 AM", wave_height_ft: null, relation: "home" as const,
    }];
    const withOptions = def.validatePayload!({ ...payload, options });
    const push = def.buildPushPayload!(withOptions);
    expect(push.body).toBe(`${payload.reason} Also good: Scripps 9–11 AM.`);
    expect(JSON.parse(push.data.options as string)).toEqual(options);
    expect(JSON.parse(push.data.beaches as string)).toEqual([
      { beach_id: payload.beach_id, beach_name: payload.beach_name, rank: 1, forecast_at: payload.window_start },
      { beach_id: options[0].beach_id, beach_name: "Scripps", rank: 2, forecast_at: options[0].window_start },
    ]);
    const secondOption = {
      ...options[0], beach_id: "33333333-3333-4333-8333-333333333333", beach_name: "OB Pier",
      window_start: "2026-09-18T15:00:00.000Z",
    };
    const withTwoOptions = def.validatePayload!({ ...payload, options: [...options, secondOption] });
    const twoOptionsPush = def.buildPushPayload!(withTwoOptions);
    expect(JSON.parse(twoOptionsPush.data.beaches as string)).toEqual([
      { beach_id: payload.beach_id, beach_name: payload.beach_name, rank: 1, forecast_at: payload.window_start },
      { beach_id: options[0].beach_id, beach_name: "Scripps", rank: 2, forecast_at: options[0].window_start },
      { beach_id: secondOption.beach_id, beach_name: "OB Pier", rank: 3, forecast_at: secondOption.window_start },
    ]);
    expect(JSON.parse(twoOptionsPush.data.options as string)).toEqual([...options, secondOption]);
    expect(def.buildInAppPayload!(withOptions).data).toEqual(withOptions);
  });

  it("forecast_alert in-app payload carries selected-window beach context", () => {
    const out = NOTIFICATION_REGISTRY.forecast_alert.buildInAppPayload!({
      alert_date: "2026-05-10",
      title: "Conditions lining up today",
      body: "Cardiff 7am-9am",
      beach_id: "beach-1",
      beach_slug: "cardiff-reef",
      forecast_at: "2026-05-10T14:30:00.000Z",
      matches: [{ beach_name: "Cardiff Reef" }],
    });

    expect(out.data).toMatchObject({
      alert_date: "2026-05-10",
      title: "Conditions lining up today",
      body: "Cardiff 7am-9am",
      beach_id: "beach-1",
      beach_slug: "cardiff-reef",
      forecast_at: "2026-05-10T14:30:00.000Z",
    });
  });

  it("accepts an official-only swell observation without invented forecast values", () => {
    const parsed = NOTIFICATION_REGISTRY.swell_watch.validatePayload!({
      schema_version: "major-swell-notification.v1",
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_name: "Black's Beach",
      event_start_date: null,
      peak_date: null,
      peak_height_ft: null,
      peak_period_s: null,
      forecast_at: null,
      awareness_mode: "shadow",
      automation_enabled: false,
      awareness_signal: "official_advisory",
      awareness_severity: "major",
      official_evidence_refs: ["official:nws_alert:high-surf"],
      would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
      enforcement: null,
      title: "Official surf hazard signal — Black's Beach",
      body: "An official coastal advisory is active in the forecast window.",
    });

    expect(parsed).toMatchObject({
      awareness_signal: "official_advisory",
      forecast_at: null,
      peak_height_ft: null,
    });
  });

  it("delivers swell_watch through the swell preference at priority 1", () => {
    const validate = NOTIFICATION_REGISTRY.swell_watch.validatePayload!;

    const shadow = validate({
      schema_version: "major-swell-notification.v1",
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_name: "Black's Beach",
      event_start_date: "2026-08-01",
      peak_date: "2026-08-02",
      peak_height_ft: 8,
      peak_period_s: 16,
      forecast_at: "2026-08-02T15:00:00.000Z",
      awareness_mode: "shadow",
      automation_enabled: false,
      awareness_signal: "forecast_trend",
      awareness_severity: "major",
      official_evidence_refs: [],
      would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
      enforcement: null,
      title: "Major swell incoming",
      body: "Advanced conditions are approaching.",
    });
    const enforce = validate({
      schema_version: "major-swell-notification.v1",
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_name: "Black's Beach",
      event_start_date: "2026-08-01",
      peak_date: "2026-08-02",
      peak_height_ft: 8,
      peak_period_s: 16,
      forecast_at: "2026-08-02T15:00:00.000Z",
      awareness_mode: "enforce",
      automation_enabled: true,
      awareness_signal: "corroborated",
      awareness_severity: "major",
      official_evidence_refs: ["official:nws_alert:high-surf"],
      would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
      enforcement: {
        hold_id: "22222222-2222-4222-8222-222222222222",
        hold_record_id: "33333333-3333-4333-8333-333333333333",
        hold_valid_until: "2026-08-03T00:00:00.000Z",
      },
      title: "Major swell incoming",
      body: "Advanced conditions are approaching.",
    });

    expect(shadow.awareness_mode).toBe("shadow");
    expect(shadow.automation_enabled).toBe(false);
    expect(shadow.enforcement).toBeNull();
    expect(enforce.awareness_mode).toBe("enforce");
    expect(enforce.automation_enabled).toBe(true);
    expect(enforce.enforcement).toEqual({
      hold_id: "22222222-2222-4222-8222-222222222222",
      hold_record_id: "33333333-3333-4333-8333-333333333333",
      hold_valid_until: "2026-08-03T00:00:00.000Z",
    });
    expect(NOTIFICATION_REGISTRY.swell_watch.channels).toEqual([
      "push",
      "in_app",
    ]);
    expect(NOTIFICATION_REGISTRY.swell_watch.prefs.perType).toEqual({
      push: "notif_swell_alerts",
      in_app: "notif_swell_alerts",
    });
    expect(NOTIFICATION_REGISTRY.swell_watch.surfAlertPriority).toBe(1);
  });

  it("normalizes legacy forecast-trend payloads at the registry boundary", () => {
    const payload = NOTIFICATION_REGISTRY.swell_watch.validatePayload!({
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_slug: "blacks",
      beach_name: "Black's Beach",
      event_start_date: "2026-08-01",
      peak_date: "2026-08-02",
      peak_height_ft: 8,
      peak_period_s: 16,
      forecast_at: "2026-08-02T15:00:00.000Z",
      awareness_mode: "shadow",
      awareness_signal: "forecast_trend",
      awareness_severity: "major",
      title: "Major swell incoming",
      body: "Advanced conditions are approaching.",
    });

    expect(payload).toMatchObject({
      schema_version: "major-swell-notification.v1",
      beach_id: "11111111-1111-4111-8111-111111111111",
      event_start_date: "2026-08-01",
      peak_date: "2026-08-02",
      peak_height_ft: 8,
      peak_period_s: 16,
      forecast_at: "2026-08-02T15:00:00.000Z",
      awareness_mode: "shadow",
      automation_enabled: false,
      awareness_signal: "forecast_trend",
      official_evidence_refs: [],
      would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
      enforcement: null,
    });
  });

  it.each([
    ["recommended window", "recommended", "2026-08-02T14:00:00.000Z", "2026-08-02T16:00:00.000Z", true],
    ["no suitable window", "no_suitable_window", null, null, false],
    ["insufficient tide evidence", "insufficient_tide_evidence", null, null, false],
    ["recommended without start", "recommended", null, "2026-08-02T16:00:00.000Z", false],
    ["recommended without end", "recommended", "2026-08-02T14:00:00.000Z", null, false],
    ["payload without surf_window", null, null, null, false],
  ] as const)("adds a beach destination only for a complete %s", (_case, state, start, end, hasDestination) => {
    const def = NOTIFICATION_REGISTRY.swell_watch;
    const surfWindow = state === null ? undefined : {
      state,
      start,
      end,
      local_date: "2026-08-02",
      timezone: "America/Los_Angeles",
      reasons: [],
    };
    const payload = def.validatePayload!({
      schema_version: "major-swell-notification.v1",
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_slug: "blacks",
      beach_name: "Black's Beach",
      event_start_date: "2026-08-01",
      peak_date: "2026-08-02",
      peak_height_ft: 8,
      peak_period_s: 16,
      forecast_at: "2026-08-02T15:00:00.000Z",
      awareness_mode: "shadow",
      automation_enabled: false,
      awareness_signal: "forecast_trend",
      awareness_severity: "major",
      official_evidence_refs: [],
      would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
      enforcement: null,
      title: "Major swell incoming",
      body: "Advanced conditions are approaching.",
      event_key: "swell-1",
      kind: "coming",
      ...(surfWindow ? { surf_window: surfWindow } : {}),
    });

    expect(def.buildPushPayload!(payload)).toEqual({
      iosSound: "quiver-alert.wav",
      androidChannelId: "quiver-alerts-v1",
      title: payload.title,
      body: payload.body,
      data: {
        type: "swell_watch",
        beach_id: payload.beach_id,
        beach_slug: payload.beach_slug,
        forecast_at: payload.forecast_at,
        ...(surfWindow ? { surf_window: JSON.stringify(surfWindow) } : {}),
        ...(hasDestination ? { destination: "beach" } : {}),
        peak_date: payload.peak_date,
        event_key: payload.event_key,
        peak_height_ft: payload.peak_height_ft,
        peak_period_s: payload.peak_period_s,
        kind: payload.kind,
        awareness_signal: payload.awareness_signal,
        awareness_severity: payload.awareness_severity,
      },
    });
    expect(def.buildInAppPayload!(payload)).toEqual({
      type: "swell_watch",
      data: {
        beach_id: payload.beach_id,
        beach_slug: payload.beach_slug,
        beach_name: payload.beach_name,
        event_start_date: payload.event_start_date,
        peak_date: payload.peak_date,
        peak_height_ft: payload.peak_height_ft,
        peak_period_s: payload.peak_period_s,
        forecast_at: payload.forecast_at,
        ...(surfWindow ? { surf_window: surfWindow } : {}),
        ...(hasDestination ? { destination: "beach" } : {}),
        awareness_signal: payload.awareness_signal,
        awareness_severity: payload.awareness_severity,
        title: payload.title,
        body: payload.body,
        event_key: payload.event_key,
        kind: payload.kind,
      },
    });
  });

  it("keeps legacy swell payloads on the existing destination", () => {
    const def = NOTIFICATION_REGISTRY.swell_watch;
    const payload = def.validatePayload!({
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_name: "Black's Beach",
      event_start_date: "2026-08-01",
      peak_date: "2026-08-02",
      peak_height_ft: 8,
      peak_period_s: 16,
      forecast_at: "2026-08-02T15:00:00.000Z",
      awareness_mode: "shadow",
      awareness_signal: "forecast_trend",
      awareness_severity: "major",
      title: "Major swell incoming",
      body: "Advanced conditions are approaching.",
    });

    for (const data of [
      def.buildPushPayload!(payload).data,
      def.buildInAppPayload!(payload).data,
    ]) {
      expect(data).not.toHaveProperty("destination");
      expect(data).not.toHaveProperty("surf_window");
      expect(data.forecast_at).toBe(payload.forecast_at);
    }
  });

  it("does not expose major-swell evidence or hold proof to clients", () => {
    const payload = NOTIFICATION_REGISTRY.swell_watch.validatePayload!({
      schema_version: "major-swell-notification.v1",
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_slug: "blacks",
      beach_name: "Black's Beach",
      event_start_date: "2026-08-01",
      peak_date: "2026-08-02",
      peak_height_ft: 8,
      peak_period_s: 16,
      forecast_at: "2026-08-02T15:00:00.000Z",
      awareness_mode: "enforce",
      automation_enabled: true,
      awareness_signal: "corroborated",
      awareness_severity: "major",
      official_evidence_refs: ["official:nws_alert:high-surf"],
      would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
      enforcement: {
        hold_id: "22222222-2222-4222-8222-222222222222",
        hold_record_id: "33333333-3333-4333-8333-333333333333",
        hold_valid_until: "2026-08-03T00:00:00.000Z",
      },
      title: "Major swell incoming",
      body: "Advanced conditions are approaching.",
    });

    const push = NOTIFICATION_REGISTRY.swell_watch.buildPushPayload!(payload);
    const inApp = NOTIFICATION_REGISTRY.swell_watch.buildInAppPayload!(payload);
    for (const clientPayload of [push.data, inApp.data]) {
      expect(clientPayload).not.toHaveProperty("official_evidence_refs");
      expect(clientPayload).not.toHaveProperty("would_suppress_cohorts");
      expect(clientPayload).not.toHaveProperty("enforcement");
      expect(JSON.stringify(clientPayload)).not.toContain(
        "22222222-2222-4222-8222-222222222222",
      );
      expect(JSON.stringify(clientPayload)).not.toContain(
        "33333333-3333-4333-8333-333333333333",
      );
      expect(JSON.stringify(clientPayload)).not.toContain(
        "2026-08-03T00:00:00.000Z",
      );
    }
  });

  it("omits nonexistent physical values from official-only push data", () => {
    const officialOnlyPayload = NOTIFICATION_REGISTRY.swell_watch.validatePayload!(
      {
        schema_version: "major-swell-notification.v1",
        beach_id: "11111111-1111-4111-8111-111111111111",
        beach_name: "Black's Beach",
        event_start_date: null,
        peak_date: null,
        peak_height_ft: null,
        peak_period_s: null,
        forecast_at: null,
        awareness_mode: "shadow",
        automation_enabled: false,
        awareness_signal: "official_advisory",
        awareness_severity: "major",
        official_evidence_refs: ["official:nws_alert:high-surf"],
        would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
        enforcement: null,
        title: "Official surf hazard signal — Black's Beach",
        body: "An official coastal advisory is active in the forecast window.",
      },
    );

    const push = NOTIFICATION_REGISTRY.swell_watch.buildPushPayload!(
      officialOnlyPayload,
    );
    expect(push.data).not.toHaveProperty("forecast_at");
    expect(JSON.stringify(push.data)).not.toContain("null");
  });

  it("retains first-session policy context internally but never sends it to FCM", () => {
    const policyContext = {
      kind: "positive_session_recommendation" as const,
      beach_id: "11111111-1111-4111-8111-111111111111",
      starts_at: "2026-07-17T07:00:00.000Z",
      ends_at: "2026-07-18T07:00:00.000Z",
    };
    const parsed = NOTIFICATION_REGISTRY.log_session_nudge.validatePayload!({
      cohort: "free_home_firing",
      title: "Good window at your home break",
      body: "Check today's forecast, and log a session if you paddle out.",
      beach_id: null,
      policy_context: policyContext,
    });

    expect(parsed).toMatchObject({ policy_context: policyContext });
    const push =
      NOTIFICATION_REGISTRY.log_session_nudge.buildPushPayload!(parsed);
    expect(push.data).not.toHaveProperty("policy_context");
    expect(JSON.stringify(push)).not.toContain(policyContext.starts_at);
    expect(push.data).not.toHaveProperty("beach_id");
  });

  it("preserves the exact positive window without channel leakage", () => {
    const policyContext = {
      kind: "positive_session_recommendation" as const,
      beach_id: "11111111-1111-4111-8111-111111111111",
      starts_at: "2026-07-17T16:00:00.000Z",
      ends_at: "2026-07-17T17:00:00.000Z",
    };
    const payload = {
      alert_date: "2026-07-17",
      title: "Conditions lining up",
      body: "Clean window",
      beach_id: policyContext.beach_id,
      forecast_at: policyContext.starts_at,
      policy_context: policyContext,
    };
    const definition = NOTIFICATION_REGISTRY.forecast_alert;
    const parsed = definition.validatePayload(payload);
    expect(parsed.policy_context).toEqual(policyContext);
    const push = definition.buildPushPayload(parsed);
    expect(push.data).not.toHaveProperty("policy_context");
    expect(JSON.stringify({
      push,
      inApp: definition.buildInAppPayload?.(parsed) ?? null,
    })).not.toContain(policyContext.ends_at);
  });

  it("water_quality delivers on push and in_app, gated by the single wq toggle", () => {
    const def = NOTIFICATION_REGISTRY.water_quality as unknown as {
      channels: string[];
      prefs: { master: Record<string, unknown>; perType: Record<string, unknown> };
    };
    expect(def.channels).toEqual(["push", "in_app"]);
    // Both channels honor their master pref...
    expect(def.prefs.master.push).toBe("notif_push_enabled");
    expect(def.prefs.master.in_app).toBe("notif_inapp_enabled");
    // ...and the single per-type toggle gates both, so turning it off kills
    // push AND inbox rows.
    expect(def.prefs.perType.push).toBe("notif_water_quality");
    expect(def.prefs.perType.in_app).toBe("notif_water_quality");
  });

  it("water_quality closure push reads more urgent than an advisory", () => {
    const base = {
      beach_id: "beach-1",
      beach_slug: "ocean-beach",
      beach_name: "Ocean Beach",
      status_changed_at: "2026-06-13T12:00:00.000Z",
    };

    const closure = NOTIFICATION_REGISTRY.water_quality.buildPushPayload!({
      ...base,
      status: "closure",
      previous_status: "advisory",
    });
    expect(closure.title).toBe("Beach closed: Ocean Beach");
    expect(closure.body).toMatch(/don't enter the water/i);
    expect(closure.body).toMatch(/bacteria/i);

    const advisory = NOTIFICATION_REGISTRY.water_quality.buildPushPayload!({
      ...base,
      status: "advisory",
      previous_status: "good",
    });
    expect(advisory.title).toBe("Water advisory: Ocean Beach");
    expect(advisory.body).toMatch(/check before paddling out/i);
    // Advisory must NOT carry the harder closure language.
    expect(advisory.body).not.toMatch(/don't enter the water/i);

    // The closure title is the unambiguously stronger of the two.
    expect(closure.title).not.toBe(advisory.title);
  });

  it("water_quality recovery push reads as all-clear", () => {
    const recovery = NOTIFICATION_REGISTRY.water_quality.buildPushPayload!({
      beach_id: "beach-1",
      beach_slug: "ocean-beach",
      beach_name: "Ocean Beach",
      status: "good",
      previous_status: "closure",
      status_changed_at: "2026-06-13T12:00:00.000Z",
    });
    expect(recovery.title).toBe("All clear: Ocean Beach");
    expect(recovery.body).toMatch(/safe levels/i);
  });

  it.each([
    ["start", "county_general", null, "Rain advisory: Ocean Beach", "County of San Diego rain advisory. Runoff can raise bacteria until the County lifts it."],
    ["start", "metar_runoff", null, "Rain advisory: Ocean Beach", "Rain fell nearby. Runoff can raise bacteria near drains and creeks for 72 h."],
    ["end", "county_general", "dry_72h", "All clear: Ocean Beach", "72 h since the last rain at Ocean Beach. The rain advisory has ended."],
    ["end", "county_general", "county_lifted", "All clear: Ocean Beach", "The County lifted its rain advisory for Ocean Beach."],
  ] as const)("water_quality rain copy %s %s %s", (phase, source, end_reason, title, body) => {
    const definition = NOTIFICATION_REGISTRY.water_quality;
    const parsed = definition.validatePayload!({
      beach_id: "beach-1", beach_slug: "ocean-beach", beach_name: "Ocean Beach",
      status: phase === "start" ? "advisory" : "good",
      previous_status: phase === "start" ? null : "advisory",
      status_changed_at: "2026-10-18T12:00:00Z",
      rain_advisory: {
        event_id: "11111111-1111-4111-8111-111111111111", phase, source, region: "san_diego",
        started_at: "2026-10-15T12:00:00Z", last_rain_at: null,
        expires_at: "2026-10-18T12:00:00Z", end_reason,
      },
    });
    const push = definition.buildPushPayload!(parsed);
    expect(push).toMatchObject({ title, body, data: {
      type: "water_quality", beach_id: "beach-1", beach_slug: "ocean-beach",
      status: phase === "start" ? "advisory" : "good", rain_advisory_phase: phase,
    } });
    expect(definition.buildInAppPayload!(parsed).data).toMatchObject({ rain_advisory: { phase, end_reason } });
    expect(`${push.title} ${push.body}`).not.toMatch(/the call|\bAI\b/i);
  });

  it("keeps legacy water-quality payloads and copy", () => {
    const definition = NOTIFICATION_REGISTRY.water_quality;
    const parsed = definition.validatePayload!({ beach_id: "beach-1", beach_slug: "ocean-beach",
      beach_name: "Ocean Beach", status: "advisory", previous_status: null,
      status_changed_at: "2026-10-18T12:00:00Z" });
    const push = definition.buildPushPayload!(parsed);
    expect(push.title).toBe("Water advisory: Ocean Beach");
    expect(push.body).toBe("Elevated bacteria. Check before paddling out.");
    expect(push.data).not.toHaveProperty("rain_advisory_phase");
    expect(definition.buildInAppPayload!(parsed).data).not.toHaveProperty("rain_advisory");
  });

  it("daily_digest is fully disabled", () => {
    expect(NOTIFICATION_REGISTRY.daily_digest.channels).toEqual([]);
  });

  it("daily_digest schema accepts forecast_summary and water_quality_summary", () => {
    const validated = NOTIFICATION_REGISTRY.daily_digest.validatePayload!({
      alert_date: "2026-04-30",
      title: "Conditions firing",
      body: "Top match: Ocean Beach",
      forecast_summary: { top_match: "Ocean Beach", match_count: 3 },
      water_quality_summary: { advisory_count: 1, closure_count: 0 },
    });
    expect(validated).toMatchObject({
      forecast_summary: { top_match: "Ocean Beach", match_count: 3 },
      water_quality_summary: { advisory_count: 1, closure_count: 0 },
    });
  });

  it("daily_digest push body summarizes water-quality state when advisory_count > 0", () => {
    const out = NOTIFICATION_REGISTRY.daily_digest.buildPushPayload!({
      alert_date: "2026-04-30",
      title: "Daily digest",
      body: "Top match: Ocean Beach",
      forecast_summary: { top_match: "Ocean Beach", match_count: 3 },
      water_quality_summary: { advisory_count: 2, closure_count: 1 },
    });
    expect(out.body).toMatch(/Water quality/);
    expect(out.body).toMatch(/1 closure/);
    expect(out.body).toMatch(/2 advisories/);
  });

  it("daily_digest push body falls back to producer body when no water-quality issues", () => {
    const out = NOTIFICATION_REGISTRY.daily_digest.buildPushPayload!({
      alert_date: "2026-04-30",
      title: "Daily digest",
      body: "Top match: Ocean Beach",
      water_quality_summary: { advisory_count: 0, closure_count: 0 },
    });
    expect(out.body).toBe("Top match: Ocean Beach");
  });
});

describe("like push body", () => {
  const ctx: BuildCtx = {
    recipientUserId: "owner-1",
    actorUserId: "liker-1",
    recipient: { display_name: null, timezone: null },
    actor: { display_name: "Kai" },
  };

  it.each([
    ["no beach name", { session_id: "s-1" }],
    ["a null beach name", { session_id: "s-1", beach_name: null }],
    ["an empty beach name", { session_id: "s-1", beach_name: "" }],
    ["a blank beach name", { session_id: "s-1", beach_name: "   " }],
  ])("sends the title alone for %s, with no stand-in text", (_label, input) => {
    const push = NOTIFICATION_REGISTRY.like.buildPushPayload!(
      NOTIFICATION_REGISTRY.like.validatePayload!(input),
      ctx,
    );
    expect(push.title).toBe("Kai liked your session");
    expect(push.body).toBe("");
  });

  it("names the beach, trimmed, when the session has one", () => {
    const push = NOTIFICATION_REGISTRY.like.buildPushPayload!(
      NOTIFICATION_REGISTRY.like.validatePayload!({ session_id: "s-1", beach_name: " Del Mar " }),
      ctx,
    );
    expect(push.body).toBe("Del Mar");
  });
});

describe("NOTIFICATION_REGISTRY — Phase 5i admin types", () => {
  it("admin_test is push-only, master-pref only, quietHours.ignore", () => {
    const def = NOTIFICATION_REGISTRY.admin_test;
    expect(def.channels).toEqual(["push"]);
    expect(def.prefs.master.push).toBe("notif_push_enabled");
    expect(def.prefs.perType).toEqual({});
    expect(def.quietHours.mode).toBe("ignore");
    expect(def.suppressSelfNotify).toBe(false);
  });

  it("admin_broadcast is push-only, master-pref only, quietHours.bypass", () => {
    const def = NOTIFICATION_REGISTRY.admin_broadcast;
    expect(def.channels).toEqual(["push"]);
    expect(def.prefs.master.push).toBe("notif_push_enabled");
    expect(def.prefs.perType).toEqual({});
    expect(def.quietHours.mode).toBe("bypass");
  });
});


describe("registry beach title separators", () => {
  it.each([
    ["closure", "advisory", "Beach closed"],
    ["advisory", "good", "Water advisory"],
    ["good", "closure", "All clear"],
    ["unknown", "unknown", "Water update"],
  ] as const)("cleans the beach name in %s water-quality titles", (status, previous_status, prefix) => {
    const def = NOTIFICATION_REGISTRY.water_quality;
    const payload = def.validatePayload!({
      beach_id: "beach-1", beach_slug: "cardiff", beach_name: "Cardiff-by-the-Sea — North",
      status, previous_status, status_changed_at: "2026-10-18T15:00:00Z",
    });
    const push = def.buildPushPayload!(payload);
    expect(push.title).toBe(`${prefix}: Cardiff-by-the-Sea North`);
    expect(push.data).toMatchObject({ beach_id: "beach-1", beach_slug: "cardiff", status });
    expect(def.buildInAppPayload!(payload).data?.beach_name).toBe("Cardiff-by-the-Sea — North");
  });
});
