import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { LandingV2 } from "@/components/landing-page/v2/landing-v2";
import { LandingFilmBand } from "@/components/landing-page/v2/landing-film-band";
import { LANDING_FILM } from "@/components/landing-page/v2/landing-film";
import { LandingQuotesCarousel } from "@/components/landing-page/v2/landing-quotes-carousel";
import { LANDING_CAROUSEL_QUOTES, LANDING_FILM_QUOTE, LANDING_QUOTES } from "@/components/landing-page/v2/landing-quotes";
import { LandingTomorrowCards } from "@/components/landing-page/v2/landing-tomorrow-cards";
import { LandingTour } from "@/components/landing-page/v2/landing-tour";
import { LandingNav } from "@/components/landing-page/v2/landing-nav";
import { PUBLIC_BREAK_COUNT_LABEL } from "@/lib/constants/coverage-areas";
import { track } from "@/lib/analytics";
import { trackSigninCtaClick } from "@/lib/analytics/signup-conversion-tracking";
import type { LandingTomorrowPayload } from "@/lib/landing/tomorrow-cards-contract";

jest.mock("@/components/app-store/ios-app-store-cta", () => ({
  IosAppStoreCta: ({ children, source, placement }: { children: ReactNode; source: string; placement: string }) => (
    <a data-testid="ios-cta" data-source={source} data-placement={placement}>
      {children}
    </a>
  ),
}));
jest.mock("@/components/pricing/android-waitlist-cta", () => ({
  AndroidWaitlistCta: ({ children, source, placement }: { children: ReactNode; source: string; placement: string }) => (
    <a data-testid="android-cta" data-source={source} data-placement={placement}>
      {children}
    </a>
  ),
}));
jest.mock("@/components/app-store/send-to-phone-cta", () => ({
  SendToPhoneCta: ({ source, surface, placement, variant, showEmailForm, className }: { source: string; surface: string; placement: string; variant?: string; showEmailForm?: boolean; className?: string }) => (
    <div
      data-testid="send-to-phone"
      className={className}
      data-source={source}
      data-surface={surface}
      data-placement={placement}
      data-variant={variant}
      data-email={String(showEmailForm)}
    />
  ),
}));
jest.mock("@/components/beach/beach-search-autocomplete", () => ({
  BeachSearchAutocomplete: ({ placeholder, emptyMessage, source }: { placeholder: string; emptyMessage: string; source: string }) => (
    <input aria-label="search" placeholder={placeholder} data-empty={emptyMessage} data-source={source} />
  ),
}));
jest.mock("@/components/auth/unified-auth-modal", () => ({
  UnifiedAuthModal: ({ isOpen, source }: { isOpen: boolean; source: string }) =>
    isOpen ? <div role="dialog" data-source={source}>login</div> : null,
}));
jest.mock("@/lib/analytics", () => ({ track: jest.fn() }));
jest.mock("@/lib/analytics/signup-conversion-tracking", () => ({ trackSigninCtaClick: jest.fn() }));
jest.mock("@/lib/analytics/auth-events", () => ({ trackAuthModalOpened: jest.fn() }));

// Forecast values on purpose: the cards must ignore them.
const CARDS_PAYLOAD: LandingTomorrowPayload = {
  region: { slug: "san-diego", name: "San Diego" },
  cards: [
    { beachId: "b1", name: "La Jolla Shores", city: "La Jolla", href: "/ca/la-jolla/la-jolla-shores", photoUrl: null, waveHeightLabel: "4-5 ft", tier: "fair", tierLabel: "Fair", bestWindowLabel: "Dawn Patrol" },
    { beachId: "b2", name: "Blacks Beach", city: "San Diego", href: "/ca/san-diego/blacks-beach", photoUrl: null, waveHeightLabel: "6-7 ft", tier: "rideable", tierLabel: "Rideable", bestWindowLabel: null },
  ],
};

function mockFetchOk(payload = CARDS_PAYLOAD): jest.Mock {
  const fetchMock = jest.fn(async () => ({ ok: true, json: async () => payload }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function setCookie(value: string): void {
  Object.defineProperty(document, "cookie", { configurable: true, get: () => value });
}

function mockMatchMedia(reduce: boolean): void {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: reduce && query.includes("reduce"),
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }));
}

