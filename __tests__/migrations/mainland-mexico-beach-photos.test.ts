import { readFileSync } from "node:fs";

import { toWikimediaThumbUrl } from "@/lib/utils/image-utils";

const IMPORT_DIR = "docs/imports/mainland-mexico/2026-12-22";
const sql = readFileSync("supabase/migrations/20261223160000_add_mainland_mexico_beach_photos.sql", "utf8");
const { beaches } = JSON.parse(readFileSync(`${IMPORT_DIR}/mainland-mexico-beaches.json`, "utf8")) as {
  beaches: Array<{ id: string; slug: string }>;
};
const { photos } = JSON.parse(readFileSync(`${IMPORT_DIR}/beach-photos.json`, "utf8")) as {
  photos: Array<{
    beach_id: string; slug: string; match: "same_beach" | "nearby"; source_id: string;
    image_url: string; thumb_url: string; creator_name: string; license_code: string;
    license_url: string | null; attribution: string;
  }>;
};

const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

describe("mainland Mexico beach photos", () => {
  it("covers every imported beach once", () => {
    expect(photos.map(({ beach_id, slug }) => `${beach_id} ${slug}`).sort()).toEqual(
      beaches.map(({ id, slug }) => `${id} ${slug}`).sort(),
    );
  });

  it.each(photos.map((photo) => [photo.slug, photo] as const))("credits the photo for %s", (_slug, photo) => {
    expect(sql).toContain(`(${[photo.beach_id, photo.slug, photo.source_id, photo.image_url, photo.thumb_url].map(quote).join(", ")},`);
    expect(sql).toContain(quote(photo.attribution));

    // The page builds its own thumbnail from the original, so the two must agree.
    expect(toWikimediaThumbUrl(photo.image_url)).toBe(photo.thumb_url);

    expect(photo.attribution).toContain(`Photo by ${photo.creator_name}, `);
    expect(photo.attribution).toContain("Source: Wikimedia Commons.");
    expect(photo.license_code).toMatch(/^(CC BY(-SA)? [234]\.0|CC0|Public domain)$/);
  });

  it("names and links the licence for every CC BY photo", () => {
    const licensed = photos.filter((photo) => photo.license_code.startsWith("CC BY"));
    expect(licensed.length).toBeGreaterThan(0);
    for (const photo of licensed) {
      expect(photo.attribution).toContain(`licensed ${photo.license_code}.`);
      expect(photo.license_url).toMatch(/^https:\/\/creativecommons\.org\/licenses\//);
    }
  });

  it("says so whenever a photo does not show the beach itself", () => {
    for (const photo of photos) {
      expect(photo.attribution.includes("not this exact break")).toBe(photo.match === "nearby");
    }
  });
});
