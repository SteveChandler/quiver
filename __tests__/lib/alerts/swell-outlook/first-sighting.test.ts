// __tests__/lib/alerts/swell-outlook/first-sighting.test.ts
import {
  buildFirstSightingPayload,
  renderFirstSightingTitle,
  FIRST_SIGHTING_BODY_MAX_CHARS,
  firstSightingFaceHeightFt,
  renderFirstSightingBody,
  selectFirstSightingCandidates,
  swellDayLabel,
  tideReasonSentence,
  renderStoryPushTitle,
  type PushRegionStory,
} from "@/lib/alerts/swell-outlook/first-sighting";
import { OUTLOOK_HOME_BEACH_ID as HOME, outlookSwell } from "@/__tests__/helpers/outlook-swell";

const OTHER = "ffffffff-0000-4000-8000-000000000002";
const OPTIONS = [
  { beachId: OTHER, beachName: "Scripps", relation: "favorite" as const, faceHeightFt: { min: 3, max: 4 } },
  { beachId: "ffffffff-0000-4000-8000-000000000003", beachName: "Del Mar", relation: "nearby" as const, faceHeightFt: { min: 2, max: 3 } },
];

it("puts the lead and two options in both the first-sighting text and ranked tap data", () => {
  const args = { swell: outlookSwell(), timezone: "America/Los_Angeles" };
  const baseline = buildFirstSightingPayload(args);
  const payload = buildFirstSightingPayload({ ...args, swell: outlookSwell({ options: OPTIONS }) });
  expect(payload.beaches).toEqual([
    { beach_id: HOME, beach_name: "Blacks Beach", rank: 1 },
    { beach_id: OTHER, beach_name: "Scripps", rank: 2, forecast_at: args.swell.peakAt },
    { beach_id: OPTIONS[1].beachId, beach_name: "Del Mar", rank: 3, forecast_at: args.swell.peakAt },
  ]);
  expect(payload.body).toBe("WNW swell from the North Pacific, 14s. Peaks Monday morning. Sets to 4.5 ft at Blacks Beach, "
    + "4 ft at Scripps and 3 ft at Del Mar.");
  expect(payload).toEqual({ ...baseline, beaches: payload.beaches, body: payload.body });
});

it("keeps the entire legacy payload byte-identical with absent or empty options", () => {
  const args = { swell: outlookSwell({ fit: { status: "in_range", boards: ["longboard"] } }), timezone: "America/Los_Angeles" };
  const baseline = buildFirstSightingPayload(args);
  expect(baseline).toEqual({
    schema_version: "major-swell-notification.v1", beach_id: HOME, beach_name: "Blacks Beach",
    awareness_severity: "significant", would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
    title: "WNW swell Mon, sets to 4.5 ft",
    body: "WNW swell from the North Pacific, 14s. Peaks Monday morning. Sets to 4.5 ft at Blacks Beach. "
      + "Good size for your longboard.",
    beaches: [{ beach_id: HOME, beach_name: "Blacks Beach", rank: 1 }],
    event_key: `${HOME}:NW:2026-09-21:p`, title_id: "s31", kind: "coming",
    share_url: `https://www.quiversurf.app/app/swell/${HOME}%3ANW%3A2026-09-21%3Ap?k=coming&t=s31`,
    event_start_date: "2026-09-21", peak_date: "2026-09-21", peak_height_ft: 4, peak_period_s: 14,
    forecast_at: "2026-09-21T15:00:00.000Z", awareness_mode: "shadow", automation_enabled: false,
    enforcement: null, awareness_signal: "forecast_trend", official_evidence_refs: [],
  });
  const empty = buildFirstSightingPayload({ ...args, swell: { ...args.swell, options: [] } });
  expect(JSON.stringify(empty)).toBe(JSON.stringify(baseline));
});

