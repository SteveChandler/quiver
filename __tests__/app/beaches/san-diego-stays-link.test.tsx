import { render, screen } from "@testing-library/react";
import { BeachStay22Link, SanDiegoStaysLink } from "@/components/affiliates/stay22-lodging";
import { getBeachStay22Href, getStay22BeachGap } from "@/lib/affiliates/stay22";

const sanDiego = { country: "usa", state: "ca", city: "san-diego" };

describe("San Diego lodging pilot", () => {
  const original = process.env.STAY22_SAN_DIEGO_PILOT_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.STAY22_SAN_DIEGO_PILOT_ENABLED;
    else process.env.STAY22_SAN_DIEGO_PILOT_ENABLED = original;
  });

  it.each([undefined, "false", "1"])("fails closed when the flag is %s", (flag) => {
    if (flag === undefined) delete process.env.STAY22_SAN_DIEGO_PILOT_ENABLED;
    else process.env.STAY22_SAN_DIEGO_PILOT_ENABLED = flag;
    const { container } = render(<SanDiegoStaysLink params={sanDiego} />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    { ...sanDiego, city: "oceanside" },
    { ...sanDiego, state: "tx" },
    { ...sanDiego, country: "mexico" },
  ])("does not render for %j", (params) => {
    process.env.STAY22_SAN_DIEGO_PILOT_ENABLED = "true";
    const { container } = render(<SanDiegoStaysLink params={params} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders one disclosed same-tab link with the exact verified public-destination Allez link", () => {
    process.env.STAY22_SAN_DIEGO_PILOT_ENABLED = "true";
    const { container } = render(<SanDiegoStaysLink params={sanDiego} />);
    const link = screen.getByRole("link", { name: "Find stays in San Diego" });
    expect(link).toHaveAttribute("href", "https://booking.stay22.com/quiver/gF5bZsshpt");
    expect(link).toHaveAttribute("rel", "sponsored noreferrer");
    expect(link).not.toHaveAttribute("target");
    expect(screen.getByText("Quiver may earn a commission if you book through this link.")).toBeVisible();
    expect(screen.getByText("Stay nearby")).toBeVisible();
    expect(container.querySelector("script, iframe, link, img")).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});

describe("Public beach lodging link", () => {
  const flagName = "STAY22_BEACH_LINKS_ENABLED";
  const original = process.env[flagName];
  const mission = {
    slug: "mission-beach", city: "San Diego", state: "CA", country: "USA",
    lat: 32.7707, lon: -117.2529, is_private: false, deleted_at: null,
  };

  beforeEach(() => { process.env[flagName] = "true"; });

  afterEach(() => {
    if (original === undefined) delete process.env[flagName];
    else process.env[flagName] = original;
  });

  it("renders one disclosed link built from the beach coordinates", () => {
    const { container } = render(<BeachStay22Link beach={mission} />);
    const link = screen.getByRole("link", { name: "Find stays in San Diego" });
    const url = new URL(link.getAttribute("href")!);
    expect(url.origin + url.pathname).toBe("https://www.stay22.com/allez/roam");
    expect(url.searchParams.get("aid")).toBe("quiver");
    expect(url.searchParams.get("lat")).toBe("32.77070");
    expect(url.searchParams.get("lng")).toBe("-117.25290");
    expect(url.searchParams.get("address")).toBe("San Diego, CA, United States");
    expect(url.searchParams.getAll("campaign")).toEqual(["beach", "mission_beach"]);
    expect(link).toHaveAttribute("rel", "sponsored noreferrer");
    expect(link).not.toHaveAttribute("target");
    expect(screen.getByText("Stay nearby")).toBeVisible();
    expect(screen.getByText("Quiver may earn a commission if you book through this link.")).toBeVisible();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(container.querySelector("script, iframe, link, img")).toBeNull();
  });

  it.each([
    ["Mexico", { slug: "k38", city: "Rosarito", state: "Baja California", country: "Mexico", lat: 32.2553, lon: -116.9781 }, "Rosarito, Baja California, Mexico"],
    ["Puerto Rico", { slug: "inches-patillas-pr", city: "Patillas", state: "PR", country: "USA", lat: 17.973, lon: -65.962 }, "Patillas, PR, United States"],
    ["Canada", { slug: "cox-bay", city: "Tofino", state: "BC", country: "Canada", lat: 49.1023, lon: -125.8747 }, "Tofino, BC, Canada"],
  ])("renders for a %s beach", (_country, fields, address) => {
    render(<BeachStay22Link beach={{ ...mission, ...fields }} />);
    const link = screen.getByRole("link", { name: `Find stays in ${fields.city}` });
    expect(new URL(link.getAttribute("href")!).searchParams.get("address")).toBe(address);
  });

  it.each([undefined, "false", "1", "TRUE"])("is off when the flag is %s", (flag) => {
    if (flag === undefined) delete process.env[flagName];
    else process.env[flagName] = flag;
    const { container } = render(<BeachStay22Link beach={mission} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("ignores the retired pilot flag", () => {
    delete process.env[flagName];
    process.env.STAY22_BEACH_PILOT_ENABLED = "true";
    const { container } = render(<BeachStay22Link beach={mission} />);
    delete process.env.STAY22_BEACH_PILOT_ENABLED;
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["private", { is_private: true }, "not_public"],
    ["deleted", { deleted_at: "2026-12-01" }, "not_public"],
    ["no slug", { slug: null }, "bad_slug"],
    ["unsafe slug", { slug: "Mission Beach?x=1" }, "bad_slug"],
    ["no city", { city: "  " }, "no_city"],
    ["no country", { country: null }, "unknown_country"],
    ["unlisted country", { country: "France" }, "unknown_country"],
    ["no coordinates", { lat: null, lon: null }, "bad_coordinates"],
    ["zero coordinates", { lat: 0, lon: 0 }, "bad_coordinates"],
    ["not a number", { lat: Number.NaN }, "bad_coordinates"],
    ["out of range", { lat: 132.7 }, "bad_coordinates"],
    ["coordinates in another country", { lat: 48.85, lon: 2.35 }, "coordinates_outside_country"],
    ["Mexico row with US coordinates", { country: "Mexico", lat: 45.5, lon: -122.6 }, "coordinates_outside_country"],
  ])("fails closed for a beach that is %s", (_name, fields, gap) => {
    const beach = { ...mission, ...fields };
    expect(getStay22BeachGap(beach)).toBe(gap);
    expect(getBeachStay22Href(beach)).toBeNull();
    const { container } = render(<BeachStay22Link beach={beach} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("maps a clean beach with no gap", () => {
    expect(getStay22BeachGap(mission)).toBeNull();
  });
});
