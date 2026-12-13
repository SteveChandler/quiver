/**
 * @jest-environment node
 */
import { createMockRequest, setupApiTestEnvironment } from "@/test-utils/api-test-helpers";
import { makeBeach } from "../../fixtures/beach-search-fixtures";

// The real search path (route → searchBeachCatalog → matcher) over an in-memory catalogue.
jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachesFromDb: jest.fn(),
}));

jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/middleware/api-wrappers");
  return {
    ...actual,
    withBotBlockingAndRateLimit: (handler: unknown) => handler,
  };
});

import { getBeachesFromDb } from "@/lib/services/beach-query-service";

const getBeachesMock = getBeachesFromDb as unknown as jest.Mock;

// 23 breaks in one town: more than one page of 20 results.
const SAN_DIEGO_BREAKS = Array.from({ length: 23 }, (_, index) =>
  makeBeach({ id: `sd-${index}`, name: `Reef ${index + 1}`, city: "San Diego", state: "CA" }),
);
const OTHER_TOWN = makeBeach({ id: "lj", name: "Windansea", city: "La Jolla", state: "CA" });

describe("GET /api/beaches/search place count (#889)", () => {
  let cleanup: () => void;

  beforeEach(() => {
    cleanup = setupApiTestEnvironment().cleanup;
    getBeachesMock.mockReset();
    getBeachesMock.mockResolvedValue({ success: true, data: [...SAN_DIEGO_BREAKS, OTHER_TOWN], error: null });
  });

  afterEach(() => cleanup?.());

  it("counts every break in the town, not only the 20 rows on the page", async () => {
    const { GET } = await import("@/app/api/beaches/search/route");
    const response = await GET(
      createMockRequest("GET", "http://localhost:3000/api/beaches/search", {
        searchParams: { query: "San Diego" },
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toHaveLength(20);
    expect(body.meta.total).toBe(23);
    expect(body.place).toEqual({ label: "San Diego, CA", kind: "town", count: 23 });
  });
});