it.each([undefined, {
  state: "recommended" as const,
  window: { start: "2026-09-21T17:00:00.000Z", end: "2026-09-21T19:00:00.000Z", localDate: "2026-09-21",
    timezone: "America/Los_Angeles", faceHeightFt: { min: 3, max: 4 } },
  reasons: [],
}])("drops board, then alternatives, before hazard and core facts at the character cap with window %j", (surfWindow) => {
  const timezone = "America/Los_Angeles";
  const head = "WNW swell from the North Pacific, 14s. Peaks Monday morning. Sets to 4.5 ft at ";
  const also = ", 4 ft at Scripps and 3 ft at Del Mar";
  const hazard = "NWS high surf advisory in effect.";
  const window = surfWindow ? " Best window Mon 10 AM–12 PM." : "";
  const nameLength = FIRST_SIGHTING_BODY_MAX_CHARS - `${head}${also}.${window} ${hazard}`.length;
  for (const extra of [0, 1]) {
    const name = "A".repeat(nameLength + extra);
    const swell = outlookSwell({ beach: { id: HOME, name }, beachCount: 1, options: OPTIONS,
      fit: { status: "in_range", boards: ["longboard"] } });
    const body = renderFirstSightingBody({ swell, timezone, hazard: "high_surf", surfWindow });
    expect(body).toBe(`${head}${name}${extra === 0 ? also : ""}.${window} ${hazard}`);
    expect(body.length).toBeLessThanOrEqual(FIRST_SIGHTING_BODY_MAX_CHARS);
    expect(body).not.toContain("longboard");
    expect(body).toHaveLength(extra === 0 ? FIRST_SIGHTING_BODY_MAX_CHARS : FIRST_SIGHTING_BODY_MAX_CHARS + 1 - also.length);
  }
});

describe("selectFirstSightingCandidates", () => {
  it("keeps only forecast swells that are in range, same size earliest peak first", () => {
    const swells = [
      outlookSwell({ id: "late", peakAt: "2026-09-24T15:00:00.000Z" }),
      outlookSwell({ id: "early", peakAt: "2026-09-21T15:00:00.000Z" }),
      outlookSwell({ id: "shrinking", status: "shrinking" }),
      outlookSwell({ id: "faded", status: "faded" }),
      outlookSwell({ id: "arrived", status: "arrived" }),
      outlookSwell({ id: "rideable", fit: { status: "rideable", boards: [] } }),
      outlookSwell({ id: "small", fit: { status: "below_range", boards: [] } }),
      outlookSwell({ id: "big", fit: { status: "above_range", boards: [] } }),
      outlookSwell({ id: "unknown", fit: { status: "unknown", boards: [] } }),
      outlookSwell({ id: "noperiod", periodS: null }),
    ];
    expect(selectFirstSightingCandidates({ swells }).map((swell) => swell.id)).toEqual(["early", "late"]);
  });

  it("picks the biggest swell first, and the closest beach when sizes tie", () => {
    const near = { id: "ffffffff-0000-4000-8000-000000000003", name: "Near" };
    const far = { id: "ffffffff-0000-4000-8000-000000000004", name: "Far" };
    const swells = [
      outlookSwell({ id: "small-early", faceHeightFt: { min: 1, max: 2 }, peakAt: "2026-09-20T15:00:00.000Z" }),
      outlookSwell({ id: "big-far", faceHeightFt: { min: 4, max: 5.5 }, beach: far, peakAt: "2026-09-25T15:00:00.000Z" }),
      outlookSwell({ id: "big-near", faceHeightFt: { min: 4, max: 5.5 }, beach: near, peakAt: "2026-09-26T15:00:00.000Z" }),
    ];
    const distanceKmByBeach = new Map([[near.id, 12], [far.id, 140]]);
    expect(selectFirstSightingCandidates({ swells, distanceKmByBeach }).map((swell) => swell.id))
      .toEqual(["big-near", "big-far", "small-early"]);
  });

  it("keeps an eligible non-home swell", () => {
    const swells = [outlookSwell({ id: "home" }), outlookSwell({ id: "other", beach: { id: OTHER, name: "Elsewhere" } })];
    expect(selectFirstSightingCandidates({ swells }).map((swell) => swell.id)).toEqual(["home", "other"]);
  });
});

