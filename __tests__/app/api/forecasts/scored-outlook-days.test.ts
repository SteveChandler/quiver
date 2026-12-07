/**
 * @jest-environment node
 *
 * range=14day sends the outlook days past the model forecast with a rating
 * from size and the rating skill; a hold on a day clears its rating.
 */

import { NextRequest } from "next/server";
import { featureAccessOff } from "@/__tests__/setup/founding-access";
import { resetEntitlementReadReportingForTests } from "@/lib/subscription/read-entitlement-row";

const BEACH_ID = "00000000-0000-4000-8000-000000000101";
const USER_ID = "00000000-0000-4000-8000-000000000800";

const mockGetProfileExperienceLevel = jest.fn();
const mockEvaluateHolds = jest.fn();
let mockAuthContext: unknown;
let mockRows: unknown[] = [];

jest.mock("@ducanh2912/next-pwa", () => ({ __esModule: true, default: () => (config: unknown) => config }));
jest.mock("@sentry/nextjs", () => ({ withSentryConfig: (config: unknown) => config, captureException: jest.fn() }));
jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/middleware/api-wrappers");
  return {
    ...actual,
    withAuth: (handler: (request: NextRequest, context: unknown) => unknown) => (request: NextRequest) =>
      handler(request, mockAuthContext),
  };
});
jest.mock("@/lib/recommendations/major-event-hold/service", () => ({
  evaluateMajorEventHoldCandidates: (...args: unknown[]) => mockEvaluateHolds(...args),
}));
jest.mock("@/lib/profile/skill-level", () => ({
  getProfileExperienceLevel: (...args: unknown[]) => mockGetProfileExperienceLevel(...args),
}));
jest.mock("@/lib/services/forecast/v5-display-gate", () => ({
  applyV51DisplayOverrideToForecasts: jest.fn(async (rows: unknown[]) => rows),
}));
jest.mock("@/lib/services/observations/nowcast-anchor", () => ({ fetchLatestObservation: jest.fn(async () => null) }));
jest.mock("@/lib/services/discovery/surf-discovery-orchestrator", () => ({
  ...jest.requireActual("@/lib/services/discovery/surf-discovery-orchestrator"),
  fetchUserBoardContext: jest.fn(async () => null),
}));
jest.mock("@/lib/flags/founding-access", () => ({ resolveFeatureAccess: featureAccessOff }));

const MODEL_ROW = {
  beach_id: BEACH_ID, confidence_score: 90, forecast_at: "2099-09-23T19:00:00Z", data_source: "OPEN_METEO",
  wave_height: "3 ft", wave_period: "15s", wind_speed: "3 mph", wind_direction_deg: 150, tide_height: "3 ft",
  tide_status: "Rising", raw_forecast: null,
};

/** Eight 3-hour FALLBACK slots for one Los Angeles day, as the ingest writes them. */
function outlookDay(localDate: string, faces: number[]): unknown[] {
  return faces.map((face, index) => {
    const utc = new Date(Date.parse(`${localDate}T07:00:00Z`) + index * 3 * 3_600_000).toISOString();
    return {
      beach_id: BEACH_ID, forecast_at: utc, data_source: "FALLBACK", wave_height: null, wave_period: null,
      wind_speed: "8 mph", tide_height: null, tide_status: null,
      raw_forecast: { ecmwf_outlook: { face_ft: face } },
    };
  });
}

// Beacons Dec 13-14 (2-3 ft) and K-40 Dec 13 (4-6 ft), as the live strips show them.
const BEACONS_DAY = [2.1, 2.3, 2.5, 2.6, 2.8, 2.9, 2.7, 2.4];
const K40_DAY = [4.2, 4.6, 5.1, 5.5, 5.8, 5.4, 4.9, 4.4];

function supabaseStub(): unknown {
  const chain = (result: () => unknown): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    for (const key of ["select", "eq", "gte", "lt", "order"]) c[key] = () => c;
    c.single = async () => result();
    c.maybeSingle = async () => result();
    c.limit = async () => ({ data: mockRows, error: null });
    return c;
  };
  return {
    from: (table: string) => {
      if (table === "beaches") {
        return chain(() => ({ data: { id: BEACH_ID, name: "Test", timezone: "America/Los_Angeles", shoaling_factors: null }, error: null }));
      }
      return chain(() => ({ data: null, error: null }));
    },
  };
}

async function get(query = "?range=14day", user: { id: string } | null = { id: USER_ID }): Promise<Record<string, unknown>> {
  mockAuthContext = { params: { beachId: BEACH_ID }, user, supabase: supabaseStub() };
  const { GET } = await import("@/app/api/forecasts/scored/[beachId]/route");
  const response = await GET(new NextRequest(`http://localhost/api/forecasts/scored/${BEACH_ID}${query}`));
  expect(response.status).toBe(200);
  return (await response.json()).data;
}

function allowAll(): void {
  mockEvaluateHolds.mockImplementation(async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
    candidates.map(({ candidateId }) => ({
      candidateId,
      evaluation: { outcome: "allow", holdIds: [], holdEpoch: "epoch" },
      recommendationAvailability: { state: "available", holdEpoch: "epoch" },
    })));
}

beforeEach(() => {
  jest.clearAllMocks();
  resetEntitlementReadReportingForTests();
  mockGetProfileExperienceLevel.mockResolvedValue(null);
  allowAll();
  mockRows = [MODEL_ROW, ...outlookDay("2099-09-24", BEACONS_DAY), ...outlookDay("2099-09-25", K40_DAY)];
});

