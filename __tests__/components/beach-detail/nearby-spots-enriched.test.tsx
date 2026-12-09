/**
 * Unit Tests for NearbyBeachesEnriched component
 *
 * Tests skill_level prop pass-through to SurfSpotCard:
 * - Real skill levels render correctly in both desktop and mobile layouts
 * - Null skill_level hides the skill chip (no "All levels" stand-in)
 * - Mixed skill levels across multiple cards
 */

import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NearbyBeachesEnriched } from "@/components/beach-detail/nearby-spots-enriched";
import type { EnrichedNearbyBeach } from "@/lib/utils/nearby-beach-enrichment";
import { trackNearbyBeachClick } from "@/lib/analytics/engagement-tracking";

// Mock next/image
jest.mock("next/image", () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    return <img {...props} />;
  },
}));

// Mock next/navigation
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
  usePathname: jest.fn(() => "/"),
  useSearchParams: jest.fn(() => new URLSearchParams()),
}));

// Mock next/link
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// Mock analytics
jest.mock("@/lib/analytics/engagement-tracking", () => ({
  trackNearbyBeachClick: jest.fn(),
  trackNearbyBeachesViewed: jest.fn(),
}));

// Mock blur placeholders
jest.mock("@/lib/constants/blur-placeholders", () => ({
  getBlurPlaceholder: () => undefined,
}));

// Mock beach URL utils
jest.mock("@/lib/utils/beach-url-utils", () => ({
  getBeachHrefSafe: (beach: { slug?: string }) =>
    `/ca/san-diego/${beach.slug || "test"}`,
}));

// Mock IntersectionObserver
beforeAll(() => {
  global.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
});

// Test-only overrides: allow `skill_level: null` even though the generated
// Beach.Row type pins it to `string`. The DB column is NOT NULL DEFAULT
// 'intermediate', but downstream UI still defends against null at runtime,
// and these tests verify that fallback path.
type EnrichedBeachOverrides = Partial<Omit<EnrichedNearbyBeach, "skill_level">> & {
  skill_level?: string | null;
};

function createMockEnrichedBeach(
  overrides: EnrichedBeachOverrides = {}
): EnrichedNearbyBeach {
  return {
    id: "beach-1",
    name: "Test Beach",
    slug: "test-beach",
    city: "San Diego",
    state: "CA",
    center_lat: 32.8,
    center_lng: -117.2,
    created_at: "2024-01-01T00:00:00Z",
    callLabel: "FAIR",
    waveHeight: "4-5 ft",
    isTomorrow: false,
    pageScore: 61,
    photoUrl: null,
    ...overrides,
  } as EnrichedNearbyBeach;
}