it.each([
  ["home", ", near home"],
  ["location", ""],
] as const)("labels the %s anchor inside the first-sighting payload", (anchorSource, suffix) => {
  const payload = buildFirstSightingPayload({ swell: outlookSwell(), timezone: "America/Los_Angeles", anchorSource });
  expect(payload.anchor_source).toBe(anchorSource);
  expect(payload.body).toContain(`Sets to 4.5 ft at Blacks Beach${suffix}.`);
});

it("names home in the heights list without a comma that reads as one more break", () => {
  const body = renderFirstSightingBody({ swell: outlookSwell({ options: [OPTIONS[0]] }), timezone: "America/Los_Angeles",
    hazard: null, anchorSource: "home" });
  expect(body).toContain("Sets to 4.5 ft at Blacks Beach near home and 4 ft at Scripps.");
});

it("keeps the home label when optional sentences are trimmed", () => {
  const body = renderFirstSightingBody({
    swell: outlookSwell({ beach: { id: HOME, name: `Blacks ${"Beach ".repeat(60)}` }, options: OPTIONS }),
    timezone: "America/Los_Angeles", hazard: "high_surf", anchorSource: "home",
  });
  expect(body).toContain(", near home.");
  expect(body).not.toContain("Scripps");
  expect(body.length).toBeLessThanOrEqual(FIRST_SIGHTING_BODY_MAX_CHARS);
});

