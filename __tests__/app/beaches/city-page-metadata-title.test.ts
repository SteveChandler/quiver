/**
 * @jest-environment node
 */

import { generateMetadata } from "@/app/beaches/[country]/[state]/[city]/city-page-metadata";
import { getLocationPageData } from "@/actions/beach/beach-location-list-actions";

jest.mock("@/actions/beach/beach-location-list-actions", () => ({
  getLocationPageData: jest.fn(),
}));
jest.mock("@/actions/city/city-editorial-actions", () => ({
  getCityEditorialRead: jest.fn(async () => ({ editorial: null, readFailed: false })),
}));

function locationData(
  beaches: Array<{ name: string; break_type: string | null; skill_level: string | null }>,
  islandSlug?: string,
) {
  return {
    success: true,
    data: {
      location: { country: "USA", state: "HI", city: "Waimea" },
      stats: { totalBeaches: beaches.length, averageRating: 0, totalReviews: 0, topBeaches: 0 },
      beaches,
      islandSlug,
    },
  };
}

async function titleFor(
  beaches: Array<{ name: string; break_type: string | null; skill_level: string | null }>,
): Promise<unknown> {
  (getLocationPageData as jest.Mock).mockResolvedValue(locationData(beaches, "kauai"));
  const metadata = await generateMetadata({
    params: Promise.resolve({ country: "usa", state: "hi", city: "waimea-kauai" }),
  } as never);
  return metadata.title;
}

describe("city hub title break count", () => {
  it("says one Surf Break, not Breaks, for a one-break city", async () => {
    expect(await titleFor([{ name: "Pakala", break_type: "reef", skill_level: "advanced" }]))
      .toBe("Waimea (Kauai), Hawaii: 1 Surf Break | Reef");
  });

  it("says one Break in the skill-range title", async () => {
    expect(await titleFor([{ name: "Pakala", break_type: null, skill_level: "advanced" }]))
      .toBe("Waimea (Kauai), Hawaii: 1 Break, Advanced");
  });

  it("keeps the plural for two breaks", async () => {
    expect(await titleFor([
      { name: "Pakala", break_type: "reef", skill_level: "advanced" },
      { name: "Kekaha", break_type: "reef", skill_level: "intermediate" },
    ])).toBe("Waimea (Kauai), Hawaii: 2 Surf Breaks | Reef");
  });

  it("says one Break in the skill-range title when the break-type title is too long", async () => {
    (getLocationPageData as jest.Mock).mockResolvedValue({
      success: true,
      data: {
        location: { country: "Mexico", state: "Baja California Sur", city: "Estero de la Bocana" },
        stats: { totalBeaches: 1, averageRating: 0, totalReviews: 0, topBeaches: 0 },
        beaches: [
          { name: "La Bocana (Abreojos / Mulegé Municipality)", break_type: "point", skill_level: "intermediate" },
        ],
      },
    });
    const metadata = await generateMetadata({
      params: Promise.resolve({ country: "mexico", state: "baja-california-sur", city: "estero-de-la-bocana" }),
    } as never);

    // "…: 1 Surf Break | Point" is 62 characters, so the title falls to the skill range and is cut at 60.
    expect(metadata.title).toBe("Estero de la Bocana, Baja California Sur: 1 Break,…");
  });
});
