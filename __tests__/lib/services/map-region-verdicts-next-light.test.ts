/** @jest-environment node */
import { NextRequest } from "next/server";
import { unstable_cache } from "next/cache";
import beaches from "@/__tests__/fixtures/map-region-sets/public-beaches-2026-12-03.json";
import { bulkForecastHandler } from "@/app/api/forecasts/bulk/route";
import type { TimelineBeachLight } from "@/lib/domains/conditions/map-forecast";
import { assignMapRegionSets, MAP_REGION_SETS } from "@/lib/map/map-region-sets";
import {
  computeMapRegionVerdicts,
  nextLightSpans,
  readFromBulkTimeline,
  regionVerdictsCacheKey,
  type RegionChunkRead,
} from "@/lib/services/map-region-verdicts";
import type { Beach } from "@/types/database";

jest.mock("next/cache", () => ({ unstable_cache: jest.fn((fn: unknown) => fn) }));
jest.mock("@/app/api/forecasts/bulk/route", () => ({ bulkForecastHandler: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createPublicReadClient: jest.fn(() => ({ client: "public-read" })) }));
jest.mock("@/lib/middleware/api-wrappers", () => ({
  withRateLimit: (handler: unknown) => handler,
}));
jest.mock("@/lib/services/nearby-beach-service", () => ({
  getPublicMapBeaches: jest.fn(async () => jest.requireActual("@/__tests__/fixtures/map-region-sets/public-beaches-2026-12-03.json")),
  withMapBeachWaterQuality: jest.fn(async (rows: unknown[]) => rows),
}));

type Label = "Worth it" | "Maybe" | "Skip" | null;
const HOUR_MS = 60 * 60 * 1000;
const realBeaches = beaches as unknown as Beach[];
const setIds = (setId: string): string[] => assignMapRegionSets(realBeaches).get(setId)!.map((beach) => beach.id);
const hawaiiIds = setIds("hawaii");
const oregonIds = new Set(setIds("oregon"));
// 19:00 HST: Hawaii after last light.
const hour = new Date("2026-12-04T05:00:00.000Z");
const firstLight = "2026-12-04T16:30:00.000Z";
const lastLight = "2026-12-05T04:20:00.000Z";
/** Hours after 16:00Z, the first hour of Hawaii's next light. */
const iso = (index: number): string => new Date(Date.parse("2026-12-04T16:00:00.000Z") + index * HOUR_MS).toISOString();

const dark = (start = firstLight, end = lastLight): TimelineBeachLight =>
  ({ outsideLight: true, nextLightStart: start, nextLightEnd: end });
const lit: TimelineBeachLight = { outsideLight: false, nextLightStart: null, nextLightEnd: null };
const hawaiiDark = (id: string): TimelineBeachLight => (hawaiiIds.includes(id) ? dark() : lit);

/** One 26 h read per chunk: labels by beach and hour (Skip by default) and the light at the hour. */
function reads(
  lightOf: (id: string) => TimelineBeachLight | undefined,
  labelAt: (id: string, timestamp: string) => Label = () => "Skip",
) {
  return jest.fn(async (ids: string[], at: Date): Promise<RegionChunkRead> => {
    const timestamps = Array.from({ length: 26 }, (_, index) => new Date(at.getTime() + index * HOUR_MS).toISOString());
    const light: Record<string, TimelineBeachLight> = {};
    for (const id of ids) {
      const entry = lightOf(id);
      if (entry) light[id] = entry;
    }
    return {
      light,
      window: {
        timestamps,
        labelsByBeach: Object.fromEntries(ids.map((id) => [id, timestamps.map((timestamp) => labelAt(id, timestamp))])),
      },
    };
  });
}

const region = (result: Awaited<ReturnType<typeof computeMapRegionVerdicts>>, id: string) =>
  result.regions.find((candidate) => candidate.id === id)!;