describe("buildFirstSightingPayload", () => {
  const payload = buildFirstSightingPayload({ swell: outlookSwell({ fit: { status: "in_range", boards: ["longboard"] } }), timezone: "America/Los_Angeles" });

  it("opens the swell detail by the swell's own key", () => {
    expect(payload).toMatchObject({ event_key: `${HOME}:NW:2026-09-21:p`, kind: "coming", beach_id: HOME, peak_date: "2026-09-21" });
    expect(payload.share_url).toContain(encodeURIComponent(`${HOME}:NW:2026-09-21:p`));
  });

  it("states size, period, direction and day, and makes no rarity claim", () => {
    expect(payload.body).toBe(
      "WNW swell from the North Pacific, 14s. Peaks Monday morning. Sets to 4.5 ft at Blacks Beach. "
      + "Good size for your longboard.",
    );
    expect(`${payload.title} ${payload.body}`).not.toMatch(/biggest|first swell|flat|in weeks|rare|the call/i);
  });

  it("titles the push with direction, days in the water and set size, never a title-pool line", () => {
    expect(payload.title).toBe("WNW swell Mon, sets to 4.5 ft");
    const spanning = outlookSwell({
      directionLabel: "SSW", arrivalAt: "2026-10-06T16:00:00.000Z", peakAt: "2026-10-08T22:00:00.000Z",
      fadeAt: "2026-10-09T23:00:00.000Z", faceHeightFt: { min: 3, max: 4 },
    });
    expect(renderFirstSightingTitle(spanning, "America/Los_Angeles")).toBe("SSW swell Tue-Fri, sets to 4 ft");
    expect(renderFirstSightingTitle({ ...spanning, fadeAt: undefined }, "America/Los_Angeles")).toBe("SSW swell Tue-Thu, sets to 4 ft");
    expect(renderFirstSightingTitle({ ...spanning, fadeAt: "2026-10-07T12:00:00.000Z" }, "America/Los_Angeles")).toBe("SSW swell Tue-Thu, sets to 4 ft");
  });

  // Steven, Oct 25 2026: "SSW swell Sat-Sun" sent on a Sunday read as today; the swell was the next weekend.
  describe("names dates once the swell runs past three days out", () => {
    const timezone = "America/Los_Angeles";
    const nextWeekend = outlookSwell({
      directionLabel: "SSW", arrivalAt: "2026-10-31T16:00:00.000Z", peakAt: "2026-11-01T15:00:00.000Z",
      faceHeightFt: { min: 3, max: 4 }, periodS: 13, beachCount: 1,
    });
    const sundayMorning = new Date("2026-10-25T14:24:50.000Z");

    it("dates the title and timing a week out", () => {
      const payload = buildFirstSightingPayload({ swell: nextWeekend, timezone, now: sundayMorning });
      expect(payload.title).toBe("SSW swell Oct 31-Nov 1, sets to 4 ft");
      expect(payload.body).toContain("Builds from Saturday Oct 31, peaks Sunday Nov 1 in the morning.");
    });

    it("keeps bare weekdays when the last day is three days away", () => {
      const thursday = new Date("2026-10-29T15:00:00.000Z");
      expect(renderFirstSightingTitle(nextWeekend, timezone, thursday)).toBe("SSW swell Sat-Sun, sets to 4 ft");
      expect(renderFirstSightingBody({ swell: nextWeekend, timezone, hazard: null, now: thursday }))
        .toContain("Builds from Saturday, peaks Sunday morning.");
    });

    it("labels follow-up days the same way", () => {
      expect(swellDayLabel("2026-11-01", timezone, sundayMorning)).toBe("Sunday Nov 1");
      expect(swellDayLabel("2026-10-28", timezone, sundayMorning)).toBe("Wednesday");
    });

    it("judges days ahead on the user's calendar, not UTC", () => {
      // 2026-10-29T00:30Z is already Oct 29 in UTC but still Oct 28 (4 days before Nov 1) in Los Angeles.
      expect(renderFirstSightingTitle(nextWeekend, timezone, new Date("2026-10-29T00:30:00.000Z"))).toBe("SSW swell Oct 31-Nov 1, sets to 4 ft");
      expect(renderFirstSightingTitle(nextWeekend, timezone, new Date("2026-10-29T07:30:00.000Z"))).toBe("SSW swell Sat-Sun, sets to 4 ft");
    });
  });

  it("never names a board when several fit or none do", () => {
    const several = buildFirstSightingPayload({ swell: outlookSwell({ fit: { status: "in_range", boards: ["fish", "longboard"] } }), timezone: "America/Los_Angeles" });
    expect(several.body).not.toMatch(/your/);
    const none = buildFirstSightingPayload({ swell: outlookSwell(), timezone: "America/Los_Angeles" });
    expect(none.body).not.toMatch(/your/);
  });

  it("marks 8 ft and up as major", () => {
    const big = buildFirstSightingPayload({ swell: outlookSwell({ faceHeightFt: { min: 7.5, max: 9.5 } }), timezone: "America/Los_Angeles" });
    expect(big.awareness_severity).toBe("major");
    expect(firstSightingFaceHeightFt(outlookSwell({ faceHeightFt: { min: 3.5, max: 4.5 } }))).toBe(4);
  });
});

it("uses neutral copy across keys and sizes without any rarity field", () => {
  for (const size of [4, 8, 12]) {
    for (let key = 0; key < 30; key += 1) {
      const payload = buildFirstSightingPayload({ swell: outlookSwell({ eventKey: `swell-${key}`,
        faceHeightFt: { min: size - 0.5, max: size + 0.5 } }), timezone: "America/Los_Angeles" });
      expect(`${payload.title} ${payload.body}`).not.toMatch(/biggest|first swell|flat|in weeks|rare|the call|machine.learning|\bAI\b/i);
      expect(payload).not.toHaveProperty("rarity");
    }
  }
});

