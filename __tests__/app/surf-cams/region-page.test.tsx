import { render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";

jest.mock("@/actions/beach/cam-actions", () => ({ getBeachesWithCameras: jest.fn() }));
jest.mock("@/lib/services/beach-page-headline-service", () => ({ readBeachPageHeadline: jest.fn() }));
jest.mock("next/image", () => ({
  __esModule: true,
  // eslint-disable-next-line jsx-a11y/alt-text
  default: ({ fill: _fill, ...props }: Record<string, unknown>) => <img {...(props as object)} />,
}));
jest.mock("@/components/app-store/sticky-install-ask", () => ({ StickyInstallAsk: () => null }));
jest.mock("@/components/app-store/install-bar-owned-slot", () => ({
  HideWhenInstallBarOwns: ({ children }: { children: ReactElement }) => children,
}));
jest.mock("@/components/app-store/content-page-app-handoff-cta", () => ({
  ContentPageAppHandoffCta: ({ placement }: { placement: string }) => (
    <div data-testid="handoff" data-placement={placement} />
  ),
}));

import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import { getBeachesWithCameras } from "@/actions/beach/cam-actions";
import SeoSurfCamsPage, { generateMetadata, generateStaticParams } from "@/app/surf-cams/[region]/page";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { readBeachPageHeadline } from "@/lib/services/beach-page-headline-service";
import { CAM_REGIONS } from "@/lib/data/cam-regions";
import { getIndexableSurfCamPages } from "@/lib/seo/funnel-pages";
import type { BeachPageHeadline } from "@/lib/utils/beach-page-headline";

function cam(id: string, name: string, city: string, regionSlug: string, state = "CA"): CamBeachWithRegion {
  return {
    id,
    name,
    slug: id,
    city,
    state,
    camera_url: "https://example.com/cam.m3u8",
    thumbnail_url: null,
    photo_url: null,
    regionSlug,
    playback: { kind: "inline" },
  };
}

function headline(
  callLabel: BeachPageHeadline["callLabel"],
  waveHeight: string,
  bestWindowLabel: string | null,
): BeachPageHeadline {
  return {
    waveHeight,
    timeLabel: bestWindowLabel,
    bestWindowLabel,
    callLabel,
    pageScore: 60,
    isTomorrow: false,
    selectedRowTime: null,
    isCurrentConditionsRow: false,
  };
}

const OC_CAMS = [
  cam("hb", "Huntington Beach Pier", "Huntington Beach", "southern-california"),
  cam("sc", "San Clemente State Beach", "San Clemente", "southern-california"),
  cam("blackies", "Blackies", "Newport Beach", "southern-california"),
  cam("seal", "Seal Beach Pier", "Seal Beach", "southern-california"),
];

const HEADLINES: Record<string, BeachPageHeadline | null> = {
  hb: headline("MEH", "5-6 ft", null),
  sc: headline("FAIR", "2-3 ft", "7:30–10:00 AM"),
  blackies: headline("GOOD", "3-4 ft", "8:00–10:30 AM"),
  seal: null,
};

async function renderRegion(region: string): Promise<ReturnType<typeof render>> {
  const ui = (await SeoSurfCamsPage({ params: Promise.resolve({ region }) })) as ReactElement;
  return render(ui);
}

function cardNames(): string[] {
  return screen.getAllByTestId("cam-region-card").map((card) => within(card).getByRole("heading", { level: 3 }).textContent ?? "");
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(readBeachPageHeadline).mockImplementation(async (id: string) => HEADLINES[id] ?? null);
});

