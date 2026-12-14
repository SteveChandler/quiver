import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HomeBeachStep } from "@/components/onboarding/steps/home-beach-step";
import { useOnboardingStore } from "@/store/onboarding-store";

jest.mock("@/store/onboarding-store");
const mockUseOnboardingStore = useOnboardingStore as unknown as jest.Mock;

const mockTrack = jest.fn();
jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: mockTrack }),
}));
jest.mock("@/hooks/use-reduced-motion", () => ({ useReducedMotion: () => true }));

const beacons = { id: "beacons", name: "Beacons", slug: "beacons", city: "Encinitas", state: "CA" };
const grandview = { id: "grandview", name: "Grandview Beach", slug: "grandview", city: "Encinitas", state: "CA" };

function searchCalls(fetchMock: jest.Mock): unknown[][] {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/beaches/search"));
}

function settledSearchEvents(): unknown[][] {
  return mockTrack.mock.calls.filter(([name]) => name === "beach_search");
}

describe("HomeBeachStep search (#889)", () => {
  const originalFetch = global.fetch;
  const originalGeolocation = (global.navigator as Navigator & { geolocation?: Geolocation }).geolocation;
  const updateData = jest.fn();
  const nextStep = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseOnboardingStore.mockReturnValue({ data: {}, updateData, nextStep });
    Object.defineProperty(global.navigator, "geolocation", { configurable: true, value: undefined });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    Object.defineProperty(global.navigator, "geolocation", { configurable: true, value: originalGeolocation });
  });

  it("heads a place's breaks with Pick a break in, and a pick sends no further search", async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [beacons, grandview],
        place: { label: "Leucadia, Encinitas, CA", kind: "alias", count: 2 },
        suggestion: null,
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<HomeBeachStep />);

    fireEvent.change(screen.getByLabelText("Search for your beach"), { target: { value: "Leucadia" } });
    expect(await screen.findByText("Pick a break in Leucadia, Encinitas, CA · 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(updateData).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Grandview Beach/ }));
    expect(updateData).toHaveBeenCalledWith(expect.objectContaining({ homeBeachId: "grandview" }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(searchCalls(fetchMock)).toHaveLength(1);
    expect(settledSearchEvents()).toEqual([
      ["beach_search", expect.objectContaining({
        metadata: expect.objectContaining({ source: "onboarding_home_beach", picked: true, result_state: "results" }),
      })],
    ]);
  });

  it("shows a failed search as an error, not as no match", async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<HomeBeachStep />);

    fireEvent.change(screen.getByLabelText("Search for your beach"), { target: { value: "San Diego" } });
    expect(await screen.findByTestId("onboarding-beach-search-error")).toHaveTextContent("Couldn't search right now.");
    expect(screen.queryByText(/No breaks/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Beach search failed/)).not.toBeInTheDocument();

    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [beacons], place: null, suggestion: null }) });
    fireEvent.click(screen.getByRole("button", { name: "Try the search again" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Beacons/ })).toBeInTheDocument());
    expect(searchCalls(fetchMock)).toHaveLength(2);
  });

  it("offers Did you mean and keeps the typed text", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [], place: null, suggestion: { text: "Stinson Beach", kind: "beach" } }),
    }) as unknown as typeof fetch;
    render(<HomeBeachStep />);

    const input = screen.getByLabelText("Search for your beach");
    fireEvent.change(input, { target: { value: "Stensin beach" } });
    expect(await screen.findByTestId("onboarding-beach-search-suggestion")).toHaveTextContent("Did you mean Stinson Beach?");
    expect(input).toHaveValue("Stensin beach");
  });

  it("draws no empty cream box before the search state is known", async () => {
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch;
    const { container } = render(<HomeBeachStep />);
    const creamBox = (): Element | null => container.querySelector('[class*="bg-[#F4EBD8]"]');

    fireEvent.change(screen.getByLabelText("Search for your beach"), { target: { value: "Le" } });
    expect(creamBox()).toBeNull();

    // Once the debounced search runs, the loading rows sit in the box.
    expect(await screen.findByTestId("onboarding-beach-search-loading")).toBeInTheDocument();
    expect(creamBox()).not.toBeNull();
  });
});