describe("renderFirstSightingBody", () => {
  const timezone = "America/Los_Angeles";

  it("reads like a swell report: source, timing across days, size by spot direction, hazard", () => {
    const swell = outlookSwell({
      directionLabel: "SSW", source: "southern_hemisphere", periodS: 15, beachCount: 7,
      arrivalAt: "2026-10-08T16:00:00.000Z", peakAt: "2026-10-10T01:00:00.000Z",
      faceHeightFt: { min: 3, max: 4 }, beach: { id: HOME, name: "Blacks Beach" },
      sizeByOrientation: { westFacing: { min: 2.5, max: 4.5 }, southFacing: { min: 1.5, max: 2.5 } },
    });
    expect(renderFirstSightingBody({ swell, timezone, hazard: "high_rip_current" })).toBe(
      "SSW swell from the southern hemisphere, 15s. Builds from Thursday, peaks Friday evening. Sets to 4 ft at Blacks Beach. "
      + "NWS beach hazards statement out for rip currents. "
      + "West-facing spots up to 4.5 ft, south-facing up to 2.5 ft.",
    );
  });

  it("keeps every sentence of the fullest report, long beach names included", () => {
    // 30 characters: longer than 19 in 20 beach names in the catalog.
    const name = (letter: string): string => letter.repeat(30);
    const swell = outlookSwell({ arrivalAt: "2026-12-18T18:00:00.000Z", peakAt: "2026-12-28T20:00:00.000Z",
      beach: { id: HOME, name: name("A") }, faceHeightFt: { min: 9, max: 10.5 },
      options: OPTIONS.map((option, index) => ({ ...option, beachName: name("BC"[index]), faceHeightFt: { min: 8, max: 9.5 } })),
      fit: { status: "in_range", boards: ["shortboard"] },
      sizeByOrientation: { westFacing: { min: 9, max: 10.5 }, southFacing: { min: 4, max: 5.5 } } });
    const surfWindow = { state: "recommended" as const, reasons: ["high_tide_outside_preference", "better_tide_before_peak"],
      window: { start: "2026-12-28T18:00:00.000Z", end: "2026-12-28T20:00:00.000Z", localDate: "2026-12-28",
        timezone, faceHeightFt: { min: 9, max: 10.5 } } };
    const story = "A long-period WNW groundswell is lining up to build from Fri Dec 18, peak Mon Dec 28 and hang around until Wed Dec 30.";
    expect(renderFirstSightingBody({ swell, timezone, hazard: "high_rip_current", surfWindow, anchorSource: "home", story,
      now: new Date("2026-12-17T18:00:00.000Z") })).toBe(
      `${story} Sets to 10.5 ft at ${name("A")} near home, 9.5 ft at ${name("B")} and 9.5 ft at ${name("C")}. `
      + "Best window Mon Dec 28 10 AM–12 PM. Swell peaks at high tide; go before it fills in. "
      + "NWS beach hazards statement out for rip currents. West-facing spots up to 10.5 ft, south-facing up to 5.5 ft. "
      + "Good size for your shortboard.");
  });

  it("names a tropical storm when there is one", () => {
    const swell = outlookSwell({ source: "tropical", stormName: "Priscilla" });
    expect(renderFirstSightingBody({ swell, timezone, hazard: null })).toMatch(/^WNW swell from tropical storm Priscilla, 14s\./);
  });

  it("drops the least useful sentences first and never the core facts", () => {
    const swell = outlookSwell({
      beach: { id: HOME, name: "A".repeat(350) }, beachCount: 9, fit: { status: "in_range", boards: ["longboard"] },
      sizeByOrientation: { westFacing: { min: 2.5, max: 4.5 }, southFacing: { min: 1.5, max: 2.5 } },
    });
    const body = renderFirstSightingBody({ swell, timezone, hazard: "high_surf" });
    expect(body.length).toBeLessThanOrEqual(FIRST_SIGHTING_BODY_MAX_CHARS);
    expect(body).toContain("NWS high surf advisory in effect.");
    expect(body).not.toContain("nearby breaks");
    expect(body).toContain(`Sets to 4.5 ft at ${"A".repeat(350)}.`);
  });
});

