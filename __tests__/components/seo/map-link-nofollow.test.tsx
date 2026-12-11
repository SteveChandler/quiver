/**
 * Parameterised /map views (/map?lat=..., /map?search=..., /map?city=...) are
 * noindex. Crawlable links to them carry rel="nofollow"; bare /map stays
 * followed because it is indexed. The beach hero "?tab=forecast" link is
 * nofollow too.
 */

import React from "react";
import { render, screen } from "@testing-library/react";
import { createMockBeach } from "@/__tests__/setup/typed-mocks";
import { ZineNearbySpots } from "@/components/beach-detail/zine/zine-nearby-spots";
import { NearbyBeachesEnriched } from "@/components/beach-detail/nearby-spots-enriched";
import { ZineHero } from "@/components/beach-detail/zine/zine-hero";
import { QuickActionsBar } from "@/components/city/quick-actions-bar";
import { BeginnerHero } from "@/components/beginner/BeginnerHero";
import { SeoFunnelNextSteps } from "@/components/seo/seo-funnel-next-steps";
import { InternalLinkCluster } from "@/components/seo/funnel/InternalLinkCluster";
import { NearbySpots } from "@/components/seo/funnel/NearbySpots";
import type { EnrichedNearbyBeach } from "@/lib/utils/nearby-beach-enrichment";
import type { BeginnerCityEditorial } from "@/types/beginner";

jest.mock("next/image", () => ({
  __esModule: true,
  default: ({ fill: _fill, priority: _priority, ...props }: Record<string, unknown>) => {
    // eslint-disable-next-line jsx-a11y/alt-text
    return <img {...props} />;
  },
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
  usePathname: jest.fn(() => "/"),
  useSearchParams: jest.fn(() => new URLSearchParams()),
}));

jest.mock("@/lib/analytics/engagement-tracking", () => ({
  trackNearbyBeachClick: jest.fn(),
  trackNearbyBeachesViewed: jest.fn(),
}));

beforeAll(() => {
  (global as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
    observe(): void {}
    disconnect(): void {}
    unobserve(): void {}
  };
});

const nearby = {
  id: "b1",
  name: "Goldenwest",
  slug: "goldenwest",
  city: "Huntington Beach",
  state: "CA",
  country: "US",
  skill_level: null,
  waveHeight: null,
  callLabel: null,
  isTomorrow: false,
  pageScore: null,
} as unknown as EnrichedNearbyBeach;

function linkTo(href: string): HTMLAnchorElement {
  const anchor = document.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
  if (!anchor) throw new Error(`No link to ${href}`);
  return anchor;
}

describe("beach nearby map link", () => {
  it("zine block: nofollow on the parameterised map view", () => {
    render(
      <ZineNearbySpots
        beaches={[nearby]}
        sourceBeachName="Huntington Beach Pier"
        sourceBeachLat={33.655118}
        sourceBeachLon={-118.004126}
      />,
    );

    const link = screen.getByRole("link", { name: /explore all nearby spots/i });
    expect(link).toHaveAttribute("href", "/map?lat=33.655118&lon=-118.004126&zoom=12");
    expect(link).toHaveAttribute("rel", "nofollow");
  });

  it("zine block: bare /map stays followed", () => {
    render(<ZineNearbySpots beaches={[nearby]} sourceBeachName="Huntington Beach Pier" />);

    const link = screen.getByRole("link", { name: /explore all nearby spots/i });
    expect(link).toHaveAttribute("href", "/map");
    expect(link).not.toHaveAttribute("rel");
  });

  it("enriched block: nofollow on the parameterised map view", () => {
    render(
      <NearbyBeachesEnriched
        beaches={[nearby]}
        sourceBeachName="Migrino"
        sourceBeachLat={23.05}
        sourceBeachLon={-110.105363}
      />,
    );

    const link = screen.getByRole("link", { name: /explore all nearby spots/i });
    expect(link).toHaveAttribute("href", "/map?lat=23.05&lon=-110.105363&zoom=12");
    expect(link).toHaveAttribute("rel", "nofollow");
  });

  it("enriched block: bare /map stays followed", () => {
    render(<NearbyBeachesEnriched beaches={[nearby]} sourceBeachName="Migrino" />);

    const link = screen.getByRole("link", { name: /explore all nearby spots/i });
    expect(link).toHaveAttribute("href", "/map");
    expect(link).not.toHaveAttribute("rel");
  });
});

describe("beach hero forecast link", () => {
  const sources = {
    camera_url: "https://www.earthcam.com/usa/hawaii/waikiki/beach/",
    cam_thumbnail_url: "/still.jpg",
    web_cam_unavailable: true,
  };

  it("nofollow on the ?tab=forecast link", () => {
    render(<ZineHero beach={createMockBeach({ name: "Waikiki Canoes" })} sources={sources} />);

    const link = screen.getByRole("link", { name: "View forecast" });
    expect(link).toHaveAttribute("href", "?tab=forecast#operational-forecast");
    expect(link).toHaveAttribute("rel", "nofollow");
  });

  it("the in-page #beach-forecast link has no rel", () => {
    render(
      <ZineHero
        beach={createMockBeach({ name: "Waikiki Canoes" })}
        sources={sources}
        forecastSlot={<h2>Waikiki Canoes Surf Forecast</h2>}
      />,
    );

    const link = screen.getByRole("link", { name: "View forecast" });
    expect(link).toHaveAttribute("href", "#beach-forecast");
    expect(link).not.toHaveAttribute("rel");
  });
});

