/**
 * @jest-environment node
 */

import GenericBeachDetailPage, {
  generateMetadata,
} from "@/app/[intent]/[city]/[beachSlug]/page";
import { BeachDetailClient } from "@/app/beach/[slug]/beach-detail-client";
import { createPublicReadClient, createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import type { BeachAmenities } from "@/types/amenities";
import type { WaterQuality } from "@/components/beach-detail/water-quality-badge";
import { getBeachesBySlug } from "@/actions/beach/beach-query-actions";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";
import {
  getForecastIndexabilityForBeaches,
  type ForecastIndexabilitySnapshot,
} from "@/lib/seo/forecast-indexability";
import { isValidElement, type ReactNode } from "react";
import { getWaterTempMetaData } from "@/lib/seo/water-temp-meta-data";
import { isBeachSubPageIndexable } from "@/lib/seo/forecast-indexability";
import { enrichBeachesWithConditions } from "@/lib/utils/nearby-beach-enrichment";
import { currentWaterQuality, unsampledWaterQualityRow } from "@/lib/services/water-quality/current-status";
import {
  getCachedBeachCameraUrl,
  getCachedBeachFeaturedPhoto,
} from "@/lib/data/server/beach-detail-static-reads";
import { getNearbyBeaches } from "@/actions/beach/beach-location-actions";
import { LiveCamSchema } from "@/components/seo/live-cam-schema";
import { resolveCamPlayback } from "@/lib/media/cam-embed-preflight";
import { expectConsoleWarnings } from "@/__tests__/setup/test-utils";
import type { Beach } from "@/types/database";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import { PassThrough } from "node:stream";
import { CHRONICALLY_IMPACTED_WATER_QUALITY_BEACH_IDS } from "@/lib/recommendations/major-event-hold/water-quality";

function streamPage(page: ReactNode, onChunk?: (html: string) => void): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const output = new PassThrough();
    let content = "";
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => {
      content += chunk;
      onChunk?.(content);
    });
    output.on("end", () => resolve(content));
    output.on("error", reject);
    const stream = renderToPipeableStream(page, {
      onShellReady: () => stream.pipe(output),
      onError: reject,
    });
  });
}

// Mock React's cache function for server components
jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: (fn: Function) => fn, // cache is just a pass-through for testing
}));

jest.mock("@/actions/beach/beach-query-actions", () => ({
  getBeachesBySlug: jest.fn(),
}));

// The page reads the user agent to decide whether the iPhone Safari banner owns
// the install ask (app/[intent]/[city]/[beachSlug]/page.tsx, added in #497).
// Without this mock `headers()` throws "called outside a request scope" and every
// case in this suite fails before reaching its assertion.
jest.mock("next/headers", () => ({
  headers: jest.fn(async () => new Headers()),
}));

jest.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/ca/san-diego/blacks",
  useRouter: () => ({ refresh: jest.fn() }),
  notFound: jest.fn(() => {
    const err = new Error("NEXT_NOT_FOUND");
    (err as any).digest = "NEXT_NOT_FOUND";
    throw err;
  }),
  redirect: jest.fn((url: string) => {
    const err = new Error("NEXT_REDIRECT");
    (err as any).digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  }),
  permanentRedirect: jest.fn((url: string) => {
    const err = new Error("NEXT_REDIRECT");
    (err as any).digest = `NEXT_REDIRECT;replace;${url};308;`;
    throw err;
  }),
}));

// Mock dependencies used during page rendering
jest.mock("@/lib/services/spot-surf-report-service", () => ({
  getSpotSurfReportPublic: jest.fn().mockResolvedValue({
    report: null,
    isTomorrow: false,
  }),
}));

jest.mock("@/lib/data/server/beach-detail-static-reads", () => ({
  ...jest.requireActual("@/lib/data/server/beach-detail-static-reads"),
  getCachedBeachCameraUrl: jest.fn().mockResolvedValue(null),
  getCachedBeachFeaturedPhoto: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/lib/utils/timezone-utils.server", () => ({
  getTimezoneFromCoords: jest.fn().mockReturnValue("America/Los_Angeles"),
}));

// Mock the child components to avoid rendering issues in node environment
// The real client component server-renders whatever the page passes into its
// zine shell, so the stub must render beforeTabsContent/afterTabsContent too.
// Dropping them would let this suite pass while the crawlable answer block
// silently vanished from the initial HTML — the exact thing it guards.
jest.mock("@/app/beach/[slug]/beach-detail-client", () => ({
  BeachDetailClient: jest.fn(({
    beach,
    heroHeadingLevel = "h1",
    beforeTabsContent,
    afterTabsContent,
    heroForecastSlot,
  }: {
    beach: Beach;
    heroHeadingLevel?: "h1" | "h2";
    beforeTabsContent?: React.ReactNode;
    afterTabsContent?: React.ReactNode;
    heroForecastSlot?: React.ReactNode;
    amenities?: BeachAmenities | null;
    waterQuality?: WaterQuality | null;
  }) => {
    const React = jest.requireActual("react");
    return React.createElement(
      "div",
      null,
      React.createElement(heroHeadingLevel, { key: "hero" }, beach.name),
      heroForecastSlot ?? null,
      beforeTabsContent ?? null,
      afterTabsContent ?? null,
    );
  }),
}));

// Client CTAs inside afterTabsContent; they call useRouter/useState.
jest.mock("@/components/app-store/install-app-cta-section", () => ({
  InstallAppCtaSection: () => null,
}));

