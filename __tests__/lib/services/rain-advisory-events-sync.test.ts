/** @jest-environment node */
import { syncCountyRainAdvisory, syncMetarRainAdvisories } from "@/lib/services/water-quality/rain-advisory-events-sync";
import type { RainAdvisoryEvent } from "@/lib/services/water-quality/rain-advisory-events";

const now = new Date("2026-10-17T18:00:00Z");
const wet = { region: "huntington_newport", windowEnd: now.toISOString(), totalIn: 0.4,
  lastRainAt: "2026-10-17T17:00:00Z", dryConfirmed: false, stations: ["KLGB", "KSNA"] };
const active: RainAdvisoryEvent = { id: "11111111-1111-4111-8111-111111111111", region: wet.region,
  source: "metar_runoff", status: "active", started_at: "2026-10-12T18:00:00Z",
  last_rain_at: "2026-10-12T17:00:00Z", expires_at: "2026-10-15T17:00:00Z",
  ended_at: null, end_reason: null, sources: {}, created_at: "2026-10-12T18:00:00Z",
  updated_at: "2026-10-12T18:00:00Z" };

function fakeClient(event: RainAdvisoryEvent | null, readError: unknown = null, insertError: unknown = null) {
  const filters: Array<[string, string]> = [];
  const writes: Array<Record<string, unknown>> = [];
  const from = jest.fn(() => {
    let operation: "read" | "insert" | "update" = "read";
    let values: Record<string, unknown> = {};
    const query: {
      select: jest.Mock; eq: jest.Mock; order: jest.Mock; limit: jest.Mock;
      insert: jest.Mock; update: jest.Mock; single: jest.Mock;
      then: (resolve: (value: { data: unknown; error: unknown }) => unknown) => Promise<unknown>;
    } = {
      select: jest.fn(() => query),
      eq: jest.fn((key: string, value: string) => { filters.push([key, value]); return query; }),
      order: jest.fn(() => query), limit: jest.fn(() => query),
      insert: jest.fn((input: Record<string, unknown>) => { operation = "insert"; values = input; writes.push(input); return query; }),
      update: jest.fn((input: Record<string, unknown>) => { operation = "update"; values = input; writes.push(input); return query; }),
      single: jest.fn(async () => ({ data: insertError ? null : { id: active.id }, error: insertError })),
      then: (resolve: (value: { data: unknown; error: unknown }) => unknown) => {
        const response = operation === "read" ? { data: event ? [event] : [], error: readError }
          : { data: [values], error: null };
        return Promise.resolve(response).then(resolve);
      },
    };
    return query;
  });
  return { client: { from }, filters, writes };
}

it("returns table_missing for either database code and treats concurrent inserts as no-ops", async () => {
  for (const code of ["42P01", "PGRST205"]) {
    const missing = fakeClient(null, { code });
    await expect(syncMetarRainAdvisories(missing.client, [wet], now)).resolves.toEqual({ status: "table_missing" });
    expect(missing.writes).toEqual([]);
  }
  const concurrent = fakeClient(null, null, { code: "23505" });
  await expect(syncMetarRainAdvisories(concurrent.client, [wet], now)).resolves.toEqual({
    status: "ok", opened: [], extended: [], ended: [],
  });
});

it("ends a County event only after a completed sub-threshold run", async () => {
  const county = fakeClient({ ...active, region: "san_diego", source: "county_general" });
  const result = await syncCountyRainAdvisory(county.client, { id: active.id,
    fetched_at: now.toISOString(), advisory_count: 0 }, now);
  expect(result).toMatchObject({ status: "ok", ended: [{ id: active.id, region: "san_diego" }] });
  expect(county.filters).toContainEqual(["status", "active"]);
  expect(county.writes[0]).toMatchObject({ status: "ended", end_reason: "county_lifted" });
});

it("conditions extend and end writes on an active status", async () => {
  const extended = fakeClient(active);
  expect(await syncMetarRainAdvisories(extended.client, [wet], now)).toMatchObject({ status: "ok",
    extended: [{ id: active.id, region: active.region }] });
  expect(extended.filters).toContainEqual(["status", "active"]);
  expect(extended.writes[0]).toMatchObject({ last_rain_at: wet.lastRainAt,
    expires_at: "2026-10-20T17:00:00.000Z" });
  const ending = fakeClient(active);
  expect(await syncMetarRainAdvisories(ending.client, [{ ...wet, totalIn: 0, lastRainAt: null,
    dryConfirmed: true }], now)).toMatchObject({ status: "ok", ended: [{ id: active.id }] });
  expect(ending.filters).toContainEqual(["status", "active"]);
  expect(ending.writes[0]).toMatchObject({ status: "ended", end_reason: "dry_72h" });
});