describe("map region verdicts: next light (map_globe_intro)", () => {
  it("keeps regions in light on the current hour, even with better labels later", async () => {
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      readFor: reads(() => lit, (_, timestamp) => (timestamp === hour.toISOString() ? "Skip" : "Worth it")),
    });
    for (const entry of result.regions) {
      expect(entry).toMatchObject({ basis: "now", hour: hour.toISOString(), best: "Skip" });
    }
    // One read per chunk, as before the change.
    expect(result.queries).toBe(47);
  });

  it("gives a dark region its best over the next light and the earliest hour with it", async () => {
    const [a, b, c] = hawaiiIds;
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      // Beach c's own light ends at 19:00Z: its 20:00Z label is outside its window.
      readFor: reads((id) => (id === c ? dark(firstLight, "2026-12-04T19:00:00.000Z") : hawaiiDark(id)), (id, timestamp) => {
        if (id === a && timestamp === iso(2)) return "Maybe";
        if (id === b && (timestamp === iso(5) || timestamp === iso(8))) return "Worth it";
        if (id === c && timestamp === iso(4)) return "Worth it";
        // Before first light and after last light: dark hours.
        if (id === a && (timestamp === iso(-3) || timestamp === iso(14))) return "Worth it";
        return "Skip";
      }),
    });
    const hawaii = region(result, "hawaii");
    expect(hawaii).toMatchObject({ basis: "next-light", best: "Worth it", hour: iso(5) });
    expect(hawaii.counts).toMatchObject({ worthIt: 1, maybe: 0, skip: hawaiiIds.length - 1, noRead: 0 });
    expect(region(result, "oregon")).toMatchObject({ basis: "now", best: "Skip", hour: hour.toISOString() });
  });

  it("keeps a region on now when one of its beaches is in light", async () => {
    const [first] = hawaiiIds;
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      readFor: reads((id) => (id === first ? lit : hawaiiDark(id)), () => "Worth it"),
    });
    // Frame 0 says Worth it, so this region is not even a candidate.
    expect(region(result, "hawaii")).toMatchObject({ basis: "now", best: "Worth it" });
    const skipNow = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      readFor: reads((id) => (id === first ? lit : hawaiiDark(id)), (_, timestamp) => (timestamp === hour.toISOString() ? "Skip" : "Worth it")),
    });
    expect(region(skipNow, "hawaii")).toMatchObject({ basis: "now", best: "Skip", hour: hour.toISOString() });
  });

  it("never moves a region with a better label now to the next light", async () => {
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      readFor: reads(() => dark(), (id, timestamp) =>
        timestamp === hour.toISOString() ? (oregonIds.has(id) ? "Maybe" : "Skip") : "Worth it"),
    });
    expect(region(result, "oregon")).toMatchObject({ basis: "now", best: "Maybe" });
  });

  it("stays on now when the handler sends no light (an older handler)", async () => {
    const result = await computeMapRegionVerdicts({ beaches: realBeaches, hour, readFor: reads(() => undefined, () => "Worth it") });
    expect(result.regions.every((entry) => entry.basis === "now")).toBe(true);
  });

  it("stays on now when the next light has no read at all", async () => {
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      readFor: reads(hawaiiDark, (_, timestamp) => (timestamp === hour.toISOString() ? "Skip" : null)),
    });
    expect(region(result, "hawaii")).toMatchObject({ basis: "now", best: "Skip", hour: hour.toISOString() });
  });

  it("fails the region, not falls back to now, when its read fails", async () => {
    const good = reads(hawaiiDark);
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      readFor: jest.fn(async (ids: string[], at: Date) => {
        if (ids.some((id) => hawaiiIds.includes(id))) throw new TypeError("unrelated bug");
        return good(ids, at);
      }),
    });
    expect(result.failedRegionIds).toEqual(["hawaii"]);
    expect(region(result, "hawaii")).toMatchObject({ best: null, basis: "now" });
    expect(region(result, "oregon")).toMatchObject({ basis: "now", best: "Skip" });
  });

  it("leaves held beaches out of the window and the dark test", async () => {
    const [held, other] = hawaiiIds;
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      heldBeachIds: new Set([held]),
      // The held beach is in light; the rest are dark, so the region is dark.
      readFor: reads((id) => (id === held ? lit : hawaiiDark(id)), (id, timestamp) =>
        id === held ? "Worth it" : id === other && timestamp === iso(3) ? "Maybe" : "Skip"),
    });
    const hawaii = region(result, "hawaii");
    expect(hawaii).toMatchObject({ basis: "next-light", best: "Maybe", hour: iso(3) });
    expect(hawaii.counts.held).toBe(1);
  });

  it("gives the nearest unheld beach with the best label as bestBeach, and none without a best", async () => {
    const hawaiiCenter = MAP_REGION_SETS.find((set) => set.id === "hawaii")!.center;
    const byDistance = realBeaches
      .filter((beach) => hawaiiIds.includes(beach.id))
      .sort((left, right) =>
        Math.hypot(left.lat! - hawaiiCenter.lat, left.lon! - hawaiiCenter.lon)
        - Math.hypot(right.lat! - hawaiiCenter.lat, right.lon! - hawaiiCenter.lon));
    const [held, nearest] = byDistance;
    const farthest = byDistance[byDistance.length - 1];
    const leaders = new Set([held.id, nearest.id, farthest.id]);
    const good = reads(() => lit, (id) => (leaders.has(id) ? "Worth it" : "Maybe"));
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      heldBeachIds: new Set([held.id]),
      readFor: jest.fn(async (ids: string[], at: Date) => {
        if (ids.some((id) => oregonIds.has(id))) throw new TypeError("unrelated bug");
        return good(ids, at);
      }),
    });
    expect(region(result, "hawaii")).toMatchObject({ best: "Worth it", bestBeach: { lat: nearest.lat, lon: nearest.lon } });
    // Every other region's best is Maybe: its beach is one with Maybe.
    expect(region(result, "washington")).toMatchObject({ best: "Maybe", bestBeach: { lat: expect.any(Number), lon: expect.any(Number) } });
    expect(region(result, "oregon").best).toBeNull();
    expect(region(result, "oregon")).not.toHaveProperty("bestBeach");
  });

  it("takes a next-light bestBeach from the frame behind the best, among beaches in their own light", async () => {
    const hawaiiCenter = MAP_REGION_SETS.find((set) => set.id === "hawaii")!.center;
    const byDistance = realBeaches
      .filter((beach) => hawaiiIds.includes(beach.id))
      .sort((left, right) =>
        Math.hypot(left.lat! - hawaiiCenter.lat, left.lon! - hawaiiCenter.lon)
        - Math.hypot(right.lat! - hawaiiCenter.lat, right.lon! - hawaiiCenter.lon));
    const leader = byDistance[byDistance.length - 1];
    // Nearer the centre, but Worth it only at a later hour, or in a frame after its own light ends.
    const laterHour = byDistance[0];
    const outOfLight = byDistance[1];
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour,
      readFor: reads(
        (id) => (id === outOfLight.id ? dark(firstLight, "2026-12-04T18:00:00.000Z") : hawaiiDark(id)),
        (id, timestamp) => {
          if (id === leader.id && timestamp === iso(4)) return "Worth it";
          if (id === laterHour.id && timestamp === iso(8)) return "Worth it";
          if (id === outOfLight.id && timestamp === iso(4)) return "Worth it";
          return "Skip";
        },
      ),
    });
    expect(region(result, "hawaii")).toMatchObject({
      basis: "next-light",
      best: "Worth it",
      hour: iso(4),
      bestBeach: { lat: leader.lat, lon: leader.lon },
    });
  });

  it("finds the spans only from beaches that report light", () => {
    expect(nextLightSpans({}, ["a"])).toBeNull();
    expect(nextLightSpans({ a: dark(), b: lit }, ["a", "b"])).toBeNull();
    expect(nextLightSpans({ a: { ...dark(), nextLightStart: null } }, ["a"])).toBeNull();
    const spans = nextLightSpans({ a: dark(), b: dark("2026-12-04T17:10:00.000Z", "2026-12-05T03:00:00.000Z") }, ["a", "b", "c"]);
    expect([...spans!.entries()]).toEqual([
      ["a", { start: Date.parse(firstLight), end: Date.parse(lastLight) }],
      ["b", { start: Date.parse("2026-12-04T17:10:00.000Z"), end: Date.parse("2026-12-05T03:00:00.000Z") }],
    ]);
  });
});

