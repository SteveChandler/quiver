/** @jest-environment node */
import { NextRequest } from "next/server";
import beaches from "@/__tests__/fixtures/map-region-sets/public-beaches-2026-12-03.json";
import { bulkForecastHandler } from "@/app/api/forecasts/bulk/route";
import { assignMapRegionSets, MAP_REGION_SETS } from "@/lib/map/map-region-sets";
import { withMapBeachWaterQuality } from "@/lib/services/nearby-beach-service";
import {
  bestVerdict,
  computeMapRegionVerdicts,
  labelsFromBulkTimeline,
} from "@/lib/services/map-region-verdicts";
import type { Beach } from "@/types/database";

jest.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
jest.mock("@/app/api/forecasts/bulk/route", () => ({ bulkForecastHandler: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createPublicReadClient: jest.fn(() => ({ client: "public-read" })) }));
jest.mock("@/lib/middleware/api-wrappers", () => ({
  withRateLimit: (handler: unknown) => handler,
}));
jest.mock("@/lib/services/nearby-beach-service", () => ({
  getPublicMapBeaches: jest.fn(async () => jest.requireActual("@/__tests__/fixtures/map-region-sets/public-beaches-2026-12-03.json")),
  withMapBeachWaterQuality: jest.fn(async (rows: unknown[]) => rows),
}));

const realBeaches = beaches as unknown as Beach[];
const mockBulk = bulkForecastHandler as jest.Mock;
const hawaiiIds = new Set(assignMapRegionSets(realBeaches).get("hawaii")!.map((beach) => beach.id));
type Label = "Worth it" | "Maybe" | "Skip" | null;

function bulkAnswers(labelFor: (beachId: string) => Label, failFor?: (beachIds: string[]) => boolean): void {
  mockBulk.mockImplementation(async (request: NextRequest) => {
    const ids = (request.nextUrl.searchParams.get("beachIds") ?? "").split(",");
    if (failFor?.(ids)) return Response.json({ error: "boom" }, { status: 500 });
    const start = request.nextUrl.searchParams.get("timelineStart");
    return Response.json({
      data: {
        hourlySwellTimeline: {
          timestamps: [start],
          partitionsByBeach: Object.fromEntries(ids.map((id) => [id, [{ recommendationLabel: labelFor(id) }]])),
        },
      },
    });
  });
}