describe("/surf-cams/[region] paper page", () => {
  it.each([
    ["hawaii", cam("pipe", "Pipeline", "Haleiwa", "hawaii", "HI")],
    ["orange-county", OC_CAMS[0]],
  ] as const)("blocks incomplete static output for %s and renders on recovery", async (region, beach) => {
    const props = { params: Promise.resolve({ region }) };
    const read = jest.mocked(getBeachesWithCameras);
    read.mockResolvedValue([{ ...beach, playback: { kind: "none", temporary: true } }]);

    await expect(generateMetadata(props)).rejects.toThrow("Camera directory temporarily unavailable");
    await expect(SeoSurfCamsPage(props)).rejects.toThrow("Camera directory temporarily unavailable");
    expect(readBeachPageHeadline).not.toHaveBeenCalled();

    read.mockResolvedValue([beach]);
    expect((await generateMetadata(props)).robots).toMatchObject({ index: true });
    await renderRegion(region);
    expect(cardNames()).toEqual([beach.name]);
  });

  it("blocks a reduced camera list only in the affected region", async () => {
    const pipe = cam("pipe", "Pipeline", "Haleiwa", "hawaii", "HI");
    jest.mocked(getBeachesWithCameras).mockResolvedValue([
      pipe,
      { ...cam("sunset", "Sunset", "Haleiwa", "hawaii", "HI"), playback: { kind: "none", temporary: true } },
      OC_CAMS[0],
    ]);
    await expect(SeoSurfCamsPage({ params: Promise.resolve({ region: "hawaii" }) }))
      .rejects.toThrow("Camera directory temporarily unavailable");
    await renderRegion("orange-county");
    expect(cardNames()).toEqual([OC_CAMS[0].name]);
  });

  it("leads with the heading, eyebrow and the real cam count", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue(OC_CAMS);
    await renderRegion("orange-county");

    expect(screen.getByRole("heading", { level: 1, name: "Orange County Surf Cams" })).toBeInTheDocument();
    expect(screen.getByText("Surf cams · Orange County, CA")).toBeInTheDocument();
    expect(screen.getByText("4 surf cams. Each one shows the surf and the best window beside it.")).toBeInTheDocument();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Surf cams" })).toHaveAttribute("href", "/cams");
  });

  it("orders cams by the beach page call, best first and featured", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue(OC_CAMS);
    await renderRegion("orange-county");

    expect(cardNames()).toEqual(["Blackies", "San Clemente State Beach", "Huntington Beach Pier", "Seal Beach Pier"]);
    const [featured, second] = screen.getAllByTestId("cam-region-card");
    expect(featured.className).toContain("lg:row-span-2");
    expect(second.className).not.toContain("lg:row-span-2");
    expect(screen.getByTestId("cam-region-grid").className).toContain("lg:grid-cols-3");
  });

  it("shows each card's height, call word alone and best window from the beach page headline", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue(OC_CAMS);
    await renderRegion("orange-county");

    const blackies = screen.getAllByTestId("cam-region-card")[0];
    expect(within(blackies).getByText("3-4 ft")).toBeInTheDocument();
    expect(within(blackies).getByTestId("cam-region-card-call")).toHaveTextContent(/^GOOD$/);
    expect(within(blackies).getByTestId("cam-region-card-call")).toHaveStyle({ color: "#06765F" });
    expect(within(blackies).getByText("8:00–10:30 AM")).toBeInTheDocument();
    expect(blackies).toHaveAttribute("href", "/ca/newport-beach/blackies");

    const fair = screen.getAllByTestId("cam-region-card")[1];
    expect(within(fair).getByTestId("cam-region-card-call")).toHaveStyle({ color: "#8A5E00" });

    const meh = screen.getAllByTestId("cam-region-card")[2];
    expect(within(meh).getByTestId("cam-region-card-call")).toHaveTextContent(/^MEH$/);
    expect(within(meh).queryByText("Best window")).not.toBeInTheDocument();
  });

  it("shows no data, no call and no window for a cam whose beach has no reading", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue(OC_CAMS);
    await renderRegion("orange-county");

    const noReading = screen.getAllByTestId("cam-region-card")[3];
    expect(within(noReading).getByText("no data")).toBeInTheDocument();
    expect(within(noReading).queryByTestId("cam-region-card-call")).not.toBeInTheDocument();
    expect(within(noReading).queryByText("Best window")).not.toBeInTheDocument();
  });

  it("drops the hero, the generic sections and the top buttons", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue(OC_CAMS);
    const { container } = await renderRegion("orange-county");

    for (const gone of [
      "Surf cams plus forecast",
      "What to watch on Orange County cams",
      "Cam plus forecast",
      "Nearby planning links",
      "Check again before you drive",
      "Open Quiver",
      "Explore nearby spots",
      "Plan your session with Quiver",
    ]) {
      expect(container).not.toHaveTextContent(gone);
    }
    expect(screen.getByRole("heading", { level: 2, name: "Nearby, no cam" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Cam questions" })).toBeInTheDocument();
    expect(screen.getByTestId("handoff")).toHaveAttribute("data-placement", "after_cam_grid");
  });

  it.each([
    ...getIndexableSurfCamPages().map((page) => page.slug),
    ...CAM_REGIONS.map((region) => region.slug),
  ])("never renders internal or placeholder text on /surf-cams/%s", async (slug) => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue(OC_CAMS);
    const { container } = await renderRegion(slug);

    expect(container).not.toHaveTextContent(/Santa Cruz surf cam page|SEO cam system|sitemap|camera rows|\[UPDATE/i);
  });

  it("gives one live cam a single full-width card and a singular count", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue([cam("pipe", "Pipeline", "Haleiwa", "hawaii", "HI")]);
    await renderRegion("hawaii");

    expect(screen.getByText("Surf cams · Hawaii")).toBeInTheDocument();
    expect(screen.getByText("1 surf cam. It shows the surf and the best window beside it.")).toBeInTheDocument();
    expect(screen.getByTestId("cam-region-grid").className).toContain("grid-cols-1");
    expect(screen.getByTestId("cam-region-grid").className).not.toContain("md:grid-cols-2");
  });

  it("gives two live cams two equal columns with no featured card", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue([
      cam("a", "Agate Beach", "Newport", "pacific-northwest", "OR"),
      cam("w", "Westport Jetty", "Westport", "pacific-northwest", "WA"),
    ]);
    await renderRegion("pacific-northwest");

    expect(screen.getByText("Surf cams · Pacific Northwest")).toBeInTheDocument();
    const grid = screen.getByTestId("cam-region-grid");
    expect(grid.className).toContain("md:grid-cols-2");
    expect(grid.className).not.toContain("lg:grid-cols-3");
    for (const card of screen.getAllByTestId("cam-region-card")) {
      expect(card.className).not.toContain("row-span-2");
    }
  });

  it("shows the empty state with the region's forecasts for a region with no live cam", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue([cam("x", "Elsewhere", "Haleiwa", "hawaii", "HI")]);
    await renderRegion("texas");

    expect(screen.queryByTestId("cam-region-card")).not.toBeInTheDocument();
    expect(screen.getByText("No live cams here yet.")).toBeInTheDocument();
    expect(screen.getByText("The forecast for each break is still on its beach page.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Texas forecasts" })).toHaveAttribute("href", "/map?search=Texas");
    expect(screen.queryByTestId("handoff")).not.toBeInTheDocument();
  });

  it("links other live cam regions from a directory region", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue([
      cam("pipe", "Pipeline", "Haleiwa", "hawaii", "HI"),
      cam("ob", "Ocean Beach", "San Diego", "southern-california"),
    ]);
    await renderRegion("hawaii");

    expect(screen.getByRole("heading", { level: 2, name: "More cam regions" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Southern California surf cams/ })).toHaveAttribute(
      "href",
      "/surf-cams/southern-california",
    );
  });

  it("retains a link to another region with temporarily unavailable cameras", async () => {
    jest.mocked(getBeachesWithCameras).mockResolvedValue([
      cam("pipe", "Pipeline", "Haleiwa", "hawaii", "HI"),
      { ...OC_CAMS[0], playback: { kind: "none", temporary: true } },
    ]);
    await renderRegion("hawaii");
    expect(screen.getByRole("link", { name: /Southern California surf cams/ })).toHaveAttribute(
      "href", "/surf-cams/southern-california",
    );
  });

  it("links every other live cam region from a directory region, with no limit of six", async () => {
    const others = CAM_REGIONS.filter((r) => r.slug !== "hawaii");
    jest.mocked(getBeachesWithCameras).mockResolvedValue([
      cam("pipe", "Pipeline", "Haleiwa", "hawaii", "HI"),
      ...others.map((r) => cam(r.slug, `Spot ${r.slug}`, "City", r.slug)),
    ]);
    await renderRegion("hawaii");

    expect(others.length).toBeGreaterThan(6);
    expect(screen.getAllByRole("link", { name: /surf cams →$/ })).toHaveLength(others.length);
  });

  it("renders every cam region page at build time", () => {
    const params = generateStaticParams().map(({ region }) => region);
    const expected = new Set([
      ...CAM_REGIONS.map((region) => region.slug),
      ...getIndexableSurfCamPages().map((page) => page.slug),
    ]);
    expect(params).toHaveLength(10);
    expect(new Set(params)).toEqual(expected);
    expect(new Set(params).size).toBe(params.length);
  });

  describe("a failed or partial camera read", () => {
    const phase = process.env.NEXT_PHASE;
    afterEach(() => {
      if (phase === undefined) delete process.env.NEXT_PHASE;
      else process.env.NEXT_PHASE = phase;
    });

    const pipe = cam("pipe", "Pipeline", "Haleiwa", "hawaii", "HI");
    const pending: CamBeachWithRegion = {
      ...cam("sunset", "Sunset", "Haleiwa", "hawaii", "HI"), playback: { kind: "none", temporary: true },
    };

    it.each([
      ["a failed source read", () => jest.mocked(getBeachesWithCameras).mockRejectedValue(new Error("Camera directory temporarily unavailable")), []],
      ["a partial directory", () => jest.mocked(getBeachesWithCameras).mockResolvedValue([pipe, pending]), ["Pipeline"]],
    ] as const)("renders what it has for %s during a build", async (_label, arrange, names) => {
      process.env.NEXT_PHASE = PHASE_PRODUCTION_BUILD;
      arrange();
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      const props = { params: Promise.resolve({ region: "hawaii" }) };
      await expect(generateMetadata(props)).resolves.toBeTruthy();
      await renderRegion("hawaii");
      expect(screen.queryAllByTestId("cam-region-card").map((card) =>
        within(card).getByRole("heading", { level: 3 }).textContent)).toEqual(names);
      expect(warn).toHaveBeenCalledWith("[surf-cams] camera directory incomplete during build", { region: "hawaii" });
      warn.mockRestore();
    });

    it.each([
      ["a failed source read", () => jest.mocked(getBeachesWithCameras).mockRejectedValue(new Error("Camera directory temporarily unavailable"))],
      ["a partial directory", () => jest.mocked(getBeachesWithCameras).mockResolvedValue([pipe, pending])],
    ] as const)("fails regeneration at runtime for %s to keep the last complete page", async (_label, arrange) => {
      delete process.env.NEXT_PHASE;
      arrange();
      const props = { params: Promise.resolve({ region: "hawaii" }) };
      await expect(generateMetadata(props)).rejects.toThrow("Camera directory temporarily unavailable");
      await expect(SeoSurfCamsPage(props)).rejects.toThrow("Camera directory temporarily unavailable");
    });
  });
});
