import { render, screen } from "@testing-library/react";
import { BeachStay22Link, SanDiegoStaysLink } from "@/components/affiliates/stay22-lodging";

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

describe("Public beach lodging pilot", () => {
  const flagName = "STAY22_BEACH_PILOT_ENABLED";
  const original = process.env[flagName];
  const mission = "/ca/san-diego/mission-beach";

  beforeEach(() => { process.env[flagName] = "true"; });

  afterEach(() => {
    if (original === undefined) delete process.env[flagName];
    else process.env[flagName] = original;
  });

  it.each([
    [mission, "San Diego", "KIzvFkM6jx"],
    ["/ca/san-diego/pacific-beach", "San Diego", "WYMHgiMs4C"],
    ["/ca/san-clemente/san-onofre-state-beach", "San Clemente", "zQ0Qm390dd"],
    ["/ca/san-clemente/church", "San Clemente", "F6SUstLfvp"],
    ["/ca/huntington-beach/huntington-beach-pier", "Huntington Beach", "X5TSshSRrN"],
  ])("renders exactly one disclosed link on %s", (path, city, linkId) => {
    const { container } = render(<BeachStay22Link path={path} isPrivate={false} deletedAt={null} />);
    const link = screen.getByRole("link", { name: `Find stays in ${city}` });
    expect(link).toHaveAttribute("href", `https://booking.stay22.com/quiver/${linkId}`);
    expect(link).toHaveAttribute("rel", "sponsored noreferrer");
    expect(link).not.toHaveAttribute("target");
    expect(screen.getByText("Quiver may earn a commission if you book through this link.")).toBeVisible();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(container.querySelector("script, iframe, link, img")).toBeNull();
  });

  it.each([
    [mission, true, null],
    [mission, undefined, null],
    [mission, false, undefined],
    [mission, false, "2026-12-01"],
    ["/ca/san-diego/tourmaline", false, null],
    ["/ca/san-diego/mission-beach/tides", false, null],
    ["/wa/pacific-beach/pacific-beach", false, null],
  ])("fails closed outside approved public scope (%s, %s, %s)", (path, isPrivate, deletedAt) => {
    const { container } = render(<BeachStay22Link path={path} isPrivate={isPrivate} deletedAt={deletedAt} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("does not render when the beach flag is off", () => {
    delete process.env[flagName];
    const { container } = render(<BeachStay22Link path={mission} isPrivate={false} deletedAt={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
