import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import manifest from "@/lib/data/session-share-photos.json";
import { checkedSharePhoto, sharePhotoCredit } from "@/lib/share/session-share-photos";

const OCEAN_BEACH_PIER_ID = "65d177de-e75a-4ad8-aa0d-48a67c0851b0";

describe("checked share photos", () => {
  it("gives the checked photo and its credit for a beach in the ledger", () => {
    const photo = checkedSharePhoto(OCEAN_BEACH_PIER_ID);
    expect(photo).toEqual(
      expect.objectContaining({ src: "/images/share-cards/ocean-beach-pier.jpg", creator: "Bengt Nyman" }),
    );
    expect(sharePhotoCredit(photo!)).toBe("Photo: Bengt Nyman · CC BY 3.0");
  });

  it("gives no photo for a beach that is not in the ledger", () => {
    expect(checkedSharePhoto("00000000-0000-0000-0000-000000000000")).toBeNull();
    expect(checkedSharePhoto(null)).toBeNull();
  });

  it("keeps every manifest entry backed by a file, a reuse licence and a ledger row", () => {
    const readme = readFileSync(join(process.cwd(), "public/images/share-cards/README.md"), "utf8");
    const ids = new Set<string>();
    for (const entry of manifest) {
      expect(ids.has(entry.beachId)).toBe(false);
      ids.add(entry.beachId);
      expect(existsSync(join(process.cwd(), entry.runtimeAssetPath))).toBe(true);
      expect(entry.licenseCode).toMatch(/^(CC0|Public domain|CC BY(-SA)? \d\.\d)$/);
      expect(entry.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(entry.creator.trim()).not.toBe("");
      expect(entry.alt.trim()).not.toBe("");
      expect(readme).toContain(entry.sourceUrl);
    }
  });
});
