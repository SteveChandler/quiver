import type { VercelBurstSegment, VercelExportInput } from "./types";
import { isRecord } from "../../utils/guards";

export const DEFAULT_BOT_PATHS = [
  "/",
  "/map",
  "/features",
  "/ca/san-diego/blacks",
  "/ca/encinitas/swamis",
] as const;

/** The `countries` field keeps the top 15 even when more rows are fetched for burst detection. */
const COUNTRY_EXPORT_LIMIT = 15;
const BURST_MIN_PAGEVIEWS = 40;
const BURST_GROWTH_FACTOR = 4;
const BURST_BASELINE_FLOOR = 10;

interface VercelRawResponses {
  overview: unknown;
  pages: unknown;
  referrers: unknown;
  countries: unknown;
  devices: unknown;
  botOverviews?: unknown[];
  /** Country stats for the 7 days before `dateRange`; enables the burst filter. */
  baselineCountries?: unknown;
}

export function buildVercelExport(
  responses: VercelRawResponses,
  generatedAt: string,
  dateRange: { from: string; to: string },
): VercelExportInput {
  const overview = readObjectData(responses.overview);
  const rawPageViews = numberOrZero(overview.total);
  const botPageViews = (responses.botOverviews ?? [])
    .map((item) => numberOrZero(readObjectData(item).total))
    .reduce((sum, value) => sum + value, 0);
  const countries = groupedTotals(responses.countries);

  return {
    generatedAt,
    dateRange,
    rawPageViews,
    adjustedPageViews: Math.max(rawPageViews - botPageViews, 0),
    botPageViews,
    uniqueVisitors: optionalNumber(overview.devices),
    bounceRate: optionalNumber(overview.bounceRate),
    pages: groupedTotals(responses.pages).map(([path, visits]) => ({ path, visits })),
    referrers: groupedTotals(responses.referrers).map(([referrer, visits]) => ({
      referrer: referrer || "(direct)",
      visits,
    })),
    countries: countries
      .slice(0, COUNTRY_EXPORT_LIMIT)
      .map(([country, visits]) => ({ country, visits })),
    devices: groupedTotals(responses.devices).map(([device, visits]) => ({ device, visits })),
    ...burstFilter(rawPageViews, countries, responses.baselineCountries),
  };
}

function burstFilter(
  rawPageViews: number,
  countries: Array<[string, number]>,
  baselineRaw: unknown,
): Pick<VercelExportInput, "burstFilteredPageViews" | "bursts"> {
  // An empty or unreadable baseline would flag every large country, the US included.
  const baseline = groupedTotals(baselineRaw);
  if (baseline.length === 0) return {};

  const bursts = detectCountryBursts(countries, new Map(baseline));
  const excluded = bursts.reduce((sum, burst) => sum + burst.pageViews, 0);
  return {
    burstFilteredPageViews: Math.max(rawPageViews - excluded, 0),
    bursts,
  };
}

// Crawlers Vercel does not flag arrive as one-week country spikes (SG 41 -> 4,704 in
// Nov 2026; 13 countries from <=17 to 47-196 a fortnight later). A country is a burst
// when it has >= 40 pageviews and >= 4x its prior-week count (floored at 10, so new
// countries need 40+). Limits: a burst that lasts two weeks pollutes its own baseline,
// and a real launch in a new country is flagged for its first week.
function detectCountryBursts(
  countries: Array<[string, number]>,
  baseline: Map<string, number>,
): VercelBurstSegment[] {
  return countries.flatMap(([country, pageViews]) => {
    const baselinePageViews = baseline.get(country) ?? 0;
    if (pageViews < BURST_MIN_PAGEVIEWS) return [];
    if (pageViews < BURST_GROWTH_FACTOR * Math.max(baselinePageViews, BURST_BASELINE_FLOOR)) return [];
    return [{
      country,
      pageViews,
      baselinePageViews,
      reason: `${pageViews} pageviews vs ${baselinePageViews} in the prior 7 days`,
    }];
  });
}

function groupedTotals(raw: unknown): Array<[string, number]> {
  const data = readObjectData(raw);
  if (Array.isArray(data.data)) {
    return data.data
      .map((row) => [
        isRecord(row) && typeof row.key === "string" ? row.key : "",
        numberOrZero(isRecord(row) ? row.total : undefined),
      ] as [string, number])
      .sort((a, b) => b[1] - a[1]);
  }

  const groups = data.groups;
  if (!isRecord(groups)) return [];

  return Object.entries(groups)
    .map(([key, rows]) => [
      key,
      Array.isArray(rows)
        ? rows.reduce((sum, row) => sum + numberOrZero(isRecord(row) ? row.total : undefined), 0)
        : 0,
    ] as [string, number])
    .sort((a, b) => b[1] - a[1]);
}

function readObjectData(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {};
  if (isRecord(raw.data)) return raw.data;
  return raw;
}

function optionalNumber(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
}

function numberOrZero(raw: unknown): number {
  return optionalNumber(raw) ?? 0;
}
