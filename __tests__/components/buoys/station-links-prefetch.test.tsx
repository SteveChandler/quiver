jest.mock("@/lib/services/wave-stations", () => ({ getNearbyStations: jest.fn() }));
jest.mock("@/lib/tide-stations/prune", () => ({ isTideStationKept: () => true }));
// Expose Link's prefetch prop so the station-to-station prefetch policy is assertable.
jest.mock("next/link", () => {
  const React = require("react");
  return React.forwardRef(function MockLink({ href, prefetch, children, ...rest }: any, ref: any) {
    return React.createElement("a", { ...rest, ref, href, "data-prefetch": String(prefetch) }, children);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";

import { NearbyBuoys, TideStationSlot } from "@/components/buoys/station-sections";
import { NearbyBuoysSlot } from "@/components/tide-stations/nearby-buoys-slot";
import type { NearbyBuoy } from "@/lib/buoy-pages/station-page-data";
import { getNearbyStations } from "@/lib/services/wave-stations";

describe("links between station pages do not prefetch", () => {
  it("buoy page: nearby buoy links", () => {
    const item = {
      station: { id: "ndbc:46225", slug: "torrey-pines-outer-ca-46225", name: "Torrey Pines Outer" },
      distanceKm: 12,
      latest: null,
      status: "offline",
    } as unknown as NearbyBuoy;
    render(<NearbyBuoys items={[item]} />);
    expect(screen.getByRole("link", { name: "Torrey Pines Outer" })).toHaveAttribute("data-prefetch", "false");
  });

  it("buoy page: nearest tide station link", () => {
    render(<TideStationSlot tideStation={{ slug: "la-jolla-ca-9410230", name: "La Jolla", distanceKm: 4 }} />);
    expect(screen.getByRole("link", { name: "La Jolla" })).toHaveAttribute("data-prefetch", "false");
  });

  it("tide page: nearby buoy links", async () => {
    (getNearbyStations as jest.Mock).mockResolvedValue([
      { id: "ndbc:46254", slug: "scripps-nearshore-ca-46254", name: "Scripps Nearshore", distance_km: 3.1 },
    ]);
    const element = await NearbyBuoysSlot({ lat: 32.87, lon: -117.26 });
    render(element!);
    expect(screen.getByRole("link", { name: /Scripps Nearshore/ })).toHaveAttribute("data-prefetch", "false");
  });

  it("tide page: reference and nearby tide station links", () => {
    const page = readFileSync(join(process.cwd(), "app/tides/station/[slug]/page.tsx"), "utf8");
    expect(page).toContain("<Link href={tideStationPath(reference.slug)} prefetch={false}");
    expect(page).toContain("<Link href={tideStationPath(nearby.slug)} prefetch={false}");
  });
});
