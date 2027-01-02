import { render, screen } from "@testing-library/react";

import { getAllBeachLocations } from "@/actions/beach/beach-location-list-actions";
import MexicoStatePage from "@/app/beaches/mexico/[state]/page";

jest.mock("@/actions/beach/beach-location-list-actions", () => ({
  getAllBeachLocations: jest.fn(),
}));

const mockGetAllBeachLocations = jest.mocked(getAllBeachLocations);

async function renderState(state: string): Promise<void> {
  render(await MexicoStatePage({ params: Promise.resolve({ state }) }));
}

// These beaches sit under noindex municipio hubs; the indexed state page is
// their crawl path.
describe("Mexico state page beach links", () => {
  beforeEach(() => {
    mockGetAllBeachLocations.mockResolvedValue({
      success: true,
      data: [
        { country: "Mexico", state: "Baja California", city: "Emiliano Zapata" },
        { country: "Mexico", state: "Baja California", city: "Popotla" },
        { country: "Mexico", state: "Baja California Sur", city: "Municipio de Comondú" },
        { country: "Mexico", state: "Baja California Sur", city: "Municipio de Los Cabos" },
      ],
    } as Awaited<ReturnType<typeof getAllBeachLocations>>);
  });

  it("links Punta Hughes and Migrino from Baja California Sur", async () => {
    await renderState("baja-california-sur");

    expect(screen.getByRole("link", { name: "Punta Hughes surf report" })).toHaveAttribute(
      "href",
      "/mexico/baja-california-sur/municipio-de-comondu/punta-hughes",
    );
    expect(screen.getByRole("link", { name: "Migrino surf report" })).toHaveAttribute(
      "href",
      "/mexico/baja-california-sur/municipio-de-los-cabos/migrino",
    );
    expect(screen.queryByRole("link", { name: "Alfonsos surf report" })).not.toBeInTheDocument();
  });

  it("links Playa San Ramon from Baja California and keeps the other featured beaches", async () => {
    await renderState("baja-california");

    expect(screen.getByRole("link", { name: "Playa San Ramon surf report" })).toHaveAttribute(
      "href",
      "/mexico/baja-california/emiliano-zapata/playa-san-ramon",
    );
    expect(screen.getByRole("link", { name: "Alfonsos surf report" })).toHaveAttribute(
      "href",
      "/mexico/baja-california/popotla/alfonsos",
    );
    expect(screen.queryByRole("link", { name: "Migrino surf report" })).not.toBeInTheDocument();
  });

  it.each([
    ["guerrero", "Guerrero", "Puerto Marques", "Revolcadero surf report", "/mexico/guerrero/puerto-marques/revolcadero"],
    ["nayarit", "Nayarit", "Chacala", "La Caleta (Chacala) surf report", "/mexico/nayarit/chacala/la-caleta-chacala"],
    ["nayarit", "Nayarit", "Playa Novillero", "Playa Novillero surf report", "/mexico/nayarit/playa-novillero/playa-novillero"],
  ])("links the isolated beach from %s without a Baja heading (%s, %s)", async (slug, state, city, name, href) => {
    mockGetAllBeachLocations.mockResolvedValue({
      success: true,
      data: [{ country: "Mexico", state, city }],
    } as Awaited<ReturnType<typeof getAllBeachLocations>>);

    await renderState(slug);

    expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    expect(screen.getByRole("heading", { name: "Featured surf guides" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Featured Baja surf guides" })).not.toBeInTheDocument();
  });

  it("shows no featured Baja links on a state outside the featured list", async () => {
    mockGetAllBeachLocations.mockResolvedValue({
      success: true,
      data: [
        { country: "Mexico", state: "Baja California", city: "Popotla" },
        { country: "Mexico", state: "Jalisco", city: "Puerto Vallarta" },
      ],
    } as Awaited<ReturnType<typeof getAllBeachLocations>>);

    await renderState("jalisco");

    expect(screen.getByRole("link", { name: "Puerto Vallarta" })).toHaveAttribute(
      "href",
      "/mexico/jalisco/puerto-vallarta",
    );
    expect(
      screen.queryByRole("heading", { name: "Featured Baja surf guides" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Alfonsos surf report" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Punta Hughes surf report" })).not.toBeInTheDocument();
  });

  it("keeps the beach links when the location list fails to load", async () => {
    mockGetAllBeachLocations.mockResolvedValue({
      success: false,
      error: "boom",
    } as Awaited<ReturnType<typeof getAllBeachLocations>>);

    await renderState("baja-california-sur");

    expect(screen.getByRole("link", { name: "Punta Hughes surf report" })).toBeInTheDocument();
  });
});
