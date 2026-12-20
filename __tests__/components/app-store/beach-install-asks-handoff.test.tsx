import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { BeachDetailInstallCta } from "@/components/app-store/beach-detail-install-cta";
import { CamInstallSheet } from "@/components/app-store/cam-install-sheet";
import { InstallAppCtaSection } from "@/components/app-store/install-app-cta-section";
import { InstallBar } from "@/components/app-store/install-bar";
import { IphoneAppBannerGate } from "@/components/app-store/iphone-app-banner-gate";
import { StickyInstallAsk } from "@/components/app-store/sticky-install-ask";
import { trackIosAppCtaClick } from "@/lib/analytics/ios-app-cta-tracking";
import { trackAppHandoffQrRendered } from "@/lib/analytics/app-handoff-tracking";

let pathname = "/ca/san-diego/tourmaline-surf-park";
jest.mock("next/navigation", () => ({ usePathname: () => pathname }));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: null, isLoading: false }),
  useOptionalAuth: () => ({ user: null, isLoading: false }),
}));
jest.mock("@/hooks/use-reduced-motion", () => ({ useReducedMotion: () => false }));
jest.mock("@/hooks/use-search-referrer", () => ({
  useSearchReferrer: () => ({ isSearchReferral: false }),
}));
jest.mock("@/lib/analytics", () => ({ track: jest.fn() }));
jest.mock("@/lib/analytics/ios-app-cta-tracking", () => ({
  trackIosAppCtaClick: jest.fn(),
  trackIosAppCtaView: jest.fn(),
}));
jest.mock("@/lib/analytics/app-handoff-tracking", () => ({
  trackAppHandoffQrRendered: jest.fn(),
  trackAppHandoffView: jest.fn(),
}));
jest.mock("@/components/ui/sticky-signup-bar", () => ({
  StickySignupBar: ({ source }: { source: string }) => (
    <div data-testid="sticky-signup-bar" data-source={source} />
  ),
}));
jest.mock("@/components/app-store/iphone-app-banner", () => ({
  IphoneAppBanner: () => <div data-testid="iphone-app-banner" />,
}));
jest.mock("@/components/app-store/send-to-phone-cta", () => ({
  SendToPhoneCta: () => <div data-testid="send-to-phone" />,
}));
jest.mock("@/components/pricing/android-waitlist-cta", () => ({
  AndroidWaitlistCta: ({ children }: { children: React.ReactNode }) => (
    <a href="/app?source=android" data-testid="android-cta">
      {children}
    </a>
  ),
}));
jest.mock("next/dynamic", () => ({
  __esModule: true,
  default: () => require("@/components/app-store/install-bar").InstallBar,
}));

const UAS = {
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  iphoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  desktop:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
};
const SHARED_SLUG_ID = "6f1f6a52-9f0b-4b46-9f6c-0d2f6f3c1a11";

const clickMock = trackIosAppCtaClick as jest.Mock;

function setUserAgent(userAgent: string): void {
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: userAgent });
}

function url(href: string | null): URL {
  return new URL(href ?? "", "https://www.quiversurf.app");
}

function tap(link: HTMLElement): void {
  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link);
}

function lastClick(): Record<string, unknown> {
  return clickMock.mock.calls.at(-1)?.[0];
}

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  pathname = "/ca/san-diego/tourmaline-surf-park";
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  Object.defineProperty(window, "scrollY", { value: 900, configurable: true, writable: true });
});