describe('tide-aware first-sighting copy and payload', () => {
  const surfWindow = {
    state: 'recommended' as const,
    window: { start: '2026-10-08T17:00:00.000Z', end: '2026-10-08T19:00:00.000Z', localDate: '2026-10-08',
      timezone: 'America/Los_Angeles', faceHeightFt: { min: 3, max: 4 } },
    reasons: ['high_tide_outside_preference', 'better_tide_after_peak'],
  };

  it.each([
    [['high_tide_outside_preference', 'better_tide_before_peak'], 'Swell peaks at high tide; go before it fills in.'],
    [['high_tide_outside_preference', 'better_tide_after_peak'], 'Swell peaks at high tide; go as it drops.'],
    [['low_tide_outside_preference', 'better_tide_before_peak'], 'Swell peaks at low tide; go before it drops.'],
    [['low_tide_outside_preference', 'better_tide_after_peak'], 'Swell peaks at low tide; go as it fills in.'],
  ] as const)('preserves the tide sentence for %j', (reasons, sentence) => {
    expect(tideReasonSentence(reasons)).toBe(sentence);
    expect(renderFirstSightingBody({ swell: outlookSwell(), timezone: 'America/Los_Angeles', hazard: null,
      surfWindow: { ...surfWindow, reasons: [...reasons] } })).toContain(sentence);
  });

  it('omits tide copy without a validated before/after reason', () => {
    expect(tideReasonSentence(['high_tide_outside_preference', 'future_reason'])).toBeNull();
  });

  it('drops unknown future reasons before parsing the notification payload', () => {
    const payload = buildFirstSightingPayload({ swell: outlookSwell(), timezone: 'America/Los_Angeles',
      surfWindow: { ...surfWindow, reasons: [...surfWindow.reasons, 'future_reason'] } });
    expect(payload.surf_window?.reasons).toEqual(surfWindow.reasons);
  });

  it('adds a beach-local window and fixed tide sentence while preserving existing fields', () => {
    const args = { swell: outlookSwell(), timezone: 'Pacific/Honolulu' };
    const baseline = buildFirstSightingPayload(args);
    const payload = buildFirstSightingPayload({ ...args, surfWindow });
    expect(payload.body).toContain('Best window Thu 10 AM–12 PM.');
    expect(payload.body).toContain('Swell peaks at high tide; go as it drops.');
    expect(payload.body.length).toBeLessThanOrEqual(FIRST_SIGHTING_BODY_MAX_CHARS);
    expect(payload.surf_window).toEqual({ state: 'recommended', start: surfWindow.window.start, end: surfWindow.window.end,
      local_date: '2026-10-08', timezone: 'America/Los_Angeles', reasons: surfWindow.reasons });
    const { body: _body, surf_window: _window, ...existing } = payload;
    const { body: _baselineBody, ...baselineFields } = baseline;
    expect(existing).toEqual(baselineFields);
  });

  it.each(['no_suitable_window', 'insufficient_tide_evidence'] as const)('keeps the body unchanged for %s', (state) => {
    const args = { swell: outlookSwell(), timezone: 'America/Los_Angeles' };
    const baseline = buildFirstSightingPayload(args);
    const payload = buildFirstSightingPayload({ ...args, surfWindow: { state, window: null, reasons: ['tide_data_unavailable'] } });
    expect(payload.body).toBe(baseline.body);
    expect(payload.surf_window).toMatchObject({ state, start: null, end: null, local_date: null, timezone: null });
  });

  it('drops lower-priority copy to retain the window within the body budget', () => {
    const payload = buildFirstSightingPayload({ swell: outlookSwell({ source: 'southern_hemisphere',
      fit: { status: 'in_range', boards: ['longboard'] },
      sizeByOrientation: { westFacing: { min: 4, max: 6 }, southFacing: { min: 3, max: 5 } } }),
      timezone: 'America/Los_Angeles', hazard: 'high_rip_current', surfWindow });
    expect(payload.body).toContain('Best window Thu 10 AM–12 PM.');
    expect(payload.body.length).toBeLessThanOrEqual(FIRST_SIGHTING_BODY_MAX_CHARS);
  });
});


