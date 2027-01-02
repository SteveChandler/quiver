import { render, screen, act } from "@testing-library/react";
import { BestRightNow } from "@/components/forecast/best-right-now";
import { useDataFetcher } from "@/hooks/use-data-fetcher";
import type { TopBeachEntry } from "@/lib/utils/forecast-hub-utils";

jest.mock("next/link", () => {
  return function MockLink({ children, href, ...props }: any) {
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  };
});

jest.mock("next/image", () => {
  return function MockImage({ alt, src, ...props }: any) {
    return <img alt={alt} src={typeof src === "string" ? src : ""} {...props} />;
  };
});

jest.mock("@/hooks/use-data-fetcher", () => ({
  useDataFetcher: jest.fn(),
}));

jest.mock("@/lib/utils/score-color-utils", () => ({
  getScoreLabelColorClasses: jest.fn((label: string) => {
    if (label === "GOOD") return { bg: "bg-green-500", label };
    if (label === "FAIR") return { bg: "bg-yellow-500", label };
    return { bg: "bg-gray-400", label };
  }),
}));

jest.mock("lucide-react", () => ({
  Waves: ({ className }: { className?: string }) => (
    <svg data-testid="waves-icon" className={className} />
  ),
  Trophy: ({ className }: { className?: string }) => (
    <svg data-testid="trophy-icon" className={className} />
  ),
}));

jest.mock("@/lib/location/ip-location", () => ({
  getIPLocationCookieName: jest.fn(() => "quiver_ip_region"),
  parseIPLocationCookie: jest.fn((value: string) => {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }),
}));

const baseBeach: Omit<TopBeachEntry, "beachId" | "beachName" | "callLabel" | "waveHeight" | "timeLabel" | "regionName" | "href" | "slug"> = {
  city: null,
  state: null,
  imageUrl: null,
  averageRating: null,
  skillLevel: null,
};

const mockTopBeaches: TopBeachEntry[] = [
  {
    ...baseBeach,
    beachId: "beach-1",
    beachName: "Blacks Beach",
    callLabel: "GOOD",
    waveHeight: "6-7 ft",
    timeLabel: "4:00 PM–5:04 PM",
    regionName: "San Diego",
    href: "/ca/san-diego/blacks",
    slug: "blacks",
    imageUrl: "https://example.com/blacks.jpg",
  },
  {
    ...baseBeach,
    beachId: "beach-2",
    beachName: "Trestles",
    callLabel: "GOOD",
    waveHeight: "4-5 ft",
    timeLabel: null,
    regionName: "Orange County",
    href: "/ca/orange-county/trestles",
    slug: "trestles",
  },
  {
    ...baseBeach,
    beachId: "beach-3",
    beachName: "Rincon",
    callLabel: "FAIR",
    waveHeight: "5-6 ft",
    timeLabel: "Tomorrow 6:00 AM–8:30 AM",
    regionName: "Santa Barbara",
    href: "/ca/santa-barbara/rincon",
    slug: "rincon",
  },
  {
    ...baseBeach,
    beachId: "beach-4",
    beachName: "Ocean Beach",
    callLabel: "RIDEABLE",
    waveHeight: "3-4 ft",
    timeLabel: null,
    regionName: "San Francisco",
    href: "/ca/san-francisco/ocean-beach",
    slug: "ocean-beach",
  },
  {
    ...baseBeach,
    beachId: "beach-5",
    beachName: "Huntington Beach",
    callLabel: null,
    waveHeight: "2-3 ft",
    timeLabel: null,
    regionName: "Orange County",
    href: null,
    slug: null,
  },
];

function mockFetcher(
  data: TopBeachEntry[] | null | undefined,
  loading = false
) {
  (useDataFetcher as jest.Mock).mockReturnValue({ data, loading, error: null });
}