describe("a San Diego County event at its 72 hour end", () => {
  const countyEvent: RainAdvisoryEvent = { ...active, region: "san_diego", source: "county_general",
    last_rain_at: null, expires_at: "2026-10-17T17:00:00Z" };
  const dry = { region: "san_diego", windowEnd: now.toISOString(), totalIn: 0, lastRainAt: null,
    dryConfirmed: true, stations: ["KSAN"] };
  const minutesAgo = (minutes: number): string => new Date(now.getTime() - minutes * 60_000).toISOString();

  // Answers by table: the County run read, the event read, and the event writes.
  function tableClient(args: {
    event: RainAdvisoryEvent;
    countyRuns?: Array<{ fetched_at: string; advisory_count: number }>;
    countyError?: unknown;
    updateError?: unknown;
  }) {
    const countyFilters: Array<[string, string]> = [];
    const writes: Array<Record<string, unknown>> = [];
    const tables: string[] = [];
    const from = jest.fn((table: string) => {
      tables.push(table);
      let operation: "read" | "update" = "read";
      const query: Record<string, unknown> = {};
      Object.assign(query, {
        select: jest.fn(() => query),
        eq: jest.fn((key: string, value: string) => {
          if (table === "county_beach_advisory_runs") countyFilters.push([key, value]);
          return query;
        }),
        order: jest.fn(() => query),
        limit: jest.fn(() => query),
        update: jest.fn((input: Record<string, unknown>) => { operation = "update"; writes.push(input); return query; }),
        then: (resolve: (value: { data: unknown; error: unknown }) => unknown) => {
          const response = table === "county_beach_advisory_runs"
            ? { data: args.countyError ? null : args.countyRuns ?? [], error: args.countyError ?? null }
            : operation === "read" ? { data: [args.event], error: null }
              : { data: args.updateError ? null : [{ id: args.event.id }], error: args.updateError ?? null };
          return Promise.resolve(response).then(resolve);
        },
      });
      return query;
    });
    return { client: { from }, countyFilters, writes, tables };
  }

  it("stays active while a current County run still lists the general advisory", async () => {
    const held = tableClient({ event: countyEvent, countyRuns: [{ fetched_at: minutesAgo(20), advisory_count: 41 }] });
    await expect(syncMetarRainAdvisories(held.client, [dry], now)).resolves.toEqual({
      status: "ok", opened: [], extended: [], ended: [],
    });
    expect(held.writes).toEqual([]);
    expect(held.countyFilters).toEqual(expect.arrayContaining([
      ["source_identifier", "county-san-diego-dehq-sdbeachinfo"], ["status", "completed"],
    ]));
  });

  it("ends with county_lifted on the timer when a current County run lists under 30 sites", async () => {
    const lifted = tableClient({ event: countyEvent, countyRuns: [{ fetched_at: minutesAgo(20), advisory_count: 12 }] });
    await expect(syncMetarRainAdvisories(lifted.client, [dry], now)).resolves.toMatchObject({
      status: "ok", ended: [{ id: countyEvent.id, region: "san_diego" }],
    });
    expect(lifted.writes[0]).toMatchObject({ status: "ended", end_reason: "county_lifted" });
  });

  const unknownCounty: Array<[string, { countyRuns?: Array<{ fetched_at: string; advisory_count: number }>; countyError?: unknown }]> = [
    ["the latest completed run is over 2 hours old", { countyRuns: [{ fetched_at: minutesAgo(125), advisory_count: 41 }] }],
    ["the County has no completed run", { countyRuns: [] }],
    ["the County run read fails", { countyError: { code: "PGRST000", message: "County read failed" } }],
  ];

  it.each(unknownCounty)("holds the event at its due run when %s", async (_case, county) => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const held = tableClient({ event: countyEvent, ...county });
    await expect(syncMetarRainAdvisories(held.client, [dry], now)).resolves.toEqual({
      status: "ok", opened: [], extended: [], ended: [],
    });
    expect(held.writes).toEqual([]);
    expect(held.tables).toContain("county_beach_advisory_runs");
    warn.mockRestore();
  });

  it.each(unknownCounty)("ends with dry_72h 24 hours past the timer when %s", async (_case, county) => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const overdue = { ...countyEvent, expires_at: new Date(now.getTime() - 24 * 60 * 60_000).toISOString() };
    const timer = tableClient({ event: overdue, ...county });
    await expect(syncMetarRainAdvisories(timer.client, [dry], now)).resolves.toMatchObject({
      status: "ok", ended: [{ id: countyEvent.id, region: "san_diego" }],
    });
    expect(timer.writes[0]).toMatchObject({ status: "ended", ended_at: now.toISOString(), end_reason: "dry_72h" });
    warn.mockRestore();
  });

  it("still reports an event write failure as an error", async () => {
    const failing = tableClient({ event: countyEvent, countyRuns: [{ fetched_at: minutesAgo(20), advisory_count: 12 }],
      updateError: { code: "PGRST000", message: "update failed" } });
    await expect(syncMetarRainAdvisories(failing.client, [dry], now)).resolves.toEqual({
      status: "error", error: { code: "PGRST000", message: "update failed" },
    });
  });

  it("does not read the County for a gauge region's timer end", async () => {
    const gauges = tableClient({ event: { ...active, expires_at: "2026-10-17T17:00:00Z" } });
    await expect(syncMetarRainAdvisories(gauges.client, [{ ...dry, region: active.region }], now)).resolves
      .toMatchObject({ status: "ok", ended: [{ id: active.id }] });
    expect(gauges.tables).not.toContain("county_beach_advisory_runs");
  });
});
