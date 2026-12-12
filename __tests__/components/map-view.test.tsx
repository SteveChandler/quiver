import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MapView, resolveViewedMapTimezone } from "@/components/map-view";
import type { Beach } from "@/types/database";

const mockLoadNearbyBeaches = jest.fn();
const mockRouterReplace = jest.fn();
const mockRouterPush = jest.fn();
const mockSetSearchQuery = jest.fn();
const mockSetSelectedBeach = jest.fn();
const mockGetUserLocation = jest.fn();
let mockIsMobile = false;
let mockSearchParams = new URLSearchParams();
let mockGeolocationLoading = false;
let mockUserLocation: { lat: number; lon: number } | null = {
  lat: 32.7702,
  lon: -117.2525,
};
let mockUsingDefaultLocation = true;
let mockBeachLoading = false;
let mockHomeBeach: { lat: number; lon: number } | null = null;
let mockProfileLoading = true;
let mockFilteredBeaches: Beach[] = [];
let mockSelectedBeach: Beach | null = null;
let mockResultsQuery = "";
let mockSearchQuery = "";
let mockFilters = { beginnerFriendly: false, breakTypes: new Set<string>() };
const mockCustomSpots = [
  {
    id: "spot-1",
    name: "Public Peak",
    lat: 32.75,
    lon: -117.25,
    nearestBeachId: null,
    visibility: "public",
  },
];

jest.mock("next/navigation", () => ({
  usePathname: () => "/map",
  useRouter: () => ({ replace: mockRouterReplace, push: mockRouterPush }),
  useSearchParams: () => mockSearchParams,
}));

jest.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => mockIsMobile,
}));

jest.mock("@/context/profile-context", () => ({
  useProfileContext: () => ({
    profile: null,
    homeBeach: mockHomeBeach,
    isLoading: mockProfileLoading,
    error: null,
    updateProfile: jest.fn(),
    refreshProfile: jest.fn(),
  }),
}));

jest.mock("@/hooks/use-geolocation", () => ({
  useGeolocation: () => ({
    userLocation: mockUserLocation,
    locationError: null,
    usingDefaultLocation: mockUsingDefaultLocation,
    hasTimedOut: false,
    loading: mockGeolocationLoading,
    getUserLocation: mockGetUserLocation,
    useDefaultLocation: jest.fn(),
  }),
}));

jest.mock("@/hooks/use-beach-search", () => ({
  useBeachSearch: () => ({
    filteredBeaches: mockFilteredBeaches,
    resultsQuery: mockResultsQuery,
    loading: mockBeachLoading,
    searchQuery: mockSearchQuery,
    selectedBeach: mockSelectedBeach,
    filters: mockFilters,
    loadBeaches: jest.fn(),
    loadNearbyBeaches: mockLoadNearbyBeaches,
    setSearchQuery: mockSetSearchQuery,
    clearSearch: jest.fn(),
    setSelectedBeach: mockSetSelectedBeach,
    toggleBeginnerFriendly: jest.fn(),
    toggleBreakType: jest.fn(),
    clearAllFilters: jest.fn(),
  }),
}));

jest.mock("@/hooks/use-custom-spots", () => ({
  useCustomSpots: () => ({
    customSpots: mockCustomSpots,
    loading: false,
  }),
}));

const mockTrackMapEvent = jest.fn();
const mockTrackQrRendered = jest.fn();
let lastMapContentProps: Record<string, unknown> = {};

jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: mockTrackMapEvent }),
}));

jest.mock("@/lib/analytics/app-handoff-tracking", () => ({
  trackAppHandoffQrRendered: (...args: unknown[]) => mockTrackQrRendered(...args),
}));

jest.mock("qrcode.react", () => ({
  QRCodeSVG: ({
    value,
    "data-testid": dataTestId,
  }: {
    value: string;
    "data-testid"?: string;
  }) => <svg data-testid={dataTestId} data-value={value} />,
}));

jest.mock("@/components/map/map-content", () => ({
  MapContent: (props: Record<string, unknown>) => {
    const {
      autoNavigateOnMarkerClick,
      customSpots,
      loading,
      showSwellField,
      swellTimelineSteps,
      swellTimelineMode,
      viewTimezone,
    } = props;
    lastMapContentProps = props;
    return (
    <div
      data-auto-navigate-on-marker-click={String(autoNavigateOnMarkerClick)}
      data-custom-spot-count={String((customSpots as unknown[] | undefined)?.length ?? 0)}
      data-loading={String(loading)}
      data-show-swell-field={String(showSwellField)}
      data-swell-timeline-steps={(swellTimelineSteps as string[] | undefined)?.join(",") ?? ""}
      data-swell-timeline-mode={String(swellTimelineMode)}
      data-view-timezone={String(viewTimezone)}
      data-testid="map-content"
    />
    );
  },
}));