describe("city quick-action pills", () => {
  it("nofollow only on /map? pills", () => {
    render(
      <QuickActionsBar
        links={[
          { label: "San Diego surf map", href: "/map?city=san-diego" },
          { label: "Map", href: "/map" },
          { label: "Tide Guide", href: "/tide/san-diego" },
          { label: "Beginner Spots", href: "/beginner/san-diego" },
        ]}
      />,
    );

    expect(linkTo("/map?city=san-diego")).toHaveAttribute("rel", "nofollow");
    expect(linkTo("/map")).not.toHaveAttribute("rel");
    expect(linkTo("/tide/san-diego")).not.toHaveAttribute("rel");
    expect(linkTo("/beginner/san-diego")).not.toHaveAttribute("rel");
  });

  it("external URL containing /map? stays followed", () => {
    render(
      <QuickActionsBar
        links={[
          { label: "Partner map", href: "https://partner.example.com/map?city=sd" },
          { label: "San Diego surf map", href: "/map?city=san-diego" },
        ]}
      />,
    );

    expect(linkTo("https://partner.example.com/map?city=sd")).not.toHaveAttribute("rel");
    expect(linkTo("/map?city=san-diego")).toHaveAttribute("rel", "nofollow");
  });

  it("non-map links with a query string stay followed", () => {
    render(
      <QuickActionsBar
        links={[
          { label: "Tide Guide", href: "/tide/san-diego?units=metric" },
          { label: "San Diego surf map", href: "/map?city=san-diego" },
        ]}
      />,
    );

    expect(linkTo("/tide/san-diego?units=metric")).not.toHaveAttribute("rel");
    expect(linkTo("/map?city=san-diego")).toHaveAttribute("rel", "nofollow");
  });
});

describe("beginner city quick links", () => {
  it("nofollow only on /map? pills", () => {
    const cityEditorial = {
      id: "e1",
      citySlug: "wrightsville-beach",
      stateSlug: "nc",
      cityName: "Wrightsville Beach",
      regionLabel: "North Carolina",
      description: [],
      sessionTiming: [],
      quickLinks: [
        { label: "Scan the map", href: "/map?search=wrightsville%20beach" },
        { label: "Tide guide", href: "/tide/wrightsville-beach" },
      ],
      planningChecklist: [],
    } as BeginnerCityEditorial;

    render(
      <BeginnerHero
        cityName="Wrightsville Beach"
        regionLabel="North Carolina"
        totalBeaches={3}
        conditionsBadge={null}
        cityEditorial={cityEditorial}
      />,
    );

    const mapPill = screen.getByRole("link", { name: "Scan the map" });
    expect(mapPill.getAttribute("href")).toMatch(/^\/map\?search=wrightsville/);
    expect(mapPill).toHaveAttribute("rel", "nofollow");
    expect(linkTo("/tide/wrightsville-beach")).not.toHaveAttribute("rel");
  });
});

describe("SEO funnel links", () => {
  it("next steps: nofollow only on the /map? step", () => {
    render(
      <SeoFunnelNextSteps
        title="Plan a California surf session"
        description="Choose a city, then the map."
        steps={[
          { label: "Browse cities", href: "#surf-cities", description: "Cities." },
          { label: "Open the map", href: "/map?search=California", description: "Map." },
          { label: "Water temperature", href: "/water-temp/ca", description: "Gear." },
        ]}
      />,
    );

    expect(linkTo("/map?search=California")).toHaveAttribute("rel", "nofollow");
    expect(linkTo("#surf-cities")).not.toHaveAttribute("rel");
    expect(linkTo("/water-temp/ca")).not.toHaveAttribute("rel");
  });

  it("internal link cluster: nofollow only on the /map? link", () => {
    render(
      <InternalLinkCluster
        title="Keep planning"
        links={[
          { label: "Open Quiver map", href: "/map?search=Ventura", kind: "map" },
          { label: "Map", href: "/map", kind: "map" },
          { label: "Ventura tides", href: "/tide/ventura", kind: "tide" },
        ]}
      />,
    );

    expect(linkTo("/map?search=Ventura")).toHaveAttribute("rel", "nofollow");
    expect(linkTo("/map")).not.toHaveAttribute("rel");
    expect(linkTo("/tide/ventura")).not.toHaveAttribute("rel");
  });

  it("nearby spots: nofollow only on the /map? spot", () => {
    render(
      <NearbySpots
        spots={[
          { label: "Ventura Pier", href: "/map?search=Ventura%20Pier" },
          { label: "C Street", href: "/ca/ventura/c-street" },
        ]}
      />,
    );

    const mapSpot = screen.getByRole("link", { name: "Ventura Pier" });
    expect(mapSpot.getAttribute("href")).toMatch(/^\/map\?search=Ventura/);
    expect(mapSpot).toHaveAttribute("rel", "nofollow");
    expect(linkTo("/ca/ventura/c-street")).not.toHaveAttribute("rel");
  });
});
