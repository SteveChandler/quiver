import React from "react";
import { render, screen } from "@testing-library/react";
import { createMockBeach } from "@/__tests__/setup/typed-mocks";
import { ZineHero } from "@/components/beach-detail/zine/zine-hero";
import { WaterTempSummaryHero } from "@/components/beach-detail/water-temp-summary-hero";
import type { BeachSources } from "@/hooks/use-beach-detail-data";

describe("ZineHero heading level", () => {
  it("uses h1 by default for canonical beach pages", () => {
    const beach = createMockBeach({ name: "Seaside Reef" });

    render(<ZineHero beach={beach} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Seaside Reef" }),
    ).toBeInTheDocument();
  });

  it("can demote the beach title when a subpage supplies the canonical h1", () => {
    const beach = createMockBeach({ name: "Seaside Reef" });

    render(<ZineHero beach={beach} headingLevel="h2" />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Seaside Reef" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 1, name: "Seaside Reef" }),
    ).not.toBeInTheDocument();
  });

  it("integrates the water-temperature guide into the beach identity hero", () => {
    const beach = createMockBeach({
      name: "Ocean Beach",
      city: "San Diego",
      state: "CA",
    });

    render(
      <ZineHero
        beach={beach}
        headingSuffix="Water Temp & Wetsuit Guide"
        summarySlot={
          <WaterTempSummaryHero
            beachName={beach.name}
            seasonalTrendsHref="/water-temp/san-diego#seasonal-trends"
            seasonalTrendsLocation="San Diego"
            now={new Date("2026-12-01T07:20:00Z")}
            timeZone="America/Los_Angeles"
            waterTempData={{ tempF: 67, wetsuitRec: "3/2mm fullsuit" }}
          />
        }
      />,
    );

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Ocean Beach Water Temp & Wetsuit Guide",
      }),
    ).toBeInTheDocument();

    const summary = screen.getByLabelText(
      "Current water temperature at Ocean Beach",
    );
    expect(summary).toHaveTextContent("67°F");
    expect(summary).toHaveTextContent("19°C");
    expect(summary).toHaveTextContent("Mild");
    expect(summary).toHaveTextContent("3/2mm fullsuit");
    expect(
      screen.getByRole("link", { name: /seasonal water trends for san diego/i }),
    ).toHaveAttribute("href", "/water-temp/san-diego#seasonal-trends");
  });

  it("uses the beach coordinates to render a real static location map", () => {
    const previousToken = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
    process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = "test-map-token";
    const beach = createMockBeach({
      name: "Tourmaline Beach",
      city: "San Diego",
      state: "CA",
      lat: 32.805149,
      lon: -117.262364,
    });

    try {
      render(<ZineHero beach={beach} />);

      // The static tile itself carries the label (its alt), so the accessible
      // image IS the <img>; a wrapper role only exists for the drawn fallback.
      const mapImage = screen.getByRole("img", {
        name: "Map showing Tourmaline Beach at its actual location",
      });
      expect(mapImage.tagName).toBe("IMG");

      expect(mapImage).toHaveAttribute(
        "src",
        expect.stringContaining("-117.262364,32.805149,15,0"),
      );
    } finally {
      if (previousToken === undefined) {
        delete process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
      } else {
        process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = previousToken;
      }
    }
  });

  it("renders a stored cam still in the hero when the live stream URL is unavailable", () => {
    const beach = createMockBeach({
      name: "Inches",
      city: "Patillas",
      state: "PR",
    });
    const sources = {
      camera_url: null,
      embed_allowed: false,
      cam_thumbnail_url:
        "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
    } as BeachSources;

    render(<ZineHero beach={beach} sources={sources} />);

    expect(screen.getByAltText("Live cam of Inches still frame")).toHaveAttribute(
      "src",
      "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
    );
    expect(screen.getByText(/live stream unavailable right now/i)).toBeInTheDocument();
    expect(screen.queryByText("Live now")).not.toBeInTheDocument();
  });

  it("renders structured community photo attribution as an inert profile link", () => {
    const beach = createMockBeach({ name: "Seaside Reef" });

    render(
      <ZineHero
        beach={beach}
        beachPhoto={{
          image_url: "/api/community-photos/community-1/image",
          thumb_url: null,
          source: "community",
          creator_name: "Jo",
          license_code: null,
          attribution_html: null,
          attribution: {
            kind: "profile",
            displayName: "<strong>Jo</strong>",
            profileId: "profile-1",
          },
        }}
      />,
    );

    expect(
      screen.getByRole("link", { name: "<strong>Jo</strong>" }),
    ).toHaveAttribute("href", "/profile/profile-1");
    expect(document.querySelector("strong")).not.toBeInTheDocument();
  });

  it("leads with the beach photo in the media panel, not behind a disclosure", () => {
    const beach = createMockBeach({ name: "Seaside Reef", city: "Cardiff", state: "CA" });

    render(
      <ZineHero
        beach={beach}
        sources={{ diorama_url: "/trestles.mp4" } as BeachSources}
        beachPhoto={{
          image_url: "/photo.jpg",
          thumb_url: null,
          source: "community",
          creator_name: null,
          license_code: null,
          attribution_html: null,
        }}
      />,
    );

    const panel = screen.getByTestId("zine-hero-media");
    expect(panel.closest("details")).toBeNull();
    expect(screen.getByAltText("Seaside Reef, Cardiff, CA")).toBeInTheDocument();
    expect(panel.querySelector("video")).toBeNull();
    expect(screen.getByText("Spot map")).toBeInTheDocument();
  });

  it("puts the live cam in the hero instead of the photo, with only the map collapsed", () => {
    const beach = createMockBeach({ name: "Tourmaline Beach", city: "San Diego", state: "CA" });

    render(
      <ZineHero
        beach={beach}
        sources={{ camera_url: "https://cams.example.com/tourmaline.mp4" } as BeachSources}
        beachPhoto={{
          image_url: "/photo.jpg",
          thumb_url: null,
          source: "community",
          creator_name: null,
          license_code: null,
          attribution_html: null,
        }}
      />,
    );

    const panel = screen.getByTestId("zine-hero-media");
    expect(panel.closest("details")).toBeNull();
    expect(panel.querySelector('video[aria-label="Live cam of Tourmaline Beach"]')).not.toBeNull();
    expect(screen.queryByAltText("Tourmaline Beach, San Diego, CA")).not.toBeInTheDocument();
    const summaries = [...document.querySelectorAll("details summary")].map((el) => el.textContent);
    expect(summaries).toContain("Spot map");
    expect(summaries.join(" ")).not.toMatch(/Live cam/);
    expect(document.querySelectorAll('video[aria-label="Live cam of Tourmaline Beach"]')).toHaveLength(1);
  });

  it("falls back to the spot map in the panel and drops the empty disclosure", () => {
    render(<ZineHero beach={createMockBeach({ name: "Seaside Reef" })} />);

    expect(screen.getByTestId("zine-hero-media")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Map showing Seaside Reef at its actual location" })).toBeInTheDocument();
    expect(screen.queryByText("HERO PHOTO")).not.toBeInTheDocument();
    expect(screen.queryByText("Spot map")).not.toBeInTheDocument();
    expect(screen.queryByText(/Live cam/)).not.toBeInTheDocument();
    expect(document.querySelector("details summary")?.textContent).not.toMatch(/map|cam/i);
  });

  it("offers the forecast and shows a still when the web cam is unavailable", () => {
    const { container, rerender } = render(
      <ZineHero beach={createMockBeach({ name: "Waikiki Canoes" })} />,
    );
    rerender(
      <ZineHero
        beach={createMockBeach({ name: "Waikiki Canoes" })}
        sources={{
          camera_url: "https://www.earthcam.com/usa/hawaii/waikiki/beach/",
          cam_thumbnail_url: "/still.jpg",
          web_cam_unavailable: true,
        }}
        forecastSlot={<h2>Waikiki Canoes Surf Forecast</h2>}
      />,
    );

    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByText("Live stream unavailable right now")).toBeVisible();
    expect(screen.getByRole("link", { name: "View forecast" })).toHaveAttribute("href", "#beach-forecast");
    expect(screen.getByRole("heading", { name: "Waikiki Canoes Surf Forecast" }).closest("#beach-forecast")).toBeInTheDocument();
  });

  it("does not claim a lineup location on a beach photo", () => {
    render(
      <ZineHero
        beach={createMockBeach()}
        beachPhoto={{
          image_url: "/photo.jpg",
          thumb_url: null,
          source: "community",
          creator_name: null,
          license_code: null,
          attribution_html: null,
        }}
      />,
    );

    expect(screen.queryByText("Line up here")).not.toBeInTheDocument();
  });
});
