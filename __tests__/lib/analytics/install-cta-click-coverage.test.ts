import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { COMPARISON_SOURCE_LINKS } from "@/app/best-surf-forecast-app/comparison-sources";
import { IOS_APP_STORE_URL } from "@/lib/constants/app-store";

/**
 * Static, deliberately coarse guard: every file that builds an install
 * handoff link must also write a click event or sit on the exemption list.
 * Route hits are not taps (components/app-store/ARCHITECTURE.md), so a new
 * install anchor with no click event would silently break the weekly funnel.
 */

const ROOT = join(__dirname, "..", "..", "..");
const SCAN_DIRS = ["app", "components"] as const;

const HANDOFF_BUILDERS =
  /\b(buildAppHandoffUrl|buildAppHandoffPath|createClientAppHandoffLink)\(/;

// Canonical tap = user_events cta_click (trackIosAppCtaClick or a direct
// cta_click track) or the invite/partner click event.
// trackAndroidWaitlistCtaClick writes cta_click to user_events
// (lib/analytics/android-waitlist-tracking.ts).
const CLICK_SIGNALS =
  /trackIosAppCtaClick|trackAndroidWaitlistCtaClick|trackInstallBarClick|trackSwellShareCtaClick|trackPartnerEvent|trackInviteEvent|trackExactCallHandoffLinkOpened|["']cta_click["']|["']invite_app_store_clicked["']/;

const EXEMPT: Readonly<Record<string, string>> = {
  "app/api/app-link-email/route.ts": "email link, not an anchor click",
  "app/app-store/route.ts": "307 alias route; mints an id and redirects",
  "app/page.tsx": "al:ios:url and al:android:url metadata for link-preview fetchers, never a tap",
};

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function builderFiles(): string[] {
  return SCAN_DIRS.flatMap((dir) => listSourceFiles(join(ROOT, dir)))
    .filter((file) => HANDOFF_BUILDERS.test(readFileSync(file, "utf8")))
    .map((file) => relative(ROOT, file));
}

describe("install CTA click coverage", () => {
  const files = builderFiles();

  it("finds the known install CTA surfaces", () => {
    expect(files).toEqual(
      expect.arrayContaining([
        "components/app-store/ios-app-store-cta.tsx",
        "components/app-store/iphone-app-banner.tsx",
        "app/pbsc/pbsc-welcome-client.tsx",
      ]),
    );
  });

  it("writes a click event wherever an install handoff link is built", () => {
    const missing = files.filter(
      (file) =>
        !(file in EXEMPT) &&
        !CLICK_SIGNALS.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(missing).toEqual([]);
  });

  it.each(Object.keys(EXEMPT))(
    "keeps the exemption for %s honest",
    (file) => {
      expect(existsSync(join(ROOT, file))).toBe(true);
      expect(files).toContain(file);
    },
  );
});

// These pages linked to /app and /app-store with plain server-rendered anchors,
// which the builder scan above cannot see and which wrote no click row.
describe("comparison page install links", () => {
  it("routes the /vs/surfline/free app link through the tracked CTA", () => {
    const source = readFileSync(join(ROOT, "app/vs/surfline/free/page-content.tsx"), "utf8");

    expect(source).toContain("<IosAppStoreCta");
    expect(source).not.toMatch(/href=["']\/app(-store)?["'?]/);
  });

  it("gives every /best-surf-forecast-app install source link a tracked CTA", () => {
    const installLinks = COMPARISON_SOURCE_LINKS.filter((link) =>
      link.href.startsWith("/app"),
    );

    for (const link of installLinks) {
      expect(link.installCta).toEqual({
        source: "best_surf_forecast_app",
        surface: "comparison",
        placement: "source_link",
      });
    }
    expect(
      readFileSync(join(ROOT, "app/best-surf-forecast-app/page.tsx"), "utf8"),
    ).toContain("<IosAppStoreCta");
  });

  // The source is cited as the Apple listing, so it must open that listing,
  // not the device-aware install handoff.
  it("links the App Store listing source straight to Apple", () => {
    const listing = COMPARISON_SOURCE_LINKS.find(
      (link) => link.label === "Quiver App Store listing",
    );

    expect(listing?.href).toBe(IOS_APP_STORE_URL);
    expect(listing?.installCta).toBeUndefined();
  });
});