// Client CTA that calls useRouter; it now renders through beforeTabsContent.
jest.mock("@/components/app-store/content-page-app-handoff-cta", () => ({
  ContentPageAppHandoffCta: ({ eyebrow }: { eyebrow?: string }) => {
    const React = jest.requireActual("react");
    return React.createElement("div", { "data-testid": "handoff-cta" }, eyebrow);
  },
}));

jest.mock("@/components/seo/structured-data", () => ({
  BeachPageStructuredData: () => null,
}));

jest.mock("@/components/seo/breadcrumb-schema", () => ({
  BreadcrumbStructuredData: () => null,
}));

jest.mock("@/components/seo/faq-schema", () => ({
  FAQSchema: () => null,
}));

jest.mock("@/components/seo/web-page-schema", () => ({
  WebPageSchema: () => null,
}));

jest.mock("@/components/seo/live-cam-schema", () => ({
  LiveCamSchema: jest.fn(() => null),
}));

jest.mock("@/lib/media/cam-embed-preflight", () => ({
  resolveCamPlayback: jest.fn().mockResolvedValue({ kind: "none" }),
}));

jest.mock("@/components/beach-detail/nearby-spots-enriched", () => ({
  NearbyBeachesEnriched: () => null,
}));

jest.mock("@/components/beach-detail/related-guides-section", () => ({
  RelatedGuidesSection: () => null,
}));

// Robots come from the cached coverage snapshot, not the live surf report.
// The default (empty map) means "no coverage" so every test that expects an
// indexable page opts in with freshSnapshotMap() explicitly.
jest.mock("@/lib/seo/forecast-indexability", () => ({
  ...jest.requireActual("@/lib/seo/forecast-indexability"),
  getForecastIndexabilityForBeaches: jest.fn().mockResolvedValue(new Map()),
  isBeachSubPageIndexable: jest.fn().mockReturnValue(false),
}));

jest.mock("next/cache", () => ({
  unstable_cache: jest.fn((fn: unknown) => fn),
}));

jest.mock("@/lib/seo/water-temp-meta-data", () => ({
  getWaterTempMetaData: jest.fn().mockResolvedValue({ tempF: 65, wetsuitRec: "3/2mm fullsuit" }),
}));

// The service-role client double here does not model tide queries; the tide
// reader now lets that TypeError propagate, so stub the reader like water temp.
jest.mock("@/lib/seo/tide-meta-data", () => ({
  getTideMetaData: jest.fn().mockResolvedValue({
    source: null,
    nextHighTime: "2:30 PM",
    nextLowTime: "8:45 AM",
    nextHighHeight: 4.2,
    nextLowHeight: 0.4,
    nextHighAt: null,
    nextLowAt: null,
  }),
}));

jest.mock("@/components/ui/sticky-signup-bar", () => ({
  StickySignupBar: () => null,
}));

jest.mock("@/components/app-store/content-page-app-handoff-cta", () => ({
  ContentPageAppHandoffCta: () => null,
}));

jest.mock("@/lib/utils/beach-faq-utils", () => ({
  generateBeachFAQ: jest.fn().mockReturnValue([]),
}));

jest.mock("@/actions/beach/beach-location-actions", () => ({
  getNearbyBeaches: jest.fn().mockResolvedValue({
    success: true,
    data: [],
  }),
  getAllCitiesWithBeachSkills: jest.fn(),
}));

// Prevent real Supabase client creation in CI (no env vars)
jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: jest.fn().mockResolvedValue({
    from: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    }),
  }),
  createSupabaseServiceRoleClient: jest.fn().mockReturnValue({
    from: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
      // The San Diego beach reads its rain gauge events; none are active.
      then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    }),
  }),
  createPublicReadClient: jest.fn().mockReturnValue({
    from: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      is: jest.fn().mockReturnThis(),
      or: jest.fn().mockReturnThis(),
      ilike: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    }),
  }),
}));


jest.mock("@/actions/forecast-actions", () => ({
  getBeachForecastPreview: jest.fn().mockResolvedValue({ success: true, data: null }),
}));

jest.mock("@/lib/utils/nearby-beach-enrichment", () => ({
  enrichBeachesWithConditions: jest.fn().mockResolvedValue([]),
}));

type BeachTestOverrides = Omit<Partial<Beach>, "lat" | "lon"> & {
  lat?: number | null;
  lon?: number | null;
  seo_indexable?: boolean;
  editorial_reviewed_at?: string;
  editorial_sources?: Array<{ url: string; publisher: string; retrievedAt: string }>;
};

function makeBeach(overrides: BeachTestOverrides) {
  return {
    ...overrides,
    id: overrides.id ?? "beach-1",
    name: overrides.name ?? "Test Beach",
    slug: overrides.slug ?? "lower-trestles",
    city: overrides.city ?? "Dana Point",
    state: overrides.state ?? "CA",
    country: overrides.country ?? "USA",
    timezone: overrides.timezone ?? "America/Los_Angeles",
    lat: overrides.lat === undefined ? 33.3827 : overrides.lat,
    lon: overrides.lon === undefined ? -117.5922 : overrides.lon,
    created_at: overrides.created_at ?? "2026-01-01T00:00:00Z",
    review_count: overrides.review_count ?? 0,
    center_lat: overrides.lat ?? 33.3827,
    center_lng: overrides.lon ?? -117.5922,
    // other Beach fields unused by this page are intentionally omitted for test brevity
  } as unknown as Beach;
}