describe("readFromBulkTimeline", () => {
  const mockBulk = bulkForecastHandler as jest.Mock;
  beforeEach(() => mockBulk.mockReset());

  it("asks the bulk handler for 26 h with its gate, and keeps only well-formed light", async () => {
    mockBulk.mockImplementation(async (request: NextRequest) => Response.json({
      data: {
        hourlySwellTimeline: {
          timestamps: [request.nextUrl.searchParams.get("timelineStart"), "2026-12-04T06:00:00.000Z"],
          partitionsByBeach: { a: [{ recommendationLabel: "Skip" }, { recommendationLabel: "Maybe" }], b: [null, null], c: [] },
          lightByBeach: { a: dark(), b: { outsideLight: "yes" }, c: { ...dark(), nextLightEnd: "soon" } },
        },
      },
    }));
    const read = await readFromBulkTimeline(["a", "b", "c"], hour, new AbortController().signal);
    expect(read).toEqual({
      light: { a: dark() },
      window: {
        timestamps: [hour.toISOString(), "2026-12-04T06:00:00.000Z"],
        labelsByBeach: { a: ["Skip", "Maybe"], b: [null, null], c: [null, null] },
      },
    });
    const params = Object.fromEntries((mockBulk.mock.calls[0][0] as NextRequest).nextUrl.searchParams);
    expect(params).toMatchObject({ timelineLight: "true", timelineHours: "26", timelineStart: hour.toISOString() });
  });

  it("reads no light from an older handler, but still fails on an error answer", async () => {
    mockBulk.mockImplementationOnce(async (request: NextRequest) => Response.json({
      data: { hourlySwellTimeline: { timestamps: [request.nextUrl.searchParams.get("timelineStart")], partitionsByBeach: {} } },
    }));
    await expect(readFromBulkTimeline(["a"], hour, new AbortController().signal)).resolves.toMatchObject({ light: {} });
    mockBulk.mockImplementationOnce(async () => Response.json({ error: "boom" }, { status: 500 }));
    await expect(readFromBulkTimeline(["a"], hour, new AbortController().signal)).rejects.toThrow("bulk forecast returned 500");
  });
});

describe("region verdicts cache key", () => {
  it("is versioned, so a pass of the older shape is never served as the new one", async () => {
    expect(regionVerdictsCacheKey("2026-12-04T05:00:00.000Z")).toEqual(["map-region-verdicts", "v3-best-beach", "2026-12-04T05:00:00.000Z"]);
    (bulkForecastHandler as jest.Mock).mockImplementation(async (request: NextRequest) => Response.json({
      data: { hourlySwellTimeline: { timestamps: [request.nextUrl.searchParams.get("timelineStart")], partitionsByBeach: {} } },
    }));
    const { GET } = await import("@/app/api/map/region-verdicts/route");
    await GET(new NextRequest("http://localhost/api/map/region-verdicts"));
    const keys = (unstable_cache as jest.Mock).mock.calls.map(([, key]) => key as string[]);
    const verdictKeys = keys.filter((key) => key[0] === "map-region-verdicts");
    expect(verdictKeys.length).toBeGreaterThan(0);
    for (const key of verdictKeys) expect(key[1]).toBe("v3-best-beach");
  });
});
