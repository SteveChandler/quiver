/**
 * @jest-environment node
 */

// Mock React.cache before importing the page component
jest.mock("react", () => {
  const originalReact = jest.requireActual("react");
  return {
    ...originalReact,
    cache: <T extends (...args: any[]) => any>(fn: T) => fn,
  };
});

import { renderToStaticMarkup } from "react-dom/server";
import AppSpotHandoffPage from "@/app/app/spot/[slug]/page";
import { getExpiredForecastWindow } from "@/lib/utils/forecast-window-param";
import BeachDetailBySlugPage, { generateMetadata } from "@/app/beach/[slug]/page";
import { notFound, permanentRedirect } from "next/navigation";
import { expectConsoleErrors } from "@/__tests__/setup/test-utils";
import { canShareLatestCountyRun } from "@/lib/recommendations/major-event-hold/read-scope";
import { createPublicReadClient, createSupabaseServiceRoleClient } from "@/lib/supabase/server";

jest.mock("@/lib/supabase/server", () => ({
  createPublicReadClient: jest.fn(),
  createSupabaseServiceRoleClient: jest.fn(),
}));

jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachesBySlugFromDb: jest.fn(),
  getBeachByIdFromDb: jest.fn(),
}));

jest.mock("@/actions/forecast-actions", () => ({
  getBeachForecastPreview: jest.fn().mockResolvedValue({ success: true, data: null }),
}));

import {
  getBeachesBySlugFromDb,
  getBeachByIdFromDb,
} from "@/lib/services/beach-query-service";
import { getBeachForecastPreview } from "@/actions/forecast-actions";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    const err = new Error("NEXT_NOT_FOUND");
    (err as any).digest = "NEXT_NOT_FOUND";
    throw err;
  }),
  permanentRedirect: jest.fn(),
}));

jest.mock("@/lib/utils/timezone-utils.server", () => ({
  getTimezoneFromCoords: jest.fn().mockReturnValue("America/Los_Angeles"),
}));

jest.mock("@/actions/beach/beach-location-actions", () => ({
  getNearbyBeaches: jest.fn().mockResolvedValue({
    success: true,
    data: [],
  }),
}));

jest.mock("@/components/seo/structured-data", () => ({
  BeachPageStructuredData: () => null,
}));

jest.mock("@/components/seo/breadcrumb-schema", () => ({
  BreadcrumbStructuredData: () => null,
}));

jest.mock("@/components/seo/faq-schema", () => ({
  BeachFAQSchema: () => null,
}));

jest.mock("@/app/beach/[slug]/beach-detail-client", () => ({
  BeachDetailClient: () => null,
}));

jest.mock("@/components/beach-detail/nearby-spots-enriched", () => ({
  NearbyBeachesEnriched: () => null,
}));

jest.mock("@/components/beach-detail/related-guides-section", () => ({
  RelatedGuidesSection: () => null,
}));

jest.mock("@/components/seo/inline-signup-cta", () => ({
  InlineSignupCta: () => null,
}));

jest.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "www.quiversurf.app" }),
}));

jest.mock("@/lib/share/forecast-window-share", () => ({
  loadForecastWindowShareMetadata: jest.fn().mockResolvedValue({ isFallback: true, beachName: "Windansea" }),
}));

jest.mock("@/app/app/spot/[slug]/share-link-open-tracker", () => ({
  ShareLinkOpenTracker: () => null,
}));

jest.mock("@/app/app/spot/[slug]/share-landing-store-cta", () => ({
  ShareLandingStoreCta: () => null,
}));

