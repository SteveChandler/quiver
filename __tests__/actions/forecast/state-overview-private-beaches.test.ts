const mockQuery = {
  select: jest.fn(),
  ilike: jest.fn(),
  or: jest.fn(),
  is: jest.fn(),
  eq: jest.fn(),
  gte: jest.fn(),
  lt: jest.fn(),
  not: jest.fn(),
  order: jest.fn(),
  limit: jest.fn(),
};

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(async () => ({ from: () => mockQuery })),
}));

import {
  getStateSunTimesOverview,
  getStateWaterTempOverview,
} from "@/actions/forecast/intent-forecast-actions";

beforeEach(() => {
  jest.clearAllMocks();
  for (const method of Object.values(mockQuery)) method.mockReturnValue(mockQuery);
  mockQuery.limit.mockResolvedValue({ data: [], error: null });
});

// These read with the service role, so RLS does not hide private beaches.
it.each([
  ["sun times", getStateSunTimesOverview],
  ["water temps", getStateWaterTempOverview],
])("excludes private and deleted beaches from state %s", async (_name, load) => {
  await load("nc");

  expect(mockQuery.or).toHaveBeenCalledWith("is_private.is.null,is_private.eq.false", {
    referencedTable: "beaches",
  });
  expect(mockQuery.is).toHaveBeenCalledWith("beaches.deleted_at", null);
});