it("sends each outlook day with its range and no label for a guest", async () => {
  const data = await get("?range=14day", null);
  expect(data.outlookDays).toEqual([
    { localDate: "2099-09-24", lowFt: 2, highFt: 3, sizeLabel: null },
    { localDate: "2099-09-25", lowFt: 4, highFt: 6, sizeLabel: null },
  ]);
});

it("gives no label to a signed-in surfer with no stated level", async () => {
  const data = await get();
  expect((data.outlookDays as Array<{ sizeLabel: unknown }>).map((day) => day.sizeLabel)).toEqual([null, null]);
});

describe("with skill-aware go checks on", () => {
  beforeEach(() => {
    process.env.SKILL_AWARE_GO_CHECKS_ENABLED = "true";
  });
  afterEach(() => {
    delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
  });

  it("rates a surfer with no stated level as a beginner, as the slot scores do", async () => {
    const data = await get();
    expect((data.outlookDays as Array<{ sizeLabel: unknown }>).map((day) => day.sizeLabel)).toEqual(["GOOD", "MEH"]);
  });

  it("still gives a guest no label", async () => {
    const data = await get("?range=14day", null);
    expect((data.outlookDays as Array<{ sizeLabel: unknown }>).map((day) => day.sizeLabel)).toEqual([null, null]);
  });
});

it.each([
  ["beginner", ["GOOD", "MEH"]],
  ["advanced", ["RIDEABLE", "GOOD"]],
])("rates the days for a stated %s", async (level, expected) => {
  mockGetProfileExperienceLevel.mockResolvedValue(level);
  const data = await get();
  expect((data.outlookDays as Array<{ sizeLabel: unknown }>).map((day) => day.sizeLabel)).toEqual(expected);
});

it("clears the labels when a hold clears the slot scores", async () => {
  mockGetProfileExperienceLevel.mockResolvedValue("beginner");
  mockEvaluateHolds.mockImplementation(async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
    candidates.map(({ candidateId }) => ({
      candidateId,
      evaluation: {
        outcome: "explicit_none", reasonCode: "major_event_hold", holdIds: ["hold"],
        expiresAt: "2099-09-30T00:00:00.000Z", holdEpoch: "epoch",
      },
      recommendationAvailability: {
        state: "none", reasonCode: "major_event_hold", expiresAt: "2099-09-30T00:00:00.000Z", holdEpoch: "epoch",
      },
    })));
  const data = await get();
  expect(data.outlookDays).toEqual([
    { localDate: "2099-09-24", lowFt: 2, highFt: 3, sizeLabel: null },
    { localDate: "2099-09-25", lowFt: 4, highFt: 6, sizeLabel: null },
  ]);
});

it("clears only the label of an outlook day that a hold past the model covers", async () => {
  mockGetProfileExperienceLevel.mockResolvedValue("advanced");
  const heldDay = "2099-09-25";
  mockEvaluateHolds.mockImplementation(async ({ candidates }: { candidates: Array<{ candidateId: string; startsAt: string }> }) =>
    candidates.map(({ candidateId, startsAt }) => {
      const held = candidateId.startsWith("scored-outlook:") && startsAt.startsWith(heldDay);
      return held
        ? {
            candidateId,
            evaluation: {
              outcome: "explicit_none", reasonCode: "major_event_hold", holdIds: ["hold"],
              expiresAt: "2099-09-30T00:00:00.000Z", holdEpoch: "epoch",
            },
            recommendationAvailability: {
              state: "none", reasonCode: "major_event_hold", expiresAt: "2099-09-30T00:00:00.000Z", holdEpoch: "epoch",
            },
          }
        : {
            candidateId,
            evaluation: { outcome: "allow", holdIds: [], holdEpoch: "epoch" },
            recommendationAvailability: { state: "available", holdEpoch: "epoch" },
          };
    }));
  const data = await get();
  expect((data.timeSlots as Array<{ compositeScore: unknown }>).every((slot) => slot.compositeScore !== null)).toBe(true);
  expect((data.outlookDays as Array<{ sizeLabel: unknown }>).map((day) => day.sizeLabel)).toEqual(["RIDEABLE", null]);
});

it("clears the outlook labels when the outlook hold state is unknown", async () => {
  mockGetProfileExperienceLevel.mockResolvedValue("beginner");
  mockEvaluateHolds.mockImplementation(async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
    candidates[0]?.candidateId.startsWith("scored-outlook:")
      ? []
      : candidates.map(({ candidateId }) => ({
          candidateId,
          evaluation: { outcome: "allow", holdIds: [], holdEpoch: "epoch" },
          recommendationAvailability: { state: "available", holdEpoch: "epoch" },
        })));
  const data = await get();
  expect((data.outlookDays as Array<{ sizeLabel: unknown }>).map((day) => day.sizeLabel)).toEqual([null, null]);
});

it("sends an empty list when no outlook day is stored", async () => {
  mockGetProfileExperienceLevel.mockResolvedValue("beginner");
  mockRows = [MODEL_ROW];
  const data = await get();
  expect(data.outlookDays).toEqual([]);
});

it("leaves the field out of the 24-hour response", async () => {
  mockGetProfileExperienceLevel.mockResolvedValue("beginner");
  const data = await get("");
  expect(data).not.toHaveProperty("outlookDays");
});
