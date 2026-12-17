import fixture from "@/__tests__/fixtures/vercel-country-weeks-20261202.json";
import { buildVercelExport } from "@/lib/seo/agent-workflow/vercel-export";

type Week = (typeof fixture.weeks)[keyof typeof fixture.weeks];

function countryResponse(week: Week): unknown {
  return { data: week.countries.map(({ country, visits }) => ({ key: country, total: visits })) };
}

function exportFor(current: Week, previous: Week | null) {
  return buildVercelExport(
    {
      overview: { data: { total: current.rawPageViews } },
      pages: { data: [] },
      referrers: { data: [] },
      countries: countryResponse(current),
      devices: { data: [] },
      baselineCountries: previous ? countryResponse(previous) : undefined,
    },
    "2026-12-03T00:00:00Z",
    current.dateRange,
  );
}

describe("Vercel export burst filter", () => {
  const weeks = fixture.weeks;

  it("excludes the Singapore crawler burst in the 11-18 week and keeps the US", () => {
    const result = exportFor(weeks["2026-11-18"], weeks["2026-11-11"]);

    expect(result.bursts?.map((burst) => burst.country)).toEqual(["SG"]);
    expect(result.bursts?.[0]).toMatchObject({ pageViews: 4704, baselinePageViews: 41 });
    expect(result.burstFilteredPageViews).toBe(10815 - 4704);
    expect(result.rawPageViews).toBe(10815);
  });

  it("excludes at most one small segment in the 11-25 week", () => {
    const result = exportFor(weeks["2026-11-25"], weeks["2026-11-18"]);

    expect(result.bursts?.length ?? 0).toBeLessThanOrEqual(1);
    expect(result.bursts?.map((burst) => burst.country)).not.toContain("SG");
    expect(result.burstFilteredPageViews).toBeGreaterThanOrEqual(3250 - 100);
  });

  it("excludes the 13-country group in the 12-02 week and keeps the US", () => {
    const result = exportFor(weeks["2026-12-02"], weeks["2026-11-25"]);
    const excluded = result.bursts?.map((burst) => burst.country).sort();

    expect(excluded).toEqual(
      ["AR", "BD", "BR", "CL", "CO", "IN", "KE", "MX", "NG", "PK", "TR", "VN", "ZA"],
    );
    expect(result.burstFilteredPageViews).toBe(6757 - 1322);
  });

  it("excludes nothing in an ordinary week", () => {
    const result = exportFor(weeks["2026-11-11"], weeks["2026-11-04"]);

    expect(result.bursts).toEqual([]);
    expect(result.burstFilteredPageViews).toBe(3470);
  });

  it("omits the burst fields when no prior-window baseline is available", () => {
    const result = exportFor(weeks["2026-12-02"], null);

    expect(result).not.toHaveProperty("burstFilteredPageViews");
    expect(result).not.toHaveProperty("bursts");
  });

  it("omits the burst fields when the baseline has no country rows", () => {
    const week = weeks["2026-12-02"];
    const result = buildVercelExport(
      {
        overview: { data: { total: week.rawPageViews } },
        pages: { data: [] },
        referrers: { data: [] },
        countries: countryResponse(week),
        devices: { data: [] },
        baselineCountries: { data: [] },
      },
      "2026-12-03T00:00:00Z",
      week.dateRange,
    );

    expect(result).not.toHaveProperty("burstFilteredPageViews");
    expect(result).not.toHaveProperty("bursts");
  });

  it("keeps the countries field at the top 15 when the fetch returns more rows", () => {
    const week = weeks["2026-12-02"];
    const longTail = { ...week, countries: [...week.countries, { country: "ZZ", visits: 1 }] };

    const result = exportFor(longTail, weeks["2026-11-25"]);

    expect(result.countries).toHaveLength(15);
  });
});
