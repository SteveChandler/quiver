import { render } from "@testing-library/react";
import { LandingPageSSRSection } from "@/components/landing-page/landing-page-ssr-section";
import { getFeaturedBeaches } from "@/lib/data/server/featured-beaches";

jest.mock("@/lib/data/server/featured-beaches", () => ({
  getFeaturedBeaches: jest.fn(),
}));
jest.mock("@/components/landing-page/popular-beaches-section", () => ({
  PopularBeachesSection: () => null,
}));
jest.mock("@/components/seo/faq-schema", () => ({ QuiverFAQSchema: () => null }));

const beach = (overrides: Record<string, string | null>) => ({
  id: "beach-id",
  name: "Test Beach",
  slug: "test-beach",
  city: "San Diego",
  state: "CA",
  country: "USA",
  ...overrides,
});

async function renderHref(overrides: Record<string, string | null>): Promise<string | null> {
  (getFeaturedBeaches as jest.Mock).mockResolvedValue({ beaches: [beach(overrides)] });
  const { container } = render(await LandingPageSSRSection());
  return container.querySelector("#ssr-beach-links a")?.getAttribute("href") ?? null;
}

describe("LandingPageSSRSection crawlable links", () => {
  it("puts the country in the URL of a beach in Mexico", async () => {
    await expect(
      renderHref({
        slug: "barra-de-navidad",
        city: "Barra de Navidad",
        state: "Jalisco",
        country: "Mexico",
      }),
    ).resolves.toBe("/mexico/jalisco/barra-de-navidad/barra-de-navidad");
  });

  it("keeps the state URL of a US beach", async () => {
    await expect(renderHref({})).resolves.toBe("/ca/san-diego/test-beach");
  });

  it("uses the slug route when the country is unknown", async () => {
    await expect(renderHref({ country: null })).resolves.toBe("/beach/test-beach");
  });
});
