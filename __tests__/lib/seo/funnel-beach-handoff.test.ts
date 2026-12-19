import {
  getSeoBeachHandoffCtas,
  getSeoPageHandoffBeachSlug,
} from "@/lib/seo/funnel-beach-handoff";
import {
  SEO_FUNNEL_PAGES,
  getSeoFunnelPageByTypeAndSlug,
  type SeoPageConfig,
} from "@/lib/seo/funnel-pages";

function todayPage(slug: string): SeoPageConfig {
  const page = getSeoFunnelPageByTypeAndSlug("surf-report-today", slug);
  if (!page) throw new Error(`Missing surf-report-today/${slug}`);
  return page;
}

function landing(href: string): URL {
  return new URL(href, "https://www.quiversurf.app");
}

const TODAY_PAGES = SEO_FUNNEL_PAGES.filter((page) => page.type === "surf-report-today");

describe("SEO Today beach handoff CTAs", () => {
  it.each([
    ["tourmaline-today", "tourmaline-surf-park", "Tourmaline Surf Park"],
    ["scripps-pier-today", "scripps", "Scripps Pier"],
    ["la-jolla-today", "la-jolla-shores", "La Jolla Shores"],
    // Fourth beach outside the reported three.
    ["newport-beach-today", "blackies", "Blackies"],
  ])("%s opens %s from the hero and the footer", (pageSlug, beachSlug, name) => {
    const page = todayPage(pageSlug);
    expect(getSeoPageHandoffBeachSlug(page)).toBe(beachSlug);

    for (const placement of ["hero", "footer"] as const) {
      const { primaryCta, secondaryCta } = getSeoBeachHandoffCtas(
        page,
        { slug: beachSlug, name },
        placement,
      );
      const url = landing(primaryCta.href);

      expect(primaryCta.label).toBe(`Open ${name} in Quiver`);
      expect(url.pathname).toBe(`/app/spot/${beachSlug}`);
      expect(url.searchParams.get("surface")).toBe("surf_report_today");
      expect(url.searchParams.get("source")).toBe(`surf-report-${pageSlug}`);
      expect(url.searchParams.get("placement")).toBe(placement);
      expect(secondaryCta).toEqual(page.secondaryCta);
    }
  });

  it("covers a future Today page with no per-page CTA config", () => {
    const future: SeoPageConfig = {
      ...todayPage("tourmaline-today"),
      slug: "swamis-today",
      path: "/surf-report/swamis-today",
      locationName: "Swami's",
      primaryCta: { label: "Old", href: "/auth/sign-up" },
      decision: {
        ...todayPage("tourmaline-today").decision!,
        primarySpotSlug: "swamis",
      },
    };

    const { primaryCta } = getSeoBeachHandoffCtas(
      future,
      { slug: "swamis", name: "Swami's" },
      "footer",
    );

    expect(landing(primaryCta.href).pathname).toBe("/app/spot/swamis");
    expect(primaryCta.href).not.toContain("/auth/sign-up");
  });

  it("keeps browsing when the beach does not resolve, and never guesses", () => {
    const page = todayPage("belmar-today");
    const ctas = getSeoBeachHandoffCtas(page, null, "hero");

    expect(ctas.primaryCta).toEqual({
      label: "Choose a beach on the map",
      href: "/map?search=Belmar",
    });
    expect(ctas.secondaryCta).toBeUndefined();
    expect(ctas.primaryCta.href).not.toMatch(/app\/spot|auth\/sign-up/);
  });

  it("refuses a resolved beach whose slug is not canonical", () => {
    const ctas = getSeoBeachHandoffCtas(
      todayPage("malibu-today"),
      { slug: "Malibu First Point", name: "Malibu" },
      "hero",
    );
    expect(ctas.primaryCta.href).toBe("/map?search=Malibu");
  });

  it("gives every Today page a beach to resolve, so none falls back to sign-up", () => {
    expect(TODAY_PAGES.length).toBeGreaterThanOrEqual(6);
    for (const page of TODAY_PAGES) {
      expect(getSeoPageHandoffBeachSlug(page)).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it("leaves region-only intent pages without a beach handoff", () => {
    const regionPages = SEO_FUNNEL_PAGES.filter((page) => !page.decision);
    expect(regionPages.length).toBeGreaterThan(0);
    for (const page of regionPages) {
      expect(getSeoPageHandoffBeachSlug(page)).toBeNull();
    }
  });
});
