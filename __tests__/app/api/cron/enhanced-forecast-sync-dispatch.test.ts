/**
 * Tests for the enhanced-forecast-sync dispatch cron route. vercel.json has
 * one entry per shard with an explicit `?shard=N&shardCount=4`; a call with
 * no shard params falls back to the shard of the current UTC time.
 */

import fs from "fs";
import path from "path";

import {
  POST,
  GET,
} from "@/app/api/cron/enhanced-forecast-sync-dispatch/route";
import { resolveShardFromTime } from "@/app/api/cron/enhanced-forecast-sync/_shared";
import { NextRequest } from "next/server";
import { updateAllBeachForecasts } from "@/lib/utils/forecast-server-utils";
import { getEnhancedShardSchedule } from "@/lib/monitoring/sentry-cron";

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: (table: string) => {
      if (table !== "cron_runs") throw new Error(`Unexpected persistence table: ${table}`);
      return { insert: jest.fn().mockResolvedValue({ error: null }) };
    },
  })),
}));

jest.mock("@/lib/api-utils", () => ({
  createSuccessResponse: jest.fn((data, status = 200) => ({
    json: jest.fn(() =>
      Promise.resolve({
        success: true,
        data,
        timestamp: new Date().toISOString(),
      })
    ),
    status,
  })),
  createErrorResponse: jest.fn((error, details, status = 500) => ({
    json: jest.fn(() =>
      Promise.resolve({
        success: false,
        error,
        details,
        timestamp: new Date().toISOString(),
      })
    ),
    status,
  })),
  validateCronRequest: jest.fn(() => true),
}));

jest.mock("@/lib/monitoring/forecast-logger", () => ({
  forecastLogger: {
    cronStart: jest.fn(),
    cronComplete: jest.fn(),
    cronFailed: jest.fn(),
  },
}));

jest.mock("@/lib/utils/forecast-server-utils", () => ({
  updateAllBeachForecasts: jest.fn(),
}));

describe("resolveShardFromTime", () => {
  it("maps (even hour, :00) → shard 0", () => {
    expect(resolveShardFromTime(new Date("2026-04-20T00:00:00Z"))).toEqual({
      shard: 0,
      shardCount: 4,
    });
    expect(resolveShardFromTime(new Date("2026-04-20T04:15:00Z"))).toEqual({
      shard: 0,
      shardCount: 4,
    });
  });

  it("maps (even hour, :30) → shard 1", () => {
    expect(resolveShardFromTime(new Date("2026-04-20T00:30:00Z"))).toEqual({
      shard: 1,
      shardCount: 4,
    });
    expect(resolveShardFromTime(new Date("2026-04-20T12:45:00Z"))).toEqual({
      shard: 1,
      shardCount: 4,
    });
  });

  it("maps (odd hour, :00) → shard 2", () => {
    expect(resolveShardFromTime(new Date("2026-04-20T01:00:00Z"))).toEqual({
      shard: 2,
      shardCount: 4,
    });
    expect(resolveShardFromTime(new Date("2026-04-20T23:20:00Z"))).toEqual({
      shard: 2,
      shardCount: 4,
    });
  });

  it("maps (odd hour, :30) → shard 3", () => {
    expect(resolveShardFromTime(new Date("2026-04-20T01:30:00Z"))).toEqual({
      shard: 3,
      shardCount: 4,
    });
    expect(resolveShardFromTime(new Date("2026-04-20T23:59:00Z"))).toEqual({
      shard: 3,
      shardCount: 4,
    });
  });

  it("throws for unsupported shardCount", () => {
    expect(() =>
      resolveShardFromTime(new Date("2026-04-20T00:00:00Z"), 3),
    ).toThrow(/shardCount=4/);
  });
});

