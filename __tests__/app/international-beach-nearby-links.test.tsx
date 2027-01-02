import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

import { getBeachesBySlug } from "@/actions/beach/beach-query-actions";
import { getNearbyBeaches } from "@/actions/beach/beach-location-actions";
import InternationalBeachDetailPage from "@/app/[intent]/[city]/[beachSlug]/[intlBeachSlug]/page";
import { BeachDetailClient } from "@/app/beach/[slug]/beach-detail-client";
import { buildBeachUrl } from "@/lib/utils/beach-url-utils";

jest.mock("@/app/beach/[slug]/beach-detail-client", () => ({ BeachDetailClient: () => null }));
jest.mock("@/actions/beach/beach-query-actions", () => ({ getBeachesBySlug: jest.fn() }));
jest.mock("@/actions/beach/beach-location-actions", () => ({ getNearbyBeaches: jest.fn() }));
jest.mock("@/lib/data/server/public-beach-row-cache", () => ({
  runWithPublicBeachRowCache: (load: () => unknown) => load(),
}));
jest.mock("@/lib/services/spot-surf-report-service", () => ({
  getSpotSurfReportPublic: jest.fn().mockResolvedValue(null),
}));

const tofino = (id: string, name: string, slug: string) => ({
  id, name, slug, city: "Tofino", state: "BC", country: "Canada", lat: 49.1, lon: -125.88,
});
const COX = tofino("1", "Cox Bay", "cox-bay-tofino-bc");
const SOUTH = tofino("2", "South Chesterman Beach", "south-chesterman-beach-tofino-bc");
const NORTH = tofino("3", "North Chesterman Beach", "north-chesterman-beach-tofino-bc");

function findByType(node: ReactNode, type: unknown): ReactElement | null {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (child.type === type) return child;
    const match = findByType(child.props.children, type);
    if (match) return match;
  }
  return null;
}

async function nearbyHrefs(): Promise<string[]> {
  const page = await InternationalBeachDetailPage({
    params: Promise.resolve({
      intent: "canada", city: "bc", beachSlug: "tofino", intlBeachSlug: COX.slug,
    }),
  });
  const client = findByType(page, BeachDetailClient) as ReactElement<{
    heroForecastSlot: ReactElement<{ nearbyBeaches: Promise<Parameters<typeof buildBeachUrl>[0][]> }>;
  }>;
  return (await client.props.heroForecastSlot.props.nearbyBeaches).map(buildBeachUrl);
}

describe("international beach page nearby links", () => {
  beforeEach(() => {
    jest.mocked(getBeachesBySlug).mockResolvedValue({
      success: true, data: [COX],
    } as unknown as Awaited<ReturnType<typeof getBeachesBySlug>>);
  });

  it("links the sibling beaches and leaves out the page's own beach", async () => {
    jest.mocked(getNearbyBeaches).mockResolvedValue({
      success: true, data: [COX, SOUTH, NORTH],
    } as unknown as Awaited<ReturnType<typeof getNearbyBeaches>>);

    await expect(nearbyHrefs()).resolves.toEqual([
      "/canada/bc/tofino/south-chesterman-beach-tofino-bc",
      "/canada/bc/tofino/north-chesterman-beach-tofino-bc",
    ]);
  });

  it("still renders the page, without links, when the nearby lookup throws", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.mocked(getNearbyBeaches).mockRejectedValue(new Error("database down"));

    await expect(nearbyHrefs()).resolves.toEqual([]);
    expect(consoleError).toHaveBeenCalledWith(
      "[InternationalBeachDetailPage] Nearby spots unavailable:",
      { slug: COX.slug, message: "database down" },
    );
    consoleError.mockRestore();
  });
});