describe("iPhone install bar on a canonical beach page", () => {
  it.each([
    ["Tourmaline", "tourmaline-surf-park"],
    ["a fourth beach", "blackies"],
    ["a future beach", "swamis-reef-2031"],
    ["a beach whose slug is shared, by id", SHARED_SLUG_ID],
  ])("opens %s's own landing from the bar", (_name, ref) => {
    render(
      <InstallBar
        surface="beach_detail"
        placeName="Spot"
        source={`beach-detail-${ref}`}
        pathname={`/ca/x/${ref}`}
        onDismiss={jest.fn()}
        beachRef={ref}
      />,
    );

    const link = screen.getByRole("link", { name: /get free alerts/i });
    expect(url(link.getAttribute("href")).pathname).toBe(`/app/spot/${ref}`);

    tap(link);
    const tapped = url(link.getAttribute("href"));
    expect(tapped.pathname).toBe(`/app/spot/${ref}`);
    expect(tapped.searchParams.get("surface")).toBe("beach_detail");
    expect(tapped.searchParams.get("placement")).toBe("install_bar");
    expect(tapped.searchParams.get("source")).toBe(`beach-detail-${ref}`);
    // The existing tap row: same family, surface and placement, with the id the link carries.
    expect(lastClick()).toMatchObject({
      surface: "beach_detail",
      placement: "install_bar",
      handoff_id: tapped.searchParams.get("handoff_id"),
      destination_url: tapped.pathname + tapped.search,
    });
  });

  it("opens the tides page's beach under the beach_tides entry", () => {
    render(
      <InstallBar
        surface="beach_tides"
        placeName="Tourmaline Surf Park"
        source="beach-tides-tourmaline-surf-park"
        pathname="/ca/san-diego/tourmaline-surf-park/tides"
        onDismiss={jest.fn()}
        beachRef={SHARED_SLUG_ID}
      />,
    );
    const href = url(screen.getByRole("link", { name: /get free alerts/i }).getAttribute("href"));
    expect(href.pathname).toBe(`/app/spot/${SHARED_SLUG_ID}`);
    expect(href.searchParams.get("surface")).toBe("beach_tides");
  });

  it.each([
    ["no beach", "beach_detail", null],
    ["an invalid ref", "beach_detail", "Tourmaline Surf Park"],
    ["a place surface", "city_hub", "tourmaline-surf-park"],
  ] as const)("keeps the generic App Store handoff for %s", (_case, surface, beachRef) => {
    render(
      <InstallBar
        surface={surface}
        placeName="San Diego"
        source="city-hub-san-diego"
        pathname="/ca/san-diego"
        onDismiss={jest.fn()}
        beachRef={beachRef}
      />,
    );
    const link = screen.getByRole("link", { name: /get free alerts/i });
    expect(new URL(link.getAttribute("href")!).pathname).toBe("/app/handoff");
    tap(link);
    expect(new URL(link.getAttribute("href")!).pathname).toBe("/app/handoff");
  });
});

describe("the beach page's bottom slot, as an iPhone visitor gets it", () => {
  it.each([
    ["Safari", UAS.iphoneSafari],
    ["Chrome", UAS.iphoneChrome],
  ])("iPhone %s: the bar hands off to the beach and the iPhone banner stays off", async (_name, ua) => {
    setUserAgent(ua);
    render(
      <>
        <IphoneAppBannerGate />
        <StickyInstallAsk
          stickySignup={{ source: "beach-detail-tourmaline-surf-park", ctaText: "Save", supportingText: "x" }}
          bar={{
            placeName: "Tourmaline Surf Park",
            source: "beach-detail-tourmaline-surf-park",
            beachRef: "tourmaline-surf-park",
          }}
        />
      </>,
    );

    const bar = await screen.findByTestId("install-bar");
    const link = bar.querySelector("a")!;
    expect(url(link.getAttribute("href")).pathname).toBe("/app/spot/tourmaline-surf-park");
    expect(screen.queryByTestId("iphone-app-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sticky-signup-bar")).not.toBeInTheDocument();
  });

  it.each([
    ["Android", UAS.android],
    ["desktop", UAS.desktop],
  ])("%s keeps the signup bar and no install bar", async (_name, ua) => {
    setUserAgent(ua);
    render(
      <StickyInstallAsk
        stickySignup={{ source: "beach-detail-tourmaline-surf-park", ctaText: "Save", supportingText: "x" }}
        bar={{ placeName: "Tourmaline Surf Park", source: "beach-detail-tourmaline-surf-park", beachRef: "tourmaline-surf-park" }}
      />,
    );
    await act(async () => {});
    expect(screen.getByTestId("sticky-signup-bar")).toBeInTheDocument();
    expect(screen.queryByTestId("install-bar")).not.toBeInTheDocument();
  });
});