// jsdom does not lay out or scroll: make scrollTo move scrollLeft and fire scroll.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 300 });
  Element.prototype.scrollTo = function scrollTo(this: Element, options?: ScrollToOptions | number) {
    const left = typeof options === "object" ? options.left ?? 0 : 0;
    (this as HTMLElement).scrollLeft = left;
    this.dispatchEvent(new Event("scroll"));
  } as Element["scrollTo"];
});

beforeEach(() => {
  jest.clearAllMocks();
  setCookie("");
  mockMatchMedia(false);
  mockFetchOk();
});

describe("LandingV2 sections", () => {
  it("renders each section's copy and no 13-day claim", async () => {
    render(<LandingV2 platform="desktop" />);

    expect(screen.getByRole("heading", { level: 1, name: "Know where to paddle out." })).toBeInTheDocument();
    expect(screen.getByLabelText("search")).toHaveAttribute("placeholder", "Search a beach or city");
    // #889: the hero uses the shared no-match words, not its own.
    expect(screen.getByLabelText("search")).not.toHaveAttribute("data-empty");
    for (const chip of ["Surf near me", "Swell map", "Tides"]) {
      expect(screen.getByRole("link", { name: chip })).toBeInTheDocument();
    }
    expect(screen.getByText("Know when to go.")).toBeInTheDocument();
    expect(screen.getByText("Your week, scouted.")).toBeInTheDocument();
    expect(screen.getByText("Your forecast, not everyone's.")).toBeInTheDocument();
    expect(screen.getByText("Get Quiver on your phone.")).toBeInTheDocument();

    const proof = screen.getByTestId("landing-v2-proof");
    expect(proof).toHaveTextContent(
      `${PUBLIC_BREAK_COUNT_LABEL} breaks. 14-day forecast. Updated every 3 hours.`,
    );
    expect(proof).toHaveTextContent("From NOAA buoys, tide stations and wave models. Free to start.");
    expect(document.body.textContent).not.toMatch(/13-day/);
    expect(document.querySelector("main")).toBeNull();

    await screen.findByText("La Jolla Shores");
  });

  it("puts the film directly under the hero and before the break cards", async () => {
    render(<LandingV2 platform="desktop" />);
    await screen.findByText("La Jolla Shores");

    const film = screen.getByTestId("landing-v2-film");
    expect(film.previousElementSibling).toBe(screen.getByTestId("landing-v2-hero"));
    expect(film.nextElementSibling).toBe(screen.getByTestId("landing-v2-tomorrow"));
  });

  it("shows each of the five quotes once on the page", async () => {
    render(<LandingV2 platform="desktop" />);
    await screen.findByText("La Jolla Shores");

    for (const item of LANDING_QUOTES) {
      expect(screen.getAllByText(`“${item.quote}”`)).toHaveLength(1);
      expect(screen.getAllByText(item.label)).toHaveLength(1);
    }
    expect(screen.getByTestId("landing-v2-film")).toContainElement(screen.getByText("Kahner, tracks custom spots"));
  });

  it("credits the Apple and Google trademarks once, where the badges show", async () => {
    render(<LandingV2 platform="desktop" />);
    await screen.findByText("La Jolla Shores");

    expect(screen.getAllByTestId("landing-v2-store-credit")).toHaveLength(1);
    expect(screen.getByTestId("landing-v2-store-credit")).toHaveTextContent(
      "App Store and the Apple logo are trademarks of Apple Inc. Google Play and the Google Play logo are trademarks of Google LLC.",
    );
  });

  it.each(["desktop", "ios", "android"] as const)("says what Quiver is under the h1 on %s", async (platform) => {
    render(<LandingV2 platform={platform} />);
    await screen.findByText("La Jolla Shores");

    const subhead = screen.getByText("A surf forecast app that rates each break for the board you ride.");
    expect(subhead.tagName).toBe("P");
    expect(subhead.previousElementSibling).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("shows a small QR under the desktop hero chips, tagged apart from the tour's QR", async () => {
    render(<LandingV2 platform="desktop" />);
    await screen.findByText("La Jolla Shores");

    const hero = within(screen.getByTestId("landing-v2-hero"));
    const block = hero.getByTestId("landing-v2-hero-qr");
    expect(block.previousElementSibling).toContainElement(hero.getByRole("link", { name: "Tides" }));
    expect(within(block).getByText("Scan to get the app.")).toBeInTheDocument();
    expect(within(block).getByText("iPhone and Android.")).toBeInTheDocument();
    // The static HTML is the desktop one: a phone must not paint the QR first.
    expect(block).toHaveClass("hidden", "md:flex");

    const heroQr = within(block).getByTestId("send-to-phone");
    expect(heroQr).toHaveAttribute("data-source", "landing_hero");
    expect(heroQr).toHaveAttribute("data-surface", "landing");
    expect(heroQr).toHaveAttribute("data-placement", "hero");
    expect(heroQr).toHaveAttribute("data-email", "false");
    expect(heroQr).toHaveClass("[&_svg]:h-[92px]");

    const tourQr = within(screen.getByTestId("landing-v2-tour")).getByTestId("send-to-phone");
    expect(tourQr).toHaveAttribute("data-source", "landing_tour");
    expect(tourQr).toHaveAttribute("data-placement", "tour");
    expect(tourQr).toHaveClass("[&_svg]:h-[92px]");
  });

  it.each(["ios", "android"] as const)("shows no hero QR on %s", async (platform) => {
    render(<LandingV2 platform={platform} />);
    await screen.findByText("La Jolla Shores");

    expect(screen.queryByTestId("landing-v2-hero-qr")).toBeNull();
    expect(screen.queryByText("Scan to get the app.")).toBeNull();
  });

  // Apple permits one App Store badge per layout. The desktop hero shows
  // chips and a QR, so the tour holds desktop's one badge pair.
  it("gives desktop one badge pair, in the tour, a QR in the hero and the tour, and text store links in the final CTA", async () => {
    render(<LandingV2 platform="desktop" />);
    await screen.findByText("La Jolla Shores");

    const appStoreBadges = document.querySelectorAll('[data-store-badge="app_store"]');
    const playBadges = document.querySelectorAll('[data-store-badge="google_play"]');
    expect(appStoreBadges).toHaveLength(1);
    expect(playBadges).toHaveLength(1);
    expect(screen.getAllByTestId("send-to-phone")).toHaveLength(2);
    const tourSection = screen.getByTestId("landing-v2-tour");
    expect(tourSection).toContainElement(appStoreBadges[0] as HTMLElement);
    expect(tourSection).toContainElement(playBadges[0] as HTMLElement);
    expect(within(tourSection).getAllByTestId("send-to-phone")).toHaveLength(1);
    expect(screen.getAllByText("App Store")).toHaveLength(1);
    expect(screen.getAllByText("Google Play")).toHaveLength(1);
    const iosSources = screen.getAllByTestId("ios-cta").map((cta) => cta.getAttribute("data-source"));
    const androidSources = screen.getAllByTestId("android-cta").map((cta) => cta.getAttribute("data-source"));
    expect(iosSources).toEqual(["landing_tour", "landing_final"]);
    expect(androidSources).toEqual(["landing_tour", "landing_final"]);
    const tour = screen.getByTestId("landing-v2-tour");
    expect(within(tour).getByTestId("ios-cta")).toHaveAttribute("data-placement", "tour");
  });

  it("gives an Android phone one Google Play badge, in the hero, and text buttons after it", async () => {
    render(<LandingV2 platform="android" />);
    await screen.findByText("La Jolla Shores");

    expect(screen.queryByTestId("send-to-phone")).toBeNull();
    expect(document.querySelectorAll('[data-store-badge="app_store"]')).toHaveLength(0);
    const badges = document.querySelectorAll('[data-store-badge="google_play"]');
    expect(badges).toHaveLength(1);
    // The official artwork, not text drawn to look like it.
    expect(badges[0].getAttribute("src")).toContain("/images/store-badges/google-play-badge.png");
    expect(within(screen.getByTestId("landing-v2-hero")).getByAltText("Get it on Google Play")).toBe(badges[0]);
    expect(screen.getAllByText("Get the app")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Surf near me" })).toBeNull();
    const sources = screen.getAllByTestId("android-cta").map((cta) => cta.getAttribute("data-source"));
    expect(sources).toEqual(["landing_hero", "landing_tour", "landing_final"]);
  });

  it("gives an iPhone one App Store badge, in the hero, and text buttons after it", async () => {
    render(<LandingV2 platform="ios" />);
    await screen.findByText("La Jolla Shores");

    expect(screen.queryByTestId("send-to-phone")).toBeNull();
    expect(document.querySelectorAll('[data-store-badge="google_play"]')).toHaveLength(0);
    const badges = document.querySelectorAll('[data-store-badge="app_store"]');
    expect(badges).toHaveLength(1);
    expect(badges[0].getAttribute("src")).toContain("/images/store-badges/app-store-badge.svg");
    expect(within(screen.getByTestId("landing-v2-hero")).getByAltText("Download on the App Store")).toBe(badges[0]);
    expect(screen.getAllByText("Get the app")).toHaveLength(2);
    const sources = screen.getAllByTestId("ios-cta").map((cta) => cta.getAttribute("data-source"));
    expect(sources).toEqual(["landing_hero", "landing_tour", "landing_final"]);
  });
});

describe("LandingTour", () => {
  it("moves with tabs, arrows and arrow keys, and disables the arrows at the ends", async () => {
    render(<LandingTour platform="desktop" />);
    const count = screen.getByTestId("landing-v2-tour-count");
    const previous = screen.getByRole("button", { name: "Previous" });
    const next = screen.getByRole("button", { name: "Next" });

    expect(count).toHaveTextContent("1 / 3");
    expect(count).toHaveAttribute("aria-live", "polite");
    expect(previous).toBeDisabled();
    expect(screen.getByRole("button", { name: "When to go" })).toHaveAttribute("aria-current", "true");

    fireEvent.click(next);
    await waitFor(() => expect(count).toHaveTextContent("2 / 3"));
    expect(screen.getByRole("button", { name: "Week Scout" })).toHaveAttribute("aria-current", "true");

    fireEvent.click(screen.getByRole("button", { name: "Your forecast" }));
    await waitFor(() => expect(count).toHaveTextContent("3 / 3"));
    expect(next).toBeDisabled();

    fireEvent.keyDown(screen.getByTestId("landing-v2-tour-track"), { key: "ArrowLeft" });
    await waitFor(() => expect(count).toHaveTextContent("2 / 3"));
    expect(previous).not.toBeDisabled();
    expect(next).not.toBeDisabled();
  });

  it.each(["desktop", "ios", "android"] as const)(
    "says what is free once, after the install controls, and puts no Pro mark on a slide (%s)",
    (platform) => {
      render(<LandingTour platform={platform} />);
      const slides = screen.getAllByRole("group").filter((group) => /^\d of 3$/.test(group.getAttribute("aria-label") ?? ""));
      expect(slides).toHaveLength(3);
      for (const slide of slides) {
        expect(slide).not.toHaveTextContent(/\bPro\b|free trial/);
      }

      const line = screen.getByText("Free to start. Pro has a 14-day free trial.");
      expect(screen.getAllByText(/free trial/i)).toEqual([line]);
      const installControls = [...screen.queryAllByTestId("ios-cta"), ...screen.queryAllByTestId("android-cta")];
      expect(installControls.length).toBeGreaterThan(0);
      for (const control of installControls) {
        expect(control.compareDocumentPosition(line)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      }
    },
  );

  // jsdom has no layout. In Space Grotesk Bold with the theme's 0.01em
  // tracking, the title is 8.75em wide and 1ch is 0.648em: it needs 13.5ch.
  it("gives 'Know when to go.' enough width for one line", () => {
    render(<LandingTour platform="desktop" />);
    const title = screen.getByRole("heading", { level: 2, name: "Know when to go." });
    const maxCh = Number(/(?:^|\s)max-w-\[([\d.]+)ch\]/.exec(title.className)?.[1]);
    const tabletCh = Number(/(?:^|\s)md:w-\[([\d.]+)ch\]/.exec(title.className)?.[1]);
    expect(maxCh).toBeGreaterThanOrEqual(13.5);
    expect(tabletCh).toBeGreaterThanOrEqual(13.5);
  });
});

describe("LandingQuotesCarousel", () => {
  const originalObserver = window.IntersectionObserver;
  beforeEach(() => {
    jest.useFakeTimers();
    // Without IntersectionObserver the carousel treats itself as visible.
    delete (window as Partial<typeof window>).IntersectionObserver;
  });
  afterEach(() => {
    jest.useRealTimers();
    window.IntersectionObserver = originalObserver;
  });

  function current(): string | null {
    return screen.getAllByRole("button", { name: /^Quote \d$/ }).find((dot) => dot.getAttribute("aria-current") === "true")?.getAttribute("aria-label") ?? null;
  }

  it("keeps the five quotes word for word and shows the four that the film band does not", () => {
    render(<LandingQuotesCarousel />);
    expect(LANDING_QUOTES).toEqual([
      { quote: "Your model has proven to give me accurate data on Topanga. Which is my daily spot.", label: "FJ, surfs Topanga each day" },
      { quote: "…it gets right down to what I want to know, which of my spots is the best call.", label: "Kahner, tracks custom spots" },
      { quote: "Quiver's forecast was perfect…", label: "Jessica, weekend sessions" },
      { quote: "I liked how easy it was to find exactly what I was looking for.", label: "Max, Clam Beach regular" },
      { quote: "…the experience of using quiver most definitely helped call whether I wanted to go surf or not.", label: "Andrew, Santa Cruz surfer" },
    ]);
    expect(LANDING_CAROUSEL_QUOTES.map((item) => item.label)).toEqual([
      "FJ, surfs Topanga each day",
      "Jessica, weekend sessions",
      "Max, Clam Beach regular",
      "Andrew, Santa Cruz surfer",
    ]);
    for (const item of LANDING_CAROUSEL_QUOTES) {
      expect(screen.getByText(`“${item.quote}”`)).toBeInTheDocument();
      expect(screen.getByText(item.label)).toBeInTheDocument();
    }
    expect(screen.queryByText("Kahner, tracks custom spots")).toBeNull();
    expect(screen.getByRole("group", { name: "What surfers say, 4 quotes" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "4 of 4" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Quote \d$/ })).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /pause/i })).toBeNull();
  });

  it("goes back to the first quote after the fourth", () => {
    render(<LandingQuotesCarousel />);
    act(() => jest.advanceTimersByTime(18000));
    expect(current()).toBe("Quote 4");
    act(() => jest.advanceTimersByTime(6000));
    expect(current()).toBe("Quote 1");
  });

  it("advances every 6 seconds", () => {
    render(<LandingQuotesCarousel />);
    expect(current()).toBe("Quote 1");
    act(() => jest.advanceTimersByTime(5999));
    expect(current()).toBe("Quote 1");
    act(() => jest.advanceTimersByTime(1));
    expect(current()).toBe("Quote 2");
  });

  it("holds while the pointer is on it and resumes after", () => {
    render(<LandingQuotesCarousel />);
    const box = screen.getByTestId("landing-v2-quotes");
    fireEvent.mouseEnter(box);
    act(() => jest.advanceTimersByTime(12000));
    expect(current()).toBe("Quote 1");
    fireEvent.mouseLeave(box);
    act(() => jest.advanceTimersByTime(6000));
    expect(current()).toBe("Quote 2");
  });

  it("holds while keyboard focus is in it", () => {
    render(<LandingQuotesCarousel />);
    fireEvent.focus(screen.getByTestId("landing-v2-quotes-track"));
    act(() => jest.advanceTimersByTime(12000));
    expect(current()).toBe("Quote 1");
  });

  it("stops for good after a dot click", () => {
    render(<LandingQuotesCarousel />);
    fireEvent.click(screen.getByRole("button", { name: "Quote 3" }));
    expect(current()).toBe("Quote 3");
    fireEvent.mouseLeave(screen.getByTestId("landing-v2-quotes"));
    act(() => jest.advanceTimersByTime(30000));
    expect(current()).toBe("Quote 3");
  });

  it("stops for good after an arrow key", () => {
    render(<LandingQuotesCarousel />);
    const track = screen.getByTestId("landing-v2-quotes-track");
    fireEvent.keyDown(track, { key: "ArrowRight" });
    fireEvent.blur(track);
    act(() => jest.advanceTimersByTime(30000));
    expect(current()).toBe("Quote 2");
  });

  it("never changes by itself with reduced motion", () => {
    mockMatchMedia(true);
    render(<LandingQuotesCarousel />);
    act(() => jest.advanceTimersByTime(30000));
    expect(current()).toBe("Quote 1");
  });
});

describe("LandingFilmBand", () => {
  it("renders nothing when there is no film", () => {
    const { container } = render(<LandingFilmBand film={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the 30-second film from files that are in public/", () => {
    expect(LANDING_FILM).not.toBeNull();
    for (const path of [LANDING_FILM?.src ?? "", LANDING_FILM?.poster ?? ""]) {
      expect(existsSync(join(process.cwd(), "public", path))).toBe(true);
    }
    render(<LandingFilmBand />);
    expect(screen.getByTestId("landing-v2-film")).toBeInTheDocument();
    expect(screen.getByText("© Mapbox © OpenStreetMap")).toBeInTheDocument();
  });

  it("does not attach the video source before the click", () => {
    render(<LandingFilmBand film={{ src: "/videos/film.mp4", poster: "/images/film.jpg" }} />);
    const video = document.querySelector("video");
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("preload", "none");
    expect(video).not.toHaveAttribute("src");
    expect(screen.getByText("See your best time to surf in 30 seconds.")).toBeInTheDocument();

    HTMLMediaElement.prototype.play = jest.fn(async () => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Play the 30-second film" }));
    expect(document.querySelector("video")).toHaveAttribute("src", "/videos/film.mp4");
  });

  it("puts the play mark in the top-right corner and keeps the whole poster as the click target", () => {
    render(<LandingFilmBand />);
    const play = screen.getByRole("button", { name: "Play the 30-second film" });
    expect(play).toHaveClass("absolute", "inset-0", "items-start", "justify-end");
    expect(play).not.toHaveClass("items-center");
    expect(play).not.toHaveClass("justify-center");
  });

  it("shows the one quote with its label under the map credit", () => {
    render(<LandingFilmBand />);
    const quote = screen.getByTestId("landing-v2-film-quote");
    expect(LANDING_FILM_QUOTE).toBe(LANDING_QUOTES[1]);
    expect(quote.querySelector("blockquote")?.textContent).toBe(`“${LANDING_QUOTES[1].quote}”`);
    expect(quote.querySelector("figcaption")?.textContent).toBe("Kahner, tracks custom spots");
    expect(quote.previousElementSibling).toHaveTextContent("© Mapbox © OpenStreetMap");
  });

  it("sends landing_film_play once for the play click, and nothing before it", () => {
    HTMLMediaElement.prototype.play = jest.fn(async () => undefined);
    const { rerender } = render(<LandingFilmBand />);
    rerender(<LandingFilmBand />);
    expect(track).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByTestId("landing-v2-film")).getByRole("button"));
    rerender(<LandingFilmBand />);
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("landing_film_play");
  });

  it("plays the film when the tracker throws", () => {
    const play = jest.fn(async () => undefined);
    HTMLMediaElement.prototype.play = play;
    jest.mocked(track).mockImplementationOnce(() => {
      throw new Error("tracker down");
    });
    render(<LandingFilmBand />);

    fireEvent.click(within(screen.getByTestId("landing-v2-film")).getByRole("button"));
    expect(track).toHaveBeenCalledTimes(1);
    expect(document.querySelector("video")).toHaveAttribute("src", LANDING_FILM?.src);
    expect(play).toHaveBeenCalledTimes(1);
  });
});

describe("LandingTomorrowCards", () => {
  const SAN_DIEGO_COOKIE = `quiver_ip_region=${encodeURIComponent(JSON.stringify({ city: "San Diego", latitude: 32.72, longitude: -117.16 }))}`;

  it("titles the row 'Popular breaks' and asks for the default region when the location is not known", async () => {
    const fetchMock = mockFetchOk({ ...CARDS_PAYLOAD, region: { slug: "southern-california", name: "Southern California" } });
    render(<LandingTomorrowCards />);

    await screen.findByText("La Jolla Shores");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Popular breaks");
    expect(fetchMock).toHaveBeenCalledWith("/api/landing/tomorrow?region=southern-california");
  });

  it("shows the default region when the browser refuses cookie access", async () => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
    const fetchMock = mockFetchOk();
    render(<LandingTomorrowCards />);

    await screen.findByText("La Jolla Shores");
    expect(fetchMock).toHaveBeenCalledWith("/api/landing/tomorrow?region=southern-california");
  });

  it("titles the row with the visitor's region from the IP cookie, by slug only", async () => {
    setCookie(SAN_DIEGO_COOKIE);
    const fetchMock = mockFetchOk();
    render(<LandingTomorrowCards />);

    await screen.findByText("La Jolla Shores");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Popular breaks near San Diego");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/landing/tomorrow?region=san-diego");
    expect(screen.getByText("La Jolla Shores").closest("a")).toHaveAttribute("href", "/ca/la-jolla/la-jolla-shores");
  });

  it("does not name the visitor's region over breaks the route sent from another region", async () => {
    setCookie(SAN_DIEGO_COOKIE);
    mockFetchOk({ ...CARDS_PAYLOAD, region: { slug: "southern-california", name: "Southern California" } });
    render(<LandingTomorrowCards />);

    await screen.findByText("La Jolla Shores");
    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading.textContent).toBe("Popular breaks");
  });

  it("never says 'Tomorrow' in the heading, with or without a region", async () => {
    for (const cookie of ["", SAN_DIEGO_COOKIE]) {
      setCookie(cookie);
      mockFetchOk();
      const { unmount } = render(<LandingTomorrowCards />);
      await screen.findByText("La Jolla Shores");
      expect(screen.getByRole("heading", { level: 2 }).textContent).not.toMatch(/tomorrow/i);
      unmount();
    }
  });

  it("shows photo, name and city only, even when the payload carries forecast values", async () => {
    // CARDS_PAYLOAD carries a height, a tier and a best slot on each card.
    render(<LandingTomorrowCards />);

    await screen.findByText("La Jolla Shores");
    const section = screen.getByTestId("landing-v2-tomorrow");
    expect(screen.queryAllByTestId("landing-v2-card-tier")).toHaveLength(0);
    expect(section.textContent).not.toMatch(/\d|ft|Best:|Fair|Rideable|Dawn Patrol/);
    expect(screen.getByRole("link", { name: "La Jolla Shores, La Jolla" })).toHaveAttribute(
      "href",
      "/ca/la-jolla/la-jolla-shores",
    );
    expect(screen.getByRole("link", { name: "Blacks Beach, San Diego" })).toBeInTheDocument();
  });

  it("hides the row when the fetch fails, without placeholder numbers", async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 500 })) as unknown as typeof fetch;
    render(<LandingTomorrowCards />);
    await waitFor(() => expect(screen.queryByTestId("landing-v2-tomorrow")).toBeNull());
  });

  it("lets a bad response shape surface as an error instead of hiding it as a failed fetch", async () => {
    class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
      state = { error: null as Error | null };
      static getDerivedStateFromError(error: Error) {
        return { error };
      }
      render() {
        return this.state.error ? <p>caught</p> : this.props.children;
      }
    }
    // A 200 with no cards array is a contract bug, not a network failure.
    mockFetchOk({ region: { slug: "san-diego", name: "San Diego" } } as LandingTomorrowPayload);
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    render(
      <Boundary>
        <LandingTomorrowCards />
      </Boundary>,
    );
    expect(await screen.findByText("caught")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});