describe("Enhanced Forecast Sync Dispatch route", () => {
  const originalVercelEnv = process.env.VERCEL_ENV;
  const originalCronBudget = process.env.FORECAST_CRON_TIME_BUDGET_MS;

  const mockRequest = (
    headers: Record<string, string> = {},
    url = "http://localhost/api/cron/enhanced-forecast-sync-dispatch",
  ) => {
    return {
      url,
      headers: {
        get: jest.fn((name: string) => headers[name] || null),
      },
      json: jest.fn(() => Promise.resolve({})),
    } as unknown as NextRequest;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    require("@/lib/api-utils").validateCronRequest.mockReturnValue(true);
    process.env.VERCEL_ENV = "production";
    process.env.FORECAST_CRON_TIME_BUDGET_MS = "1";
    (updateAllBeachForecasts as jest.Mock).mockResolvedValue({
      success: true,
      results: [],
      summary: { total: 2, successful: 2, failed: 0, duration: "0.01s" },
    });
  });

  afterAll(() => {
    if (originalVercelEnv === undefined) {
      delete process.env.VERCEL_ENV;
    } else {
      process.env.VERCEL_ENV = originalVercelEnv;
    }
    if (originalCronBudget === undefined) {
      delete process.env.FORECAST_CRON_TIME_BUDGET_MS;
    } else {
      process.env.FORECAST_CRON_TIME_BUDGET_MS = originalCronBudget;
    }
  });

  it("falls back to time-based shard resolution when URL omits shard params", async () => {
    const request = mockRequest({ authorization: "Bearer valid-cron-secret" });

    const response = await GET(request);
    const data = await response.json();

    expect(data.success).toBe(true);
    // Can't assert exact shard (depends on wall clock), but shard/shardCount
    // MUST be present and numerically valid.
    expect(updateAllBeachForecasts).toHaveBeenCalledWith(
      expect.objectContaining({
        shard: expect.any(Number),
        shardCount: 4,
      }),
    );
    const callArg = (updateAllBeachForecasts as jest.Mock).mock.calls[0][0];
    expect(callArg.shard).toBeGreaterThanOrEqual(0);
    expect(callArg.shard).toBeLessThan(4);
  });

  it("still honours explicit URL shard params when provided", async () => {
    const request = mockRequest(
      { authorization: "Bearer valid-cron-secret" },
      "http://localhost/api/cron/enhanced-forecast-sync-dispatch?shard=2&shardCount=4",
    );

    await POST(request);

    expect(updateAllBeachForecasts).toHaveBeenCalledWith(
      expect.objectContaining({ shard: 2, shardCount: 4 }),
    );
  });

  it("rejects non-production environments", async () => {
    process.env.VERCEL_ENV = "preview";

    const request = mockRequest({ authorization: "Bearer valid-cron-secret" });

    const response = await POST(request);
    const data = await response.json();

    expect(data.success).toBe(false);
    expect(data.error).toBe("Forbidden");
  });

  it("rejects unauthorized cron requests", async () => {
    const { validateCronRequest } = require("@/lib/api-utils");
    validateCronRequest.mockReturnValue(false);

    const request = mockRequest({ authorization: "Bearer wrong" });

    const response = await POST(request);
    const data = await response.json();

    expect(data.success).toBe(false);
    expect(data.error).toBe("Unauthorized");
  });
});