describe("legacy /beach/[slug] route", () => {
  beforeEach(() => {
    jest.clearAllMocks();

    (getBeachesBySlugFromDb as jest.Mock).mockResolvedValue({
      success: true,
      data: [],
    });
    (getBeachByIdFromDb as jest.Mock).mockResolvedValue({
      success: false,
      data: null,
    });
  });

  it.each([
    ["2026-11-29T00:00:00.000Z", true],
    ["2026-12-01T18:00:00.000Z", false],
  ])("preserves the start through both share hops and recovers only the past start: %s", async (start, expired) => {
    const beach = {
      id: "beach-id-1", slug: "windansea", name: "Windansea", city: "La Jolla",
      state: "CA", country: "USA", timezone: "America/Los_Angeles", lat: 32.83, lon: -117.28,
    };
    jest.mocked(getBeachesBySlugFromDb).mockResolvedValue({
      success: true, data: [beach],
    } as Awaited<ReturnType<typeof getBeachesBySlugFromDb>>);
    jest.mocked(permanentRedirect).mockImplementationOnce((url) => {
      throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;${url}` });
    });
    const params = Promise.resolve({ slug: beach.slug });
    const share = await AppSpotHandoffPage({ params, searchParams: Promise.resolve({ window: start }) });
    const fallbackHref = renderToStaticMarkup(share).match(/href="(\/beach\/windansea[^"]*)"/)?.[1];
    expect(fallbackHref).toEqual(expect.stringMatching(/^\/beach\/windansea\?/));
    const fallback = new URL(fallbackHref!, "https://www.quiversurf.app");
    expect([...fallback.searchParams]).toEqual([["window", start]]);

    await expect(BeachDetailBySlugPage({
      params, searchParams: Promise.resolve(Object.fromEntries(fallback.searchParams)),
    })).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    const canonical = new URL(jest.mocked(permanentRedirect).mock.calls[0][0], fallback.origin);
    expect(canonical.pathname).toBe("/ca/la-jolla/windansea");
    expect([...canonical.searchParams]).toEqual([["window", start]]);
    expect(Boolean(getExpiredForecastWindow(
      Object.fromEntries(canonical.searchParams), beach.timezone, Date.parse("2026-11-30T18:00:00Z"),
    ))).toBe(expired);
  });

  it("returns a true 404 (NEXT_NOT_FOUND) when a beach cannot be resolved", async () => {
    await expect(
      BeachDetailBySlugPage({ params: Promise.resolve({ slug: "does-not-exist" }) })
    ).rejects.toMatchObject({ digest: "NEXT_NOT_FOUND" });

    expect(notFound).toHaveBeenCalled();
  });

  it("returns a true 404 (NEXT_NOT_FOUND) when beach lookup errors", async () => {
    (getBeachesBySlugFromDb as jest.Mock).mockRejectedValue(
      new Error("lookup failed"),
    );

    await expect(
      BeachDetailBySlugPage({ params: Promise.resolve({ slug: "lookup-error" }) })
    ).rejects.toMatchObject({ digest: "NEXT_NOT_FOUND" });

    expectConsoleErrors([/Error fetching beach:/]);
    expect(notFound).toHaveBeenCalled();
  });

  it("generateMetadata noindexes unknown legacy beach URLs", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "does-not-exist" }),
    });

    expect(metadata.title).toBe("Beach Not Found");
    expect(metadata.alternates?.canonical).toContain("/beach/does-not-exist");
    expect((metadata.robots as any)?.index).toBe(false);
    expect((metadata.robots as any)?.follow).toBe(false);
    expect((metadata.robots as any)?.googleBot?.index).toBe(false);
    expect((metadata.robots as any)?.googleBot?.follow).toBe(false);
  });

  it("generateMetadata noindexes lookup-error legacy beach URLs", async () => {
    (getBeachesBySlugFromDb as jest.Mock).mockRejectedValue(
      new Error("lookup failed"),
    );

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "lookup-error" }),
    });

    expectConsoleErrors([/Error generating beach metadata:/]);
    expect(metadata.title).toBe("Beach Not Found");
    expect((metadata.robots as any)?.index).toBe(false);
    expect((metadata.robots as any)?.follow).toBe(false);
  });

  it("generateMetadata skips forecast-preview and noindexes redirecting legacy URLs", async () => {
    // Resolved beach has city + state + slug, so canonical = /ca/san-diego/ocean-beach
    // and request slug "ocean-beach" -> /beach/ocean-beach != canonical -> redirects.
    (getBeachesBySlugFromDb as jest.Mock).mockResolvedValue({
      success: true,
      data: [
        {
          id: "beach-id-1",
          slug: "ocean-beach",
          name: "Ocean Beach",
          city: "San Diego",
          state: "CA",
          country: "USA",
          lat: 32.75,
          lon: -117.25,
        },
      ],
    });

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "ocean-beach" }),
    });

    expect(getBeachForecastPreview).not.toHaveBeenCalled();
    expect(metadata.title).toBe("Ocean Beach Surf Report & Forecast");
    expect(metadata.description).toContain("live surf report, forecast");
    expect(metadata.alternates?.canonical).toContain(
      "/ca/san-diego/ocean-beach",
    );
    expect((metadata.robots as any)?.index).toBe(false);
    expect((metadata.robots as any)?.follow).toBe(true);
    expect((metadata.robots as any)?.googleBot?.index).toBe(false);
    expect((metadata.robots as any)?.googleBot?.follow).toBe(true);
  });

  it("scopes County reads on a rendered legacy page and loads its forecast preview once", async () => {
    const beach = {
      id: "d291411d-d331-4bf1-ad1a-302da3c69de0", name: "Legacy Beach",
      slug: "legacy-beach", city: null, state: null, lat: 32.8567, lon: -117.2575,
    };
    jest.mocked(getBeachesBySlugFromDb).mockResolvedValue({
      success: true, data: [beach],
    } as Awaited<ReturnType<typeof getBeachesBySlugFromDb>>);

    const countyRead = jest.fn();
    const client = {
      from: (table: string) => ({
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        in: jest.fn().mockReturnThis(),
        maybeSingle: async () => ({ data: null, error: null }),
        limit: async () => {
          if (table === "county_beach_advisory_runs") countyRead(canShareLatestCountyRun());
          return { data: [], error: null };
        },
        then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
          Promise.resolve({ data: table === "beaches" ? [beach] : [], error: null }).then(resolve),
      }),
    };
    jest.mocked(createPublicReadClient).mockReturnValue(client as unknown as ReturnType<typeof createPublicReadClient>);
    jest.mocked(createSupabaseServiceRoleClient).mockReturnValue(client as unknown as ReturnType<typeof createSupabaseServiceRoleClient>);

    const props = { params: Promise.resolve({ slug: beach.slug }) };
    await Promise.all([BeachDetailBySlugPage(props), generateMetadata(props)]);
    expect(countyRead.mock.calls).toEqual([[true]]);
    expect(getBeachForecastPreview).toHaveBeenCalledTimes(1);
    expect(getBeachForecastPreview).toHaveBeenCalledWith(beach.id);
    expect(notFound).not.toHaveBeenCalled();
  });
});
