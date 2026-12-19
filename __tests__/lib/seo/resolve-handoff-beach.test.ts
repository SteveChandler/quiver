import { resolveHandoffBeach } from "@/lib/seo/resolve-handoff-beach";
import { getBeachesBySlugFromDb } from "@/lib/services/beach-query-service";

jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachesBySlugFromDb: jest.fn(),
}));

const mockLookup = jest.mocked(getBeachesBySlugFromDb);

function rows(...beaches: Array<{ slug: string; name: string | null }>) {
  return { success: true, data: beaches } as unknown as Awaited<ReturnType<typeof getBeachesBySlugFromDb>>;
}

describe("resolveHandoffBeach", () => {
  beforeEach(() => mockLookup.mockReset());

  it("returns the one public beach with that slug", async () => {
    mockLookup.mockResolvedValue(rows({ slug: "tourmaline-surf-park", name: " Tourmaline Surf Park " }));

    await expect(resolveHandoffBeach("tourmaline-surf-park")).resolves.toEqual({
      slug: "tourmaline-surf-park",
      name: "Tourmaline Surf Park",
    });
  });

  it.each([
    ["no beach (missing, private or closed out of the public list)", rows()],
    ["a duplicate slug", rows({ slug: "scripps", name: "Scripps" }, { slug: "scripps", name: "Scripps Pier" })],
    ["a nameless row", rows({ slug: "scripps", name: null })],
    ["a failed lookup", { success: false, error: "timeout" } as never],
  ])("returns null for %s", async (_case, result) => {
    mockLookup.mockResolvedValue(result);
    await expect(resolveHandoffBeach("scripps")).resolves.toBeNull();
  });

  it("does not query for a non-canonical slug", async () => {
    await expect(resolveHandoffBeach("Scripps Pier")).resolves.toBeNull();
    await expect(resolveHandoffBeach(null)).resolves.toBeNull();
    expect(mockLookup).not.toHaveBeenCalled();
  });
});
