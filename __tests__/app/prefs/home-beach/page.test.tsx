import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import HomeBeachPicker from "@/app/prefs/home-beach/page";
import { getPopularBeaches, saveHomeBeach } from "@/app/prefs/home-beach/actions";

jest.mock("@/app/prefs/home-beach/actions", () => ({
  saveHomeBeach: jest.fn(),
  getPopularBeaches: jest.fn(),
  getNearbyBeaches: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: (key: string) => (key === "token" ? "signed-token" : null) }),
}));
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
const mockTrack = jest.fn();
jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: mockTrack }),
}));

const beacons = { id: "beacons", name: "Beacons", slug: "beacons", city: "Encinitas", state: "CA" };
const grandview = { id: "grandview", name: "Grandview Beach", slug: "grandview", city: "Encinitas", state: "CA" };

function searchCalls(fetchMock: jest.Mock): unknown[][] {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/beaches/search"));
}

describe("prefs home break picker search (#889)", () => {
  const originalFetch = global.fetch;
  const originalGeolocation = (global.navigator as Navigator & { geolocation?: Geolocation }).geolocation;

  beforeEach(() => {
    jest.clearAllMocks();
    (getPopularBeaches as jest.Mock).mockResolvedValue([]);
    (saveHomeBeach as jest.Mock).mockResolvedValue({ success: true });
    Object.defineProperty(global.navigator, "geolocation", { configurable: true, value: undefined });
    delete (global.navigator as unknown as Record<string, unknown>).geolocation;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    Object.defineProperty(global.navigator, "geolocation", { configurable: true, value: originalGeolocation });
  });

  it("searches through the shared search API, heads a place, and saves the picked beach ID with no new search", async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [beacons, grandview],
        place: { label: "Leucadia, Encinitas, CA", kind: "alias", count: 2 },
        suggestion: null,
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<HomeBeachPicker />);

    fireEvent.change(screen.getByPlaceholderText("Search beaches..."), { target: { value: "Leucadia" } });
    expect(await screen.findByText("Pick a break in Leucadia, Encinitas, CA · 2")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/beaches/search?query=Leucadia");
    expect(saveHomeBeach).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Grandview Beach/ }));
    await waitFor(() => expect(saveHomeBeach).toHaveBeenCalledWith("signed-token", "grandview"));
    expect(await screen.findByText("Done!")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(searchCalls(fetchMock)).toHaveLength(1);
    expect(mockTrack).toHaveBeenCalledWith("beach_search", expect.objectContaining({
      metadata: expect.objectContaining({ source: "prefs_home_beach", picked: true }),
    }));
  });

  it("shows a failed search as an error, never as no beaches found", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }) as unknown as typeof fetch;
    render(<HomeBeachPicker />);

    fireEvent.change(screen.getByPlaceholderText("Search beaches..."), { target: { value: "San Diego" } });
    expect(await screen.findByTestId("prefs-beach-search-error")).toHaveTextContent("Couldn't search right now.");
    expect(screen.queryByText(/No beaches found/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No breaks/)).not.toBeInTheDocument();
  });
});
