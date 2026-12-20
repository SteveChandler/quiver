import {
  beachAppReopenCopy,
  beachAppStoreCtaLabel,
  buildBeachAppLandingPath,
  createBeachAppLandingLink,
  getBeachHandoffRef,
  parseBeachAppEntry,
  parseHandoffId,
} from "@/lib/app-store/beach-app-handoff";

const ENTRY = {
  source: "surf-report-tourmaline-today",
  surface: "surf_report_today",
  placement: "hero",
} as const;

describe("beach app handoff", () => {
  it("builds the first-party beach landing with the page entry", () => {
    const path = buildBeachAppLandingPath("tourmaline-surf-park", ENTRY);
    const url = new URL(path!, "https://www.quiversurf.app");

    expect(url.pathname).toBe("/app/spot/tourmaline-surf-park");
    expect(Object.fromEntries(url.searchParams)).toEqual(ENTRY);
  });

  it.each(["", "Tourmaline", "../auth", "la jolla", "a/b"])(
    "refuses a non-canonical slug %p",
    (slug) => {
      expect(buildBeachAppLandingPath(slug, ENTRY)).toBeNull();
    },
  );

  it("hands off by the unique slug, by id when the slug is shared, else not at all", () => {
    const id = "6F1F6A52-9F0B-4B46-9F6C-0D2F6F3C1A11";
    expect(getBeachHandoffRef({ slug: "tourmaline-surf-park", id, slugIsUnique: true })).toBe(
      "tourmaline-surf-park",
    );
    expect(getBeachHandoffRef({ slug: "scripps", id, slugIsUnique: false })).toBe(id.toLowerCase());
    expect(getBeachHandoffRef({ slug: "Bad Slug", id, slugIsUnique: true })).toBe(id.toLowerCase());
    expect(getBeachHandoffRef({ slug: null, id: "beach-1", slugIsUnique: true })).toBeNull();
    expect(getBeachHandoffRef({ slug: "scripps", id: null, slugIsUnique: false })).toBeNull();
  });

  it("carries only a valid tap id and refuses off-contract entry tokens", () => {
    const id = "33333333-3333-4333-8333-333333333333";
    const withId = new URL(buildBeachAppLandingPath("scripps", ENTRY, id)!, "https://x.test");
    expect(withId.searchParams.get("handoff_id")).toBe(id);
    const badId = new URL(buildBeachAppLandingPath("scripps", ENTRY, "not-a-uuid")!, "https://x.test");
    expect(badId.searchParams.has("handoff_id")).toBe(false);
    expect(buildBeachAppLandingPath("scripps", { ...ENTRY, source: "Bad Source" })).toBeNull();
    expect(parseHandoffId(id.toUpperCase())).toBe(id);
    expect(parseHandoffId("shared-campaign")).toBeNull();
  });

  it("mints a fresh id per tap into the landing link", () => {
    const first = createBeachAppLandingLink(
      { ref: "blackies", entrySurface: "beach_detail" },
      { source: "beach-detail-blackies", placement: "install_bar" },
    );
    const second = createBeachAppLandingLink(
      { ref: "blackies", entrySurface: "beach_detail" },
      { source: "beach-detail-blackies", placement: "install_bar" },
    );
    expect(first?.handoffId).not.toBe(second?.handoffId);
    expect(new URL(first!.url, "https://x.test").searchParams.get("handoff_id")).toBe(first?.handoffId);
    expect(
      createBeachAppLandingLink(
        { ref: "../etc", entrySurface: "beach_detail" },
        { source: "s", placement: "p" },
      ),
    ).toBeNull();
  });

  it("round-trips an entry and drops anything off-contract", () => {
    expect(parseBeachAppEntry(ENTRY)).toEqual(ENTRY);
    expect(parseBeachAppEntry({ ...ENTRY, surface: "exact_call" })).toBeNull();
    expect(parseBeachAppEntry({ ...ENTRY, source: "<script>" })).toBeNull();
    expect(parseBeachAppEntry({ ...ENTRY, placement: undefined })).toBeNull();
    expect(parseBeachAppEntry({})).toBeNull();
  });

  it("names the store each platform really reaches", () => {
    expect(beachAppStoreCtaLabel("ios", true)).toBe("Get it on the App Store");
    expect(beachAppStoreCtaLabel("android", true)).toBe("Get it on Google Play");
    expect(beachAppStoreCtaLabel("android", false)).toBe("Get Quiver for Android");
    expect(beachAppStoreCtaLabel("desktop", true)).toBe("Send Quiver to your phone");
  });

  it("asks for a come-back tap after install, never a deferred open", () => {
    const ios = beachAppReopenCopy({ platform: "ios", beachName: "Tourmaline Surf Park", alreadyTriedApp: false });
    expect(ios).toBe(
      "Just installed Quiver? Come back to this page and tap Open in Quiver to land on Tourmaline Surf Park.",
    );
    expect(
      beachAppReopenCopy({ platform: "ios", beachName: "Scripps", alreadyTriedApp: true }),
    ).toContain("Go back one page and tap Open in Quiver again.");
    expect(
      beachAppReopenCopy({ platform: "android", beachName: "Scripps", alreadyTriedApp: false }),
    ).toBe("Already have Quiver? Open it and search for Scripps.");
    expect(
      beachAppReopenCopy({ platform: "desktop", beachName: "Scripps", alreadyTriedApp: false }),
    ).toBe("Quiver runs on iPhone and Android. On your phone, search for Scripps in the app.");

    for (const platform of ["ios", "android", "desktop"] as const) {
      for (const alreadyTriedApp of [true, false]) {
        expect(beachAppReopenCopy({ platform, beachName: "X", alreadyTriedApp })).not.toMatch(
          /will open|automatically|watch/i,
        );
      }
    }
  });
});