describe("same-beach install section", () => {
  const HANDOFF = { ref: "tourmaline-surf-park", entrySurface: "beach_detail" } as const;

  it("iOS: the button opens the beach landing and carries the tap's id", () => {
    render(
      <InstallAppCtaSection
        platform="ios"
        source="beach-detail-tourmaline-surf-park"
        surface="beach-detail"
        placement="after-tabs"
        beachName="Tourmaline Surf Park"
        beachHandoff={HANDOFF}
      />,
    );
    const link = screen.getByRole("link");
    expect(url(link.getAttribute("href")).pathname).toBe("/app/spot/tourmaline-surf-park");

    tap(link);
    const tapped = url(link.getAttribute("href"));
    expect(tapped.searchParams.get("placement")).toBe("after-tabs");
    expect(lastClick()).toMatchObject({
      source: "beach-detail-tourmaline-surf-park",
      surface: "beach-detail",
      placement: "after-tabs",
      handoff_id: tapped.searchParams.get("handoff_id"),
    });
  });

  it("iOS without a beach keeps the App Store handoff", () => {
    render(
      <InstallAppCtaSection platform="ios" source="learn-x" surface="learn" placement="mid" />,
    );
    expect(new URL(screen.getByRole("link").getAttribute("href")!).pathname).toBe("/app/handoff");
  });

  it("Android and desktop keep their own paths with a beach", () => {
    const { unmount } = render(
      <InstallAppCtaSection platform="android" source="s" surface="beach-detail" placement="after-tabs" beachHandoff={HANDOFF} />,
    );
    expect(screen.getByTestId("android-cta")).toHaveAttribute("href", "/app?source=android");
    unmount();
    render(
      <InstallAppCtaSection platform="desktop" source="s" surface="beach-detail" placement="after-tabs" beachHandoff={HANDOFF} />,
    );
    expect(screen.getByTestId("send-to-phone")).toBeInTheDocument();
    expect(document.querySelector('a[href*="/app/spot/"]')).toBeNull();
  });

  it("the beach detail wrapper passes its beach to the section", async () => {
    setUserAgent(UAS.android);
    render(
      <BeachDetailInstallCta
        pathname="/ca/san-diego/tourmaline-surf-park"
        source="beach-detail-tourmaline-surf-park"
        beachName="Tourmaline Surf Park"
        beachRef="tourmaline-surf-park"
      />,
    );
    // Android renders the section; its Android button is unchanged.
    await waitFor(() => expect(screen.getByTestId("android-cta")).toBeInTheDocument());
  });
});

describe("cam install sheet", () => {
  const COPY = { headline: "h", subline: "s", cta: "Get free alerts", variant: "a" } as never;

  it("iPhone: the sheet button opens the beach landing", () => {
    render(
      <CamInstallSheet
        platform="iphone"
        copy={COPY}
        source="beach-detail-tourmaline-surf-park"
        target="beach:tourmaline-surf-park"
        pathname="/ca/san-diego/tourmaline-surf-park"
        onClose={jest.fn()}
        beachRef="tourmaline-surf-park"
      />,
    );
    const link = screen.getByRole("link", { name: /get free alerts/i });
    tap(link);
    const tapped = url(link.getAttribute("href"));
    expect(tapped.pathname).toBe("/app/spot/tourmaline-surf-park");
    expect(lastClick()).toMatchObject({ handoff_id: tapped.searchParams.get("handoff_id") });
  });

  it("desktop: the QR keeps the generic handoff", () => {
    render(
      <CamInstallSheet
        platform="desktop"
        copy={COPY}
        source="beach-detail-tourmaline-surf-park"
        target="beach:tourmaline-surf-park"
        pathname="/ca/san-diego/tourmaline-surf-park"
        onClose={jest.fn()}
        beachRef="tourmaline-surf-park"
      />,
    );
    expect(trackAppHandoffQrRendered).toHaveBeenCalledWith(
      expect.objectContaining({ destination_type: "app_handoff" }),
    );
    expect(document.querySelector('a[href*="/app/spot/"]')).toBeNull();
  });
});