// 2026-12-07: the single `0,30 * * * *` entry took the shard from the wall
// clock, so a run 30 min late did the next shard and 2 h late wrapped around.
describe("vercel.json enhanced forecast shard schedule", () => {
  const DISPATCH = "/api/cron/enhanced-forecast-sync-dispatch";
  const config = JSON.parse(fs.readFileSync(path.join(process.cwd(), "vercel.json"), "utf8")) as {
    crons: Array<{ path: string; schedule: string }>;
  };
  const entries = config.crons
    .filter((cron) => cron.path.split("?")[0] === DISPATCH)
    .map((cron) => {
      const params = new URL(cron.path, "http://localhost").searchParams;
      return { ...cron, shard: Number(params.get("shard")), shardCount: Number(params.get("shardCount")) };
    });

  // Expands one cron field (digits, *, lists, ranges, steps) to its values.
  const expandField = (field: string, min: number, max: number): number[] => {
    const values = new Set<number>();
    for (const part of field.split(",")) {
      const [range, stepRaw] = part.split("/");
      const step = stepRaw === undefined ? 1 : Number(stepRaw);
      const [lo, hi] = range === "*"
        ? [min, max]
        : range.includes("-")
          ? range.split("-").map(Number)
          : [Number(range), stepRaw === undefined ? Number(range) : max];
      for (let v = lo; v <= hi; v += step) values.add(v);
    }
    return [...values].sort((a, b) => a - b);
  };
  // Minutes of the UTC day at which a daily-repeating schedule fires.
  const firingMinutesOfDay = (schedule: string): number[] => {
    const [minute, hour, ...rest] = schedule.split(" ");
    expect(rest).toEqual(["*", "*", "*"]);
    return expandField(hour, 0, 23).flatMap((h) => expandField(minute, 0, 59).map((m) => h * 60 + m));
  };
  const atMinuteOfDay = (minuteOfDay: number): Date => new Date(Date.UTC(2026, 11, 7, 0, minuteOfDay));

  it("has one entry per shard, each with an explicit shard and shardCount=4", () => {
    expect(entries.map((e) => e.shard).sort()).toEqual([0, 1, 2, 3]);
    expect(entries.every((e) => e.shardCount === 4)).toBe(true);
    expect(entries.every((e) => e.path.includes("?"))).toBe(true);
  });

  it("fires 48 times a day at :00 and :30, 12 times per shard, like `0,30 * * * *`", () => {
    const all = entries.flatMap((e) => firingMinutesOfDay(e.schedule));
    expect(all.sort((a, b) => a - b)).toEqual(firingMinutesOfDay("0,30 * * * *"));
    for (const e of entries) expect(firingMinutesOfDay(e.schedule)).toHaveLength(12);
  });

  it("gives each on-time run the shard the wall-clock rule gives", () => {
    for (const e of entries) {
      for (const minuteOfDay of firingMinutesOfDay(e.schedule)) {
        expect(resolveShardFromTime(atMinuteOfDay(minuteOfDay)).shard).toBe(e.shard);
      }
    }
  });

  it("matches the Sentry monitor schedule of each shard", () => {
    for (const e of entries) expect(e.schedule).toBe(getEnhancedShardSchedule(e.shard));
  });

  describe("through the route", () => {
    const originalVercelEnv = process.env.VERCEL_ENV;
    const originalCronBudget = process.env.FORECAST_CRON_TIME_BUDGET_MS;

    beforeEach(() => {
      jest.clearAllMocks();
      require("@/lib/api-utils").validateCronRequest.mockReturnValue(true);
      process.env.VERCEL_ENV = "production";
      process.env.FORECAST_CRON_TIME_BUDGET_MS = "1";
      (updateAllBeachForecasts as jest.Mock).mockResolvedValue({
        success: true,
        results: [],
        summary: { total: 2, successful: 2, failed: 0, duration: "0.01s" },
      });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    afterAll(() => {
      if (originalVercelEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = originalVercelEnv;
      if (originalCronBudget === undefined) delete process.env.FORECAST_CRON_TIME_BUDGET_MS;
      else process.env.FORECAST_CRON_TIME_BUDGET_MS = originalCronBudget;
    });

    it.each([0, 35, 65, 125])("runs the entry's own shard when the run starts %i min late", async (lateMinutes) => {
      for (const e of entries) {
        for (const minuteOfDay of firingMinutesOfDay(e.schedule)) {
          jest.useFakeTimers({ now: atMinuteOfDay(minuteOfDay + lateMinutes), doNotFake: ["setTimeout", "setImmediate", "nextTick", "queueMicrotask"] });
          (updateAllBeachForecasts as jest.Mock).mockClear();
          const request = {
            url: `http://localhost${e.path}`,
            headers: { get: jest.fn(() => "Bearer valid-cron-secret") },
            json: jest.fn(() => Promise.resolve({})),
          } as unknown as NextRequest;

          await GET(request);

          expect(updateAllBeachForecasts).toHaveBeenCalledTimes(1);
          expect(updateAllBeachForecasts).toHaveBeenCalledWith(
            expect.objectContaining({ shard: e.shard, shardCount: 4 }),
          );
        }
      }
    });
  });
});
