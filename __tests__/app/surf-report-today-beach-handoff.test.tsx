import { render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";

import TodaySurfReportPage from "@/app/surf-report/[slug]/page";
import { resolveHandoffBeach } from "@/lib/seo/resolve-handoff-beach";

jest.mock("@/lib/seo/resolve-handoff-beach", () => ({
  resolveHandoffBeach: jest.fn(),
}));
jest.mock("next/image", () => ({
  __esModule: true,
  default: ({ alt = "", src }: { alt?: string; src: string }) => <img alt={alt} src={src} />,
}));
jest.mock("@/components/seo/funnel/SurfDecisionCard", () => ({ SurfDecisionCard: () => null }));
jest.mock("@/components/seo/breadcrumb-schema", () => ({ BreadcrumbStructuredData: () => null }));
jest.mock("@/components/seo/web-page-schema", () => ({ WebPageSchema: () => null }));
jest.mock("@/components/seo/funnel/JsonLd", () => ({ JsonLd: () => null }));
jest.mock("@/components/seo/funnel/InternalLinkCluster", () => ({ InternalLinkCluster: () => null }));
jest.mock("@/components/seo/funnel/SeoFaq", () => ({ SeoFaq: () => null }));
jest.mock("@/components/app-store/sticky-install-ask", () => ({
  StickyInstallAsk: ({ stickySignup }: { stickySignup?: { source: string } }) => (
    <div data-testid="sticky-install-ask" data-signup-source={stickySignup?.source ?? ""} />
  ),
}));
jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const mockResolve = jest.mocked(resolveHandoffBeach);

type ServerComponent = (props: unknown) => Promise<ReactElement> | ReactElement;

/**
 * The route returns `<SeoLocationPage page={…} />`, an async server component.
 * React DOM cannot render that on the client, so resolve it here the way the
 * server does before rendering its output (the hero, footer and their links).
 */
async function renderToday(slug: string): Promise<void> {
  const route = (await TodaySurfReportPage({ params: Promise.resolve({ slug }) })) as ReactElement;
  const serverComponent = route.type as ServerComponent;
  render(await serverComponent(route.props));
}

function heroAndFooterPrimaryLinks(): HTMLAnchorElement[] {
  const hero = document.querySelector("main header");
  if (!hero) throw new Error("hero missing");
  const footer = screen.getByRole("heading", { name: "Plan your session with Quiver" }).closest("section");
  if (!footer) throw new Error("footer CTA section missing");
  return [hero as HTMLElement, footer as HTMLElement].map(
    (region) => within(region).getAllByRole("link")[0] as HTMLAnchorElement,
  );
}

describe("/surf-report/[slug] beach handoff", () => {
  beforeEach(() => mockResolve.mockReset());

  it("uses the verified Scripps Pier photo in the route hero", async () => {
    mockResolve.mockResolvedValue({ slug: "scripps", name: "Scripps Pier" });
    await renderToday("scripps-pier-today");

    const hero = within(document.querySelector("main header")!);
    expect(hero.getByRole("img", { name: /Scripps Pier with La Jolla Cove/i })).toHaveAttribute(
      "src", "/images/editorial/scripps-pier.webp",
    );
    expect(hero.getByRole("link", { name: /Bruce D. Lightner/i })).toHaveAttribute(
      "href", expect.stringContaining("File:Scripps_Pier_La_Jolla_California.jpg"),
    );
    expect(document.querySelector('main [src*="diorama" i]')).toBeNull();
  });

  it.each([
    ["tourmaline-today", "tourmaline-surf-park", "Tourmaline Surf Park"],
    ["scripps-pier-today", "scripps", "Scripps Pier"],
    ["la-jolla-today", "la-jolla-shores", "La Jolla Shores"],
    ["malibu-today", "malibu-first-point-surfrider", "Malibu First Point"],
  ])("sends both %s CTAs to the %s landing", async (pageSlug, beachSlug, name) => {
    mockResolve.mockResolvedValue({ slug: beachSlug, name });
    await renderToday(pageSlug);

    expect(mockResolve).toHaveBeenCalledWith(beachSlug);
    const links = heroAndFooterPrimaryLinks();
    expect(links.map((link) => new URL(link.href).searchParams.get("placement"))).toEqual([
      "hero",
      "footer",
    ]);
    for (const link of links) {
      const url = new URL(link.href);
      expect(url.pathname).toBe(`/app/spot/${beachSlug}`);
      expect(url.searchParams.get("source")).toBe(`surf-report-${pageSlug}`);
      expect(link).toHaveTextContent(`Open ${name} in Quiver`);
    }
    expect(document.querySelector('a[href^="/auth/sign-up"]')).toBeNull();
    // The signup bar is an unrelated ask and stays.
    expect(screen.getByTestId("sticky-install-ask")).toHaveAttribute(
      "data-signup-source",
      `seo-funnel-surf-report-today-${pageSlug}`,
    );
  });

  it("keeps browsing on both placements when the beach does not resolve", async () => {
    mockResolve.mockResolvedValue(null);
    await renderToday("belmar-today");

    for (const link of heroAndFooterPrimaryLinks()) {
      expect(link).toHaveTextContent("Choose a beach on the map");
      expect(link.getAttribute("href")).toBe("/map?search=Belmar");
    }
    expect(document.querySelector('a[href*="/app/spot/"]')).toBeNull();
    expect(document.querySelector('a[href^="/auth/sign-up"]')).toBeNull();
  });
});
