/**
 * @jest-environment node
 */

// The city hub header printed "1 beaches" for a one-beach city. Both layouts
// now say "1 beach" and keep "2 beaches" for more than one.

jest.mock("@/lib/supabase/server", () => {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "or", "eq", "in", "is", "not", "order", "limit", "ilike"]) {
    builder[method] = () => builder;
  }
  builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null });
  return {
    createPublicReadClient: () => ({ from: () => builder }),
    createSupabaseServerClient: async () => ({ from: () => builder }),
  };
});

import { isValidElement, type ReactElement, type ReactNode } from "react";
import { MapPin } from "lucide-react";
import { EditorialLayout } from "@/app/beaches/[country]/[state]/[city]/editorial-layout";
import { StandardLayout } from "@/app/beaches/[country]/[state]/[city]/standard-layout";
import { mockSanDiegoEditorial } from "@/__tests__/fixtures/city-editorial";
import type { BeachWithMetrics, LocationStats } from "@/types/location";

const PARAMS = { country: "usa", state: "ca", city: "test-harbor" };

function childrenOf(node: ReactElement): ReactNode {
  return (node.props as { children?: ReactNode }).children;
}

function findElements(node: ReactNode, match: (element: ReactElement) => boolean, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    node.forEach((child) => findElements(child, match, found));
    return found;
  }
  if (!isValidElement(node)) return found;
  if (match(node)) found.push(node);
  findElements(childrenOf(node), match, found);
  return found;
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (!isValidElement(node)) return "";
  return textOf(childrenOf(node));
}

function hasMapPinChild(element: ReactElement): boolean {
  const children = childrenOf(element);
  const list = Array.isArray(children) ? children : [children];
  return list.some((child) => isValidElement(child) && child.type === MapPin);
}

/** The text beside the header's map pin: the city's beach count. */
function headerBeachCount(tree: ReactNode): string {
  const [header] = findElements(tree, (element) => element.type === "header");
  const counts = findElements(childrenOf(header), hasMapPinChild);
  expect(counts).toHaveLength(1);
  return textOf(childrenOf(counts[0])).trim();
}

function hubBeach(index: number): BeachWithMetrics {
  return {
    id: `00000000-0000-4000-8000-00000000003${index}`,
    name: `Point ${index}`,
    slug: `point-${index}`,
    city: "Test Harbor",
    state: "CA",
    country: "USA",
    lat: 32.8 + index / 100,
    lon: -117.2,
    skill_level: "intermediate",
    crowd_level: "light",
    break_type: "beach",
    best_conditions_prose: "Clean west swell.",
    description: "A beach break.",
    average_rating: 4.5,
    review_count: 20,
    composite_score: 0.8,
    recent_intel_count: 3,
    avg_confirmations: 1,
    compositeScore: 0.8,
    recentIntelCount: 3,
    avgConfirmations: 1,
  } as unknown as BeachWithMetrics;
}

function statsFor(totalBeaches: number): LocationStats {
  return {
    locationName: "Test Harbor",
    stateName: "California",
    countryName: "United States",
    totalBeaches,
    averageRating: 4.5,
    totalReviews: 40,
    topBeaches: totalBeaches,
  };
}

function standardHub(count: number): ReactNode {
  return StandardLayout({
    params: PARAMS,
    intentCitySlug: PARAMS.city,
    displayCityName: "Test Harbor",
    stats: statsFor(count),
    location: { country: "USA", state: "CA", city: "Test Harbor" },
    beaches: Array.from({ length: count }, (_, index) => hubBeach(index + 1)),
    metroConfig: null,
    jsonLd: {},
    itemListItems: [],
  });
}

function editorialHub(count: number): ReactNode {
  return EditorialLayout({
    params: PARAMS,
    intentCitySlug: PARAMS.city,
    displayCityName: "Test Harbor",
    stats: statsFor(count),
    beaches: Array.from({ length: count }, (_, index) => hubBeach(index + 1)),
    editorial: mockSanDiegoEditorial,
    jsonLd: {},
    itemListItems: [],
  });
}

describe.each([
  ["standard", standardHub],
  ["editorial", editorialHub],
] as const)("%s city hub header beach count", (_layout, renderHub) => {
  it("says 1 beach for a one-beach city", () => {
    expect(headerBeachCount(renderHub(1))).toBe("1 beach");
  });

  it("says 2 beaches for a two-beach city", () => {
    expect(headerBeachCount(renderHub(2))).toBe("2 beaches");
  });
});