describe("LandingNav", () => {
  it("sends a PostHog-only click event for each header link", () => {
    render(<LandingNav platform="desktop" />);
    for (const [label, key] of [["Forecasts", "forecasts"], ["Map", "map"], ["Tides", "tides"], ["Cams", "cams"]]) {
      const link = screen.getAllByRole("link", { name: label })[0];
      link.addEventListener("click", (event) => event.preventDefault());
      fireEvent.click(link);
      expect(track).toHaveBeenLastCalledWith("landing_nav_click", { link: key, device: "desktop" });
    }
    expect(screen.getAllByRole("link", { name: "Forecasts" })[0]).toHaveAttribute("href", "/forecast");
  });

  it("opens the login modal from Log in", () => {
    render(<LandingNav platform="desktop" />);
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("login")).toHaveAttribute("data-source", "landing-navbar");
  });

  it("gives the sign-in dialog the same origin as the phone menu click", () => {
    render(<LandingNav platform="android" />);
    fireEvent.click(screen.getByTestId("mobile-menu-button"));
    fireEvent.click(screen.getByTestId("mobile-nav-login"));
    expect(trackSigninCtaClick).toHaveBeenLastCalledWith({ source: "landing-navbar-mobile", cta_type: "nav_button" });
    expect(screen.getByText("login")).toHaveAttribute("data-source", "landing-navbar-mobile");
  });
});