it('retains the window within the character cap with a long beach name', () => {
  const payload = buildFirstSightingPayload({ swell: outlookSwell({ source: 'southern_hemisphere',
    beach: { id: HOME, name: 'A'.repeat(380) }, arrivalAt: '2026-10-06T16:00:00.000Z', peakAt: '2026-10-08T22:00:00.000Z' }), timezone: 'America/Los_Angeles', hazard: 'high_surf',
    surfWindow: { state: 'recommended', window: { start: '2026-10-08T17:00:00.000Z', end: '2026-10-08T19:00:00.000Z',
      localDate: '2026-10-08', timezone: 'America/Los_Angeles', faceHeightFt: { min: 3, max: 4 } }, reasons: [] } });
  expect(payload.body).toContain('Best window Thu 10 AM–12 PM.');
  expect(payload.body.length).toBeLessThanOrEqual(FIRST_SIGHTING_BODY_MAX_CHARS);
});

describe("story push (swell_story_push on)", () => {
  const timezone = "America/Los_Angeles";
  // Monday Nov 16, 2026, 10:00 PT.
  const NOW = new Date("2026-11-16T18:00:00.000Z");
  const swell = outlookSwell({ arrivalAt: "2026-11-19T15:00:00.000Z", peakAt: "2026-11-20T17:00:00.000Z",
    directionLabel: "W", periodS: 8, faceHeightFt: { min: 3, max: 4 }, beach: { id: HOME, name: "Solana Beach" },
    beachCount: 1, sizeByOrientation: { southFacing: null, westFacing: null }, source: "unknown" });
  const WRITTEN = "A west short-period storm swell arrives Thursday and peaks Friday, head-high at most spots and overhead at the standouts.";
  const story = (overrides: Partial<PushRegionStory> = {}): PushRegionStory => ({
    regionEventKey: "San Diego:W:2026-11-20:s", storyKey: "6-2-2026-11-20-s", story: WRITTEN, storySource: "written",
    directionLabel: "W", kind: "storm", periodS: 8, peakAt: "2026-11-20T17:00:00.000Z", ...overrides,
  });

  it("names the region swell, then 'on the way' and its peak day, with no number", () => {
    expect(renderStoryPushTitle(story(), timezone, NOW)).toBe("W storm swell on the way, Nov 20");
    const ssw = story({ directionLabel: "SSW", kind: "swell", periodS: 17, peakAt: "2026-11-23T17:00:00.000Z" });
    expect(renderStoryPushTitle(ssw, timezone, NOW)).toBe("SSW groundswell on the way, Nov 23");
    // Three days or less: the weekday.
    expect(renderStoryPushTitle(story({ peakAt: "2026-11-19T17:00:00.000Z" }), timezone, NOW)).toBe("W storm swell on the way, Thu");
    expect(renderStoryPushTitle(story({ kind: "swell", periodS: 11 }), timezone, NOW)).toBe("W swell on the way, Nov 20");
    expect(renderStoryPushTitle(story({ kind: "swell", periodS: 7 }), timezone, NOW)).toBe("W windswell on the way, Nov 20");
  });

  it("names a holiday peak by the holiday, not the date", () => {
    // Saturday Nov 21, 2026: the WNW groundswell that peaks on Thanksgiving, five days out.
    const saturday = new Date("2026-11-21T20:24:00.000Z");
    const wnw = story({ directionLabel: "WNW", kind: "swell", periodS: 17, peakAt: "2026-11-26T20:00:00.000Z" });
    expect(renderStoryPushTitle(wnw, timezone, saturday)).toBe("Thanksgiving groundswell on the way");
    expect(renderStoryPushTitle({ ...wnw, peakAt: "2026-11-27T20:00:00.000Z" }, timezone, saturday))
      .toBe("WNW groundswell on the way, Nov 27");
  });

  it("names a too-long title's swell plain 'swell', and gives no title past nine days or in the past", () => {
    // 41 characters with "storm swell".
    const long = story({ directionLabel: "WNWNWNWNWN", peakAt: "2026-11-23T17:00:00.000Z" });
    expect(`WNWNWNWNWN storm swell on the way, Nov 23`.length).toBe(41);
    expect(renderStoryPushTitle(long, timezone, NOW)).toBe("WNWNWNWNWN swell on the way, Nov 23");
    expect(renderStoryPushTitle(story({ peakAt: "2026-11-26T17:00:00.000Z" }), timezone, NOW)).toBeNull();
    expect(renderStoryPushTitle(story({ peakAt: "2026-11-15T17:00:00.000Z" }), timezone, NOW)).toBeNull();
  });

  it("leads with the card sentence, then the one number, and records the source; keys stay today's", () => {
    const today = buildFirstSightingPayload({ swell, timezone, now: NOW });
    const told = buildFirstSightingPayload({ swell, timezone, now: NOW, storyPush: { story: story() } });
    expect(told.title).toBe("W storm swell on the way, Nov 20");
    expect(told.body).toBe(`${WRITTEN} Sets to 4 ft at Solana Beach.`);
    expect(told).toMatchObject({ region_event_key: "San Diego:W:2026-11-20:s", story_key: "6-2-2026-11-20-s", body_source: "written" });
    expect({ event_key: told.event_key, title_id: told.title_id, share_url: told.share_url })
      .toEqual({ event_key: today.event_key, title_id: today.title_id, share_url: today.share_url });
    const { title: _t, body: _b, region_event_key: _r, story_key: _s, body_source: _o, ...rest } = told;
    const { title: _tt, body: _bb, ...todayRest } = today;
    expect(rest).toEqual(todayRest);
  });

  it("sends today's text, marked template, with no match or a body past the character cap", () => {
    const today = buildFirstSightingPayload({ swell, timezone, now: NOW });
    expect(buildFirstSightingPayload({ swell, timezone, now: NOW, storyPush: { story: null } }))
      .toEqual({ ...today, body_source: "template" });
    const long = buildFirstSightingPayload({ swell: { ...swell, beach: { id: HOME, name: "B".repeat(280) } }, timezone, now: NOW,
      storyPush: { story: story({ story: `${"A west storm swell arrives Thursday. ".repeat(6)}`.trim() }) } });
    expect(long.title).toBe(renderFirstSightingTitle({ ...swell, beach: { id: HOME, name: "B".repeat(280) } }, timezone, NOW));
    expect(long).toMatchObject({ region_event_key: "San Diego:W:2026-11-20:s", body_source: "template" });
    expect(long.body.length).toBeLessThanOrEqual(FIRST_SIGHTING_BODY_MAX_CHARS);
  });

  it("tells the Nov 21 Thanksgiving swell as one report: no beach count, every height in one sentence", () => {
    const saturday = new Date("2026-11-21T20:24:00.000Z");
    const wnw = outlookSwell({ arrivalAt: "2026-11-25T16:00:00.000Z", peakAt: "2026-11-26T20:00:00.000Z",
      fadeAt: "2026-11-27T20:00:00.000Z", directionLabel: "WNW", periodS: 17, faceHeightFt: { min: 2.5, max: 3.5 },
      beach: { id: HOME, name: "Avalanche" }, beachCount: 2, sizeByOrientation: { southFacing: null, westFacing: null },
      source: "unknown", options: [{ beachId: OTHER, beachName: "Mission Beach", relation: "nearby", faceHeightFt: { min: 2, max: 3 } }] });
    const told = buildFirstSightingPayload({ swell: wnw, timezone, now: saturday, storyPush: { story: story({
      story: "A long-period WNW groundswell is lining up to roll in Wed Nov 25, peak Thanksgiving Day and fade Fri Nov 27.", storySource: "code",
      directionLabel: "WNW", kind: "swell", periodS: 17, peakAt: "2026-11-26T20:00:00.000Z" }) } });
    expect(told.title).toBe("Thanksgiving groundswell on the way");
    expect(told.body).toBe("A long-period WNW groundswell is lining up to roll in Wed Nov 25, peak Thanksgiving Day and fade Fri Nov 27. "
      + "Sets to 3.5 ft at Avalanche and 3 ft at Mission Beach.");
  });

  it("keeps the payload field for field today's without storyPush", () => {
    const today = buildFirstSightingPayload({ swell, timezone, now: NOW });
    expect(Object.keys(today)).not.toEqual(expect.arrayContaining(["body_source"]));
    expect("region_event_key" in today || "story_key" in today || "body_source" in today).toBe(false);
  });
});