function freshSnapshotMap(
  overrides: Partial<ForecastIndexabilitySnapshot> = {},
  beachId = "beach-1",
): Map<string, ForecastIndexabilitySnapshot> {
  return new Map([
    [
      beachId,
      {
        forecastAvailable: true,
        selectedStateComplete: true,
        forecastFresh: true,
        forecastValidAt: new Date().toISOString(),
        sourceDataUpdatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        primaryDataSource: "NOAA_NWS",
        isStale: false,
        ...overrides,
      },
    ],
  ]);
}

function freshForecastResult() {
  const now = Date.now();
  const selectedRowTime = new Date(now).toISOString();
  const windowStart = new Date(now - 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(now + 60 * 60 * 1000).toISOString();
  return {
    report: {
      waveHeight: "2-3 ft",
      updatedAt: new Date(now - 60 * 60 * 1000).toISOString(),
      bestWindowStart: windowStart,
      bestWindowEnd: windowEnd,
      verdict: "YES",
      score: 84,
      forecastConfidence: 92,
    },
    isTomorrow: false,
    forecastContext: {
      selectedRowTime,
      waveHeight: "2-3 ft",
      sourceDataUpdatedAt: new Date(now - 60 * 60 * 1000).toISOString(),
      primaryDataSource: "NOAA_NWS",
      displayWindowStart: windowStart,
      displayWindowEnd: windowEnd,
      timezone: "America/Los_Angeles",
    },
    hourlyForecasts: [
      {
        forecast_at: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        wave_height: "2 ft",
        swell_1_height: "2 ft",
        swell_1_period: "17s",
        swell_1_direction: "SW",
        swell_2_height: null,
        swell_2_period: null,
        swell_2_direction: null,
        wind_speed: "4 mph",
        wind_direction: "N",
        tide_height: "3.0 ft",
        tide_status: "Rising",
        confidence_score: 91,
      },
      {
        forecast_at: selectedRowTime,
        wave_height: "3 ft",
        swell_1_height: "2 ft",
        swell_1_period: "17s",
        swell_1_direction: "SW",
        swell_2_height: null,
        swell_2_period: null,
        swell_2_direction: null,
        wind_speed: "4 mph",
        wind_direction: "N",
        tide_height: "3.2 ft",
        tide_status: "Rising",
        confidence_score: 92,
      },
      {
        forecast_at: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
        wave_height: "2-3 ft",
        swell_1_height: "2 ft",
        swell_1_period: "16s",
        swell_1_direction: "SW",
        swell_2_height: null,
        swell_2_period: null,
        swell_2_direction: null,
        wind_speed: "6 mph",
        wind_direction: "W",
        tide_height: "3.4 ft",
        tide_status: "Rising",
        confidence_score: 90,
      },
    ],
    hourlyForecastDay: "today" as const,
  };
}

function getHeadingTexts(html: string, level: 1 | 2): string[] {
  const pattern = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, "gi");
  return Array.from(html.matchAll(pattern), (match) =>
    match[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
  ).filter(Boolean);
}

describe("GenericBeachDetailPage slug resolution", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValue(new Map());
  });

  it.each([
    ["page", GenericBeachDetailPage],
    ["metadata", generateMetadata],
  ] as const)("rejects a failed slug lookup in %s", async (_name, render) => {
    const message = "canceling statement due to statement timeout";
    jest.mocked(getBeachesBySlug).mockResolvedValueOnce({ success: false, error: message });

    await expect(render({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    })).rejects.toThrow(message);
    expect(notFound).not.toHaveBeenCalled();
  });

  it.each([
    ["County closure", 32.8567, -117.2575, "Water Quality Alert"],
    ["rainfall", 33.48, -117.7, "Rain runoff advisory"],
  ] as const)("preserves the independent %s notice when the sample query errors", async (notice, lat, lon, label) => {
    const beach = makeBeach({
      id: "d291411d-d331-4bf1-ad1a-302da3c69de0", lat, lon,
    });
    (getBeachesBySlug as jest.Mock).mockResolvedValue({ success: true, data: [beach] });
    const now = new Date().toISOString();
    const tables: Record<string, unknown> = {
      beaches: [{ id: beach.id, lat, lon }],
      county_beach_advisory_runs: [{
        id: "44444444-4444-4444-8444-444444444444", status: "completed",
        source_identifier: "county-san-diego-dehq-sdbeachinfo", fetched_at: now,
        advisory_count: 0, closure_count: 1, warning_count: 0,
      }],
      county_beach_advisories: [{
        beach_id: beach.id, source_site_identifier: "FM-080", advisory_type: "closure",
        county_latitude: lat, county_longitude: lon,
      }],
      water_quality_held_beaches: [],
      rainfall_runoff_readings: [{
        cluster_id: "laguna_san_clemente", window_end: now,
        total_in: 0.4, station_totals: { KSNA: 0.4, KNFG: 0.3 },
      }],
    };
    const client = { from: jest.fn((table: string) => {
      const result = { data: tables[table] ?? null, error: null };
      return {
        select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
        in: jest.fn().mockReturnThis(), gte: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue(result),
        then: (resolve: (value: typeof result) => unknown): Promise<unknown> => Promise.resolve(result).then(resolve),
      };
    }) };
    const sampleQuery = {
      select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: { message: "Sample query failed" } }),
    };
    (createPublicReadClient as jest.Mock).mockReturnValueOnce({ from: jest.fn(() => sampleQuery) });
    const factory = createSupabaseServiceRoleClient as jest.Mock;
    const original = factory.getMockImplementation();
    factory.mockReturnValue(client);
    if (notice === "County closure") {
      jest.mocked(getSpotSurfReportPublic).mockImplementationOnce(async () => {
        await currentWaterQuality([unsampledWaterQualityRow(beach.id)]);
        return null;
      });
    }
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const page = await GenericBeachDetailPage({
        params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
      });
      const html = renderToStaticMarkup(page);

      expect(html).toContain("Current water notice");
      expect(html).toContain(label);
      expect(jest.mocked(BeachDetailClient).mock.calls[0][0].waterQuality).toMatchObject({
        beach_id: beach.id, total_samples_30d: 0, latest_sample_date: null,
        ...(notice === "County closure"
          ? { status: "closure", county_advisory_status: "closure" }
          : { status: "advisory", rain_runoff: { total_in: 0.4 } }),
      });
      expect(client.from.mock.calls.filter(([table]) => table === "county_beach_advisory_runs"))
        .toHaveLength(notice === "County closure" ? 1 : 0);
      expect(notFound).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[GenericBeachDetailPage] Optional section unavailable:",
        { section: "waterQuality.sample", message: "Sample query failed" },
      );
    } finally {
      factory.mockImplementation(original);
      log.mockRestore();
    }
  });

  it("keeps amenities null when its query returns an error", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({ success: true, data: [makeBeach({})] });
    (createSupabaseServiceRoleClient as jest.Mock).mockReturnValueOnce({
      from: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({ data: null, error: { message: "Amenities query failed" } }),
      }),
    });
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const page = await GenericBeachDetailPage({
        params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
      });
      expect(renderToStaticMarkup(page)).toContain("Test Beach");
      expect(jest.mocked(BeachDetailClient).mock.calls[0][0].amenities).toBeNull();
      expect(notFound).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[GenericBeachDetailPage] Optional section unavailable:",
        { section: "amenities", message: "Amenities query failed" },
      );
    } finally {
      log.mockRestore();
    }
  });

  it.each([
    ["forecast", getSpotSurfReportPublic],
    ["photo", getCachedBeachFeaturedPhoto],
    ["camera", getCachedBeachCameraUrl],
    ["nearby", getNearbyBeaches],
  ] as const)("renders the beach when the %s loader throws", async (section, loader) => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Test Beach" })],
    });
    (loader as jest.Mock).mockRejectedValueOnce(new Error("Optional loader failed"));
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const page = await GenericBeachDetailPage({
        params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
      });

      expect(renderToStaticMarkup(page)).toContain("Test Beach");
      expect(notFound).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[GenericBeachDetailPage] Optional section unavailable:",
        { section, message: "Optional loader failed" },
      );
    } finally {
      log.mockRestore();
    }
  });

  it.each([
    ["no player", { kind: "none" }, false],
    ["an unverified inline player", { kind: "inline" }, false],
    ["a verified broadcast", { kind: "inline", verifiedLive: true }, true],
    ["a provider link", { kind: "external", provider: "Surfline", pageUrl: "https://example.com/cam" }, false],
  ] as const)("emits the live-cam VideoObject only when the cam has %s", async (_label, playback, emitted) => {
    const cameraUrl = "https://cbccstaff.net/whats-new/webcam/";
    (getBeachesBySlug as jest.Mock).mockResolvedValue({ success: true, data: [makeBeach({})] });
    (getCachedBeachCameraUrl as jest.Mock).mockResolvedValueOnce(cameraUrl);
    (resolveCamPlayback as jest.Mock).mockResolvedValueOnce(playback);

    const page = await GenericBeachDetailPage({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });
    renderToStaticMarkup(page);

    expect(resolveCamPlayback).toHaveBeenCalledWith(cameraUrl);
    expect(jest.mocked(LiveCamSchema).mock.calls.map(([props]) => props.cameraUrl))
      .toEqual(emitted ? [cameraUrl] : []);
  });

  it("keeps the water-temp guide link gate open when the water-temp read failed", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Test Beach" })],
    });
    (getWaterTempMetaData as jest.Mock).mockResolvedValueOnce({
      tempF: null,
      wetsuitRec: null,
      availability: "sub-page-data-unknown",
    });
    const page = await GenericBeachDetailPage({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });
    const pending: unknown[] = [page];
    let rendered = false;
    while (pending.length > 0 && !rendered) {
      const node = pending.pop();
      if (Array.isArray(node)) {
        pending.push(...node);
        continue;
      }
      if (!isValidElement<Record<string, unknown>>(node)) continue;
      if (typeof node.type === "function" && node.type.name === "DeferredRelatedGuidesSection") {
        await (node.type as (props: Record<string, unknown>) => Promise<ReactNode>)(node.props);
        rendered = true;
        continue;
      }
      pending.push(...Object.values(node.props));
    }

    expect(rendered).toBe(true);
    const waterTempCall = jest.mocked(isBeachSubPageIndexable).mock.calls
      .find(([, path]) => path.endsWith("/water-temp"));
    expect(waterTempCall?.[2]).toEqual({ hasSubPageData: true });
  });

  it.each([
    ["guides", "DeferredRelatedGuidesSection", getWaterTempMetaData],
    ["nearbyConditions", "DeferredZineNearbySpots", enrichBeachesWithConditions],
  ] as const)("omits the deferred %s section when its loader throws", async (section, componentName, loader) => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Test Beach" })],
    });
    const page = await GenericBeachDetailPage({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });
    (loader as jest.Mock).mockRejectedValueOnce(new Error("Deferred loader failed"));
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      // Invoke the actual deferred server component: static markup only renders
      // its Suspense fallback and cannot prove the asynchronous failure is caught.
      const pending: unknown[] = [page];
      let sectionResult: ReactNode = undefined;
      while (pending.length > 0) {
        const node = pending.pop();
        if (Array.isArray(node)) {
          pending.push(...node);
          continue;
        }
        if (!isValidElement<Record<string, unknown>>(node)) continue;
        if (typeof node.type === "function" && node.type.name === componentName) {
          const render = node.type as (props: Record<string, unknown>) => Promise<ReactNode>;
          sectionResult = await render(node.props);
          break;
        }
        pending.push(...Object.values(node.props));
      }
      expect(sectionResult).toBeNull();
      expect(renderToStaticMarkup(page)).toContain("Test Beach");
      expect(notFound).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[GenericBeachDetailPage] Optional section unavailable:",
        { section, message: "Deferred loader failed" },
      );
    } finally {
      log.mockRestore();
    }
  });

  it("returns a true 404 (NEXT_NOT_FOUND) when no beaches match the slug", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [],
    });

    await expect(
      GenericBeachDetailPage({
        params: Promise.resolve({ intent: "ca", city: "orange-county", beachSlug: "nope" }),
      })
    ).rejects.toMatchObject({ digest: "NEXT_NOT_FOUND" });

    expect(notFound).toHaveBeenCalled();
    await expect(generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "orange-county", beachSlug: "nope" }),
    })).resolves.toMatchObject({ robots: { index: false, follow: false } });
  });

  it("chooses the candidate that matches URL state+city when duplicates exist", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [
        makeBeach({
          id: "wrong-state",
          state: "HI",
          city: "Oahu",
          created_at: "2026-01-03T00:00:00Z",
        }),
        makeBeach({
          id: "right-match",
          state: "CA",
          city: "Dana Point", // Match the actual city where Lowers Trestles is
          created_at: "2025-12-01T00:00:00Z",
        }),
      ],
    });

    // If the resolver selects the correct match, it should proceed far enough to try rendering.
    // We don't assert on JSX output here; we just assert it does NOT trigger `notFound()`.
    await expect(
      GenericBeachDetailPage({
        params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
      })
    ).resolves.toBeTruthy();

    expect(notFound).not.toHaveBeenCalled();
    expect(getNearbyBeaches).toHaveBeenCalledWith(33.3827, -117.5922, 25);
  });

  it("omits the removed conditions summary from beach pages", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [
        makeBeach({
          id: "lower-trestles",
          name: "Lower Trestles",
          slug: "lower-trestles",
          city: "San Clemente",
        }),
      ],
    });
    const page = await GenericBeachDetailPage({
      params: Promise.resolve({
        intent: "ca",
        city: "san-clemente",
        beachSlug: "lower-trestles",
      }),
    });
    const html = renderToStaticMarkup(page);

    expect(html).not.toContain("Surf report snapshot");
    expect(html).not.toContain("current conditions and local guidance");
    expect(html).not.toContain("Lower Trestles tide chart");
  });

  it("renders a held beach page with its forecast intact", async () => {
    const heldBeachId = CHRONICALLY_IMPACTED_WATER_QUALITY_BEACH_IDS[2];
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [
        makeBeach({
          id: heldBeachId,
          name: "Silver Strand State Beach",
          slug: "silver-strand-state-beach",
          city: "Coronado",
        }),
      ],
    });
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValueOnce(freshForecastResult());

    const page = await GenericBeachDetailPage({
      params: Promise.resolve({
        intent: "ca",
        city: "coronado",
        beachSlug: "silver-strand-state-beach",
      }),
    });

    expect(notFound).not.toHaveBeenCalled();
    expect(getSpotSurfReportPublic).toHaveBeenCalledWith(
      expect.objectContaining({ id: heldBeachId }),
    );
    expect(renderToStaticMarkup(page)).toContain("2-3 ft");
  });

  it("streams the forecast and hourly rows before nearby spots are ready", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [
        makeBeach({
          name: "Del Mar",
          slug: "del-mar",
          city: "Del Mar",
        }),
      ],
    });
    const forecastResult = freshForecastResult();
    forecastResult.forecastContext.displayWindowStart = "2026-09-07T15:00:00.000Z";
    forecastResult.forecastContext.displayWindowEnd = "2026-09-07T17:30:00.000Z";
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValueOnce(forecastResult);
    const nearbyResult = {
      success: true,
      data: [
        makeBeach({ id: "backup-1", name: "Swami's", slug: "swamis", city: "Encinitas" }),
        makeBeach({ id: "backup-2", name: "Ocean Beach", slug: "ocean-beach", city: "San Diego" }),
        makeBeach({ id: "backup-3", name: "Pipeline", slug: "pipeline", city: "Haleiwa", state: "HI" }),
        makeBeach({ id: "backup-4", name: "Malibu", slug: "malibu", city: "Malibu" }),
      ],
    };
    const nearby = Promise.withResolvers<typeof nearbyResult>();
    jest.mocked(getNearbyBeaches).mockImplementationOnce(() =>
      nearby.promise as ReturnType<typeof getNearbyBeaches>,
    );
    const pageResult = GenericBeachDetailPage({
      params: Promise.resolve({
        intent: "ca",
        city: "del-mar",
        beachSlug: "del-mar",
      }),
    });
    const page = await Promise.race([
      pageResult,
      new Promise<null>((resolve) => setImmediate(() => resolve(null))),
    ]);
    if (!page) {
      nearby.resolve(nearbyResult);
      await pageResult;
      throw new Error("Page blocked on the nearby beach lookup");
    }

    let initialHtml = "";
    const html = await streamPage(page, (content) => {
      if (!initialHtml && content.includes('data-testid="public-forecast-hourly"')) {
        initialHtml = content;
        nearby.resolve(nearbyResult);
      }
    });

    expect(getHeadingTexts(initialHtml, 1)).toEqual(["Del Mar Surf Forecast"]);
    expect(initialHtml).not.toContain("Nearby spots");
    expect(getNearbyBeaches).toHaveBeenCalledTimes(1);

    expect(getHeadingTexts(html, 1)).toEqual(["Del Mar Surf Forecast"]);
    expect(getHeadingTexts(html, 2)).toContain("Del Mar");
    expect(getHeadingTexts(html, 2)).toContain("Del Mar Hourly Surf Forecast");
    expect(html).toContain('data-testid="public-forecast-hourly"');
    expect((html.match(/data-testid="public-forecast-hour"/g) ?? [])).toHaveLength(3);
    expect(html).not.toContain("84/100");
    expect(html).not.toMatch(/>\s*(?:YES|MAYBE|NO)\s*</);
    expect(html).not.toContain(forecastResult.report.bestWindowStart);
    expect(html).not.toContain(forecastResult.report.bestWindowEnd);
    expect(html).not.toContain("Sign in to reveal");
    // The clock is past this window, so the server HTML names none.
    expect(html).not.toContain("Best window</dt>");
    expect(html).not.toContain("8:00 AM–10:30 AM");
    expect(html).toContain("Nearby spots");
    expect(html).toContain('href="/ca/encinitas/swamis"');
    expect(html).toContain('href="/ca/san-diego/ocean-beach"');
    expect(html).toContain('href="/hi/haleiwa/pipeline"');
    expect(html).not.toContain('href="/ca/malibu/malibu"');
    expect(html.indexOf('data-testid="public-forecast-answer"')).toBeLessThan(
      html.indexOf("Nearby spots"),
    );
    expect(html).toContain("17s SW");
    expect(html).toContain("3.2 ft · Rising");
    expect(html).toContain("92%");
  });

  it.each(["rejected lookup", "unsuccessful lookup", "missing coordinates"] as const)(
    "completes the forecast stream without nearby links for %s",
    async (scenario) => {
      const hasCoordinates = scenario !== "missing coordinates";
      jest.mocked(getBeachesBySlug).mockResolvedValue({
        success: true,
        data: [makeBeach({
          name: "Del Mar",
          slug: "del-mar",
          city: "Del Mar",
          ...(hasCoordinates ? {} : { lat: null, lon: null }),
        })],
      });
      (getSpotSurfReportPublic as jest.Mock).mockResolvedValueOnce(freshForecastResult());
      if (scenario === "rejected lookup") {
        jest.mocked(getNearbyBeaches).mockRejectedValueOnce(new Error("Nearby source unavailable"));
      } else if (scenario === "unsuccessful lookup") {
        jest.mocked(getNearbyBeaches).mockResolvedValueOnce({ success: false, error: "Nearby source unavailable" });
      }
      const log = jest.spyOn(console, "error").mockImplementation(() => {});
      try {
        const page = await GenericBeachDetailPage({
          params: Promise.resolve({ intent: "ca", city: "del-mar", beachSlug: "del-mar" }),
        });
        const html = await streamPage(page);
        expect(getHeadingTexts(html, 1)).toEqual(["Del Mar Surf Forecast"]);
        expect(html).toContain('data-testid="public-forecast-hourly"');
        expect(html).toContain('data-testid="public-forecast-hour"');
        expect(html).not.toContain('aria-label="Nearby spots"');
        expect(getNearbyBeaches).toHaveBeenCalledTimes(hasCoordinates ? 1 : 0);
      } finally {
        log.mockRestore();
      }
    },
  );

  it("keeps the surf-forecast H1 when live forecast details are unavailable", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Del Mar", slug: "del-mar", city: "Del Mar" })],
    });

    const page = await GenericBeachDetailPage({
      params: Promise.resolve({
        intent: "ca",
        city: "del-mar",
        beachSlug: "del-mar",
      }),
    });
    const html = renderToStaticMarkup(page);

    expect(getHeadingTexts(html, 1)).toEqual(["Del Mar Surf Forecast"]);
    expect(getHeadingTexts(html, 2)).toContain("Del Mar");
    // origin/main asserted this positively; a beach with no forecast must still
    // explain itself rather than render an empty section.
    expect(html).toContain("Current forecast details are temporarily unavailable");
    expect(html).not.toContain("Best window");
    expect(html).not.toContain("Nearby spots");
  });

  it("omits nearby backups without coordinates and skips the nearby lookup", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ lat: null, lon: null })],
    });

    const page = await GenericBeachDetailPage({
      params: Promise.resolve({
        intent: "ca",
        city: "dana-point",
        beachSlug: "lower-trestles",
      }),
    });

    expect(getNearbyBeaches).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(page)).not.toContain("Nearby spots");
  });

  it.each([
    [
      false,
      "Test Beach: 2-3 ft Surf Report & Forecast | CA",
      "Current 2-3 ft wave height at Test Beach. See the today surf report & forecast, wind, tide, crowd intel, and 7-day forecast.",
    ],
    [
      true,
      "Test Beach: 2-3 ft Surf Report & Forecast | CA",
      "Tomorrow's 2-3 ft wave height at Test Beach. See the tomorrow surf report & forecast, wind, tide, crowd intel, and 7-day forecast.",
    ],
  ])("preserves exact metadata and robots when isTomorrow=%s", async (isTomorrow, title, description) => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Test Beach" })],
    });
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValueOnce({
      ...freshForecastResult(),
      isTomorrow,
    });
    (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValue(freshSnapshotMap());

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });

    expect(metadata.title).toBe(title);
    expect(metadata.description).toBe(description);
    expect(metadata.alternates?.canonical).toBe("http://localhost:3000/ca/dana-point/lower-trestles");
    expect(metadata.robots).toEqual({
      index: true,
      follow: true,
      googleBot: { index: true, follow: true },
    });
  });

  it.each([
    ["a playing cam", { kind: "inline" }, "blacks", "Blacks Beach Surf Cam, Report & Forecast"],
    ["a brief cam outage", { kind: "none", temporary: true }, "blacks", "Blacks Beach Surf Cam, Report & Forecast"],
    ["no working cam", { kind: "none" }, "blacks", "Blacks Beach Surf Report & Forecast"],
    ["a cam outside the test batch", { kind: "inline" }, "scripps", "Blacks Beach Surf Report & Forecast"],
  ] as const)("titles a surf cam test page with %s", async (_label, playback, slug, expected) => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Blacks Beach", slug, city: "San Diego" })],
    });
    (getCachedBeachCameraUrl as jest.Mock).mockResolvedValueOnce("https://example.com/cam");
    (resolveCamPlayback as jest.Mock).mockResolvedValueOnce(playback);

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "san-diego", beachSlug: slug }),
    });

    expect(String(metadata.title)).toContain(expected);
    (getCachedBeachCameraUrl as jest.Mock).mockReset().mockResolvedValue(null);
    (resolveCamPlayback as jest.Mock).mockReset().mockResolvedValue({ kind: "none" });
  });

  it("titles a beach whose short name collides from its slug, in <title>, og and twitter", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Mission Beach (Central)", slug: "mission-beach-central", city: "San Diego" })],
    });
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValueOnce(freshForecastResult());

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "san-diego", beachSlug: "mission-beach-central" }),
    });

    expect(metadata.title).toBe("Mission Beach (Central): 2-3 ft Surf Report");
    expect(metadata.openGraph?.title).toBe(metadata.title);
    expect(metadata.twitter?.title).toBe(metadata.title);
  });

  it("preserves exact no-forecast metadata and noindex robots", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Test Beach" })],
    });
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValueOnce({
      report: null,
      isTomorrow: false,
      forecastContext: null,
    });

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });

    expect(metadata.title).toBe("Test Beach Surf Report & Forecast | Dana Point");
    expect(metadata.description).toBe(
      "Today's surf report & forecast for Test Beach in Dana Point, CA: wave height, wind, tide, crowd intel, and 7-day forecast.",
    );
    expect(metadata.alternates?.canonical).toBe("http://localhost:3000/ca/dana-point/lower-trestles");
    expect(metadata.robots).toEqual({
      index: false,
      follow: true,
      googleBot: { index: false, follow: true },
    });
  });

  it("derives robots from the cached coverage snapshot, not the live surf report", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({ name: "Test Beach" })],
    });

    // Live report is fresh but the shared snapshot says stale: the sitemap
    // would not list this URL, so the page must not claim index either.
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValueOnce(freshForecastResult());
    (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValueOnce(
      freshSnapshotMap({ forecastFresh: false, isStale: true }),
    );
    const staleSide = await generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });
    expect(staleSide.title).toBe("Test Beach: 2-3 ft Surf Report & Forecast | CA");
    expect((staleSide.robots as { index?: boolean }).index).toBe(false);

    // Live report is missing but the shared snapshot is fresh: the sitemap
    // lists this URL, so the page answers index with the fallback title.
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValueOnce({
      report: null,
      isTomorrow: false,
      forecastContext: null,
    });
    (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValueOnce(freshSnapshotMap());
    const freshSide = await generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });
    expect(freshSide.title).toBe("Test Beach Surf Report & Forecast | Dana Point");
    expect((freshSide.robots as { index?: boolean }).index).toBe(true);

    expect(getForecastIndexabilityForBeaches).toHaveBeenCalledWith([
      { id: "beach-1", timezone: "America/Los_Angeles" },
    ]);
  });

  it("permanently redirects stale city slugs to the canonical beach URL", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [
        makeBeach({
          id: "right-state-wrong-city-url",
          state: "CA",
          city: "Dana Point",
          created_at: "2026-01-03T00:00:00Z",
        }),
      ],
    });

    await expect(
      GenericBeachDetailPage({
        params: Promise.resolve({
          intent: "ca",
          city: "orange-county",
          beachSlug: "lower-trestles",
        }),
      })
    ).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT"),
    });

    expectConsoleWarnings([/\[GenericBeachDetailPage\] City slug mismatch/]);
    expect(permanentRedirect).toHaveBeenCalledWith("/ca/dana-point/lower-trestles");
    expect(redirect).not.toHaveBeenCalled();
    expect(notFound).not.toHaveBeenCalled();
    expect(getNearbyBeaches).not.toHaveBeenCalled();
  });

  // [name, slug, city, citySlug, context range label, context row height, report height, block height]
  it.each([
    ["Blackies", "blackies", "Newport Beach", "newport-beach", "3-4 ft", "3.6 ft", "4-5 ft", "3-4 ft"],
    ["Huntington Beach Pier", "huntington-beach-pier", "Huntington Beach", "huntington-beach", "5-6 ft", "5.1 ft", "5.1 ft", "5-6 ft"],
    ["Lower Trestles", "lower-trestles", "San Clemente", "san-clemente", null, "3.4 ft", "4-5 ft", "3.4 ft"],
    ["Del Mar", "del-mar", "Del Mar", "del-mar", null, null, "2.2 ft", "2.2 ft"],
    ["Swami's", "swamis", "Encinitas", "encinitas", "no-context", "no-context", "1.7 ft", "1.7 ft"],
  ])("prints the Latest forecast Surf height in the title for %s", async (
    name, slug, city, citySlug, range, rowHeight, reportHeight, expected,
  ) => {
    jest.mocked(getBeachesBySlug).mockResolvedValue({
      success: true,
      data: [makeBeach({ id: slug, name, slug, city })],
    });
    const forecast = freshForecastResult();
    const result = {
      ...forecast,
      forecastContext: range === "no-context" ? null : {
        ...forecast.forecastContext,
        waveHeightRangeLabel: range,
        waveHeight: rowHeight,
      },
      report: { ...forecast.report, waveHeight: reportHeight },
    } as Awaited<ReturnType<typeof getSpotSurfReportPublic>>;
    jest.mocked(getSpotSurfReportPublic).mockResolvedValue(result);

    const props = { params: Promise.resolve({ intent: "ca", city: citySlug, beachSlug: slug }) };
    const metadata = await generateMetadata(props);
    const html = renderToStaticMarkup(await GenericBeachDetailPage(props));
    const height = html.match(/Latest forecast[\s\S]*?<dt[^>]*>Surf<\/dt><dd[^>]*>([^<]+)<\/dd>/)?.[1];

    expect(height).toBe(expected);
    expect(String(metadata.title)).toContain(`: ${height} Surf Report`);
  });

  it("keeps the title free of a height when the beach has no forecast", async () => {
    jest.mocked(getBeachesBySlug).mockResolvedValue({
      success: true,
      data: [makeBeach({ id: "blackies", name: "Blackies", slug: "blackies", city: "Newport Beach" })],
    });
    jest.mocked(getSpotSurfReportPublic).mockResolvedValue(null);

    const props = { params: Promise.resolve({ intent: "ca", city: "newport-beach", beachSlug: "blackies" }) };
    const metadata = await generateMetadata(props);
    const html = renderToStaticMarkup(await GenericBeachDetailPage(props));

    expect(html).not.toMatch(/<dt[^>]*>Surf<\/dt>/);
    expect(String(metadata.title)).toMatch(/^Blackies/);
    expect(String(metadata.title)).not.toMatch(/\d\s*ft|null|undefined|Unknown/);
  });

  it("noindexes a canonical beach URL until its local editorial evidence is approved", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({
        description: "A local surf break with a defined takeoff zone.",
        wave_tips: "Watch the peak before paddling out.",
      })],
    });

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });

    expect(metadata.alternates?.canonical).toContain("/ca/dana-point/lower-trestles");
    expect((metadata.robots as { index?: boolean })?.index).toBe(false);
    expect((metadata.robots as { follow?: boolean })?.follow).toBe(true);
  });

  it("indexes a canonical beach URL after approved local editorial evidence is present", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({
        description: "A local surf break with a defined takeoff zone.",
        wave_tips: "Watch the peak before paddling out.",
        seo_indexable: true,
        editorial_reviewed_at: "2026-07-13T00:00:00.000Z",
        editorial_sources: [{
          url: "https://www.noaa.gov/example",
          publisher: "NOAA",
          retrievedAt: "2026-07-13T00:00:00.000Z",
        }],
      })],
    });
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValue(freshForecastResult());
    (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValue(freshSnapshotMap());

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "ca", city: "dana-point", beachSlug: "lower-trestles" }),
    });

    expect(metadata.alternates?.canonical).toContain("/ca/dana-point/lower-trestles");
    expect((metadata.robots as { index?: boolean } | undefined)?.index).not.toBe(false);
  });

  it("indexes a substantive unreviewed beach with checked-in GSC protection", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({
        slug: "georges",
        city: "Cardiff-by-the-Sea",
        description: "A local reef break with a defined takeoff zone.",
        wave_tips: "Watch the reef peak before paddling out.",
      })],
    });
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValue(freshForecastResult());
    (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValue(freshSnapshotMap());

    const metadata = await generateMetadata({
      params: Promise.resolve({
        intent: "ca",
        city: "cardiff-by-the-sea",
        beachSlug: "georges",
      }),
    });

    expect(metadata.alternates?.canonical).toContain(
      "/ca/cardiff-by-the-sea/georges",
    );
    expect((metadata.robots as { index?: boolean } | undefined)?.index).not.toBe(
      false,
    );
  });

  it("does not let editorial rejection take a current forecast page down", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: [makeBeach({
        slug: "georges",
        city: "Cardiff-by-the-Sea",
        description: "A local reef break with a defined takeoff zone.",
        wave_tips: "Watch the reef peak before paddling out.",
        seo_indexable: false,
        editorial_reviewed_at: "2026-07-13T00:00:00.000Z",
      })],
    });
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValue(freshForecastResult());
    (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValue(freshSnapshotMap());

    const metadata = await generateMetadata({
      params: Promise.resolve({
        intent: "ca",
        city: "cardiff-by-the-sea",
        beachSlug: "georges",
      }),
    });

    expect((metadata.robots as { index?: boolean } | undefined)?.index).not.toBe(false);
  });
});