describe("BestRightNow", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    document.cookie =
      "quiver_ip_region=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
  });

  describe("Loading state", () => {
    it("renders skeleton rows when loading", () => {
      mockFetcher(null, true);
      const { container } = render(<BestRightNow />);
      expect(
        screen.getByTestId("best-right-now-skeleton")
      ).toBeInTheDocument();
      const rows = container.querySelectorAll(
        "[data-testid='best-right-now-skeleton'] > div"
      );
      expect(rows).toHaveLength(5);
    });
  });

  describe("Empty data", () => {
    it.each([[[]], [null], [undefined]])(
      "returns null when data is %p",
      (data) => {
        mockFetcher(data as TopBeachEntry[] | null | undefined);
        const { container } = render(<BestRightNow />);
        expect(container.firstChild).toBeNull();
      }
    );
  });

  describe("Heading resolution", () => {
    it("uses 'Best Right Now' when no cookie and no override", () => {
      mockFetcher(mockTopBeaches);
      render(<BestRightNow />);
      expect(
        screen.getByRole("heading", { level: 2, name: /best right now/i })
      ).toBeInTheDocument();
    });

    it("uses 'Best Right Now' when the browser refuses cookie access", () => {
      const cookieGetter = jest.spyOn(document, "cookie", "get").mockImplementation(() => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      });
      mockFetcher(mockTopBeaches);
      try {
        render(<BestRightNow />);
        expect(
          screen.getByRole("heading", { level: 2, name: /best right now/i })
        ).toBeInTheDocument();
      } finally {
        cookieGetter.mockRestore();
      }
    });

    it("uses 'Best Near You' when cookie provides coords", async () => {
      const ip = JSON.stringify({
        latitude: 32.7157,
        longitude: -117.1611,
      });
      document.cookie = `quiver_ip_region=${encodeURIComponent(ip)}`;
      mockFetcher(mockTopBeaches);
      await act(async () => {
        render(<BestRightNow />);
      });
      expect(
        screen.getByRole("heading", { level: 2, name: /best near you/i })
      ).toBeInTheDocument();
    });

    it("respects headingOverride prop", () => {
      mockFetcher(mockTopBeaches);
      render(
        <BestRightNow headingOverride="Top spots in Southern California" />
      );
      expect(
        screen.getByRole("heading", {
          level: 2,
          name: /top spots in southern california/i,
        })
      ).toBeInTheDocument();
    });

    it("uses userCoordsOverride without consulting the cookie", () => {
      mockFetcher(mockTopBeaches);
      render(
        <BestRightNow
          userCoordsOverride={{ lat: 21.3, lon: -157.8 }}
          headingOverride="Top spots in Hawaii"
        />
      );
      expect(
        screen.getByRole("heading", { level: 2, name: /top spots in hawaii/i })
      ).toBeInTheDocument();
    });
  });

  describe("Rendered rows", () => {
    beforeEach(() => mockFetcher(mockTopBeaches));

    it("renders beach names, regions with the page's time, and the page's heights", () => {
      render(<BestRightNow />);
      for (const b of mockTopBeaches) {
        expect(screen.getByText(b.beachName)).toBeInTheDocument();
      }
      expect(screen.getByText("San Diego")).toBeInTheDocument();
      expect(screen.getByText("4:00 PM–5:04 PM")).toBeInTheDocument();
      expect(screen.getByText("Santa Barbara")).toBeInTheDocument();
      expect(screen.getByText("Tomorrow 6:00 AM–8:30 AM")).toBeInTheDocument();
      expect(screen.getAllByText("Orange County")).toHaveLength(2);
      // The beach page's headline label, as given.
      expect(screen.getByText("6-7 ft")).toBeInTheDocument();
      expect(screen.getByText("4-5 ft")).toBeInTheDocument();
    });

    it("renders no time line for a beach without a timeLabel", () => {
      render(<BestRightNow />);
      const trestles = screen.getByText("Trestles").parentElement;
      const blacks = screen.getByText("Blacks Beach").parentElement;
      expect(trestles?.querySelectorAll("span")).toHaveLength(2);
      expect(blacks?.querySelectorAll("span")).toHaveLength(3);
      expect(blacks?.querySelectorAll("span")[2]).toHaveTextContent("4:00 PM–5:04 PM");
    });

    it("renders a trophy for rank #1 only and numeric ranks for the rest", () => {
      const { container } = render(<BestRightNow />);
      expect(screen.getAllByTestId("trophy-icon")).toHaveLength(1);
      // Rank badges are the 7×7 rounded circles rendering the rank number
      // (ranks 2-5).
      const rankBadges = container.querySelectorAll(
        ".h-7.w-7.rounded-full"
      );
      const rankTexts = Array.from(rankBadges)
        .map((el) => el.textContent?.trim())
        .filter(Boolean);
      expect(rankTexts).toEqual(expect.arrayContaining(["2", "3", "4", "5"]));
    });

    it("renders the page's call word in its call colour, and no word where the page has none", () => {
      const { container } = render(<BestRightNow />);
      const callBadges = container.querySelectorAll(
        ".rounded-full.text-xs.font-bold.text-white"
      );
      expect(Array.from(callBadges).map((n) => n.textContent)).toEqual(["GOOD", "GOOD", "FAIR", "RIDEABLE"]);
      expect(callBadges[0].className).toMatch(/bg-green-500/);
      expect(callBadges[2].className).toMatch(/bg-yellow-500/);
      expect(container.textContent).not.toMatch(/\b\d{1,3}\b(?!\s*(ft|AM|PM|:))/);
    });

    it("renders a Next Image thumbnail when a beach has imageUrl", () => {
      render(<BestRightNow />);
      const img = screen.getByAltText("Blacks Beach");
      expect(img.tagName).toBe("IMG");
      expect(img).toHaveAttribute("src", "https://example.com/blacks.jpg");
    });

    it("falls back to a Waves glyph when imageUrl is null", () => {
      render(<BestRightNow />);
      // 4 of 5 mock beaches have no imageUrl. Trophy icon + fallback glyphs
      // both render as svg; waves-icon appears in both the wave-range column
      // and each fallback thumb. We expect 5 wave-range icons plus 4 fallback
      // thumbs = 9 total.
      const waves = screen.getAllByTestId("waves-icon");
      expect(waves.length).toBe(9);
    });

    it("renders beaches with href as anchors and beaches without href as plain items", () => {
      render(<BestRightNow />);
      const blacks = screen.getByText("Blacks Beach").closest("a");
      expect(blacks).toHaveAttribute("href", "/ca/san-diego/blacks");
      const huntington = screen.getByText("Huntington Beach").closest("a");
      expect(huntington).toBeNull();
    });
  });

  describe("Structure", () => {
    it("carries the best-right-now testid", () => {
      mockFetcher(mockTopBeaches);
      render(<BestRightNow />);
      expect(screen.getByTestId("best-right-now")).toBeInTheDocument();
    });

    it("exposes the leaderboard as an unordered list", () => {
      mockFetcher(mockTopBeaches);
      const { container } = render(<BestRightNow />);
      const list = container.querySelector("ul");
      expect(list).toBeInTheDocument();
      expect(list?.querySelectorAll("li")).toHaveLength(5);
    });
  });
});
