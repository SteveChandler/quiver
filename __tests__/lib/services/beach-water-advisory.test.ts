/** @jest-environment node */
import { currentWaterQuality } from "@/lib/services/water-quality/current-status";
import { loadWaterAdvisory } from "@/lib/services/water-quality/beach-advisory";
import { withRainfallNotice } from "@/lib/services/water-quality/rainfall-runoff-read";

jest.mock("@/lib/services/water-quality/current-status", () => ({
  ...jest.requireActual("@/lib/services/water-quality/current-status"), currentWaterQuality: jest.fn(),
}));
jest.mock("@/lib/services/water-quality/rainfall-runoff-read", () => ({ withRainfallNotice: jest.fn() }));

const now = new Date("2026-12-31T14:00:00.000Z");
const beach = { id: "b1", lat: 32.87, lon: -117.25 };
const query = { select: () => query, eq: () => query, limit: async () => ({ data: [], error: null }) };
const client = { from: () => query } as never;

async function advisory(row: Record<string, unknown>) {
  jest.mocked(currentWaterQuality).mockResolvedValue([] as never);
  jest.mocked(withRainfallNotice).mockResolvedValue([{ beach_id: "b1", ...row }] as never);
  return loadWaterAdvisory(client, beach, now);
}

it("names the County's general advisory and an open rain event as rain", async () => {
  expect(await advisory({ status: "advisory", county_advisory_kind: "general" })).toBe("rain");
  expect(await advisory({ status: "advisory", rain_runoff: { stations: [], expires_at: "2027-01-02T00:00:00Z" } })).toBe("rain");
});

it("is silent for a finished rain event, a clear beach and an unknown one", async () => {
  expect(await advisory({ status: "advisory", rain_runoff: { stations: [], expires_at: "2026-12-30T00:00:00Z" } })).toBeNull();
  expect(await advisory({ status: "good" })).toBeNull();
  expect(await advisory({ status: "unknown" })).toBeNull();
});

it("names a site advisory without blaming rain", async () => {
  expect(await advisory({ status: "advisory", county_advisory_kind: "site" })).toBe("water_quality");
});