describe("NearbyBeachesEnriched", () => {
  const defaultProps = {
    sourceBeachName: "Blacks",
    sourceBeachLat: 32.88,
    sourceBeachLon: -117.25,
  };

  it("renders nothing when beaches array is empty", () => {
    const { container } = render(
      <NearbyBeachesEnriched {...defaultProps} beaches={[]} />
    );
    expect(container.innerHTML).toBe("");
  });

  it("renders Nearby Surf Spots heading", () => {
    const beaches = [createMockEnrichedBeach()];
    render(<NearbyBeachesEnriched {...defaultProps} beaches={beaches} />);
    expect(
      screen.getByRole("heading", { name: /nearby surf spots/i })
    ).toBeInTheDocument();
  });

  describe("skill level pass-through", () => {
    it("renders real skill level from beach data", () => {
      const beaches = [
        createMockEnrichedBeach({
          id: "b1",
          name: "Advanced Reef",
          skill_level: "advanced",
        }),
      ];
      render(<NearbyBeachesEnriched {...defaultProps} beaches={beaches} />);
      expect(screen.getAllByText("Advanced").length).toBeGreaterThan(0);
    });

    it("renders compound skill level correctly", () => {
      const beaches = [
        createMockEnrichedBeach({
          id: "b1",
          name: "Mid Break",
          skill_level: "intermediate-advanced",
        }),
      ];
      render(<NearbyBeachesEnriched {...defaultProps} beaches={beaches} />);
      expect(
        screen.getAllByText("Intermediate-Advanced").length
      ).toBeGreaterThan(0);
    });

    it("shows no skill chip when skill_level is null", () => {
      const beaches = [
        createMockEnrichedBeach({
          id: "b1",
          name: "Unknown Level",
          skill_level: null,
        }),
      ];
      render(<NearbyBeachesEnriched {...defaultProps} beaches={beaches} />);
      expect(screen.getAllByText("Unknown Level").length).toBeGreaterThan(0);
      expect(screen.queryByText("All levels")).not.toBeInTheDocument();
    });

    it("renders mixed skill levels across multiple cards", () => {
      const beaches = [
        createMockEnrichedBeach({
          id: "b1",
          name: "Beach A",
          skill_level: "advanced",
        }),
        createMockEnrichedBeach({
          id: "b2",
          name: "Beach B",
          skill_level: "beginner-intermediate",
        }),
        createMockEnrichedBeach({
          id: "b3",
          name: "Beach C",
          skill_level: null,
        }),
      ];
      render(<NearbyBeachesEnriched {...defaultProps} beaches={beaches} />);

      // Each skill level should appear (desktop + mobile = 2 instances each)
      expect(screen.getAllByText("Advanced").length).toBeGreaterThan(0);
      expect(
        screen.getAllByText("Beginner-Intermediate").length
      ).toBeGreaterThan(0);
      expect(screen.queryByText("All levels")).not.toBeInTheDocument();
    });
  });

  describe("linked page headline", () => {
    it("shows the page's call word in its call colour and the page height, with no number", () => {
      const beaches = [
        createMockEnrichedBeach({ id: "b1", name: "Pipeline", callLabel: "RIDEABLE", waveHeight: "14-15 ft", pageScore: 47 }),
      ];
      render(<NearbyBeachesEnriched {...defaultProps} beaches={beaches} />);

      const calls = screen.getAllByTestId("nearby-spot-call");
      expect(calls.map((el) => el.textContent)).toEqual(["RIDEABLE", "RIDEABLE"]);
      expect(calls[0]).toHaveClass("bg-[#8A5E00]");
      expect(screen.getAllByTestId("nearby-spot-height").map((el) => el.textContent)).toEqual(["14-15 ft", "14-15 ft"]);
      expect(screen.queryByText("47")).not.toBeInTheDocument();
    });

    it("marks tomorrow's call and shows no word when the page has none", () => {
      const beaches = [
        createMockEnrichedBeach({ id: "b1", callLabel: null, waveHeight: "1-2ft", isTomorrow: true, pageScore: null }),
      ];
      render(<NearbyBeachesEnriched {...defaultProps} beaches={beaches} />);

      expect(screen.queryByTestId("nearby-spot-call")).not.toBeInTheDocument();
      expect(screen.getAllByTestId("nearby-spot-tomorrow").length).toBe(2);
    });
  });
  describe("card click tracking", () => {
    const twoBeaches = (): EnrichedNearbyBeach[] => [
      createMockEnrichedBeach({ id: "b1", name: "Pipeline", slug: "pipeline", pageScore: 47 }),
      createMockEnrichedBeach({ id: "b2", name: "Sunset", slug: "sunset", pageScore: null }),
    ];

    function getLayout(container: HTMLElement, selector: string): HTMLElement {
      const layout = container.querySelector<HTMLElement>(selector);
      if (!layout) throw new Error(`layout ${selector} not rendered`);
      return layout;
    }

    function clickCardLink(layout: HTMLElement, slug: string): void {
      const link = within(layout)
        .getAllByRole("link")
        .find((el) => el.getAttribute("href")?.endsWith(`/${slug}`));
      if (!link) throw new Error(`no link for ${slug}`);
      fireEvent.click(link);
    }

    beforeEach(() => {
      jest.mocked(trackNearbyBeachClick).mockClear();
    });

    it("desktop grid reports the linked page's score with the card position", () => {
      const { container } = render(<NearbyBeachesEnriched {...defaultProps} beaches={twoBeaches()} />);
      clickCardLink(getLayout(container, ".sm\\:grid"), "pipeline");

      expect(trackNearbyBeachClick).toHaveBeenCalledTimes(1);
      expect(trackNearbyBeachClick).toHaveBeenCalledWith("Pipeline", 1, 47);
    });

    it("desktop grid reports a score of 0 when the page has no score", () => {
      const { container } = render(<NearbyBeachesEnriched {...defaultProps} beaches={twoBeaches()} />);
      clickCardLink(getLayout(container, ".sm\\:grid"), "sunset");

      expect(trackNearbyBeachClick).toHaveBeenCalledTimes(1);
      expect(trackNearbyBeachClick).toHaveBeenCalledWith("Sunset", 2, 0);
    });

    it("mobile carousel reports the linked page's score with the card position", () => {
      const { container } = render(<NearbyBeachesEnriched {...defaultProps} beaches={twoBeaches()} />);
      clickCardLink(getLayout(container, ".sm\\:hidden"), "pipeline");

      expect(trackNearbyBeachClick).toHaveBeenCalledTimes(1);
      expect(trackNearbyBeachClick).toHaveBeenCalledWith("Pipeline", 1, 47);
    });

    it("mobile carousel reports a score of 0 when the page has no score", () => {
      const { container } = render(<NearbyBeachesEnriched {...defaultProps} beaches={twoBeaches()} />);
      clickCardLink(getLayout(container, ".sm\\:hidden"), "sunset");

      expect(trackNearbyBeachClick).toHaveBeenCalledTimes(1);
      expect(trackNearbyBeachClick).toHaveBeenCalledWith("Sunset", 2, 0);
    });
  });
});