describe("map region verdicts (map_globe_intro)", () => {
  beforeEach(() => mockBulk.mockReset());

  it("ranks the best verdict Worth it > Maybe > Skip > none", () => {
    expect(bestVerdict(["Skip", "Maybe", null])).toBe("Maybe");
    expect(bestVerdict(["Maybe", "Worth it", "Skip"])).toBe("Worth it");
    expect(bestVerdict(["Skip", null])).toBe("Skip");
    expect(bestVerdict([null, null])).toBeNull();
    expect(bestVerdict([])).toBeNull();
  });

  it("reads each beach's first timeline frame from the shared bulk handler, signed out", async () => {
    bulkAnswers((id) => (id === "a" ? "Worth it" : null));
    const hour = new Date("2026-12-03T21:00:00.000Z");
    const labels = await labelsFromBulkTimeline(["a", "b"], hour, new AbortController().signal);
    expect(labels).toEqual({ a: "Worth it", b: null });
    const [request, context] = mockBulk.mock.calls[0] as [NextRequest, { user: unknown; supabase: unknown }];
    const params = Object.fromEntries(request.nextUrl.searchParams);
    expect(params).toEqual({
      beachIds: "a,b",
      timeline: "hourly",
      includeConditions: "true",
      timelineOnly: "true",
      timelineBeachIds: "a,b",
      timelineStart: hour.toISOString(),
      timelineHours: "1",
    });
    expect(context.user).toBeNull();
    expect(context.supabase).toEqual({ client: "public-read" });
  });

  it("gives one dot per leaf region and map group, never a parent region", async () => {
    bulkAnswers(() => "Skip");
    const result = await computeMapRegionVerdicts({ beaches: realBeaches, hour: new Date("2026-12-03T21:00:00.000Z") });
    expect(result.regions.map((region) => region.id)).toEqual(MAP_REGION_SETS.map((set) => set.id));
    expect(result.regions.map((region) => region.id)).not.toEqual(expect.arrayContaining(["southern-california"]));
    expect(result.regions.reduce((sum, region) => sum + region.beachCount, 0)).toBe(realBeaches.length);
    for (const call of mockBulk.mock.calls) {
      expect((call[0] as NextRequest).nextUrl.searchParams.get("beachIds")!.split(",").length).toBeLessThanOrEqual(20);
    }
  });

  it("keeps the other regions when one region's read fails", async () => {
    bulkAnswers(
      (id) => (hawaiiIds.has(id) ? "Worth it" : "Maybe"),
      (ids) => ids.some((id) => hawaiiIds.has(id)),
    );
    const result = await computeMapRegionVerdicts({ beaches: realBeaches, hour: new Date("2026-12-03T21:00:00.000Z") });
    expect(result.failedRegionIds).toEqual(["hawaii"]);
    expect(result.regions.find((region) => region.id === "hawaii")!.best).toBeNull();
    expect(result.regions.find((region) => region.id === "oregon")!.best).toBe("Maybe");
  });

  it("never lets a beach under a water-quality hold lead its region", async () => {
    const [heldId] = [...hawaiiIds];
    bulkAnswers((id) => (id === heldId ? "Worth it" : "Skip"));
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour: new Date("2026-12-03T21:00:00.000Z"),
      heldBeachIds: new Set([heldId]),
    });
    const hawaii = result.regions.find((region) => region.id === "hawaii")!;
    expect(hawaii.best).toBe("Skip");
    expect(hawaii.counts.held).toBe(1);
  });

  it("ends a pass at the deadline even when a read never answers", async () => {
    const labelsFor = jest.fn((ids: string[]) =>
      ids.some((id) => hawaiiIds.has(id))
        ? new Promise<Record<string, Label>>(() => {})
        : Promise.resolve(Object.fromEntries(ids.map((id) => [id, "Maybe" as Label]))));
    const result = await computeMapRegionVerdicts({
      beaches: realBeaches,
      hour: new Date("2026-12-03T21:00:00.000Z"),
      labelsFor,
      deadlineMs: 50,
    });
    expect(result.failedRegionIds).toContain("hawaii");
    expect(result.regions.find((region) => region.id === "hawaii")!.best).toBeNull();
  });

  describe("GET /api/map/region-verdicts", () => {
    // The route keeps a degraded pass in memory for its hour, so each test runs in its own hour.
    const HOUR_MS = 60 * 60 * 1000;
    let testHour = 0;
    beforeEach(() => {
      testHour += 1;
      jest.useFakeTimers({
        now: Date.UTC(2026, 11, 3, 0, 5) + testHour * HOUR_MS,
        doNotFake: [
          "hrtime", "nextTick", "performance", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame",
          "requestIdleCallback", "cancelIdleCallback", "setImmediate", "clearImmediate", "setInterval",
          "clearInterval", "setTimeout", "clearTimeout",
        ],
      });
    });
    afterEach(() => jest.useRealTimers());

    async function get(path: string): Promise<Response> {
      const { GET } = await import("@/app/api/map/region-verdicts/route");
      return GET(new NextRequest(`http://localhost${path}`));
    }

    it("answers with a shared cache header and the best verdict per region", async () => {
      bulkAnswers((id) => (hawaiiIds.has(id) ? "Worth it" : "Skip"));
      const response = await get("/api/map/region-verdicts");
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("public, s-maxage=900, stale-while-revalidate=1800");
      const { data } = await response.json();
      expect(data.regions.find((region: { id: string }) => region.id === "hawaii").best).toBe("Worth it");
      expect(data.regions.find((region: { id: string }) => region.id === "oregon").best).toBe("Skip");
    });

    it("never fails the whole answer for one bad region, and caches it only briefly", async () => {
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      bulkAnswers(() => "Maybe", (ids) => ids.some((id) => hawaiiIds.has(id)));
      const response = await get("/api/map/region-verdicts");
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("public, s-maxage=60");
      const { data } = await response.json();
      expect(data.regions.find((region: { id: string }) => region.id === "hawaii").best).toBeNull();
      expect(data.regions.find((region: { id: string }) => region.id === "florida").best).toBe("Maybe");
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it("serves a degraded pass from memory for 60 s, then runs a new pass", async () => {
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      bulkAnswers(() => "Maybe", (ids) => ids.some((id) => hawaiiIds.has(id)));
      await get("/api/map/region-verdicts");
      bulkAnswers(() => "Skip");
      mockBulk.mockClear();

      jest.setSystemTime(Date.now() + 59_000);
      const held = await get("/api/map/region-verdicts");
      expect(held.headers.get("cache-control")).toBe("public, s-maxage=60");
      expect((await held.json()).data.regions.find((region: { id: string }) => region.id === "hawaii").best).toBeNull();
      expect(mockBulk).not.toHaveBeenCalled();

      jest.setSystemTime(Date.now() + 2_000);
      const fresh = await get("/api/map/region-verdicts");
      expect(fresh.headers.get("cache-control")).toBe("public, s-maxage=900, stale-while-revalidate=1800");
      expect((await fresh.json()).data.regions.find((region: { id: string }) => region.id === "hawaii").best).toBe("Skip");
      expect(mockBulk).toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it("runs one pass for concurrent requests on a cold hour", async () => {
      bulkAnswers(() => "Maybe");
      await get("/api/map/region-verdicts");
      const onePass = mockBulk.mock.calls.length;
      mockBulk.mockClear();
      const responses = await Promise.all([get("/api/map/region-verdicts"), get("/api/map/region-verdicts")]);
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      expect(mockBulk.mock.calls.length).toBe(onePass);
    });

    it("reads the water-quality holds and drops held beaches from the region verdict", async () => {
      const [heldId] = [...hawaiiIds];
      (withMapBeachWaterQuality as jest.Mock).mockImplementationOnce(async (rows: Beach[]) =>
        rows.map((row) => ({ ...row, waterQualityHold: row.id === heldId ? "advisory" : null })));
      bulkAnswers((id) => (id === heldId ? "Worth it" : "Skip"));
      const { data } = await (await get("/api/map/region-verdicts")).json();
      expect(data.regions.find((region: { id: string }) => region.id === "hawaii").best).toBe("Skip");
    });

    it("lists one set's beaches nearest its centre first, and 404s an unknown set", async () => {
      const response = await get("/api/map/region-verdicts?set=hawaii");
      const { data } = await response.json();
      expect(data.beaches).toHaveLength(hawaiiIds.size);
      expect(data.beaches.every((beach: Beach) => hawaiiIds.has(beach.id))).toBe(true);
      const fromCentre = (beach: Beach): number => ((beach.lat ?? 0) - 20.902) ** 2 + ((beach.lon ?? 0) + 157.738) ** 2;
      const distances = data.beaches.map(fromCentre);
      expect(distances).toEqual([...distances].sort((left: number, right: number) => left - right));
      expect((await get("/api/map/region-verdicts?set=southern-california")).status).toBe(404);
    });
  });
});