describe("MapView", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsMobile = false;
    mockSearchParams = new URLSearchParams();
    mockGeolocationLoading = false;
    mockUserLocation = { lat: 32.7702, lon: -117.2525 };
    mockUsingDefaultLocation = true;
    mockBeachLoading = false;
    mockHomeBeach = null;
    mockProfileLoading = true;
    mockFilteredBeaches = [];
    mockSelectedBeach = null;
    mockResultsQuery = "";
    mockSearchQuery = "";
    mockFilters = { beginnerFriendly: false, breakTypes: new Set<string>() };
    lastMapContentProps = {};
    try {
      window.localStorage.clear();
    } catch {
      // ignore
    }
  });

  it("enables the swell field by default", () => {
    render(<MapView />);

    expect(screen.getByTestId("swell-field-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Hide swell field" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("map-content")).toHaveAttribute(
      "data-show-swell-field",
      "true",
    );
    expect(screen.getByTestId("map-content")).toHaveAttribute(
      "data-custom-spot-count",
      "1",
    );
    expect(screen.queryByTestId("view-mode-list")).not.toBeInTheDocument();
  });

  it("dismisses the location prompt when Use Near Me is requested", async () => {
    const user = userEvent.setup();
    render(<MapView />);

    expect(lastMapContentProps.locationDeniedPromptDismissed).toBe(false);

    await user.click(screen.getByRole("button", { name: "Use Near Me" }));

    expect(lastMapContentProps.locationDeniedPromptDismissed).toBe(true);
    expect(mockGetUserLocation).toHaveBeenCalledWith(true);
  });

  it("resolves viewed timezone from selected beach, explored beaches, then region", () => {
    const honolulu = {
      id: "honolulu",
      lat: 21.28,
      lon: -157.85,
      timezone: "Pacific/Honolulu",
    } as Beach;
    const sanDiego = {
      id: "san-diego",
      lat: 32.75,
      lon: -117.25,
      timezone: "America/Los_Angeles",
    } as Beach;
    expect(
      resolveViewedMapTimezone({
        selectedBeach: sanDiego,
        loadedBeaches: [honolulu, sanDiego],
        viewCenter: { lat: 21.29, lon: -157.86 },
      }),
    ).toBe("America/Los_Angeles");
    expect(
      resolveViewedMapTimezone({
        selectedBeach: null,
        loadedBeaches: [honolulu, sanDiego],
        viewCenter: { lat: 21.29, lon: -157.86 },
      }),
    ).toBe("Pacific/Honolulu");
  });

  it("enables the expandable local-time timeline for the public map", () => {
    render(<MapView />);

    expect(screen.getByTestId("map-content")).toHaveAttribute(
      "data-swell-timeline-mode",
      "expandable-hourly",
    );
    expect(screen.getByTestId("map-content")).toHaveAttribute("data-swell-timeline-steps", "");
  });

  it("commands once per search query while result reorders remain presentation-only", async () => {
    const alaMoana = {
      id: "ala-moana",
      name: "Ala Moana Bowls",
      lat: 21.28,
      lon: -157.85,
      timezone: "Pacific/Honolulu",
    } as Beach;
    const queens = {
      id: "queens",
      name: "Queens",
      lat: 21.27,
      lon: -157.83,
      timezone: "Pacific/Honolulu",
    } as Beach;
    mockSearchQuery = "south shore";
    mockResultsQuery = "south shore";
    mockFilteredBeaches = [alaMoana];
    const { rerender } = render(<MapView />);

    await waitFor(() => {
      expect((lastMapContentProps.cameraCommand as { source: string }).source)
        .toBe("search");
    });
    expect(screen.getByTestId("map-content")).toHaveAttribute(
      "data-view-timezone",
      "Pacific/Honolulu",
    );
    const firstSearchCommand = lastMapContentProps.cameraCommand as {
      id: number;
      source: string;
    };

    mockFilteredBeaches = [queens];
    rerender(<MapView />);
    expect(lastMapContentProps.cameraCommand).toBe(firstSearchCommand);

    mockSearchQuery = "waikiki";
    mockResultsQuery = "waikiki";
    rerender(<MapView />);
    await waitFor(() => {
      expect((lastMapContentProps.cameraCommand as { id: number }).id)
        .toBeGreaterThan(firstSearchCommand.id);
    });
    expect((lastMapContentProps.cameraCommand as { source: string }).source)
      .toBe("search");

    act(() => {
      (lastMapContentProps.onBeachSelect as (beach: Beach) => void)(queens);
    });
    expect((lastMapContentProps.cameraCommand as { source: string }).source)
      .toBe("pin");
  });

  it("waits for results from the current query before issuing a search camera command", async () => {
    const missionBeach = {
      id: "mission-beach",
      name: "Mission Beach",
      lat: 32.7702,
      lon: -117.2525,
    } as Beach;
    const waikiki = {
      id: "waikiki",
      name: "Waikiki",
      lat: 21.2767,
      lon: -157.8263,
    } as Beach;

    mockSearchQuery = "waikiki";
    mockResultsQuery = "mission beach";
    mockFilteredBeaches = [missionBeach];
    const { rerender } = render(<MapView />);

    expect(
      (lastMapContentProps.cameraCommand as { source?: string } | null)?.source,
    ).not.toBe("search");

    mockResultsQuery = "waikiki";
    mockFilteredBeaches = [waikiki];
    rerender(<MapView />);

    await waitFor(() => {
      expect(lastMapContentProps.cameraCommand).toMatchObject({
        source: "search",
        center: { lat: 21.2767, lon: -157.8263 },
      });
    });
  });

  it("keeps town options open after the search hook highlights its first match", async () => {
    const caspar = { id: "caspar", name: "Caspar Beach", lat: 39.36, lon: -123.82 } as Beach;
    const ward = { id: "ward", name: "Ward Avenue Beach", lat: 39.50, lon: -123.79 } as Beach;
    const user = userEvent.setup();
    const { rerender } = render(<MapView />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Fort Bragg" } });
    expect(mockSetSearchQuery).toHaveBeenLastCalledWith("Fort Bragg");
    mockSearchQuery = "Fort Bragg";
    mockFilteredBeaches = [caspar, ward];
    mockSelectedBeach = caspar;
    mockResultsQuery = "Fort Bragg";
    rerender(<MapView />);

    expect(screen.getAllByRole("option")).toHaveLength(2);
    await user.click(screen.getByRole("option", { name: /Ward Avenue Beach/ }));
    expect(mockSetSelectedBeach).toHaveBeenLastCalledWith(ward);
    expect(lastMapContentProps.cameraCommand).toMatchObject({
      source: "pin",
      center: { lat: ward.lat, lon: ward.lon },
    });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("does not offer results that belong to the previous query", () => {
    mockSearchQuery = "Eureka";
    mockResultsQuery = "Fort Bragg";
    mockFilteredBeaches = [{ id: "caspar", name: "Caspar Beach" } as Beach];
    render(<MapView />);
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("keeps search suggestion selection on the map and centers the selected beach", async () => {
    const waikiki = {
      id: "waikiki",
      name: "Waikiki",
      slug: "waikiki",
      city: "Honolulu",
      state: "HI",
      lat: 21.2767,
      lon: -157.8263,
    } as Beach;
    mockSearchQuery = "waikiki";
    mockResultsQuery = "waikiki";
    mockFilteredBeaches = [waikiki];
    const user = userEvent.setup();

    render(<MapView />);
    await user.click(screen.getByRole("option", { name: /Waikiki/i }));

    expect(mockSetSelectedBeach).toHaveBeenCalledWith(waikiki);
    expect(lastMapContentProps.cameraCommand).toMatchObject({
      source: "pin",
      center: { lat: 21.2767, lon: -157.8263 },
    });
    expect(mockRouterPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId("map-search-suggestions")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("waikiki");
  });

  it("uses the final user move center for timezone and background beach loading without recentering", () => {
    mockFilteredBeaches = [
      { id: "sd", lat: 32.75, lon: -117.25, timezone: "America/Los_Angeles" } as Beach,
      { id: "hi", lat: 21.28, lon: -157.85, timezone: "Pacific/Honolulu" } as Beach,
    ];
    render(<MapView />);
    const initialCommand = lastMapContentProps.cameraCommand;
    mockLoadNearbyBeaches.mockClear();

    const report = lastMapContentProps.onUserCameraInteraction as (interaction: {
      action: "pan";
      center: { lat: number; lon: number };
      phase: "start" | "end";
    }) => void;
    act(() => report({
      action: "pan",
      center: { lat: 32.75, lon: -117.25 },
      phase: "start",
    }));
    expect(lastMapContentProps.cameraOwner).toBe("user");
    expect(screen.getByTestId("map-content")).toHaveAttribute(
      "data-view-timezone",
      "UTC",
    );

    act(() => report({
      action: "pan",
      center: { lat: 21.29, lon: -157.86 },
      phase: "end",
    }));
    expect(screen.getByTestId("map-content")).toHaveAttribute(
      "data-view-timezone",
      "Pacific/Honolulu",
    );
    expect(lastMapContentProps.cameraCommand).toBe(initialCommand);
    expect(mockLoadNearbyBeaches).toHaveBeenCalledTimes(1);
    expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(21.29, -157.86, { background: true });
  });

  describe("zoom gestures on the globe (map_globe_intro)", () => {
    const FLAG = "NEXT_PUBLIC_MAP_GLOBE_INTRO_ENABLED";
    const original = process.env[FLAG];
    afterEach(() => {
      if (original === undefined) delete process.env[FLAG];
      else process.env[FLAG] = original;
    });

    function endZoomAt(center: { lat: number; lon: number }): void {
      const report = lastMapContentProps.onUserCameraInteraction as (interaction: {
        action: "zoom";
        center: { lat: number; lon: number };
        phase: "start" | "end";
      }) => void;
      act(() => report({ action: "zoom", center, phase: "start" }));
      act(() => report({ action: "zoom", center, phase: "end" }));
    }

    const huntingtonList = [
      { id: "hb", lat: 33.66, lon: -118.0 } as Beach,
      { id: "np", lat: 33.6, lon: -117.9 } as Beach,
    ];

    it("reloads the beach list when a zoom ends far from it", () => {
      process.env[FLAG] = "true";
      mockFilteredBeaches = huntingtonList;
      render(<MapView />);
      mockLoadNearbyBeaches.mockClear();
      endZoomAt({ lat: 32.7, lon: -117.5 });
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(32.7, -117.5, { background: true });
    });

    it("keeps the beach list when a zoom ends near it", () => {
      process.env[FLAG] = "true";
      mockFilteredBeaches = huntingtonList;
      render(<MapView />);
      mockLoadNearbyBeaches.mockClear();
      endZoomAt({ lat: 33.64, lon: -117.96 });
      expect(mockLoadNearbyBeaches).not.toHaveBeenCalled();
    });

    function endPanAt(center: { lat: number; lon: number }, zoom: number): void {
      const report = lastMapContentProps.onUserCameraInteraction as (interaction: {
        action: "pan";
        center: { lat: number; lon: number };
        phase: "start" | "end";
        zoom?: number;
      }) => void;
      act(() => report({ action: "pan", center, phase: "start" }));
      act(() => report({ action: "pan", center, phase: "end", zoom }));
    }

    it("keeps the beach list when a spin of the planet ends in space", () => {
      process.env[FLAG] = "true";
      mockFilteredBeaches = huntingtonList;
      render(<MapView />);
      mockLoadNearbyBeaches.mockClear();
      endPanAt({ lat: 33.66, lon: -32 }, 1.6);
      expect(mockLoadNearbyBeaches).not.toHaveBeenCalled();
      endPanAt({ lat: 33.7, lon: -118.1 }, 8);
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(33.7, -118.1, { background: true });
    });

    it("still reloads after a far-out pan with the flag off", () => {
      delete process.env[FLAG];
      mockFilteredBeaches = huntingtonList;
      render(<MapView />);
      mockLoadNearbyBeaches.mockClear();
      endPanAt({ lat: 33.66, lon: -32 }, 1.6);
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(33.66, -32, { background: true });
    });

    it("keeps today's zoom behaviour with the flag off", () => {
      delete process.env[FLAG];
      mockFilteredBeaches = huntingtonList;
      render(<MapView />);
      mockLoadNearbyBeaches.mockClear();
      endZoomAt({ lat: 32.7, lon: -117.5 });
      expect(mockLoadNearbyBeaches).not.toHaveBeenCalled();
    });
  });

  describe("clearing the toolbar search", () => {
    const terramar = {
      id: "terramar",
      name: "Terramar",
      lat: 33.0839,
      lon: -117.3137,
    } as Beach;

    it("reloads nearby beaches in the background around the searched camera centre", async () => {
      const user = userEvent.setup();
      mockSearchParams = new URLSearchParams("search=terramar");
      mockSearchQuery = "terramar";
      mockResultsQuery = "terramar";
      mockFilteredBeaches = [terramar];
      render(<MapView />);
      await waitFor(() => {
        expect(lastMapContentProps.cameraCommand).toMatchObject({
          source: "search",
          center: { lat: terramar.lat, lon: terramar.lon },
        });
      });
      mockLoadNearbyBeaches.mockClear();

      await user.click(screen.getByRole("button", { name: "Clear map search" }));

      expect(mockRouterReplace).toHaveBeenCalledWith("/map", { scroll: false });
      expect(mockLoadNearbyBeaches).toHaveBeenCalledTimes(1);
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(
        terramar.lat,
        terramar.lon,
        { background: true },
      );
      expect(mockGetUserLocation).not.toHaveBeenCalled();
    });

    it("anchors on the search camera command rather than an older pan", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<MapView />);
      act(() =>
        (lastMapContentProps.onUserCameraInteraction as (interaction: {
          action: "pan";
          center: { lat: number; lon: number };
          phase: "end";
        }) => void)({
          action: "pan",
          center: { lat: 21.29, lon: -157.86 },
          phase: "end",
        }),
      );

      mockSearchQuery = "terramar";
      mockResultsQuery = "terramar";
      mockFilteredBeaches = [terramar];
      rerender(<MapView />);
      await waitFor(() => {
        expect(lastMapContentProps.cameraCommand).toMatchObject({ source: "search" });
      });
      mockLoadNearbyBeaches.mockClear();

      await user.click(screen.getByRole("button", { name: "Clear map search" }));

      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(
        terramar.lat,
        terramar.lon,
        { background: true },
      );
    });

    it("uses the explored centre after the user pans following a search", async () => {
      const user = userEvent.setup();
      mockSearchQuery = "terramar";
      mockResultsQuery = "terramar";
      mockFilteredBeaches = [terramar];
      render(<MapView />);
      await waitFor(() => {
        expect(lastMapContentProps.cameraCommand).toMatchObject({ source: "search" });
      });
      act(() =>
        (lastMapContentProps.onUserCameraInteraction as (interaction: {
          action: "pan";
          center: { lat: number; lon: number };
          phase: "end";
        }) => void)({
          action: "pan",
          center: { lat: 33.2, lon: -117.4 },
          phase: "end",
        }),
      );
      mockLoadNearbyBeaches.mockClear();

      await user.click(screen.getByRole("button", { name: "Clear map search" }));

      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(33.2, -117.4, {
        background: true,
      });
    });

    it("reloads nearby beaches in the background when the search input is emptied", async () => {
      const user = userEvent.setup();
      mockSearchQuery = "terramar";
      mockResultsQuery = "terramar";
      mockFilteredBeaches = [terramar];
      render(<MapView />);
      await waitFor(() => {
        expect(lastMapContentProps.cameraCommand).toMatchObject({ source: "search" });
      });
      mockLoadNearbyBeaches.mockClear();

      await user.clear(screen.getByRole("combobox", { name: "Search beaches, spots, or cities" }));

      expect(mockSetSearchQuery).toHaveBeenLastCalledWith("");
      expect(mockLoadNearbyBeaches).toHaveBeenCalledTimes(1);
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(terramar.lat, terramar.lon, {
        background: true,
      });
    });

    it("does not reload nearby beaches while the search still has text", async () => {
      const user = userEvent.setup();
      mockSearchQuery = "terramar";
      mockResultsQuery = "terramar";
      mockFilteredBeaches = [terramar];
      render(<MapView />);
      mockLoadNearbyBeaches.mockClear();

      await user.type(screen.getByRole("combobox", { name: "Search beaches, spots, or cities" }), "{backspace}");

      expect(mockSetSearchQuery).toHaveBeenLastCalledWith("terrama");
      expect(mockLoadNearbyBeaches).not.toHaveBeenCalled();
    });

    it("reloads nearby beaches in the background when Clear all drops an active search", async () => {
      const user = userEvent.setup();
      mockSearchParams = new URLSearchParams("search=terramar");
      mockSearchQuery = "terramar";
      mockResultsQuery = "terramar";
      mockFilteredBeaches = [terramar];
      render(<MapView />);
      await waitFor(() => {
        expect(lastMapContentProps.cameraCommand).toMatchObject({ source: "search" });
      });
      mockLoadNearbyBeaches.mockClear();

      await user.click(screen.getByRole("button", { name: "Filters" }));
      await user.click(await screen.findByTestId("map-clear-all"));

      expect(mockRouterReplace).toHaveBeenCalledWith("/map", { scroll: false });
      expect(mockLoadNearbyBeaches).toHaveBeenCalledTimes(1);
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(terramar.lat, terramar.lon, {
        background: true,
      });
    });

    it("keeps the loaded beaches when Clear all only drops filters", async () => {
      const user = userEvent.setup();
      mockFilters = { beginnerFriendly: true, breakTypes: new Set<string>(["reef"]) };
      render(<MapView />);
      mockLoadNearbyBeaches.mockClear();

      await user.click(screen.getByRole("button", { name: "Filters" }));
      await user.click(await screen.findByTestId("map-clear-all"));

      expect(mockLoadNearbyBeaches).not.toHaveBeenCalled();
    });

    it("falls back to the user location only when the map has no view centre", async () => {
      const user = userEvent.setup();
      mockSearchQuery = "zzz";
      mockResultsQuery = "zzz";
      mockFilteredBeaches = [];
      render(<MapView />);
      expect(lastMapContentProps.cameraCommand).toBeNull();
      mockLoadNearbyBeaches.mockClear();

      await user.click(screen.getByRole("button", { name: "Clear map search" }));

      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(32.7702, -117.2525, {
        background: true,
      });
    });
  });

  it("shows the field guide trigger but keeps the panel collapsed on the live map", () => {
    render(<MapView />);

    const fieldGuideToggle = screen.getByTestId("map-field-guide-toggle");
    expect(fieldGuideToggle).toBeInTheDocument();
    expect(fieldGuideToggle.closest('[data-testid="map-toolbar-actions"]')).not.toBeNull();
    expect(screen.queryByTestId("map-learning-panel")).not.toBeInTheDocument();
  });

  it("opens and closes the field guide from the live map trigger", async () => {
    const user = userEvent.setup();
    render(<MapView />);

    const guideTrigger = screen.getByTestId("map-field-guide-toggle");

    await user.click(guideTrigger);

    const panel = screen.getByTestId("map-learning-panel");
    expect(panel).toBeInTheDocument();
    expect(panel.parentElement).toHaveClass("min-h-0", "overflow-hidden");
    expect(panel.parentElement?.parentElement).toHaveClass(
      "grid-rows-[minmax(240px,1fr)_minmax(0,1fr)]",
    );
    expect(
      screen.getByRole("heading", { name: /buoy, wind, tide/i }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Close map field guide" }),
    );

    expect(screen.queryByTestId("map-learning-panel")).not.toBeInTheDocument();
    expect(guideTrigger).toHaveFocus();
  });

  it("renders the interactive buoy wind tide field guide on a shared map", async () => {
    mockSearchParams = new URLSearchParams("share=1");
    const user = userEvent.setup();
    render(<MapView />);

    expect(screen.getByTestId("map-field-guide-toggle")).toBeInTheDocument();
    expect(screen.getByTestId("map-learning-panel")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /buoy, wind, tide/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("map-learning-mode-buoy")).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.click(screen.getByTestId("map-learning-mode-wind"));

    expect(screen.getByTestId("map-learning-mode-wind")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText(/wind decides whether the swell/i)).toBeInTheDocument();
    expect(mockTrackMapEvent).toHaveBeenCalledWith("map_interaction", {
      metadata: {
        action: "filter_change",
        filter: "forecast_literacy_mode:wind",
      },
      debounceMs: 0,
    });

    const windTab = screen.getByTestId("map-learning-mode-wind");
    fireEvent.keyDown(windTab, { key: "ArrowRight" });
    const tideTab = screen.getByTestId("map-learning-mode-tide");
    expect(tideTab).toHaveFocus();
    expect(tideTab).toHaveAttribute("aria-selected", "true");
    expect(tideTab).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "map-learning-tab-tide",
    );

    fireEvent.keyDown(tideTab, { key: "Home" });
    expect(screen.getByTestId("map-learning-mode-buoy")).toHaveFocus();
  });

  it("renders the map field-guide QR as a smart handoff URL", () => {
    mockSearchParams = new URLSearchParams("share=1");
    render(<MapView />);

    const qr = screen.getByTestId("map-learning-smart-qr");
    const value = qr.getAttribute("data-value") ?? "";
    const parsed = new URL(value);

    expect(parsed.pathname).toBe("/app/handoff");
    expect(parsed.searchParams.get("source")).toBe("map_literacy_panel");
    expect(parsed.searchParams.get("surface")).toBe("map");
    expect(parsed.searchParams.get("qr_id")).toBe("map_literacy_field_guide");
    expect(parsed.searchParams.get("target")).toBe("download");
    expect(parsed.searchParams.get("utm_source")).toBe("qr");
    expect(screen.queryByText("Smart QR")).not.toBeInTheDocument();
    expect(screen.getByText(/take the map with you/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Get the app" })).toHaveClass("min-h-11");
    expect(mockTrackQrRendered).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "map_literacy_panel",
        qr_id: "map_literacy_field_guide",
      }),
    );
  });

  it("does not block the map behind geolocation or beach loading", () => {
    mockGeolocationLoading = true;
    mockBeachLoading = true;

    render(<MapView />);

    expect(screen.getByTestId("map-content")).toHaveAttribute(
      "data-loading",
      "false",
    );
  });

  it("strips stale search URL params when toolbar search changes", async () => {
    const user = userEvent.setup();
    mockSearchParams = new URLSearchParams("search=Blacks");

    const { rerender } = render(<MapView />);

    await user.type(
      screen.getByRole("combobox", {
        name: "Search beaches, spots, or cities",
      }),
      "M",
    );

    expect(mockRouterReplace).toHaveBeenCalledWith("/map", { scroll: false });

    mockSetSearchQuery.mockClear();
    mockSearchParams = new URLSearchParams();
    rerender(<MapView />);

    expect(mockSetSearchQuery).not.toHaveBeenCalledWith("");
  });

  it("centers on the signed-in home beach without prompting for GPS", async () => {
    mockProfileLoading = false;
    mockHomeBeach = { lat: 36.9512, lon: -122.0258 }; // Steamer Lane, Santa Cruz

    render(<MapView />);

    await waitFor(() => {
      expect(lastMapContentProps.cameraCommand).not.toBeNull();
    });

    expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(36.9512, -122.0258);
    expect(mockLoadNearbyBeaches).not.toHaveBeenCalledWith(32.7702, -117.2525);
    expect(mockGetUserLocation).not.toHaveBeenCalled();
  });

  it("falls back to GPS (with a default baseline load) when no home or last beach", async () => {
    mockProfileLoading = false;
    render(<MapView />);

    await waitFor(() => {
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(32.7702, -117.2525);
      expect(mockGetUserLocation).toHaveBeenCalled();
    });
  });

  describe("location prompt on a globe open (map_globe_intro)", () => {
    const FLAG = "NEXT_PUBLIC_MAP_GLOBE_INTRO_ENABLED";
    const original = process.env[FLAG];
    let originalFetch: typeof fetch;
    beforeEach(() => {
      originalFetch = global.fetch;
      // Region dots never answer here; the test is only about the location prompt.
      global.fetch = jest.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
      process.env[FLAG] = "true";
    });
    afterEach(() => {
      global.fetch = originalFetch;
      if (original === undefined) delete process.env[FLAG];
      else process.env[FLAG] = original;
    });

    it("does not ask for the location on a plain planet open", async () => {
      mockProfileLoading = false;
      render(<MapView />);

      await waitFor(() => {
        expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(32.7702, -117.2525);
      });
      expect(lastMapContentProps.cameraCommand).toMatchObject({ source: "fallback" });
      expect(mockGetUserLocation).not.toHaveBeenCalled();
    });

    it("still asks when the visitor taps Use Near Me", async () => {
      mockProfileLoading = false;
      const user = userEvent.setup();
      render(<MapView />);
      await waitFor(() => {
        expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(32.7702, -117.2525);
      });

      await user.click(screen.getByRole("button", { name: "Use Near Me" }));

      expect(mockGetUserLocation).toHaveBeenCalledWith(true);
    });

    it("keeps the GPS fallback for a deep link", async () => {
      mockProfileLoading = false;
      mockSearchParams = new URLSearchParams("type=reef");
      render(<MapView />);

      await waitFor(() => {
        expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(32.7702, -117.2525);
        expect(mockGetUserLocation).toHaveBeenCalled();
      });
    });
  });

  it("does not restore GPS ownership after pin or map interaction", async () => {
    mockProfileLoading = false;
    const alaMoana = {
      id: "ala-moana",
      lat: 21.28,
      lon: -157.85,
    } as Beach;
    const { rerender } = render(<MapView />);

    act(() => {
      (lastMapContentProps.onBeachSelect as (beach: Beach) => void)(alaMoana);
    });
    expect(
      (lastMapContentProps.cameraCommand as { source: string }).source,
    ).toBe("pin");

    mockLoadNearbyBeaches.mockClear();
    mockUserLocation = { lat: 32.7702, lon: -117.2525 };
    rerender(<MapView />);
    expect(mockLoadNearbyBeaches).not.toHaveBeenCalledWith(
      32.7702,
      -117.2525,
    );

    act(() => {
      (lastMapContentProps.onUserCameraInteraction as (interaction: {
        action: "pan" | "zoom" | "rotate";
        center: { lat: number; lon: number };
        phase: "start" | "end";
      }) => void)({
        action: "pan",
        center: { lat: 21.28, lon: -157.85 },
        phase: "start",
      });
      (lastMapContentProps.onMapClick as () => void)();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(lastMapContentProps.cameraOwner).toBe("user");
    expect(
      (lastMapContentProps.cameraCommand as { source: string }).source,
    ).toBe("pin");
  });

  it("applies the fresh GPS result from an explicit location request", async () => {
    mockProfileLoading = false;
    const { rerender } = render(<MapView />);

    await act(async () => {
      await Promise.resolve();
    });
    await screen.findByTestId("map-content");

    act(() => {
      (lastMapContentProps.onUserCameraInteraction as (interaction: {
        action: "pan" | "zoom" | "rotate";
        center: { lat: number; lon: number };
        phase: "start" | "end";
      }) => void)({
        action: "pan",
        center: { lat: 21.28, lon: -157.85 },
        phase: "start",
      });
    });
    const previousId = (lastMapContentProps.cameraCommand as { id: number }).id;
    const previousCommand = lastMapContentProps.cameraCommand;

    act(() => {
      (lastMapContentProps.onGetUserLocation as () => void)();
    });

    expect(mockGetUserLocation).toHaveBeenCalledWith(true);
    expect(lastMapContentProps.cameraOwner).toBe("user");
    expect(lastMapContentProps.cameraCommand).toBe(previousCommand);

    mockGeolocationLoading = true;
    rerender(<MapView />);
    expect(lastMapContentProps.cameraCommand).toBe(previousCommand);

    mockUserLocation = { lat: 34.0195, lon: -118.4912 };
    mockUsingDefaultLocation = false;
    mockGeolocationLoading = false;
    rerender(<MapView />);

    await waitFor(() => {
      expect(lastMapContentProps.cameraOwner).toBe("explicit-command");
    });
    expect(lastMapContentProps.cameraCommand).toMatchObject({
      id: previousId + 1,
      source: "gps",
      center: { lat: 34.0195, lon: -118.4912 },
    });
  });

  it("does not render the mobile bottom sheet and keeps marker navigation enabled on mobile", () => {
    mockIsMobile = true;

    render(<MapView />);

    expect(screen.queryByTestId("map-bottom-sheet")).not.toBeInTheDocument();
    expect(screen.getByTestId("map-content")).toHaveAttribute(
      "data-auto-navigate-on-marker-click",
      "true",
    );
  });

  describe("region dots (map_globe_intro)", () => {
    const FLAG = "NEXT_PUBLIC_MAP_GLOBE_INTRO_ENABLED";
    const original = process.env[FLAG];
    let originalFetch: typeof fetch;
    const hawaii = { id: "hawaii", name: "Hawaii", center: { lat: 20.902, lon: -157.738 }, zoom: 6.5, best: "Maybe" };
    beforeEach(() => {
      originalFetch = global.fetch;
    });
    afterEach(() => {
      global.fetch = originalFetch;
      if (original === undefined) delete process.env[FLAG];
      else process.env[FLAG] = original;
    });
    const respond = (status: number, body: unknown): jest.Mock => {
      const mock = jest.fn(async () => ({ ok: status < 400, status, json: async () => body }) as Response);
      global.fetch = mock as unknown as typeof fetch;
      return mock;
    };

    it("passes the region dots to the map and dives into a region's own beaches", async () => {
      process.env[FLAG] = "true";
      const fetchMock = respond(200, { data: { regions: [hawaii, { ...hawaii, id: "bad", center: null }] } });
      render(<MapView />);
      await waitFor(() => expect(lastMapContentProps.regionDots).toEqual([hawaii]));
      expect(fetchMock).toHaveBeenCalledWith("/api/map/region-verdicts", expect.anything());
      mockLoadNearbyBeaches.mockClear();
      act(() => (lastMapContentProps.onRegionSelect as (region: unknown) => void)(hawaii));
      expect(lastMapContentProps.cameraCommand).toMatchObject({ source: "region", center: hawaii.center, zoom: 6.5 });
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(20.902, -157.738, { background: true, regionSetId: "hawaii" });
    });

    it("keeps a region's basis and hour, and reads a missing or bad one as now", async () => {
      process.env[FLAG] = "true";
      const hour = "2026-12-04T17:00:00.000Z";
      respond(200, {
        data: {
          regions: [
            { ...hawaii, basis: "next-light", hour },
            { ...hawaii, id: "now", basis: "now", hour },
            { ...hawaii, id: "old" },
            { ...hawaii, id: "bad-basis", basis: "tomorrow", hour },
            { ...hawaii, id: "bad-hour", basis: "next-light", hour: "soon" },
          ],
        },
      });
      render(<MapView />);
      await waitFor(() => expect(lastMapContentProps.regionDots).toHaveLength(5));
      const dots = lastMapContentProps.regionDots as Array<Record<string, unknown>>;
      expect(dots[0]).toEqual({ ...hawaii, basis: "next-light", hour });
      expect(dots[1]).toEqual({ ...hawaii, id: "now", basis: "now", hour });
      for (const dot of dots.slice(2)) {
        expect(dot).not.toHaveProperty("basis");
        expect(dot).not.toHaveProperty("hour");
      }
    });

    it("keeps a region's bestBeach, and leaves out a missing or bad one without dropping the region", async () => {
      process.env[FLAG] = "true";
      const bestBeach = { lat: 21.66, lon: -158.05 };
      respond(200, {
        data: {
          regions: [
            { ...hawaii, bestBeach },
            { ...hawaii, id: "old" },
            { ...hawaii, id: "bad-lat", bestBeach: { lat: Number.NaN, lon: -158.05 } },
            { ...hawaii, id: "bad-shape", bestBeach: "north shore" },
          ],
        },
      });
      render(<MapView />);
      await waitFor(() => expect(lastMapContentProps.regionDots).toHaveLength(4));
      const dots = lastMapContentProps.regionDots as Array<Record<string, unknown>>;
      expect(dots[0]).toEqual({ ...hawaii, bestBeach });
      for (const dot of dots.slice(1)) expect(dot).not.toHaveProperty("bestBeach");
    });

    it("flies a dive to the map's dive centre, but loads the region around its own centre", async () => {
      process.env[FLAG] = "true";
      respond(200, { data: { regions: [hawaii] } });
      render(<MapView />);
      await waitFor(() => expect(lastMapContentProps.regionDots).toEqual([hawaii]));
      mockLoadNearbyBeaches.mockClear();
      const diveCenter = { lat: 21.1, lon: -157.9 };
      act(() => (lastMapContentProps.onRegionSelect as (region: unknown, center: unknown) => void)(hawaii, diveCenter));
      expect(lastMapContentProps.cameraCommand).toMatchObject({ source: "region", center: diveCenter, zoom: 6.5 });
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(20.902, -157.738, { background: true, regionSetId: "hawaii" });
    });

    it("goes back to the nearby list after a pan by hand", async () => {
      process.env[FLAG] = "true";
      respond(200, { data: { regions: [hawaii] } });
      mockFilteredBeaches = [{ id: "pipe", lat: 21.66, lon: -158.05 } as Beach];
      render(<MapView />);
      await waitFor(() => expect(lastMapContentProps.regionDots).toEqual([hawaii]));
      act(() => (lastMapContentProps.onRegionSelect as (region: unknown) => void)(hawaii));
      mockLoadNearbyBeaches.mockClear();
      const report = lastMapContentProps.onUserCameraInteraction as (interaction: {
        action: "pan"; center: { lat: number; lon: number }; phase: "start" | "end"; zoom?: number;
      }) => void;
      act(() => report({ action: "pan", center: { lat: 21.3, lon: -157.85 }, phase: "start" }));
      act(() => report({ action: "pan", center: { lat: 21.3, lon: -157.85 }, phase: "end", zoom: 9 }));
      expect(mockLoadNearbyBeaches).toHaveBeenCalledWith(21.3, -157.85, { background: true });
    });

    it("draws no region dots and warns once when the route fails", async () => {
      process.env[FLAG] = "true";
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      respond(500, {});
      render(<MapView />);
      await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
      expect(lastMapContentProps.regionDots).toBeNull();
      expect(screen.queryByText(/region/i)).not.toBeInTheDocument();
      warn.mockRestore();
    });

    // First answer for the region route, then every later one.
    const respondTwice = (first: { status: number; body: unknown }, later: { status: number; body: unknown }): jest.Mock => {
      let regionCalls = 0;
      const mock = jest.fn(async (input: RequestInfo | URL) => {
        const answer = String(input) === "/api/map/region-verdicts" && regionCalls++ === 0 ? first : later;
        return { ok: answer.status < 400, status: answer.status, json: async () => answer.body } as Response;
      });
      global.fetch = mock as unknown as typeof fetch;
      return mock;
    };
    const regionCallCount = (mock: jest.Mock): number =>
      mock.mock.calls.filter(([input]) => String(input) === "/api/map/region-verdicts").length;

    it("tries the region dots once more after 3 s", async () => {
      process.env[FLAG] = "true";
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      jest.useFakeTimers();
      try {
        const fetchMock = respondTwice({ status: 500, body: {} }, { status: 200, body: { data: { regions: [hawaii] } } });
        render(<MapView />);
        await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
        expect(lastMapContentProps.regionDots).toBeNull();
        await act(async () => {
          jest.advanceTimersByTime(3000);
        });
        await waitFor(() => expect(lastMapContentProps.regionDots).toEqual([hawaii]));
        expect(regionCallCount(fetchMock)).toBe(2);
      } finally {
        jest.useRealTimers();
        warn.mockRestore();
      }
    });

    it("falls back to beach dots at every zoom when the second try also fails", async () => {
      process.env[FLAG] = "true";
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      jest.useFakeTimers();
      try {
        const fetchMock = respondTwice({ status: 429, body: {} }, { status: 200, body: { data: { regions: [] } } });
        const { unmount } = render(<MapView />);
        await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
        await act(async () => {
          jest.advanceTimersByTime(3000);
        });
        await waitFor(() => expect(lastMapContentProps.regionDots).toBeUndefined());
        expect(regionCallCount(fetchMock)).toBe(2);
        unmount();
        await act(async () => {
          jest.advanceTimersByTime(10_000);
        });
        expect(regionCallCount(fetchMock)).toBe(2);
      } finally {
        jest.useRealTimers();
        warn.mockRestore();
      }
    });

    it("drops the region dot retry on unmount", async () => {
      process.env[FLAG] = "true";
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      jest.useFakeTimers();
      try {
        const fetchMock = respondTwice({ status: 500, body: {} }, { status: 200, body: { data: { regions: [hawaii] } } });
        const { unmount } = render(<MapView />);
        await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
        unmount();
        await act(async () => {
          jest.advanceTimersByTime(10_000);
        });
        expect(regionCallCount(fetchMock)).toBe(1);
      } finally {
        jest.useRealTimers();
        warn.mockRestore();
      }
    });

    it("draws no region dots for an empty answer", async () => {
      process.env[FLAG] = "true";
      const fetchMock = respond(200, { data: { regions: [] } });
      render(<MapView />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await act(async () => Promise.resolve());
      expect(lastMapContentProps.regionDots).toBeNull();
    });

    it("asks for no region dots with the flag off", () => {
      delete process.env[FLAG];
      const fetchMock = respond(200, { data: { regions: [hawaii] } });
      render(<MapView />);
      expect(lastMapContentProps.regionDots).toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalledWith("/api/map/region-verdicts", expect.anything());
    });
  });
});
