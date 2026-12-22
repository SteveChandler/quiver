let mockCount = 1;
const mockQuery = {
  from: jest.fn(),
  select: jest.fn(),
  eq: jest.fn(),
  not: jest.fn(),
  or: jest.fn(),
  then: (resolve: (value: unknown) => unknown) => resolve({ count: mockCount, error: null }),
};

jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: (fn: (...args: unknown[]) => unknown) => fn,
}));
jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: jest.fn(async () => ({ from: mockQuery.from })),
}));
jest.mock("@/lib/data/monthly-surf-data", () => ({
  getStateSurfProfile: jest.fn(),
}));

import { getStateSurfProfile } from "@/lib/data/monthly-surf-data";
import { getBestTimeToSurfUrl } from "@/lib/utils/best-time-to-surf-utils";

beforeEach(() => {
  jest.clearAllMocks();
  mockCount = 1;
  (getStateSurfProfile as jest.Mock).mockReturnValue({});
  for (const method of ["from", "select", "eq", "not", "or"] as const) {
    mockQuery[method].mockReturnValue(mockQuery);
  }
});

it("links a city whose state has a seasonal profile", async () => {
  expect(await getBestTimeToSurfUrl("san-diego", "San Diego", "CA"))
    .toBe("/best-time-to-surf/san-diego");
});

it("does not count beaches whose best_months array is empty", async () => {
  await getBestTimeToSurfUrl("el-pescadero", "El Pescadero", "Baja California Sur");

  expect(mockQuery.not).toHaveBeenCalledWith("best_months", "eq", "{}");
});

it("returns no link when neither beach months nor a state profile exist", async () => {
  mockCount = 0;
  (getStateSurfProfile as jest.Mock).mockReturnValue(null);

  expect(await getBestTimeToSurfUrl("rehoboth-beach", "Rehoboth Beach", "DE")).toBeUndefined();
});
