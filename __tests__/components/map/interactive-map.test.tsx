import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mockMarkerInstances: Array<{
  addTo: jest.Mock;
  remove: jest.Mock;
  setLngLat: jest.Mock;
}> = [];
const mockMapHandlers: Record<string, Array<(...args: unknown[]) => void>> = {};
const mockRouterPush = jest.fn();
const mockTrackSignupCtaClick = jest.fn();
const mockTrackEvent = jest.fn();
const mockLoadFavoriteBeaches = jest.fn().mockResolvedValue(new Set<string>());
const mockFetchNearbyBeaches = jest.fn().mockResolvedValue({ data: [] });
type MockViewport = { lat: number; lng: number; zoom: number };
const mockHasViewportChanged = jest.fn(
  (_next: MockViewport, _previous: MockViewport | null): boolean => true,
);
let mockUser: { id: string } | null = null;
let mockMapCenter = { lat: 32.7493, lng: -117.2511 };
let mockMapZoom = 13;
let mockAutoLoadMap = true;
let mockMapBoundsAvailable = true;
let mockMapBounds = { west: -117.3, south: 32.7, east: -117.2, north: 32.8 };
let mockTilesLoaded = true;
let mockStyleLayers: Array<{ id: string; source?: string; type?: string }> = [];
const mockQueryRenderedFeatures = jest.fn((_query?: unknown, _options?: unknown): unknown[] => [{}]);
const mockProject = jest.fn((_lngLat: [number, number]) => ({ x: 400, y: 300 }));

jest.mock("mapbox-gl", () => ({
  Map: jest.fn((options?: { container?: HTMLElement }) => ({
    getContainer: jest.fn(() => options?.container ?? document.createElement("div")),
    on: jest.fn((event: string, callback: (...args: unknown[]) => void) => {
      (mockMapHandlers[event] ??= []).push(callback);
      if (event === "load" && mockAutoLoadMap) {
        setTimeout(callback, 10);
      }
    }),
    off: jest.fn(),
    remove: jest.fn(),
    getCenter: jest.fn(() => ({
      ...mockMapCenter,
      toArray: (): [number, number] => [mockMapCenter.lng, mockMapCenter.lat],
    })),
    getZoom: jest.fn(() => mockMapZoom),
    getMaxZoom: jest.fn(() => 22),
    getMinZoom: jest.fn(() => 0),
    setCenter: jest.fn(),
    setMaxBounds: jest.fn(),
    setMaxZoom: jest.fn(),
    setMinZoom: jest.fn(),
    flyTo: jest.fn(),
    isMoving: jest.fn(() => true),
    easeTo: jest.fn(),
    fitBounds: jest.fn(),
    resize: jest.fn(),
    stop: jest.fn(),
    once: jest.fn((event: string, callback: (...args: unknown[]) => void) => {
      (mockMapHandlers[`once:${event}`] ??= []).push(callback);
    }),
    setFog: jest.fn(),
    dragPan: { isEnabled: jest.fn(() => true), enable: jest.fn(), disable: jest.fn() },
    scrollZoom: { isEnabled: jest.fn(() => true), enable: jest.fn(), disable: jest.fn() },
    getBounds: jest.fn(() =>
      mockMapBoundsAvailable
        ? {
            getWest: () => mockMapBounds.west,
            getSouth: () => mockMapBounds.south,
            getEast: () => mockMapBounds.east,
            getNorth: () => mockMapBounds.north,
          }
        : null,
    ),
    getCanvasContainer: jest.fn(() => document.createElement("div")),
    getLayer: jest.fn(() => undefined),
    getStyle: jest.fn(() => ({ layers: mockStyleLayers })),
    getCanvas: jest.fn(() => ({ clientWidth: 800, clientHeight: 600 })),
    project: mockProject,
    queryRenderedFeatures: mockQueryRenderedFeatures,
    areTilesLoaded: jest.fn(() => mockTilesLoaded),
    addLayer: jest.fn(),
    setLayerZoomRange: jest.fn(),
    addControl: jest.fn(),
    removeLayer: jest.fn(),
    triggerRepaint: jest.fn(),
  })),
  AttributionControl: jest.fn(() => ({ type: "attribution" })),
  Marker: jest.fn((options?: { element?: HTMLElement }) => {
    const element = options?.element ?? document.createElement("div");
    const marker = {
      getElement: () => element,
      setLngLat: jest.fn().mockReturnThis(),
      addTo: jest.fn().mockReturnThis(),
      remove: jest.fn(),
    };
    mockMarkerInstances.push(marker);
    return marker;
  }),
  Popup: jest.fn(() => ({
    setLngLat: jest.fn().mockReturnThis(),
    setDOMContent: jest.fn().mockReturnThis(),
    addTo: jest.fn().mockReturnThis(),
    remove: jest.fn(),
  })),
  accessToken: "",
}));

jest.mock("next/navigation", () => ({
  usePathname: () => "/map",
  useRouter: () => ({ push: mockRouterPush, refresh: jest.fn() }),
}));

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: mockUser }),
}));

jest.mock("@/components/auth/unified-auth-modal", () => ({
  UnifiedAuthModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="auth-modal" /> : null,
}));

jest.mock("@/lib/analytics/signup-conversion-tracking", () => ({
  trackSignupCtaClick: (...args: unknown[]) =>
    mockTrackSignupCtaClick(...args),
}));

const mockCapturePostHog = jest.fn((_event: string, _properties?: unknown) => true);
jest.mock("@/lib/posthog-client", () => ({
  ...jest.requireActual("@/lib/posthog-client"),
  captureClientPostHogEventAfterConsent: (event: string, properties?: unknown) =>
    mockCapturePostHog(event, properties),
}));

jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: mockTrackEvent }),
}));

jest.mock("@/components/map/map-favorites-loader", () => ({
  loadFavoriteBeaches: (...args: unknown[]) => mockLoadFavoriteBeaches(...args),
}));

jest.mock("@/lib/utils/request-cache", () => ({
  createCachedMapFetch: jest.fn(() => mockFetchNearbyBeaches),
  forecastCache: { get: jest.fn(() => null), set: jest.fn() },
}));

jest.mock("@/lib/constants/ui", () => ({
  CACHE_TTL: { MAP_NEARBY_BEACHES: 300000 },
  API_BATCH_CONFIG: { BEACH_ID_BATCH_SIZE: 50 },
}));

jest.mock("@/lib/utils/map-utilities", () => ({
  getOffshorePosition: jest.fn((lat: number, lon: number) => [
    lon + 0.001,
    lat + 0.001,
  ]),
  hasViewportChanged: (next: MockViewport, previous: MockViewport | null) =>
    mockHasViewportChanged(next, previous),
}));

describe("InteractiveMap", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockMarkerInstances.length = 0;
    for (const key of Object.keys(mockMapHandlers)) delete mockMapHandlers[key];
    mockUser = null;
    mockFetchNearbyBeaches.mockResolvedValue({ data: [] });
    mockHasViewportChanged.mockReturnValue(true);
    mockMapCenter = { lat: 32.7493, lng: -117.2511 };
    mockMapZoom = 13;
    mockAutoLoadMap = true;
    mockMapBoundsAvailable = true;
    mockMapBounds = { west: -117.3, south: 32.7, east: -117.2, north: 32.8 };
    mockTilesLoaded = true;
    mockStyleLayers = [];
    mockQueryRenderedFeatures.mockImplementation(() => [{}]);
    mockProject.mockImplementation(() => ({ x: 400, y: 300 }));
    delete (
      window as typeof window & {
        __quiverMapDebugCenter?: { lat: number; lon: number };
      }
    ).__quiverMapDebugCenter;
    const markerDebugWindow = window as typeof window & {
      __quiverMapMarkerRebuildCount?: number;
      __quiverMapVisibleMarkerCount?: number;
    };
    delete markerDebugWindow.__quiverMapMarkerRebuildCount;
    delete markerDebugWindow.__quiverMapVisibleMarkerCount;
  });

  function getLastCustomSpotMarkerElement(id: string): HTMLElement {
    const Marker = require("mapbox-gl").Marker;
    const matchingCalls = Marker.mock.calls.filter(
      ([options]: [{ element?: HTMLElement }]) =>
        options.element?.getAttribute("data-custom-spot-id") === id,
    );

    return matchingCalls[matchingCalls.length - 1][0].element;
  }

  function getMapInstance(): {
    flyTo: jest.Mock;
    easeTo: jest.Mock;
    fitBounds: jest.Mock;
    getCenter: jest.Mock;
    setMaxBounds: jest.Mock;
    setMaxZoom: jest.Mock;
    resize: jest.Mock;
    getZoom: jest.Mock;
    stop: jest.Mock;
  } {
    const Map = require("mapbox-gl").Map;
    return Map.mock.results[Map.mock.results.length - 1].value;
  }

  it("does not restrict navigation when the swell field is active", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    render(
      <InteractiveMap
        beaches={[{
          id: "ocean-beach",
          name: "Ocean Beach",
          lat: 32.7493,
          lon: -117.2511,
        } as import("@/types/database").Beach]}
        showSwellField
      />,
    );

    await waitFor(() => {
      expect((getMapInstance() as unknown as { addLayer: jest.Mock }).addLayer).toHaveBeenCalled();
      expect(getMapInstance().setMaxZoom).not.toHaveBeenCalled();
      expect(getMapInstance().setMaxBounds).not.toHaveBeenCalledWith(expect.any(Array));
    });
  });

  it("replaces the loading overlay with a retryable error after a fatal map failure", async () => {
    mockAutoLoadMap = false;
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    const onMapLoadFailure = jest.fn();
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    render(<InteractiveMap beaches={[]} onMapLoadFailure={onMapLoadFailure} />);

    act(() => {
      mockMapHandlers.error[0]({ error: new Error("401 Unauthorized access token") });
    });

    expect(screen.getByTestId("map-error-overlay")).toHaveAttribute("role", "alert");
    expect(screen.queryByTestId("map-loading-overlay")).not.toBeInTheDocument();
    expect(onMapLoadFailure).toHaveBeenCalledWith("token_invalid");
    const mapRegion = screen.getByRole("region", { hidden: true });
    expect(mapRegion).toHaveAttribute("inert");
    expect(mapRegion).toHaveAttribute("aria-hidden", "true");

    const retryButton = screen.getByRole("button", { name: "Retry map" });
    expect(retryButton).toHaveFocus();
    act(() => mockMapHandlers.load[0]?.());
    expect(screen.getByTestId("map-error-overlay")).toBeInTheDocument();
    expect(retryButton).toHaveFocus();
    fireEvent.click(retryButton);
    const Map = require("mapbox-gl").Map;
    await waitFor(() => expect(Map).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("map-loading-overlay")).toHaveAttribute("role", "status");
    act(() => mockMapHandlers.load.at(-1)?.());
    await waitFor(() => expect(mapRegion).toHaveFocus());
    expect(mapRegion).not.toHaveAttribute("inert");
    expect(mapRegion).toHaveAttribute("aria-hidden", "false");
    consoleError.mockRestore();
  });

  describe("map load timeout auto retry", () => {
    const mapConstructor = (): jest.Mock => require("mapbox-gl").Map as jest.Mock;
    const retriedCalls = (): unknown[][] =>
      mockCapturePostHog.mock.calls.filter(([event]) => event === "map_load_retried");
    const failedCalls = (): unknown[][] =>
      mockTrackEvent.mock.calls.filter(([event]) => event === "map_load_failed");
    let onLineSpy: jest.SpyInstance | null = null;

    beforeEach(() => {
      jest.useFakeTimers();
      mockAutoLoadMap = false;
    });

    afterEach(() => {
      onLineSpy?.mockRestore();
      onLineSpy = null;
      jest.useRealTimers();
    });

    it("retries silently on the first timeout and keeps the loading state", async () => {
      const onMapLoadFailure = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[]} onMapLoadFailure={onMapLoadFailure} />);
      expect(mapConstructor()).toHaveBeenCalledTimes(1);

      act(() => {
        jest.advanceTimersByTime(15_000);
      });

      expect(screen.queryByTestId("map-error-overlay")).not.toBeInTheDocument();
      expect(screen.getByTestId("map-loading-overlay")).toBeInTheDocument();
      expect(mapConstructor()).toHaveBeenCalledTimes(2);
      expect(retriedCalls()).toEqual([
        ["map_load_retried", { error_type: "timeout", attempt: 1, timeout_ms: 15_000 }],
      ]);
      expect(failedCalls()).toHaveLength(0);
      expect(onMapLoadFailure).not.toHaveBeenCalled();
    });

    it("shows the retry panel when the automatic retry also times out", async () => {
      const onMapLoadFailure = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[]} onMapLoadFailure={onMapLoadFailure} />);

      act(() => {
        jest.advanceTimersByTime(15_000);
      });
      act(() => {
        jest.advanceTimersByTime(15_000);
      });

      expect(screen.getByTestId("map-error-overlay")).toBeInTheDocument();
      expect(mapConstructor()).toHaveBeenCalledTimes(2);
      expect(retriedCalls()).toHaveLength(1);
      expect(failedCalls()).toEqual([
        [
          "map_load_failed",
          {
            metadata: expect.objectContaining({ error_type: "timeout", auto_retried: true }),
          },
        ],
      ]);
      expect(onMapLoadFailure).toHaveBeenCalledTimes(1);
      expect(onMapLoadFailure).toHaveBeenCalledWith("timeout");
      // A late load still stays behind the panel.
      act(() => mockMapHandlers.idle.at(-1)?.());
      expect(screen.getByTestId("map-error-overlay")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry map" })).toHaveFocus();

      // A manual retry does not earn a second silent retry.
      fireEvent.click(screen.getByRole("button", { name: "Retry map" }));
      expect(mapConstructor()).toHaveBeenCalledTimes(3);
      act(() => {
        jest.advanceTimersByTime(15_000);
      });
      expect(screen.getByTestId("map-error-overlay")).toBeInTheDocument();
      expect(retriedCalls()).toHaveLength(1);
    });

    it("shows the panel at once for token_invalid without a retry", async () => {
      const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[]} />);

      act(() => {
        mockMapHandlers.error[0]({ error: new Error("401 Unauthorized access token") });
      });

      expect(screen.getByTestId("map-error-overlay")).toBeInTheDocument();
      expect(failedCalls()).toEqual([
        [
          "map_load_failed",
          {
            metadata: expect.objectContaining({ error_type: "token_invalid", auto_retried: false }),
          },
        ],
      ]);
      act(() => {
        jest.advanceTimersByTime(30_000);
      });
      expect(mapConstructor()).toHaveBeenCalledTimes(1);
      expect(retriedCalls()).toHaveLength(0);
      consoleError.mockRestore();
    });

    it("shows the panel at the first timeout when the browser is offline", async () => {
      onLineSpy = jest.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[]} />);

      act(() => {
        jest.advanceTimersByTime(15_000);
      });

      expect(screen.getByTestId("map-error-overlay")).toBeInTheDocument();
      expect(mapConstructor()).toHaveBeenCalledTimes(1);
      expect(retriedCalls()).toHaveLength(0);
      expect(failedCalls()).toEqual([
        [
          "map_load_failed",
          { metadata: expect.objectContaining({ error_type: "timeout", auto_retried: false }) },
        ],
      ]);
    });

    it("shows the map with no panel when the automatic retry loads", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[]} />);

      act(() => {
        jest.advanceTimersByTime(15_000);
      });
      act(() => mockMapHandlers.load.at(-1)?.());
      act(() => {
        jest.advanceTimersByTime(30_000);
      });

      expect(screen.queryByTestId("map-error-overlay")).not.toBeInTheDocument();
      expect(screen.getByRole("region", { hidden: true })).toHaveAttribute("aria-hidden", "false");
      expect(mockTrackEvent).toHaveBeenCalledWith("map_ready", {
        metadata: expect.objectContaining({ load_time_ms: expect.any(Number) }),
      });
      expect(failedCalls()).toHaveLength(0);
      expect(mapConstructor()).toHaveBeenCalledTimes(2);
    });

    it("keeps an unrelated map error out of the retry path", async () => {
      const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[]} />);

      act(() => {
        mockMapHandlers.error[0]({ error: new Error("something odd happened") });
      });

      expect(mapConstructor()).toHaveBeenCalledTimes(1);
      expect(retriedCalls()).toHaveLength(0);
      expect(screen.queryByTestId("map-error-overlay")).not.toBeInTheDocument();
      expect(failedCalls()).toEqual([
        [
          "map_load_failed",
          { metadata: expect.objectContaining({ error_type: "unknown", auto_retried: false }) },
        ],
      ]);
      consoleError.mockRestore();
    });
  });

  it("starts forecast loading before the Mapbox style is ready", async () => {
    mockAutoLoadMap = false;
    const originalFetch = global.fetch;
    let resolveForecast: ((response: Response) => void) | null = null;
    global.fetch = jest.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveForecast = resolve;
        }),
    );
    const beach = {
      id: "preloaded-beach",
      name: "Preloaded Beach",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach;
    mockFetchNearbyBeaches.mockResolvedValue({ data: [beach] });
    const onMapPresentationReady = jest.fn();

    try {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          disableBeachClustering
          initialCenter={[mockMapCenter.lat, mockMapCenter.lng]}
          onMapPresentationReady={onMapPresentationReady}
        />,
      );

      await waitFor(() => expect(mockFetchNearbyBeaches).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId("map-loading-overlay")).toBeInTheDocument();
      expect(screen.getByTestId("map-preload-preview")).toBeInTheDocument();
      expect(screen.getAllByTestId("map-preload-marker")).toHaveLength(1);
      expect(mockMarkerInstances).toHaveLength(0);

      await act(async () => {
        resolveForecast?.({
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              forecasts: { [beach.id]: 2.5 },
              displayForecasts: { [beach.id]: { label: "2-3ft" } },
              recommendationLabels: { [beach.id]: "Worth it" },
              swellPartitions: {},
            },
          }),
        } as Response);
      });

      expect(mockMarkerInstances).toHaveLength(0);
      await waitFor(() =>
        expect(screen.getByTestId("map-preload-marker")).toHaveAttribute(
          "data-recommendation-label",
          "Worth it",
        ),
      );
      expect(screen.getByTestId("map-preload-marker")).toHaveTextContent("2-3ft");

      mockMapCenter = { lat: 32.7494, lng: -117.2512 };
      act(() => mockMapHandlers.load[0]?.());
      await waitFor(() => expect(mockMarkerInstances.length).toBeGreaterThan(0));
      expect(onMapPresentationReady).toHaveBeenCalledTimes(1);
      expect(mockFetchNearbyBeaches).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("map-preload-preview")).not.toBeInTheDocument();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("keeps the mount-time forecast load across Mapbox's initial moveend", async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {} } }),
    }) as unknown as typeof fetch;
    mockHasViewportChanged.mockImplementation(
      (nextViewport: MockViewport, previousViewport: MockViewport | null) => {
        if (!previousViewport) return true;
        return (
          Math.abs(nextViewport.lat - previousViewport.lat) > 0.01 ||
          Math.abs(nextViewport.lng - previousViewport.lng) > 0.01 ||
          Math.abs(nextViewport.zoom - previousViewport.zoom) >= 1
        );
      },
    );

    try {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap initialCenter={[32.7493, -117.2511]} initialZoom={13} />,
      );

      await waitFor(() => expect(mockFetchNearbyBeaches).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

      mockMapCenter = { lat: 32.7494, lng: -117.2512 };
      act(() => mockMapHandlers.moveend[0]());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1_600));
      });

      expect(mockHasViewportChanged).toHaveBeenCalledWith(
        { lat: 32.7494, lon: -117.2512, zoom: 13 },
        { lat: 32.7493, lon: -117.2511, zoom: 13 },
      );
      expect(mockFetchNearbyBeaches).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("keeps the mount-time forecast load across native's first camera correction", async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {} } }),
    }) as unknown as typeof fetch;
    mockHasViewportChanged.mockImplementation(
      (nextViewport: MockViewport, previousViewport: MockViewport | null) => {
        if (!previousViewport) return true;
        return (
          Math.abs(nextViewport.lat - previousViewport.lat) > 0.01 ||
          Math.abs(nextViewport.lng - previousViewport.lng) > 0.01 ||
          Math.abs(nextViewport.zoom - previousViewport.zoom) >= 1
        );
      },
    );

    try {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          initialCenter={[32.7493, -117.2511]}
          initialZoom={13}
          regionViewport={{
            region: "native",
            key: "native-1",
            center: [32.88, -117.25],
            zoom: 13,
          }}
        />,
      );

      await waitFor(() => expect(mockFetchNearbyBeaches).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalled());

      mockMapCenter = { lat: 32.88, lng: -117.25 };
      act(() => mockMapHandlers.moveend[0]());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1_600));
      });

      expect(mockHasViewportChanged).toHaveBeenCalledWith(
        { lat: 32.88, lon: -117.25, zoom: 13 },
        { lat: 32.88, lon: -117.25, zoom: 13 },
      );
      expect(mockFetchNearbyBeaches).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("applies each camera command once and reports real camera gestures", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onUserCameraInteraction = jest.fn();
    const command = {
      id: 1,
      source: "region" as const,
      center: { lat: 21.28, lon: -157.85 },
    };
    const { rerender } = render(
      <InteractiveMap
        beaches={[]}
        cameraCommand={command}
        onUserCameraInteraction={onUserCameraInteraction}
      />,
    );

    await waitFor(() => {
      expect(getMapInstance().flyTo).toHaveBeenCalledWith({
        center: [-157.85, 21.28],
        zoom: 13,
        duration: 800,
      });
    });

    rerender(
      <InteractiveMap
        beaches={[]}
        cameraCommand={command}
        onUserCameraInteraction={onUserCameraInteraction}
      />,
    );
    expect(getMapInstance().flyTo).toHaveBeenCalledTimes(1);

    const maxBoundsCallsBeforeInterruption =
      getMapInstance().setMaxBounds.mock.calls.length;
    act(() => {
      mockMapHandlers.dragstart[0]({ originalEvent: new MouseEvent("mousedown") });
    });
    expect(onUserCameraInteraction).toHaveBeenCalledWith({
      action: "pan",
      center: { lat: 32.7493, lon: -117.2511 },
      phase: "start",
    });
    await waitFor(() => {
      expect(getMapInstance().setMaxBounds.mock.calls.length).toBe(
        maxBoundsCallsBeforeInterruption,
      );
    });

    act(() => {
      mockMapHandlers.zoomstart[0]({ type: "zoomstart" });
    });
    expect(onUserCameraInteraction).toHaveBeenCalledTimes(1);

    act(() => {
      mockMapHandlers.zoomstart[0]({
        originalEvent: new WheelEvent("wheel"),
      });
    });
    expect(onUserCameraInteraction).toHaveBeenLastCalledWith({
      action: "zoom",
      center: { lat: 32.7493, lon: -117.2511 },
      phase: "start",
    });
  });

  it("restores the swell overlay after the map style loads", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    render(
      <InteractiveMap
        beaches={[]}
        showSwellField
        swellLayerId="s1"
      />,
    );

    await waitFor(() => expect(mockMapHandlers["style.load"]).toHaveLength(1));
    const map = getMapInstance() as ReturnType<typeof getMapInstance> & {
      addLayer: jest.Mock;
    };
    await waitFor(() => expect(map.addLayer).toHaveBeenCalled());
    const initialAdds = map.addLayer.mock.calls.length;

    act(() => mockMapHandlers["style.load"][0]());

    await waitFor(() => {
      expect(map.addLayer.mock.calls.length).toBeGreaterThan(initialAdds);
    });
  });

  it.each([undefined, "light", "dark"] as const)(
    "draws the one dark-stage field style for stage=%s and restores water when hidden",
    async (stage) => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender, unmount } = render(
        <InteractiveMap beaches={[]} showSwellField={false} swellFieldStage={stage} />,
      );
      await waitFor(() => expect(mockMapHandlers["style.load"]).toHaveLength(1));
      const map = getMapInstance() as ReturnType<typeof getMapInstance> & {
        getBounds: jest.Mock;
        addLayer: jest.Mock;
        getLayer: jest.Mock;
        removeLayer: jest.Mock;
        getPaintProperty: jest.Mock;
        setPaintProperty: jest.Mock;
      };
      await waitFor(() => expect(map.getBounds).toHaveBeenCalled());
      const mounted = new Set<string>(["water"]);
      map.getLayer.mockImplementation((id: string) => (mounted.has(id) ? { id } : undefined));
      map.addLayer.mockImplementation((layer: { id: string }) => { mounted.add(layer.id); });
      map.removeLayer.mockImplementation((id: string) => { mounted.delete(id); });
      map.getPaintProperty = jest.fn(() => "#A8CFE0");
      map.setPaintProperty = jest.fn();
      // The dim goes under the first symbol layer, so roads and labels stay crisp.
      mockStyleLayers = [
        { id: "land", type: "background" },
        { id: "water", type: "fill" },
        { id: "road-primary", type: "line" },
        { id: "road-oneway-arrow", type: "symbol" },
        { id: "road-label", type: "symbol" },
      ];

      rerender(<InteractiveMap beaches={[]} showSwellField swellLayerId="s1" swellFieldStage={stage} />);
      await waitFor(() => expect(map.addLayer).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "quiver-swell-field-stage-dim",
          paint: { "background-color": "#252D6B", "background-opacity": 0.4 },
        }),
        "road-oneway-arrow",
      ));
      expect(map.setPaintProperty).toHaveBeenLastCalledWith("water", "fill-color", "#4B78A9");

      rerender(<InteractiveMap beaches={[]} showSwellField={false} swellFieldStage={stage} />);
      await waitFor(() => expect(map.setPaintProperty).toHaveBeenLastCalledWith(
        "water", "fill-color", "#A8CFE0",
      ));
      expect(mounted.has("quiver-swell-field-stage-dim")).toBe(false);
      unmount();
    },
  );

  it("retries an overlay mount deferred by tile loading without another style.load", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const { rerender, unmount } = render(<InteractiveMap beaches={[]} showSwellField={false} />);
    await waitFor(() => expect(mockMapHandlers["style.load"]).toHaveLength(1));
    const map = getMapInstance() as ReturnType<typeof getMapInstance> & {
      isStyleLoaded: jest.Mock;
      getBounds: jest.Mock;
      addLayer: jest.Mock;
      off: jest.Mock;
    };
    await waitFor(() => expect(map.getBounds).toHaveBeenCalled());
    map.isStyleLoaded = jest.fn(() => false);
    rerender(<InteractiveMap beaches={[]} showSwellField swellLayerId="s1" />);
    expect(map.addLayer).not.toHaveBeenCalled();
    const retry = mockMapHandlers.data.at(-1)!;
    act(() => retry());
    expect(map.addLayer).not.toHaveBeenCalled();
    map.isStyleLoaded.mockReturnValue(true);
    act(() => retry());
    await waitFor(() => expect(map.addLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: "quiver-swell-field" }),
    ));
    expect(map.off).toHaveBeenCalledWith("data", retry);
    unmount();
  });

  it("resizes Mapbox when its container changes size", async () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    global.ResizeObserver = jest.fn((callback: ResizeObserverCallback) => {
      resizeCallback = callback;
      return {
        observe: jest.fn(),
        unobserve: jest.fn(),
        disconnect: jest.fn(),
      } as ResizeObserver;
    }) as unknown as typeof ResizeObserver;
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    render(<InteractiveMap beaches={[]} />);

    await waitFor(() => expect(resizeCallback).not.toBeNull());
    act(() => resizeCallback?.([], {} as ResizeObserver));

    await waitFor(() => expect(getMapInstance().resize).toHaveBeenCalled());
  });

  it("gives Mapbox a dedicated empty container while React overlays stay outside it", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    render(<InteractiveMap beaches={[]} />);

    const Map = require("mapbox-gl").Map;
    await waitFor(() => expect(Map).toHaveBeenCalled());
    const container = Map.mock.calls.at(-1)?.[0]?.container as HTMLElement;

    expect(container).toHaveAttribute("aria-label", "Interactive surf map");
    expect(container.childElementCount).toBe(0);
    expect(screen.getByTestId("map-loading-overlay")).not.toBe(container);
  });

  it("reports only a user gesture's final moveend center", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onUserCameraInteraction = jest.fn();
    render(
      <InteractiveMap beaches={[]} onUserCameraInteraction={onUserCameraInteraction} />,
    );

    await waitFor(() => expect(mockMapHandlers.moveend).toHaveLength(1));
    mockMapCenter = { lat: 21.28, lng: -157.85 };
    act(() => mockMapHandlers.moveend[0]());
    expect(onUserCameraInteraction).not.toHaveBeenCalled();

    mockMapCenter = { lat: 32.75, lng: -117.25 };
    act(() => {
      mockMapHandlers.dragstart[0]({ originalEvent: new MouseEvent("mousedown") });
    });
    mockMapCenter = { lat: 21.29, lng: -157.86 };
    act(() => mockMapHandlers.moveend[0]());

    expect(onUserCameraInteraction).toHaveBeenNthCalledWith(1, {
      action: "pan",
      center: { lat: 32.75, lon: -117.25 },
      phase: "start",
    });
    expect(onUserCameraInteraction).toHaveBeenNthCalledWith(2, {
      action: "pan",
      center: { lat: 21.29, lon: -157.86 },
      phase: "end",
      zoom: 13,
    });
  });

  it("keeps a user viewport when a later command reaches the debounce queue", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onBoundsChange = jest.fn();
    mockHasViewportChanged.mockReturnValue(false);
    const { rerender } = render(<InteractiveMap beaches={[]} onBoundsChange={onBoundsChange} />);

    await waitFor(() => expect(mockMapHandlers.moveend).toHaveLength(1));
    await waitFor(() => expect(onBoundsChange).toHaveBeenCalledWith(
      { west: -117.3, south: 32.7, east: -117.2, north: 32.8 },
      { interactionSource: "initial" },
    ));
    jest.useFakeTimers();
    try {
      onBoundsChange.mockClear();
      mockMapHandlers.dragstart[0]({ originalEvent: new MouseEvent("mousedown") });
      mockMapBounds = { west: -117.5, south: 32.6, east: -117.4, north: 32.7 };
      mockMapHandlers.moveend[0]();
      rerender(
        <InteractiveMap
          beaches={[]}
          onBoundsChange={onBoundsChange}
          cameraCommand={{
            id: 700,
            source: "region",
            center: { lat: 33.15, lon: -118.15 },
          }}
        />,
      );
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalledWith({
        center: [-118.15, 33.15],
        zoom: 13,
        duration: 800,
      }));
      mockMapBounds = { west: -118.2, south: 33.1, east: -118.1, north: 33.2 };
      mockMapHandlers.moveend[0]();

      expect(onBoundsChange).toHaveBeenCalledWith(
        { west: -117.5, south: 32.6, east: -117.4, north: 32.7 },
        { interactionSource: "user" },
      );
      act(() => jest.advanceTimersByTime(1_500));
      const userBounds = onBoundsChange.mock.calls.filter(
        ([, metadata]) => metadata?.interactionSource === "user",
      );
      expect(userBounds).toEqual([[
        { west: -117.5, south: 32.6, east: -117.4, north: 32.7 },
        { interactionSource: "user" },
      ]]);
      expect(onBoundsChange).toHaveBeenLastCalledWith(
        { west: -118.2, south: 33.1, east: -118.1, north: 33.2 },
        { interactionSource: "programmatic" },
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("does not repost a solitary user viewport as programmatic after debounce", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onBoundsChange = jest.fn();
    mockHasViewportChanged.mockReturnValue(false);
    render(<InteractiveMap beaches={[]} onBoundsChange={onBoundsChange} />);

    await waitFor(() => expect(mockMapHandlers.moveend).toHaveLength(1));
    jest.useFakeTimers();
    try {
      onBoundsChange.mockClear();
      mockMapHandlers.dragstart[0]({ originalEvent: new MouseEvent("mousedown") });
      mockMapBounds = { west: -117.5, south: 32.6, east: -117.4, north: 32.7 };
      mockMapHandlers.moveend[0]();

      expect(onBoundsChange).toHaveBeenCalledTimes(1);
      expect(onBoundsChange).toHaveBeenCalledWith(
        { west: -117.5, south: 32.6, east: -117.4, north: 32.7 },
        { interactionSource: "user" },
      );

      act(() => jest.advanceTimersByTime(1_500));
      expect(onBoundsChange).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("labels the map's ready bounds as initial", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onBoundsChange = jest.fn();
    render(<InteractiveMap beaches={[]} onBoundsChange={onBoundsChange} />);

    await waitFor(() => expect(onBoundsChange).toHaveBeenCalledWith(
      { west: -117.3, south: 32.7, east: -117.2, north: 32.8 },
      { interactionSource: "initial" },
    ));
  });

  it("does not infer user provenance from source-less map events", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onBoundsChange = jest.fn();
    mockHasViewportChanged.mockReturnValue(false);
    render(<InteractiveMap beaches={[]} onBoundsChange={onBoundsChange} />);

    await waitFor(() => expect(mockMapHandlers.moveend).toHaveLength(1));
    jest.useFakeTimers();
    try {
      onBoundsChange.mockClear();
      mockMapHandlers.dragstart[0]({});
      mockMapBounds = { west: -118.2, south: 33.1, east: -118.1, north: 33.2 };
      mockMapHandlers.moveend[0]();
      act(() => jest.advanceTimersByTime(1_500));
      expect(onBoundsChange).toHaveBeenCalledTimes(1);
      expect(onBoundsChange).toHaveBeenCalledWith(
        { west: -118.2, south: 33.1, east: -118.1, north: 33.2 },
        { interactionSource: "programmatic" },
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("does not reapply stale beach bounds after a cross-region command and drag", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    render(
      <InteractiveMap
        beaches={[{
          id: "san-diego",
          name: "San Diego",
          lat: 32.75,
          lon: -117.25,
        } as import("@/types/database").Beach]}
        showSwellField
        cameraCommand={{
          id: 1,
          source: "region",
          center: { lat: 21.28, lon: -157.85 },
        }}
      />,
    );

    await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalled());
    mockMapCenter = { lat: 21.28, lng: -157.85 };
    act(() => {
      mockMapHandlers.dragstart[0]({ originalEvent: new MouseEvent("mousedown") });
      mockMapHandlers.moveend[0]();
    });

    await waitFor(() => {
      expect(getMapInstance().setMaxBounds.mock.calls.at(-1)?.[0]).toBeNull();
    });
  });

  it("starts a replacement forecast load after a sub-threshold camera command", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {} } }),
    }) as unknown as typeof fetch;
    const beach = {
      id: "san-diego",
      name: "San Diego",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach;
    const beaches = [beach];
    const { rerender } = render(<InteractiveMap beaches={beaches} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    act(() => mockMapHandlers.moveend[0]());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_600));
    });
    const requestsBeforeCommand = (global.fetch as jest.Mock).mock.calls.length;

    rerender(
      <InteractiveMap
        beaches={beaches}
        cameraCommand={{
          id: 7,
          source: "region",
          center: { lat: 32.754, lon: -117.247 },
        }}
      />,
    );
    await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalled());
    mockMapCenter = { lat: 32.754, lng: -117.247 };
    act(() => mockMapHandlers.moveend[0]());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_600));
    });

    expect(global.fetch).toHaveBeenCalledTimes(requestsBeforeCommand + 1);
  });

  it("exposes the first validated absolute hourly envelope for an embed", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onHourlyTimelineLoaded = jest.fn();
    const timeline = {
      timestamps: [
        "2026-07-10T20:00:00.000Z",
        "2026-07-10T21:00:00.000Z",
      ],
      partitionsByBeach: { "beach-1": [null, null] },
      hasMore: false,
      nextStart: null,
    };
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {}, hourlySwellTimeline: timeline } }),
    })) as jest.Mock;

    render(
      <InteractiveMap
        beaches={[{ id: "beach-1", name: "Beach", lat: 32.75, lon: -117.25 } as import("@/types/database").Beach]}
        onHourlyTimelineLoaded={onHourlyTimelineLoaded}
        swellTimelineMode="hourly"
        swellTimelineStart="2026-07-10T20:00:00.000Z"
      />,
    );

    await waitFor(() => {
      expect(onHourlyTimelineLoaded).toHaveBeenCalledWith(timeline);
    });
    expect((global.fetch as jest.Mock).mock.calls.some(([url]) => new URL(String(url), 'https://example.com').searchParams.get('timelineStart') === '2026-07-10T20:00:00.000Z')).toBe(true);
  });

  it("commits current enrichment before the full hourly timeline resolves", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const originalFetch = global.fetch;
    const onDisplayForecastsChange = jest.fn();
    const onHourlyTimelineLoaded = jest.fn();
    const currentPartition = {
      s1Dir: 270,
      s1PeriodS: 14,
      s1HeightFt: 3.9,
      s2Dir: 200,
      s2PeriodS: 8,
      s2HeightFt: 1.9,
      windDir: 310,
      windMph: 12,
    };
    const timeline = {
      timestamps: ["2026-07-10T20:00:00.000Z"],
      partitionsByBeach: { "beach-1": [null] },
      hasMore: false,
      nextStart: null,
    };
    let resolveCurrent!: (response: Response) => void;
    let resolveTimeline!: (response: Response) => void;
    const deferredCurrent = new Promise<Response>((resolve) => {
      resolveCurrent = resolve;
    });
    const deferredTimeline = new Promise<Response>((resolve) => {
      resolveTimeline = resolve;
    });
    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://example.test");
      if (url.searchParams.get("timeline") === "hourly") {
        return deferredTimeline;
      }
      return deferredCurrent;
    }) as jest.Mock;

    const { unmount } = render(
      <InteractiveMap
        beaches={[{ id: "beach-1", name: "Beach", lat: 32.75, lon: -117.25 } as import("@/types/database").Beach]}
        onDisplayForecastsChange={onDisplayForecastsChange}
        onHourlyTimelineLoaded={onHourlyTimelineLoaded}
        swellTimelineMode="hourly"
      />,
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    expect(onDisplayForecastsChange).not.toHaveBeenCalled();

    await act(async () => {
      resolveCurrent({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            forecasts: { "beach-1": 3.9 },
            displayForecasts: { "beach-1": { label: "3-4ft" } },
            swellPartitions: { "beach-1": currentPartition },
          },
        }),
      } as Response);
      await deferredCurrent;
    });
    await waitFor(() => {
      expect(onDisplayForecastsChange).toHaveBeenCalledWith(
        expect.objectContaining({ get: expect.any(Function) }),
      );
    });
    expect(onDisplayForecastsChange.mock.calls[0][0].get("beach-1")).toEqual({
      label: "3-4ft",
    });
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });
    expect(onHourlyTimelineLoaded).not.toHaveBeenCalledWith(timeline);

    await act(async () => {
      resolveTimeline({
        ok: true,
        status: 200,
        json: async () => ({ data: { forecasts: {}, hourlySwellTimeline: timeline } }),
      } as Response);
      await deferredTimeline;
    });
    await waitFor(() => {
      expect(onHourlyTimelineLoaded).toHaveBeenCalledWith(timeline);
    });
    expect(onDisplayForecastsChange).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    global.fetch = originalFetch;
  });

  it("does not carry a prior hourly frame into a missing absolute timestamp", async () => {
    const { partitionAtAbsoluteTimelineIndex: resolve } = await import("@/components/map/interactive-map");
    const firstFrame = {
      s1Dir: 270, s1PeriodS: 12, s1HeightFt: 2,
      s2Dir: null, s2PeriodS: null, s2HeightFt: null,
      windDir: null, windMph: null,
    };
    const timeline = {
      timestamps: [
        "2026-07-10T20:00:00.000Z",
        "2026-07-10T21:00:00.000Z",
        "2026-07-10T22:00:00.000Z",
      ],
      partitionsByBeach: { "beach-1": [firstFrame, null, { ...firstFrame, s1HeightFt: 4 }] },
      hasMore: false,
      nextStart: null,
    };
    const partition = typeof resolve === "function"
      ? resolve(timeline, "beach-1", 1)
      : firstFrame;

    expect(partition).toBeUndefined();
    expect(resolve(timeline, "beach-1", 0)).toEqual(firstFrame);

    const malformedTimestampPartition = typeof resolve === "function"
      ? resolve(
        {
          ...timeline,
          timestamps: ["not-a-timestamp"],
          partitionsByBeach: { "beach-1": [firstFrame] },
        },
        "beach-1",
        0,
      )
      : firstFrame;
    expect(malformedTimestampPartition).toBeUndefined();

    const nonHourlyTimestampPartition = typeof resolve === "function"
      ? resolve(
        {
          ...timeline,
          timestamps: ["2026-07-10T20:30:00.000Z"],
          partitionsByBeach: { "beach-1": [firstFrame] },
        },
        "beach-1",
        0,
      )
      : firstFrame;
    expect(nonHourlyTimestampPartition).toBeUndefined();

    const mismatchedPartition = typeof resolve === "function"
      ? resolve(
        {
          ...timeline,
          partitionsByBeach: { "beach-1": [firstFrame] },
        },
        "beach-1",
        0,
      )
      : firstFrame;
    expect(mismatchedPartition).toBeUndefined();
  });

  it("interpolates absolute hourly partitions at a fractional playback position", async () => {
    const interactiveMapModule = await import("@/components/map/interactive-map");
    const resolve = interactiveMapModule.partitionAtAbsoluteTimelinePosition;
    const timeline = {
      timestamps: [
        "2026-07-10T20:00:00.000Z",
        "2026-07-10T21:00:00.000Z",
      ],
      partitionsByBeach: {
        "beach-1": [
          {
            s1Dir: 350, s1PeriodS: 10, s1HeightFt: 2,
            s2Dir: null, s2PeriodS: null, s2HeightFt: null,
            windDir: null, windMph: null,
          },
          {
            s1Dir: 10, s1PeriodS: 14, s1HeightFt: 4,
            s2Dir: null, s2PeriodS: null, s2HeightFt: null,
            windDir: null, windMph: null,
          },
        ],
      },
      hasMore: false,
      nextStart: null,
    };

    expect(resolve(timeline, "beach-1", 0.5)).toEqual(expect.objectContaining({
      s1HeightFt: 3,
      s1PeriodS: 12,
    }));
  });

  it("clears the debug center during map setup and cleanup", async () => {
    const mapWindow = window as typeof window & {
      __quiverMapDebugCenter?: { lat: number; lon: number };
    };
    mapWindow.__quiverMapDebugCenter = { lat: 1, lon: 2 };
    const { InteractiveMap } = await import("@/components/map/interactive-map");

    const { unmount } = render(<InteractiveMap beaches={[]} />);

    expect(mapWindow.__quiverMapDebugCenter).toBeUndefined();
    act(() => {
      mockMapHandlers.moveend[0]();
    });
    expect(mapWindow.__quiverMapDebugCenter).toEqual({
      lat: 32.7493,
      lon: -117.2511,
    });

    unmount();
    expect(mapWindow.__quiverMapDebugCenter).toBeUndefined();
  });

  it("only settles leash suspension at the latest command target", async () => {
    const { cameraCommandContainsCenter } = await import(
      "@/components/map/interactive-map"
    );
    const latestCommand = {
      id: 2,
      source: "gps" as const,
      center: { lat: 32.7702, lon: -117.2525 },
    };

    expect(
      cameraCommandContainsCenter(latestCommand, {
        lat: 20.6106,
        lon: -157.5,
      }),
    ).toBe(false);
    expect(
      cameraCommandContainsCenter(latestCommand, {
        lat: 32.7702,
        lon: -117.2525,
      }),
    ).toBe(true);
  });

  it("does not delegate map clicks from markers or conditions callouts", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onMapClick = jest.fn();
    render(<InteractiveMap beaches={[]} onMapClick={onMapClick} />);

    const marker = document.createElement("div");
    marker.dataset.testid = "beach-marker";
    const callout = document.createElement("div");
    callout.dataset.conditionsCallout = "true";

    act(() => {
      mockMapHandlers.click[0]({
        lngLat: { lat: 32.75, lng: -117.25 },
        originalEvent: { target: marker },
      });
      mockMapHandlers.click[0]({
        lngLat: { lat: 32.75, lng: -117.25 },
        originalEvent: { target: callout },
      });
    });
    expect(onMapClick).not.toHaveBeenCalled();
  });

  it("creates distinct custom spot markers and filters invalid coordinates", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const customSpots = [
      {
        id: "spot-1",
        name: "Public Peak",
        lat: 32.75,
        lon: -117.25,
        nearestBeachId: null,
        visibility: "public",
      },
      {
        id: "spot-2",
        name: "Bad Coordinates",
        lat: Number.NaN,
        lon: -117.26,
        nearestBeachId: null,
        visibility: "public",
      },
    ];

    render(<InteractiveMap beaches={[]} customSpots={customSpots} />);

    await waitFor(() => {
      const Marker = require("mapbox-gl").Marker;
      expect(
        Marker.mock.calls.some(
          ([options]: [{ element?: HTMLElement }]) =>
            options.element?.getAttribute("data-testid") ===
            "custom-spot-marker",
        ),
      ).toBe(true);
    });

    const Marker = require("mapbox-gl").Marker;
    const customMarkerIndex = Marker.mock.calls.findIndex(
      ([options]: [{ element?: HTMLElement }]) =>
        options.element?.getAttribute("data-custom-spot-id") === "spot-1",
    );
    const markerOptions = Marker.mock.calls[customMarkerIndex][0] as {
      anchor?: string;
      element?: HTMLElement;
    };
    const marker = mockMarkerInstances[customMarkerIndex];

    expect(
      Marker.mock.calls.some(
        ([options]: [{ element?: HTMLElement }]) =>
          options.element?.getAttribute("data-custom-spot-id") === "spot-2",
      ),
    ).toBe(false);
    expect(markerOptions.anchor).toBe("center");
    expect(markerOptions.element?.style.width).toBe("14px");
    expect(markerOptions.element?.style.height).toBe("14px");
    expect(markerOptions.element).toHaveAttribute(
      "data-testid",
      "custom-spot-marker",
    );
    expect(markerOptions.element).toHaveAttribute(
      "data-custom-spot-id",
      "spot-1",
    );
    expect(markerOptions.element).toHaveAttribute("title", "Public Peak");
    expect(markerOptions.element?.style.background).toBe("rgb(255, 255, 255)");
    expect(markerOptions.element?.style.borderWidth).toBe("2.5px");
    expect(markerOptions.element?.style.borderStyle).toBe("solid");
    expect(markerOptions.element?.style.borderColor).toBe("#f78e42");
    expect(markerOptions.element?.style.cursor).toBe("pointer");
    expect(marker.setLngLat).toHaveBeenCalledWith([-117.25, 32.75]);
  });

  it("opens the auth modal instead of navigating when an anonymous user clicks a custom spot", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const customSpots = [
      {
        id: "spot-1",
        name: "Public Peak",
        lat: 32.75,
        lon: -117.25,
        nearestBeachId: null,
        visibility: "public",
      },
    ];

    render(<InteractiveMap beaches={[]} customSpots={customSpots} />);

    await waitFor(() => {
      expect(getLastCustomSpotMarkerElement("spot-1")).toHaveAttribute(
        "data-testid",
        "custom-spot-marker",
      );
    });

    const markerElement = getLastCustomSpotMarkerElement("spot-1");
    const event = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    const stopPropagationSpy = jest.spyOn(event, "stopPropagation");

    fireEvent(markerElement, event);

    expect(stopPropagationSpy).toHaveBeenCalled();
    expect(mockRouterPush).not.toHaveBeenCalled();
    expect(mockTrackSignupCtaClick).toHaveBeenCalledWith({
      source: "custom-spot-spot-1",
      cta_type: "custom_spot_marker",
    });
    expect(await screen.findByTestId("auth-modal")).toBeInTheDocument();
  });

  it("navigates to the custom spot detail route when an authenticated user clicks a custom spot", async () => {
    mockUser = { id: "user-1" };
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const customSpots = [
      {
        id: "spot-1",
        name: "Public Peak",
        lat: 32.75,
        lon: -117.25,
        nearestBeachId: null,
        visibility: "public",
      },
    ];

    render(<InteractiveMap beaches={[]} customSpots={customSpots} />);

    await waitFor(() => {
      expect(mockLoadFavoriteBeaches).toHaveBeenCalledWith("user-1");
    });

    await waitFor(() => {
      expect(getLastCustomSpotMarkerElement("spot-1")).toHaveAttribute(
        "data-testid",
        "custom-spot-marker",
      );
    });

    fireEvent.click(getLastCustomSpotMarkerElement("spot-1"));

    expect(mockRouterPush).toHaveBeenCalledWith("/custom-spots/spot-1");
    expect(mockTrackSignupCtaClick).not.toHaveBeenCalled();
    expect(screen.queryByTestId("auth-modal")).not.toBeInTheDocument();
  });

  it("uses the current user after auth state changes without rebuilding the custom spot marker", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const customSpots = [
      {
        id: "spot-1",
        name: "Public Peak",
        lat: 32.75,
        lon: -117.25,
        nearestBeachId: null,
        visibility: "public",
      },
    ];
    const { rerender } = render(
      <InteractiveMap beaches={[]} customSpots={customSpots} />,
    );

    await waitFor(() => {
      expect(getLastCustomSpotMarkerElement("spot-1")).toHaveAttribute(
        "data-testid",
        "custom-spot-marker",
      );
    });

    mockUser = { id: "user-1" };
    rerender(<InteractiveMap beaches={[]} customSpots={customSpots} />);

    await waitFor(() => {
      expect(mockLoadFavoriteBeaches).toHaveBeenCalledWith("user-1");
    });

    const Marker = require("mapbox-gl").Marker;
    const matchingCalls = Marker.mock.calls.filter(
      ([options]: [{ element?: HTMLElement }]) =>
        options.element?.getAttribute("data-custom-spot-id") === "spot-1",
    );
    expect(matchingCalls).toHaveLength(1);

    fireEvent.click(getLastCustomSpotMarkerElement("spot-1"));

    expect(mockRouterPush).toHaveBeenCalledWith("/custom-spots/spot-1");
    expect(mockTrackSignupCtaClick).not.toHaveBeenCalled();
  });

  it("reuses stable custom spot markers and removes only missing ids", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const spotOne = {
      id: "spot-1",
      name: "Public Peak",
      lat: 32.75,
      lon: -117.25,
      nearestBeachId: null,
      visibility: "public",
    };
    const spotTwo = {
      id: "spot-2",
      name: "Inside Bowl",
      lat: 32.76,
      lon: -117.26,
      nearestBeachId: null,
      visibility: "public",
    };

    const { rerender } = render(
      <InteractiveMap beaches={[]} customSpots={[spotOne, spotTwo]} />,
    );

    await waitFor(() => {
      expect(getLastCustomSpotMarkerElement("spot-1")).toHaveAttribute(
        "data-testid",
        "custom-spot-marker",
      );
      expect(getLastCustomSpotMarkerElement("spot-2")).toHaveAttribute(
        "data-testid",
        "custom-spot-marker",
      );
    });

    const firstMarker = mockMarkerInstances.find((marker, index) => {
      const Marker = require("mapbox-gl").Marker;
      const options = Marker.mock.calls[index]?.[0] as { element?: HTMLElement };
      return options.element?.getAttribute("data-custom-spot-id") === "spot-1";
    });
    const secondMarker = mockMarkerInstances.find((marker, index) => {
      const Marker = require("mapbox-gl").Marker;
      const options = Marker.mock.calls[index]?.[0] as { element?: HTMLElement };
      return options.element?.getAttribute("data-custom-spot-id") === "spot-2";
    });
    if (!firstMarker || !secondMarker) {
      throw new Error("Expected both custom spot markers to be created");
    }

    rerender(<InteractiveMap beaches={[]} customSpots={[spotOne]} />);

    expect(firstMarker.remove).not.toHaveBeenCalled();
    expect(secondMarker.remove).toHaveBeenCalledTimes(1);
    expect(
      (window as typeof window & { __quiverMapVisibleMarkerCount?: number })
        .__quiverMapVisibleMarkerCount,
    ).toBe(1);
  });

  it("reuses stable beach markers across equivalent cluster updates", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const beach = {
      id: "beach-1",
      name: "Stable Beach",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach;
    const { rerender } = render(
      <InteractiveMap beaches={[beach]} disableBeachClustering />,
    );

    const Marker = require("mapbox-gl").Marker;
    await waitFor(() => {
      expect(
        Marker.mock.calls.filter(
          ([options]: [{ element?: HTMLElement }]) =>
            options.element?.getAttribute("data-beach-id") === beach.id,
        ),
      ).toHaveLength(1);
    });

    const markerCallIndex = Marker.mock.calls.findIndex(
      ([options]: [{ element?: HTMLElement }]) =>
        options.element?.getAttribute("data-beach-id") === beach.id,
    );
    const marker = mockMarkerInstances[markerCallIndex];
    const rebuildCount = (
      window as typeof window & { __quiverMapMarkerRebuildCount?: number }
    ).__quiverMapMarkerRebuildCount;

    rerender(
      <InteractiveMap beaches={[{ ...beach }]} disableBeachClustering />,
    );

    expect(
      Marker.mock.calls.filter(
        ([options]: [{ element?: HTMLElement }]) =>
          options.element?.getAttribute("data-beach-id") === beach.id,
      ),
    ).toHaveLength(1);
    expect(marker.remove).not.toHaveBeenCalled();
    expect(
      (
        window as typeof window & {
          __quiverMapMarkerRebuildCount?: number;
        }
      ).__quiverMapMarkerRebuildCount,
    ).toBe(rebuildCount);
    expect(
      (window as typeof window & { __quiverMapVisibleMarkerCount?: number })
        .__quiverMapVisibleMarkerCount,
    ).toBe(1);
  });

  it("reuses a stable cluster marker when equivalent beaches are reindexed", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const beaches = [
      {
        id: "beach-1",
        name: "Cluster Beach One",
        lat: 32.75,
        lon: -117.25,
      },
      {
        id: "beach-2",
        name: "Cluster Beach Two",
        lat: 32.7501,
        lon: -117.2501,
      },
    ] as import("@/types/database").Beach[];
    const { rerender } = render(<InteractiveMap beaches={beaches} />);

    const Marker = require("mapbox-gl").Marker;
    await waitFor(() => {
      expect(
        Marker.mock.calls.filter(
          ([options]: [{ element?: HTMLElement }]) =>
            options.element?.getAttribute("data-testid") === "cluster-marker",
        ),
      ).not.toHaveLength(0);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const clusterMarkerCallIndexes = Marker.mock.calls.reduce(
      (
        indexes: number[],
        [options]: [{ element?: HTMLElement }],
        index: number,
      ) => {
        if (options.element?.getAttribute("data-testid") === "cluster-marker") {
          indexes.push(index);
        }
        return indexes;
      },
      [],
    );
    const markerCallIndex = clusterMarkerCallIndexes.at(-1);
    if (markerCallIndex === undefined) {
      throw new Error("Expected a settled cluster marker");
    }
    const marker = mockMarkerInstances[markerCallIndex];
    const clusterMarkerCallCount = clusterMarkerCallIndexes.length;
    const rebuildCount = (
      window as typeof window & { __quiverMapMarkerRebuildCount?: number }
    ).__quiverMapMarkerRebuildCount;

    rerender(
      <InteractiveMap beaches={beaches.map((beach) => ({ ...beach }))} />,
    );

    expect(
      Marker.mock.calls.filter(
        ([options]: [{ element?: HTMLElement }]) =>
          options.element?.getAttribute("data-testid") === "cluster-marker",
      ),
    ).toHaveLength(clusterMarkerCallCount);
    expect(marker.remove).not.toHaveBeenCalled();
    expect(
      (
        window as typeof window & {
          __quiverMapMarkerRebuildCount?: number;
        }
      ).__quiverMapMarkerRebuildCount,
    ).toBe(rebuildCount);
    expect(
      (window as typeof window & { __quiverMapVisibleMarkerCount?: number })
        .__quiverMapVisibleMarkerCount,
    ).toBe(1);
  });

  describe("conditions callout during forecast playback", () => {
    const beach = {
      id: "beach-1",
      name: "Test Beach",
      lat: 32.75,
      lon: -117.25,
    } as unknown as import("@/types/database").Beach;

    function calloutMarkerCallCount(): number {
      const Marker = require("mapbox-gl").Marker;
      return Marker.mock.calls.filter(
        ([options]: [{ element?: HTMLElement }]) =>
          options.element?.getAttribute("data-conditions-callout") === "true",
      ).length;
    }

    function getBeachMarkerBadge(beachId: string): HTMLElement {
      const Marker = require("mapbox-gl").Marker;
      const matchingCalls = Marker.mock.calls.filter(
        ([options]: [{ element?: HTMLElement }]) =>
          options?.element?.getAttribute("data-beach-id") === beachId
      );
      const wrapper = matchingCalls[matchingCalls.length - 1]?.[0]
        ?.element as HTMLElement | undefined;
      const badge = wrapper?.querySelector<HTMLElement>(
        '[data-marker-badge="true"]'
      );
      if (!badge) throw new Error(`No tappable badge for beach ${beachId}`);
      return badge;
    }

    function fireMapClick(lng: number, lat: number): void {
      for (const handler of mockMapHandlers["click"] ?? []) {
        handler({ lngLat: { lng, lat } });
      }
    }

    it("does not rebuild the open callout for fractional index ticks within the same step", async () => {
      const { InteractiveMap } = await import(
        "@/components/map/interactive-map"
      );
      const onWaveHeightsChange = jest.fn();
      const renderProps = (index: number) => ({
        beaches: [beach],
        showConditionsOnTap: true,
        swellTimelineSteps: ["Now", "+3h", "+6h"],
        swellTimelineIndex: index,
        onWaveHeightsChange,
      });
      const { rerender } = render(<InteractiveMap {...renderProps(0)} />);

      // Both click handlers (generic map click + conditions tap) register once
      // the map reports ready; the conditions one is the second. Also wait for
      // the beach loader to settle — it swaps the partitions map identity, which
      // legitimately refreshes an open callout and would skew the counts below.
      await waitFor(() => {
        expect(mockMapHandlers["click"]?.length ?? 0).toBeGreaterThanOrEqual(2);
        expect(onWaveHeightsChange).toHaveBeenCalled();
      });
      // The loader's state commit lands via a scheduler macrotask; yield one so
      // the partitions-map identity is settled before the callout opens.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      fireMapClick(-117.25, 32.75);
      expect(calloutMarkerCallCount()).toBe(1);
      const markerConstructor = require("mapbox-gl").Marker as jest.Mock;
      const calloutElement = markerConstructor.mock.calls.find(([options]) => options.element?.hasAttribute("data-conditions-callout"))[0].element as HTMLElement;
      const replaceChildren = jest.spyOn(calloutElement, "replaceChildren");

      // Playback advances a fractional index every 80ms; ticks that round to the
      // same displayed step must not tear down and rebuild the callout marker.
      rerender(<InteractiveMap {...renderProps(0.08)} />);
      rerender(<InteractiveMap {...renderProps(0.16)} />);
      rerender(<InteractiveMap {...renderProps(0.24)} />);
      expect(calloutMarkerCallCount()).toBe(1);

      expect(replaceChildren).not.toHaveBeenCalled();

      // Crossing the rounding boundary into the next step refreshes exactly once.
      rerender(<InteractiveMap {...renderProps(0.56)} />);
      expect(calloutMarkerCallCount()).toBe(1);
      expect(replaceChildren).toHaveBeenCalledTimes(1);

      // Further ticks within the new step stay put again.
      rerender(<InteractiveMap {...renderProps(0.64)} />);
      rerender(<InteractiveMap {...renderProps(0.72)} />);
      expect(calloutMarkerCallCount()).toBe(1);
      expect(replaceChildren).toHaveBeenCalledTimes(1);
    });

    it("notifies the embed host when a pin opens, but not when it toggles off", async () => {
      const { InteractiveMap } = await import(
        "@/components/map/interactive-map"
      );
      const onLocationClick = jest.fn();

      render(
        <InteractiveMap
          beaches={[beach]}
          autoNavigateOnMarkerClick={false}
          disableBeachClustering
          markerDisplay="points"
          showConditionsOnTap
          onLocationClick={onLocationClick}
        />
      );

      await waitFor(() => {
        expect(getBeachMarkerBadge(beach.id)).toHaveAttribute(
          "data-marker-badge",
          "true"
        );
      });

      fireEvent.click(getBeachMarkerBadge(beach.id));
      const visual = getBeachMarkerBadge(beach.id).querySelector<HTMLElement>("[data-marker-visual]")!;
      expect(visual.style.transform).toBe("");
      expect(visual).toHaveStyle({ width: "25.2px", height: "25.2px" });
      expect(onLocationClick).toHaveBeenCalledTimes(1);
      expect(onLocationClick).toHaveBeenCalledWith(
        expect.objectContaining({ id: beach.id }),
        expect.objectContaining({ tideState: null, tideHeight: null }),
      );
      expect(calloutMarkerCallCount()).toBe(1);

      fireEvent.click(getBeachMarkerBadge(beach.id));
      expect(onLocationClick).toHaveBeenCalledTimes(1);
    });

    it.each(["hourly", "expandable-hourly"] as const)("shows canonical labels for %s partitions", async (mode) => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const beaches = Array.from({ length: 21 }, (_, index) => ({
        ...beach, id: `spot-${index}`, name: `Spot ${index}`, lat: 32.75 + index * 0.001,
      }));
      const partition = { conditionScore: 75, recommendationLabel: "Worth it", s1Dir: 190, s1HeightFt: 4, s1PeriodS: 12, s2Dir: null, s2HeightFt: null, s2PeriodS: null, windDir: 90, windMph: 6 };
      const sampledIds = new Set<string>();
      global.fetch = jest.fn(async (input: string) => {
        const params = new URL(input, "https://example.test").searchParams;
        const ids = (params.get("timelineBeachIds") ?? params.get("beachIds") ?? "").split(",");
        if (params.has("timelineBeachIds")) ids.forEach((id) => sampledIds.add(id));
        return { ok: true, status: 200, json: async () => ({ data: {
          forecasts: {},
          hourlySwellTimeline: {
            timestamps: ["2026-09-06T12:00:00.000Z", "2026-09-06T13:00:00.000Z"],
            partitionsByBeach: Object.fromEntries(ids.map((id) => [id, [partition, { ...partition, s1HeightFt: 5, conditionScore: 30, recommendationLabel: "Skip" }]])),
            hasMore: false, nextStart: null,
          },
        } }) };
      }) as jest.Mock;
      const props = { beaches, showSwellField: true, disableBeachClustering: true, showConditionsOnTap: true,
        autoNavigateOnMarkerClick: false, swellTimelineMode: mode };
      const view = render(<InteractiveMap {...props} />);
      await waitFor(() => expect(sampledIds.size).toBe(21));
      const excluded = beaches[20];
      await waitFor(() => expect(getBeachMarkerBadge(excluded.id)).toBeInstanceOf(HTMLElement));
      fireEvent.click(getBeachMarkerBadge(excluded.id));
      await waitFor(() => {
        expect(getBeachMarkerBadge(excluded.id).parentElement).toHaveAttribute("data-recommendation-label", "Worth it");
        const Marker = require("mapbox-gl").Marker;
        const callout = Marker.mock.calls.filter(([options]: [{ element?: HTMLElement }]) => options.element?.hasAttribute("data-conditions-callout")).at(-1)?.[0].element;
        expect(callout?.querySelector('[data-callout-banner="s1"]')).not.toBeNull();
        expect(callout).toHaveAttribute("aria-label", expect.stringContaining("SWELL 4ft, 12s"));
      });
      expect(calloutMarkerCallCount()).toBe(1);
      const badge = getBeachMarkerBadge(excluded.id);
      expect(badge.querySelector("[data-marker-visual]")).toHaveStyle({ borderStyle: "solid" });
      const requests = (global.fetch as jest.Mock).mock.calls.length;
      if (mode === "hourly") view.rerender(<InteractiveMap {...props} swellTimelineIndex={1} />);
      else fireEvent.change(screen.getByRole("slider", { name: "Forecast time" }), { target: { value: "1" } });
      await waitFor(() => expect(badge.parentElement).toHaveAttribute("data-recommendation-label", "Skip"));
      expect(getBeachMarkerBadge(excluded.id)).toBe(badge);
      expect(global.fetch).toHaveBeenCalledTimes(requests);
    });

    it("passes the displayed spot conditions to the embed host", async () => {
      const { InteractiveMap } = await import(
        "@/components/map/interactive-map"
      );
      const onLocationClick = jest.fn();
      const onDisplayForecastsChange = jest.fn();
      const partition = {
        s1Dir: 280,
        swellDirOm: 292.5,
        s1PeriodS: 13.6,
        s1HeightFt: 2.4,
        s2Dir: null,
        s2PeriodS: null,
        s2HeightFt: null,
        windDir: 270,
        windMph: 5.6,
      };
      global.fetch = jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            forecasts: { [beach.id]: 2.4 },
            displayForecasts: { [beach.id]: { label: "2-3ft" } },
            waterTemps: {},
            conditionScores: { [beach.id]: 82 },
            recommendationLabels: { [beach.id]: "Maybe" },
            displaySwell: {
              [beach.id]: {
                periodSeconds: 11.7,
                directionDeg: 205,
                heightFt: 4.1,
                source: "offshore",
              },
            },
            isCalibrated: { [beach.id]: false },
            swellPartitions: { [beach.id]: partition },
            hourlySwellTimeline: {
              timestamps: ["2026-07-10T20:00:00.000Z"],
              partitionsByBeach: { [beach.id]: [partition] },
              hasMore: false,
              nextStart: null,
            },
          },
        }),
      })) as jest.Mock;

      render(
        <InteractiveMap
          beaches={[beach]}
          autoNavigateOnMarkerClick={false}
          disableBeachClustering
          markerDisplay="points"
          showConditionsOnTap
          onDisplayForecastsChange={onDisplayForecastsChange}
          onLocationClick={onLocationClick}
        />
      );

      await waitFor(() => {
        const forecasts = onDisplayForecastsChange.mock.calls.at(-1)?.[0];
        expect(forecasts?.get(beach.id)).toMatchObject({ label: "2-3ft" });
        expect(getBeachMarkerBadge(beach.id)).toHaveAttribute(
          "data-marker-badge",
          "true",
        );
      });

      fireEvent.click(getBeachMarkerBadge(beach.id));

      expect(onLocationClick).toHaveBeenCalledWith(
        expect.objectContaining({ id: beach.id }),
        {
          conditionSummary: "Maybe",
          waterQualityHold: null,
          waveHeight: "2-3ft",
          swellPeriod: "11.7s",
          swellDirection: "SSW",
          swellLabel: "Offshore swell",
          isCalibrated: false,
          windSpeed: "6 mph",
          windDirection: "W",
          tideState: null,
          tideHeight: null,
        },
      );
    });
  });

  function timelineResponse(
    beachIds: string[],
    start: string,
    hours: number,
    hasMore: boolean,
  ): Record<string, unknown> {
    const startEpoch = Date.parse(start);
    const timestamps = Array.from({ length: hours }, (_, index) =>
      new Date(startEpoch + index * 60 * 60 * 1000).toISOString());
    return {
      data: {
        forecasts: {},
        hourlySwellTimeline: {
          timestamps,
          partitionsByBeach: Object.fromEntries(
            beachIds.map((id) => [id, timestamps.map(() => null)]),
          ),
          hasMore,
          nextStart: hasMore
            ? new Date(startEpoch + hours * 60 * 60 * 1000).toISOString()
            : null,
        },
      },
    };
  }

  it.each([
    ["advanced", "advanced"],
    [undefined, null],
  ] as const)("forwards skill %s on the initial bulk request", async (skillLevel, expected) => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {} } }),
    });

    render(
      <InteractiveMap
        beaches={[{
          id: "beach-1",
          name: "Mission Beach",
          lat: 32.77,
          lon: -117.25,
        } as import("@/types/database").Beach]}
        skillLevel={skillLevel}
      />,
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const requestUrl = new URL(
      String((global.fetch as jest.Mock).mock.calls[0][0]),
      "https://example.test",
    );
    expect(requestUrl.searchParams.get("skillLevel")).toBe(expected);
  });

  it("keeps the swell field in a truthful loading state until the initial forecast resolves", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    let resolveFetch: ((response: Response) => void) | null = null;
    global.fetch = jest.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    render(
      <InteractiveMap
        beaches={[
          {
            id: "beach-1",
            name: "Mission Beach",
            lat: 32.77,
            lon: -117.25,
          } as import("@/types/database").Beach,
        ]}
        showSwellField
        swellTimelineMode="expandable-hourly"
      />,
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const requestUrl = String((global.fetch as jest.Mock).mock.calls[0][0]);
    expect(requestUrl).toContain("timelineHours=240");
    expect(screen.getByTestId("swell-field-loading-note")).toBeInTheDocument();
    expect(screen.queryByTestId("swell-field-empty-note")).not.toBeInTheDocument();

    await act(async () => {
      resolveFetch?.({
        ok: true,
        status: 200,
        json: async () =>
          timelineResponse(
            ["beach-1"],
            "2026-07-10T20:00:00.000Z",
            48,
            false,
          ),
      } as Response);
    });

    await waitFor(() => {
      expect(screen.queryByTestId("swell-field-loading-note")).not.toBeInTheDocument();
      expect(screen.getByTestId("swell-field-empty-note")).toHaveAttribute(
        "role",
        "status",
      );
      expect(screen.getByTestId("swell-field-empty-note")).toHaveTextContent(
        "No swell data for this forecast hour",
      );
      expect(screen.getByTestId("swell-field-empty-note")).toHaveStyle({
        bottom: "12px",
      });
    });
  });

  async function renderGlobeSwellFieldAtZoom(zoom: number): Promise<void> {
    mockMapZoom = zoom;
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => timelineResponse(["beach-1"], "2026-07-10T20:00:00.000Z", 48, false),
    }) as unknown as typeof fetch;
    render(
      <InteractiveMap
        beaches={[{ id: "beach-1", name: "Mission Beach", lat: 32.77, lon: -117.25 } as import("@/types/database").Beach]}
        showSwellField
        swellTimelineMode="expandable-hourly"
        globeProjection
      />,
    );
    await waitFor(() => expect(screen.queryByTestId("swell-field-loading-note")).not.toBeInTheDocument());
    await waitFor(() => expect(getMapInstance().getZoom).toHaveBeenCalled());
  }

  it("on the globe from space, hides the no-swell note", async () => {
    await renderGlobeSwellFieldAtZoom(1.6);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByTestId("swell-field-empty-note")).not.toBeInTheDocument();
  });

  it("at region zoom, where the field is hidden, hides the no-swell note", async () => {
    await renderGlobeSwellFieldAtZoom(6.5);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByTestId("swell-field-empty-note")).not.toBeInTheDocument();
  });

  it("at region zoom, where the field is hidden, hides the loading note", async () => {
    mockMapZoom = 6.5;
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn(() => new Promise<Response>(() => {}));
    render(
      <InteractiveMap
        beaches={[{ id: "beach-1", name: "Mission Beach", lat: 32.77, lon: -117.25 } as import("@/types/database").Beach]}
        showSwellField
        swellTimelineMode="expandable-hourly"
        globeProjection
        initialZoom={6.5}
      />,
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("swell-field-loading-note")).not.toBeInTheDocument();
  });

  it("on the globe at zoom 8, still shows the no-swell note", async () => {
    await renderGlobeSwellFieldAtZoom(8);
    await waitFor(() => expect(screen.getByTestId("swell-field-empty-note")).toBeInTheDocument());
  });

  it("draws a No read dot when the loaded timeline has no data this hour", async () => {
    // The beach has a row in the loaded timeline, so its empty hour is a real
    // "No read". The flash after a globe move is stopped by keeping the last frame
    // (see "keeps the dots and the timeline on screen through a search on the globe").
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const response = timelineResponse(["beach-1"], "2026-07-10T20:00:00.000Z", 48, false);
    (response.data as Record<string, unknown>).recommendationLabels = { "beach-1": "Maybe" };
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => response,
    }) as unknown as typeof fetch;
    const Marker = require("mapbox-gl").Marker;
    const beachMarkers = (): HTMLElement[] =>
      Marker.mock.calls
        .map(([options]: [{ element?: HTMLElement }]) => options?.element)
        .filter((element: HTMLElement | undefined): element is HTMLElement =>
          element?.getAttribute("data-testid") === "beach-marker");

    render(
      <InteractiveMap
        beaches={[{ id: "beach-1", name: "Mission Beach", lat: 32.77, lon: -117.25 } as import("@/types/database").Beach]}
        disableBeachClustering
        markerDisplay="points"
        showSwellField
        swellTimelineMode="expandable-hourly"
        verdictDotMarkers
      />,
    );

    await waitFor(() => expect(screen.getByTestId("swell-field-empty-note")).toBeInTheDocument());
    await waitFor(() => expect(beachMarkers().at(-1)).toHaveAttribute("data-recommendation-label", "No read"));
  });

  it("rebuilds an owed swell mask on sourcedata without waiting for idle", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockStyleLayers = [{ id: "water" }];
    mockHasViewportChanged.mockReturnValue(false);
    mockTilesLoaded = false;
    mockQueryRenderedFeatures.mockImplementation(() =>
      mockQueryRenderedFeatures.mock.calls.length % 2 === 0 ? [{}] : [],
    );
    const partition = {
      s1Dir: 250,
      s1PeriodS: 13,
      s1HeightFt: 3,
      s2Dir: null,
      s2PeriodS: null,
      s2HeightFt: null,
      windDir: 280,
      windMph: 6,
    };
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: { "san-diego": partition },
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: { "san-diego": [partition] },
            hasMore: false,
            nextStart: null,
          },
        },
      }),
    }) as unknown as typeof fetch;
    const beach = {
      id: "san-diego",
      name: "San Diego",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach;

    render(
      <InteractiveMap
        beaches={[beach]}
        showSwellField
        swellLayerId="s1"
        swellTimelineMode="expandable-hourly"
      />,
    );

    // The provisional field build still queries and masks while tiles are stalled.
    await waitFor(() => expect(mockQueryRenderedFeatures).toHaveBeenCalled());
    await waitFor(() => expect(mockMapHandlers["style.load"].length).toBeGreaterThan(1));
    await waitFor(() => expect(mockMapHandlers.sourcedata.length).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const queriesAfterBuild = mockQueryRenderedFeatures.mock.calls.length;
    expect(queriesAfterBuild).toBeGreaterThan(0);

    const fire = (event: string): void => {
      act(() => {
        for (const handler of mockMapHandlers[event]) handler();
      });
    };

    // A sourcedata event rebuilds and re-masks once tiles finish, with no idle event.
    mockTilesLoaded = true;
    fire("sourcedata");
    await waitFor(() =>
      expect(mockQueryRenderedFeatures.mock.calls.length).toBeGreaterThan(queriesAfterBuild),
    );
    const queriesAfterTiles = mockQueryRenderedFeatures.mock.calls.length;

    // A style reload invalidates the cached verdicts and owes one more remask.
    fire("style.load");
    jest.useFakeTimers();
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    fire("data");
    await waitFor(() =>
      expect(mockQueryRenderedFeatures.mock.calls.length).toBeGreaterThan(
        queriesAfterTiles,
      ),
    );
    const queriesAfterStyle = mockQueryRenderedFeatures.mock.calls.length;

    // Loaded tiles can still have no queryable water features until rendered.
    mockQueryRenderedFeatures.mockReturnValue([]);
    fire("style.load");
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    fire("data");
    const queriesAfterRejectedPass = mockQueryRenderedFeatures.mock.calls.length;
    expect(queriesAfterRejectedPass).toBeGreaterThan(queriesAfterStyle);
    mockQueryRenderedFeatures.mockReturnValue([{}]);
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    fire("data");
    const queriesAfterRecovery = mockQueryRenderedFeatures.mock.calls.length;
    expect(queriesAfterRecovery).toBeGreaterThan(queriesAfterRejectedPass);
    fire("data");
    expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(queriesAfterRecovery);
    jest.useRealTimers();
  });

  it("probes only layers from the water source before trusting inland misses", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockStyleLayers = [
      { id: "water", source: "composite" },
      { id: "road", source: "composite" },
      { id: "other", source: "other-source" },
    ];
    mockQueryRenderedFeatures.mockImplementation((_query, options) =>
      (options as { layers: string[] }).layers.length === 1 ? [] : [{ layer: "road" }],
    );
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: {
            "san-diego": {
              s1Dir: 250,
              s1PeriodS: 13,
              s1HeightFt: 3,
              s2Dir: null,
              s2PeriodS: null,
              s2HeightFt: null,
              windDir: null,
              windMph: null,
            },
          },
        },
      }),
    }) as unknown as typeof fetch;

    render(
      <InteractiveMap
        beaches={[{
          id: "san-diego",
          name: "San Diego",
          lat: 32.75,
          lon: -117.25,
        } as import("@/types/database").Beach]}
        showSwellField
        swellLayerId="s1"
      />,
    );

    await waitFor(() => {
      expect(mockQueryRenderedFeatures).toHaveBeenCalledWith(
        [400, 300], { layers: ["water", "road"] },
      );
    });
    const probeCalls = mockQueryRenderedFeatures.mock.calls.filter(([, options]) =>
      (options as { layers: string[] }).layers.length === 2,
    );
    expect(probeCalls).toHaveLength(1);
    expect(mockQueryRenderedFeatures.mock.calls.every(([point]) => Array.isArray(point))).toBe(true);
  });

  it("bounds basemap point queries when no features are queryable", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockStyleLayers = [
      { id: "water", source: "composite" },
      { id: "road", source: "composite" },
    ];
    mockQueryRenderedFeatures.mockReturnValue([]);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: {
            "san-diego": {
              s1Dir: 250, s1PeriodS: 13, s1HeightFt: 3,
              s2Dir: null, s2PeriodS: null, s2HeightFt: null,
              windDir: null, windMph: null,
            },
          },
        },
      }),
    }) as unknown as typeof fetch;

    render(
      <InteractiveMap
        beaches={[{
          id: "san-diego", name: "San Diego", lat: 32.75, lon: -117.25,
        } as import("@/types/database").Beach]}
        showSwellField
        swellLayerId="s1"
      />,
    );

    await waitFor(() => expect(mockQueryRenderedFeatures.mock.calls.some(([, options]) =>
      (options as { layers: string[] }).layers.length === 2,
    )).toBe(true));
    const probeCalls = mockQueryRenderedFeatures.mock.calls.filter(([, options]) =>
      (options as { layers: string[] }).layers.length === 2,
    );
    expect(probeCalls).toHaveLength(10);
    expect(probeCalls.every(([point]) => Array.isArray(point) && point.length === 2)).toBe(true);
  });

  it("reuses cached cell verdicts across moveend and queries only missing cells", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockStyleLayers = [{ id: "water" }];
    mockHasViewportChanged.mockReturnValue(false);
    mockProject.mockImplementation(([lon]: [number, number]) => ({
      x: lon === -117.2 ? 900 : 400,
      y: 300,
    }));
    const partition = {
      s1Dir: 250,
      s1PeriodS: 13,
      s1HeightFt: 3,
      s2Dir: null,
      s2PeriodS: null,
      s2HeightFt: null,
      windDir: null,
      windMph: null,
    };
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: { "san-diego": partition },
        },
      }),
    }) as unknown as typeof fetch;

    render(
      <InteractiveMap
        beaches={[{
          id: "san-diego",
          name: "San Diego",
          lat: 32.75,
          lon: -117.25,
        } as import("@/types/database").Beach]}
        showSwellField
        swellLayerId="s1"
      />,
    );

    await waitFor(() => expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(132));
    mockProject.mockImplementation(() => ({ x: 400, y: 300 }));
    act(() => {
      for (const handler of mockMapHandlers.moveend) handler();
    });
    await waitFor(() => expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(144));

    act(() => {
      for (const handler of mockMapHandlers.moveend) handler();
    });
    expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(144);
  });

  it("invalidates cached water verdicts when the integer zoom bucket changes", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockStyleLayers = [{ id: "water" }];
    mockHasViewportChanged.mockReturnValue(false);
    const partition = {
      s1Dir: 250,
      s1PeriodS: 13,
      s1HeightFt: 3,
      s2Dir: null,
      s2PeriodS: null,
      s2HeightFt: null,
      windDir: null,
      windMph: null,
    };
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: { forecasts: {}, swellPartitions: { "san-diego": partition } },
      }),
    }) as unknown as typeof fetch;

    render(
      <InteractiveMap
        beaches={[{
          id: "san-diego",
          name: "San Diego",
          lat: 32.75,
          lon: -117.25,
        } as import("@/types/database").Beach]}
        showSwellField
        swellLayerId="s1"
      />,
    );

    await waitFor(() => expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(144));
    mockMapZoom = 13.9;
    act(() => {
      for (const handler of mockMapHandlers.moveend) handler();
    });
    expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(144);

    mockMapZoom = 14;
    act(() => {
      for (const handler of mockMapHandlers.moveend) handler();
    });
    await waitFor(() => expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(288));
  });

  it("updates a playback field from its cached grid without querying warm mask verdicts", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockStyleLayers = [{ id: "water" }];
    const first = {
      s1Dir: 250,
      s1PeriodS: 10,
      s1HeightFt: 2,
      s2Dir: null,
      s2PeriodS: null,
      s2HeightFt: null,
      windDir: null,
      windMph: null,
    };
    const second = { ...first, s1PeriodS: 16, s1HeightFt: 5 };
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: { "san-diego": first },
          swellPartitionTimeline: { "san-diego": [first, second] },
        },
      }),
    }) as unknown as typeof fetch;
    const beach = {
      id: "san-diego",
      name: "San Diego",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach;
    const props = (swellTimelineIndex: number) => ({
      beaches: [beach],
      showSwellField: true,
      swellLayerId: "s1" as const,
      swellTimelineSteps: ["Now", "+3h"],
      swellTimelineIndex,
    });
    const { rerender } = render(<InteractiveMap {...props(0)} />);

    await waitFor(() => expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(144));
    rerender(<InteractiveMap {...props(1)} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(144);
  });

  it("throttles repeated owed swell mask retries to once per second", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockStyleLayers = [{ id: "water" }];
    mockHasViewportChanged.mockReturnValue(false);
    mockQueryRenderedFeatures.mockReturnValue([]);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: {
            "san-diego": {
              s1Dir: 250,
              s1PeriodS: 13,
              s1HeightFt: 3,
              s2Dir: null,
              s2PeriodS: null,
              s2HeightFt: null,
              windDir: 280,
              windMph: 6,
            },
          },
        },
      }),
    }) as unknown as typeof fetch;

    render(
      <InteractiveMap
        beaches={[
          {
            id: "san-diego",
            name: "San Diego",
            lat: 32.75,
            lon: -117.25,
          } as import("@/types/database").Beach,
        ]}
        showSwellField
        swellLayerId="s1"
      />,
    );

    await waitFor(() => expect(mockQueryRenderedFeatures).toHaveBeenCalled());
    await waitFor(() => expect(mockMapHandlers.data.length).toBeGreaterThan(0));
    const fire = (event: "data" | "sourcedata"): void => {
      act(() => {
        for (const handler of mockMapHandlers[event]) handler();
      });
    };

    const queriesAfterBuild = mockQueryRenderedFeatures.mock.calls.length;
    fire("data");
    await waitFor(() =>
      expect(mockQueryRenderedFeatures.mock.calls.length).toBeGreaterThan(
        queriesAfterBuild,
      ),
    );
    const queriesAfterFirstRetry = mockQueryRenderedFeatures.mock.calls.length;
    jest.useFakeTimers();

    for (let event = 0; event < 10; event += 1) {
      fire(event % 2 === 0 ? "sourcedata" : "data");
    }
    expect(mockQueryRenderedFeatures).toHaveBeenCalledTimes(
      queriesAfterFirstRetry,
    );

    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    fire("data");
    await waitFor(() =>
      expect(mockQueryRenderedFeatures.mock.calls.length).toBeGreaterThan(
        queriesAfterFirstRetry,
      ),
    );
    jest.useRealTimers();
  });

  it("retries an owed swell mask on the fallback timer", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockStyleLayers = [{ id: "water" }];
    mockHasViewportChanged.mockReturnValue(false);
    mockTilesLoaded = false;
    mockQueryRenderedFeatures.mockImplementation(() =>
      mockQueryRenderedFeatures.mock.calls.length % 2 === 0 ? [{}] : [],
    );
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: {
            "san-diego": {
              s1Dir: 250,
              s1PeriodS: 13,
              s1HeightFt: 3,
              s2Dir: null,
              s2PeriodS: null,
              s2HeightFt: null,
              windDir: 280,
              windMph: 6,
            },
          },
        },
      }),
    }) as unknown as typeof fetch;

    render(
      <InteractiveMap
        beaches={[
          {
            id: "san-diego",
            name: "San Diego",
            lat: 32.75,
            lon: -117.25,
          } as import("@/types/database").Beach,
        ]}
        showSwellField
        swellLayerId="s1"
      />,
    );

    await waitFor(() => expect(mockQueryRenderedFeatures).toHaveBeenCalled());
    const queriesAfterBuild = mockQueryRenderedFeatures.mock.calls.length;
    mockTilesLoaded = true;

    await waitFor(
      () =>
        expect(mockQueryRenderedFeatures.mock.calls.length).toBeGreaterThan(
          queriesAfterBuild,
        ),
      { timeout: 2_000 },
    );
  });

  it("does not deadlock loaded swell data when map bounds are briefly unavailable", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    mockMapBoundsAvailable = false;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { "beach-1": 3 },
          swellPartitions: {
            "beach-1": {
              s1Dir: 250,
              s1PeriodS: 13,
              s1HeightFt: 3,
              s2Dir: null,
              s2PeriodS: null,
              s2HeightFt: null,
              windDir: 280,
              windMph: 6,
            },
          },
        },
      }),
    }) as unknown as typeof fetch;

    render(
      <InteractiveMap
        beaches={[
          {
            id: "beach-1",
            name: "Mission Beach",
            lat: 32.77,
            lon: -117.25,
          } as import("@/types/database").Beach,
        ]}
        showSwellField
      />,
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(screen.queryByTestId("swell-field-loading-note")).not.toBeInTheDocument();
      expect(screen.queryByTestId("swell-field-empty-note")).not.toBeInTheDocument();
    });
  });

  it.each([
    {
      label: "a 500 response",
      response: {
        ok: false,
        status: 500,
        json: async () => ({}),
      } as Response,
    },
    {
      label: "a malformed hourly envelope",
      response: {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            forecasts: {},
            hourlySwellTimeline: {
              timestamps: ["not-a-time"],
              partitionsByBeach: { "beach-1": [] },
              hasMore: false,
              nextStart: null,
            },
          },
        }),
      } as Response,
    },
  ])("labels $label as unavailable instead of empty", async ({ response }) => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn().mockResolvedValue(response);

    render(
      <InteractiveMap
        beaches={[
          {
            id: "beach-1",
            name: "Mission Beach",
            lat: 32.77,
            lon: -117.25,
          } as import("@/types/database").Beach,
        ]}
        showSwellField
        swellTimelineMode="expandable-hourly"
      />,
    );

    expect(
      await screen.findByTestId("swell-field-unavailable-note"),
    ).toHaveAttribute("role", "status");
    expect(screen.queryByTestId("swell-field-empty-note")).not.toBeInTheDocument();
  });

  it("aborts a stale forecast request before loading a replacement beach set", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const signals: AbortSignal[] = [];
    global.fetch = jest.fn(
      (input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const signal = init?.signal;
          if (signal) {
            signals.push(signal);
            signal.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }
          if (signals.length === 1) return;
          const url = new URL(String(input), "https://example.test");
          const ids = (url.searchParams.get("beachIds") ?? "")
            .split(",")
            .filter(Boolean);
          resolve({
            ok: true,
            status: 200,
            json: async () =>
              timelineResponse(ids, "2026-07-10T20:00:00.000Z", 8, false),
          } as Response);
        }),
    ) as unknown as typeof fetch;
    const beach = (id: string) => ({
      id,
      name: id,
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach);
    const { rerender } = render(
      <InteractiveMap
        beaches={[beach("a")]}
        swellTimelineMode="expandable-hourly"
      />,
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    rerender(
      <InteractiveMap
        beaches={[beach("b")]}
        swellTimelineMode="expandable-hourly"
      />,
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
  });

  it("repopulates on auth generation changes and discards the stale account response", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const signals: AbortSignal[] = [];
    let accessToken = "account-a-token";
    let authGeneration = 0;
    let resolveFirst!: (response: Response) => void;
    const firstResponse = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    global.fetch = jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      if (signals.length === 1) return firstResponse;
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ data: { forecasts: { a: 7 } } }),
      } as Response);
    }) as unknown as typeof fetch;
    const getAccessToken = (): string => accessToken;
    const getAuthGeneration = (): number => authGeneration;
    const onWaveHeightsChange = jest.fn();
    const beaches = [{
      id: "a",
      name: "A",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach];
    const { rerender } = render(
      <InteractiveMap
        authGeneration={0}
        beaches={beaches}
        getAccessToken={getAccessToken}
        getAuthGeneration={getAuthGeneration}
        onWaveHeightsChange={onWaveHeightsChange}
      />,
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    accessToken = "account-b-token";
    authGeneration = 1;
    rerender(
      <InteractiveMap
        authGeneration={1}
        beaches={beaches}
        getAccessToken={getAccessToken}
        getAuthGeneration={getAuthGeneration}
        onWaveHeightsChange={onWaveHeightsChange}
      />,
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    await act(async () => {
      resolveFirst({
        ok: true,
        status: 200,
        json: async () => ({ data: { forecasts: { a: 3 } } }),
      } as Response);
      await firstResponse;
    });
    await waitFor(() => {
      expect(
        onWaveHeightsChange.mock.calls.some(([waveHeights]) => waveHeights.get("a") === 7),
      ).toBe(true);
    });
    expect(signals[0].aborted).toBe(true);
    expect((global.fetch as jest.Mock).mock.calls[0][1].headers).toEqual({
      Authorization: "Bearer account-a-token",
    });
    expect((global.fetch as jest.Mock).mock.calls[1][1].headers).toEqual({
      Authorization: "Bearer account-b-token",
    });
    expect(
      onWaveHeightsChange.mock.calls.some(([waveHeights]) => waveHeights.get("a") === 3),
    ).toBe(false);
  });

  it("aborts and invalidates a stale forecast request when the region viewport changes", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const signals: AbortSignal[] = [];
    global.fetch = jest.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) return;
          signals.push(signal);
          signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    ) as unknown as typeof fetch;
    const beach = {
      id: "san-diego",
      name: "San Diego",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach;
    const { rerender } = render(
      <InteractiveMap beaches={[beach]} swellTimelineMode="expandable-hourly" />,
    );
    await waitFor(() => expect(signals).toHaveLength(1));

    rerender(
      <InteractiveMap
        beaches={[beach]}
        swellTimelineMode="expandable-hourly"
        regionViewport={{
          region: "Oahu",
          key: "oahu",
          center: [21.28, -157.85],
          zoom: 11,
        }}
      />,
    );

    await waitFor(() => expect(signals[0].aborted).toBe(true));
    expect(getMapInstance().easeTo).toHaveBeenCalledWith({
      center: [-157.85, 21.28],
      zoom: 11,
      duration: 800,
    });
  });

  it("removes the prior coast's swell state as soon as a new region is requested", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onHourlyTimelineLoaded = jest.fn();
    const partition = {
      s1Dir: 250,
      s1PeriodS: 13,
      s1HeightFt: 3,
      s2Dir: null,
      s2PeriodS: null,
      s2HeightFt: null,
      windDir: 280,
      windMph: 6,
    };
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: { "san-diego": partition },
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: { "san-diego": [partition] },
            hasMore: false,
            nextStart: null,
          },
        },
      }),
    }) as unknown as typeof fetch;
    const beach = {
      id: "san-diego",
      name: "San Diego",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach;
    const { rerender } = render(
      <InteractiveMap
        beaches={[beach]}
        showSwellField
        swellTimelineMode="expandable-hourly"
        onHourlyTimelineLoaded={onHourlyTimelineLoaded}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByTestId("swell-field-loading-note")).not.toBeInTheDocument();
      expect(screen.getByTestId("swell-day-timeline")).toBeInTheDocument();
    });

    rerender(
      <InteractiveMap
        beaches={[beach]}
        showSwellField
        swellTimelineMode="expandable-hourly"
        onHourlyTimelineLoaded={onHourlyTimelineLoaded}
        regionViewport={{
          region: "Oahu",
          key: "oahu",
          center: [21.28, -157.85],
          zoom: 11,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("swell-field-loading-note")).toBeInTheDocument();
      expect(screen.queryByTestId("swell-day-timeline")).not.toBeInTheDocument();
    });
    expect(onHourlyTimelineLoaded).toHaveBeenLastCalledWith(null);
  });

  it("keeps enriched state during the initial native viewport correction", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const partition = {
      s1Dir: 250,
      s1PeriodS: 13,
      s1HeightFt: 3,
      s2Dir: null,
      s2PeriodS: null,
      s2HeightFt: null,
      windDir: 280,
      windMph: 6,
    };
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          swellPartitions: { "san-diego": partition },
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: { "san-diego": [partition] },
            hasMore: false,
            nextStart: null,
          },
        },
      }),
    }) as unknown as typeof fetch;
    const beach = {
      id: "san-diego",
      name: "San Diego",
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach;
    const { rerender } = render(
      <InteractiveMap
        beaches={[beach]}
        showSwellField
        swellTimelineMode="expandable-hourly"
      />,
    );

    await waitFor(() => {
      expect(screen.queryByTestId("swell-field-loading-note")).not.toBeInTheDocument();
      expect(screen.getByTestId("swell-day-timeline")).toBeInTheDocument();
    });

    rerender(
      <InteractiveMap
        beaches={[beach]}
        showSwellField
        swellTimelineMode="expandable-hourly"
        regionViewport={{
          region: "native",
          key: "native-1",
          center: [32.78, -117.26],
          zoom: 11.5,
        }}
      />,
    );

    await waitFor(() => {
      expect(getMapInstance().easeTo).toHaveBeenCalledWith({
        center: [-117.26, 32.78],
        zoom: 11.5,
        duration: 800,
      });
    });
    expect(screen.queryByTestId("swell-field-loading-note")).not.toBeInTheDocument();
    expect(screen.getByTestId("swell-day-timeline")).toBeInTheDocument();
  });

  it("reloads a same-count beach replacement but not stable equivalent ordering", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://example.test");
      const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
      return {
        ok: true,
        status: 200,
        json: async () => timelineResponse(ids, "2026-07-10T20:00:00.000Z", 8, false),
      } as Response;
    });
    const beach = (id: string) => ({
      id,
      name: id,
      lat: 32.75,
      lon: -117.25,
    } as import("@/types/database").Beach);
    const prefix = Array.from({ length: 20 }, (_, i) => beach(`prefix-${i}`));
    const { rerender } = render(
      <InteractiveMap beaches={[...prefix, beach("a"), beach("b")]} swellTimelineMode="expandable-hourly" />,
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));

    rerender(
      <InteractiveMap beaches={[...prefix, beach("b"), beach("a")]} swellTimelineMode="expandable-hourly" />,
    );
    await act(async () => Promise.resolve());
    expect(global.fetch).toHaveBeenCalledTimes(2);

    rerender(
      <InteractiveMap beaches={[...prefix, beach("a"), beach("c")]} swellTimelineMode="expandable-hourly" />,
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(4));
    expect(new URL(String((global.fetch as jest.Mock).mock.calls[3][0]), "https://example.test").searchParams.get("beachIds")).toBe("a,c");
  });

  it("uses the latest beach scope when a queued pan finishes after region loading", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://example.test");
      const ids = (url.searchParams.get("beachIds") ?? "").split(",");
      return {
        ok: true, status: 200,
        json: async () => timelineResponse(ids, "2026-07-10T20:00:00.000Z", 8, false),
      } as Response;
    });
    const beach = (id: string) => ({ id, name: id, lat: 32.75, lon: -117.25 } as import("@/types/database").Beach);
    const { rerender } = render(<InteractiveMap beaches={[beach("old")]} swellTimelineMode="expandable-hourly" />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockMapHandlers.moveend).toEqual(expect.arrayContaining([expect.any(Function)])));
    jest.useFakeTimers();
    act(() => mockMapHandlers.moveend[0]());
    rerender(<InteractiveMap beaches={[beach("new")]} swellTimelineMode="expandable-hourly" />);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await act(async () => { await jest.advanceTimersByTimeAsync(1500); });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(new URL(String((global.fetch as jest.Mock).mock.calls.at(-1)[0]), "https://example.test").searchParams.get("beachIds")).toBe("new");
  });

  it("retains loaded forecast data when a background refresh fails", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    const onDisplayForecastsChange = jest.fn();
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true, status: 200,
      json: async () => ({ data: { forecasts: { a: 3 }, displayForecasts: { a: { label: "3ft" } }, swellPartitions: { a: { s1Dir: 180, s1HeightFt: 3, s1PeriodS: 12, s2Dir: null, s2HeightFt: null, s2PeriodS: null, windDir: null, windMph: null } } } }),
    }).mockResolvedValue({ ok: false, status: 500 });
    const a = { id: "a", name: "Osprey", lat: 32.75, lon: -117.25 } as import("@/types/database").Beach;
    const { rerender } = render(<InteractiveMap beaches={[a]} onDisplayForecastsChange={onDisplayForecastsChange} />);
    await waitFor(() => expect(onDisplayForecastsChange).toHaveBeenCalledTimes(1));
    rerender(<InteractiveMap beaches={[a, { ...a, id: "b" }]} onDisplayForecastsChange={onDisplayForecastsChange} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    await act(async () => Promise.resolve());
    expect(onDisplayForecastsChange).toHaveBeenCalledTimes(1);
    expect(onDisplayForecastsChange.mock.calls[0][0].get("a")).toEqual({ label: "3ft" });
  });

  it("keeps loaded forecasts when the focused beach or camera changes", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://example.test");
      const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
      return {
        ok: true,
        status: 200,
        json: async () => timelineResponse(ids, "2026-07-10T20:00:00.000Z", 8, false),
      } as Response;
    });
    const beaches = Array.from({ length: 10 }, (_, index) => ({
      id: `a${index}`,
      name: `Beach ${index}`,
      lat: 32.75,
      lon: -117.25,
    })) as import("@/types/database").Beach[];
    const { rerender } = render(
      <InteractiveMap
        beaches={beaches}
        swellTimelineMode="expandable-hourly"
        timelineFocusBeachId="a0"
      />,
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    rerender(
      <InteractiveMap
        beaches={beaches}
        swellTimelineMode="expandable-hourly"
        timelineFocusBeachId="a9"
      />,
    );

    await act(async () => Promise.resolve());
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const firstUrl = new URL(String((global.fetch as jest.Mock).mock.calls[0][0]), "https://example.test");
    expect(firstUrl.searchParams.get("timelineBeachIds")?.split(",")).toContain("a9");
    mockMapCenter = { lat: 32.77, lng: -117.26 };
    await act(async () => {
      mockMapHandlers.moveend[0]();
      await new Promise((resolve) => setTimeout(resolve, 1600));
    });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("tracks bounded scrub, play, and pause actions with local-time horizon metadata and no tick spam", async () => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://example.test");
      const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
      return {
        ok: true,
        status: 200,
        json: async () => timelineResponse(ids, "2026-07-10T20:00:00.000Z", 10, false),
      } as Response;
    });
    render(
      <InteractiveMap
        beaches={[{ id: "a", name: "A", lat: 21.28, lon: -157.85 } as import("@/types/database").Beach]}
        showSwellField
        swellTimelineMode="expandable-hourly"
        viewTimezone="Pacific/Honolulu"
      />,
    );
    const slider = await screen.findByRole("slider", { name: "Forecast time" });
    fireEvent.change(slider, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Play forecast timeline" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause forecast timeline" }));

    const timelineCalls = () => mockTrackEvent.mock.calls.filter(
      ([event, options]) => event === "map_interaction"
        && String(options?.metadata?.action).startsWith("timeline_"),
    );
    expect(timelineCalls().map(([, options]) => options.metadata.action)).toEqual([
      "timeline_scrub",
      "timeline_play",
      "timeline_pause",
    ]);
    expect(timelineCalls()[0][1]).toMatchObject({
      debounceMs: 250,
      metadata: {
        active_timestamp_utc: "2026-07-10T21:00:00.000Z",
        timezone: "Pacific/Honolulu",
        active_local_hour: "2026-07-10T11:00",
        loaded_horizon_hours: 10,
      },
    });
    const callCount = timelineCalls().length;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(timelineCalls()).toHaveLength(callCount);
    expect(mockUser).toBeNull();
  });

  it.each([
    ["success", true],
    ["exhausted", false],
    ["failure", true],
  ] as const)("emits one requested and one %s extension result", async (result, hasMore) => {
    const { InteractiveMap } = await import("@/components/map/interactive-map");
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://example.test");
      const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
      const isExtension = url.searchParams.has("timelineStart");
      return {
        ok: true,
        status: 200,
        json: async () => isExtension
          ? timelineResponse(
            result === "failure" ? ["unexpected-beach"] : ids,
            "2026-07-11T04:00:00.000Z",
            4,
            hasMore,
          )
          : timelineResponse(ids, "2026-07-10T20:00:00.000Z", 8, true),
      } as Response;
    });
    render(
      <InteractiveMap
        beaches={[{ id: "a", name: "A", lat: 21.28, lon: -157.85 } as import("@/types/database").Beach]}
        getAccessToken={() => "signed-user-token"}
        showSwellField
        skillLevel="advanced"
        swellTimelineMode="expandable-hourly"
        viewTimezone="Pacific/Honolulu"
      />,
    );
    const slider = await screen.findByRole("slider", { name: "Forecast time" });
    fireEvent.change(slider, { target: { value: "3" } });
    await waitFor(() => {
      const extensionResults = mockTrackEvent.mock.calls
        .filter(([, options]) => options?.metadata?.action === "timeline_extend")
        .map(([, options]) => options.metadata.extension_result);
      expect(extensionResults).toEqual(["requested", result]);
    });
    for (const [requestUrl, requestInit] of (global.fetch as jest.Mock).mock.calls) {
      expect(new URL(String(requestUrl), "https://example.test").searchParams.get("skillLevel"))
        .toBe("advanced");
      expect(requestInit).toEqual(expect.objectContaining({
        headers: { Authorization: "Bearer signed-user-token" },
      }));
    }
  });
  describe("globe opening (map_globe_intro)", () => {
    const coastCommand = {
      id: 1,
      source: "fallback" as const,
      center: { lat: 32.7702, lon: -117.2525 },
    };
    const oneBeach = [{
      id: "mission-beach",
      name: "Mission Beach",
      lat: 32.7702,
      lon: -117.2525,
    } as import("@/types/database").Beach];

    function getMapOptions(): Record<string, unknown> {
      const Map = require("mapbox-gl").Map;
      return Map.mock.calls[Map.mock.calls.length - 1][0];
    }

    it("builds today's flat map at the coast when the globe is off", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          beaches={oneBeach}
          initialCenter={[32.7702, -117.2525]}
          initialZoom={12}
          cameraCommand={coastCommand}
        />,
      );

      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalledWith({
        center: [-117.2525, 32.7702],
        zoom: 13,
        duration: 800,
      }));
      const options = getMapOptions();
      expect(options).not.toHaveProperty("projection");
      expect(options.center).toEqual([-117.2525, 32.7702]);
      expect(options.zoom).toBe(12);
      act(() => mockMapHandlers["style.load"]?.forEach((handler) => handler()));
      expect((getMapInstance() as unknown as { setFog: jest.Mock }).setFog).not.toHaveBeenCalled();
      expect(getMapInstance().easeTo).not.toHaveBeenCalled();
    });

    it("keeps the globe projection without the opening at the coast", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          beaches={oneBeach}
          initialCenter={[32.7702, -117.2525]}
          initialZoom={12}
          cameraCommand={coastCommand}
          globeProjection
        />,
      );

      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalledWith(
        expect.objectContaining({ duration: 800 }),
      ));
      expect(getMapOptions()).toMatchObject({ projection: "globe", zoom: 12 });
      act(() => mockMapHandlers["style.load"]?.forEach((handler) => handler()));
      expect((getMapInstance() as unknown as { setFog: jest.Mock }).setFog).toHaveBeenCalledWith({
        color: "#252D6B",
        "high-color": "#161A40",
        "horizon-blend": 0.04,
        "space-color": "#0B0E24",
        "star-intensity": 0.55,
      });
    });

    const basemapLayers = [
      { id: "water", type: "fill", source: "composite" },
      { id: "country-label", type: "symbol", source: "composite", minzoom: 1, maxzoom: 10 },
      { id: "settlement-major-label", type: "symbol", source: "composite", minzoom: 2 },
      { id: "poi-label", type: "symbol", source: "composite", minzoom: 6 },
      { id: "app-symbols", type: "symbol", source: "quiver-own" },
    ];

    it("starts the basemap labels at the region-dot zoom on the globe, again after a style load", async () => {
      mockStyleLayers = basemapLayers;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={oneBeach} initialZoom={12} globeProjection globeIntro />);
      const setLayerZoomRange = (getMapInstance() as unknown as { setLayerZoomRange: jest.Mock }).setLayerZoomRange;
      await waitFor(() => expect(setLayerZoomRange).toHaveBeenCalledTimes(3));
      expect(setLayerZoomRange.mock.calls).toEqual([
        ["country-label", 5, 10],
        ["settlement-major-label", 5, 24],
        ["poi-label", 6, 24],
      ]);
      setLayerZoomRange.mockClear();
      act(() => mockMapHandlers["style.load"]?.forEach((handler) => handler()));
      await waitFor(() => expect(setLayerZoomRange).toHaveBeenCalledTimes(3));
    });

    it("leaves the basemap labels alone with the flag off", async () => {
      mockStyleLayers = basemapLayers;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={oneBeach} initialZoom={12} />);
      await waitFor(() => expect((getMapInstance() as unknown as { getBounds: jest.Mock }).getBounds).toHaveBeenCalled());
      act(() => mockMapHandlers["style.load"]?.forEach((handler) => handler()));
      await act(async () => Promise.resolve());
      expect((getMapInstance() as unknown as { setLayerZoomRange: jest.Mock }).setLayerZoomRange).not.toHaveBeenCalled();
    });

    function mapContainer(): HTMLElement {
      return (getMapInstance() as unknown as { getContainer: () => HTMLElement }).getContainer();
    }

    it("opens at the planet with free gestures, and a drag on the map hands over the globe", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          beaches={oneBeach}
          initialCenter={[32.7702, -117.2525]}
          initialZoom={12}
          cameraCommand={coastCommand}
          globeProjection
          globeIntro
        />,
      );

      expect(getMapOptions()).toMatchObject({
        projection: "globe",
        center: [-135, 28],
        zoom: 1.6,
      });
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalled());
      const dragPan = (getMapInstance() as unknown as { dragPan: { disable: jest.Mock } }).dragPan;
      expect(dragPan.disable).not.toHaveBeenCalled();

      const stop = getMapInstance().stop as jest.Mock;
      stop.mockClear();
      act(() => {
        fireEvent.pointerDown(mapContainer());
      });
      expect(stop).toHaveBeenCalled();
      const turnSegments = (getMapInstance().easeTo as jest.Mock).mock.calls.length;

      expect(getMapInstance().flyTo).not.toHaveBeenCalled();
      // The turn does not restart on the next moveend.
      act(() => mockMapHandlers.moveend?.forEach((handler) => handler()));
      expect((getMapInstance().easeTo as jest.Mock).mock.calls.length).toBe(turnSegments);
    });

    it("does not replay the held opening target when a drag makes the user the camera owner", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={coastCommand}
          globeProjection
          globeIntro
        />,
      );
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalled());
      act(() => {
        fireEvent.pointerDown(mapContainer());
      });
      // map-view flips the owner to "user" on dragstart: same command, globeIntro off.
      rerender(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={coastCommand}
          globeProjection
          globeIntro={false}
        />,
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(getMapInstance().flyTo).not.toHaveBeenCalled();
    });

    it("keeps turning when the input is outside the map", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={coastCommand}
          globeProjection
          globeIntro
        />,
      );
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalled());
      const stop = getMapInstance().stop as jest.Mock;
      stop.mockClear();
      const searchBox = document.createElement("input");
      document.body.appendChild(searchBox);
      act(() => {
        fireEvent.pointerDown(searchBox);
        fireEvent.keyDown(searchBox, { key: "m" });
        fireEvent.keyDown(mapContainer(), { key: "m" });
      });
      expect(stop).not.toHaveBeenCalled();
      act(() => {
        fireEvent.keyDown(mapContainer(), { key: "ArrowLeft" });
      });
      expect(stop).toHaveBeenCalled();
      searchBox.remove();
    });

    it("drops a late opening command after the user took the globe", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          globeProjection
          globeIntro
        />,
      );
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalled());
      act(() => {
        fireEvent.wheel(mapContainer());
      });
      rerender(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={{ id: 1, source: "gps", center: { lat: 32.77, lon: -117.25 } }}
          globeProjection
          globeIntro
        />,
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(getMapInstance().flyTo).not.toHaveBeenCalled();
    });

    it("never flies in on its own; an opening location only turns that coast to face the camera", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          beaches={oneBeach}
          initialCenter={[32.7702, -117.2525]}
          initialZoom={12}
          cameraCommand={coastCommand}
          globeProjection
          globeIntro
        />,
      );
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalledWith({
        center: [-117.2525, 32.7702],
        duration: 2500,
      }));
      const turnCallsBefore = (getMapInstance().easeTo as jest.Mock).mock.calls.length;
      await new Promise((resolve) => setTimeout(resolve, 4500));
      expect(getMapInstance().flyTo).not.toHaveBeenCalled();
      expect(getMapInstance().fitBounds).not.toHaveBeenCalled();
      for (const [options] of (getMapInstance().easeTo as jest.Mock).mock.calls) {
        expect(options).not.toHaveProperty("zoom");
      }
      // The planet rests facing the coast: the next moveend starts no turn segment.
      act(() => mockMapHandlers.moveend?.forEach((handler) => handler()));
      expect((getMapInstance().easeTo as jest.Mock).mock.calls.length).toBe(turnCallsBefore);
    }, 10000);

    it("keeps the planet still for reduced motion", async () => {
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          globeProjection
          globeIntro
          globeIntroTurn={false}
        />,
      );
      expect(getMapOptions()).toMatchObject({ center: [-135, 28], zoom: 1.6 });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(getMapInstance().easeTo).not.toHaveBeenCalled();
    });

    it("dives a search from the planet to the coast zoom", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(
        <InteractiveMap beaches={[]} initialZoom={12} cameraCommand={coastCommand} globeProjection globeIntro />,
      );
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalled());
      rerender(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={{ id: 2, source: "search", center: { lat: 21.28, lon: -157.85 } }}
          globeProjection
          globeIntro={false}
        />,
      );
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalledWith({
        center: [-157.85, 21.28],
        zoom: 12,
        duration: 3500,
      }));
      expect(getMapInstance().flyTo).toHaveBeenCalledTimes(1);
    });

    it("keeps the zoom for a search after the user zoomed to the coast by hand", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(
        <InteractiveMap beaches={[]} initialZoom={12} globeProjection globeIntro />,
      );
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalled());
      act(() => {
        fireEvent.wheel(mapContainer());
      });
      act(() => mockMapHandlers.zoomstart.forEach((handler) => handler({ originalEvent: new WheelEvent("wheel") })));
      mockMapZoom = 9;
      act(() => mockMapHandlers.moveend?.forEach((handler) => handler()));
      rerender(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={{ id: 2, source: "search", center: { lat: 21.28, lon: -157.85 } }}
          globeProjection
          globeIntro={false}
        />,
      );
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenLastCalledWith({
        center: [-157.85, 21.28],
        zoom: 9,
        duration: 800,
      }));
    });

    it("dives a search to the coast zoom after the user zoomed back out to space", async () => {
      mockMapZoom = 9;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(
        <InteractiveMap beaches={[]} initialZoom={12} globeProjection globeIntro={false} />,
      );
      await waitFor(() => expect(mockMapHandlers.zoomstart?.length).toBeGreaterThan(0));
      act(() => mockMapHandlers.zoomstart.forEach((handler) => handler({ originalEvent: new WheelEvent("wheel") })));
      mockMapZoom = 2;
      act(() => mockMapHandlers.moveend?.forEach((handler) => handler()));
      rerender(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={{ id: 2, source: "search", center: { lat: 21.28, lon: -157.85 } }}
          globeProjection
          globeIntro={false}
        />,
      );
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenLastCalledWith({
        center: [-157.85, 21.28],
        zoom: 12,
        duration: 3500,
      }));
    });

    it("still lands at the coast zoom when a second search stops the dive mid-air", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(
        <InteractiveMap beaches={[]} initialZoom={12} globeProjection globeIntro />,
      );
      await waitFor(() => expect(getMapInstance().easeTo).toHaveBeenCalled());
      rerender(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={{ id: 2, source: "search", center: { lat: 34.03, lon: -118.68 } }}
          globeProjection
          globeIntro={false}
        />,
      );
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalledTimes(1));
      mockMapZoom = 2.6;
      act(() => mockMapHandlers["once:moveend"]?.forEach((handler) => handler()));
      rerender(
        <InteractiveMap
          beaches={[]}
          initialZoom={12}
          cameraCommand={{ id: 3, source: "search", center: { lat: 34.04, lon: -118.7 } }}
          globeProjection
          globeIntro={false}
        />,
      );
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenLastCalledWith({
        center: [-118.7, 34.04],
        zoom: 12,
        duration: 3500,
      }));
    });

    it("shows the Globe view control from zoom 4 and flies out to the planet", async () => {
      mockMapZoom = 12;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={oneBeach} initialZoom={12} globeProjection />);
      const control = await screen.findByRole("button", { name: "Globe view" });
      fireEvent.click(control);
      // No centre in the call: the fly out keeps the current centre.
      expect(getMapInstance().flyTo).toHaveBeenLastCalledWith({ zoom: 1.6, duration: 3500 });
    });

    it("fits the planet to a phone map at open and for the Globe view fly out", async () => {
      const width = jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(412);
      const height = jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
      try {
        const { planetZoomForContainer } = await import("@/components/map/map-globe-intro");
        const phoneZoom = planetZoomForContainer(412, 700);
        expect(phoneZoom).toBeLessThan(1.6);
        mockMapZoom = 12;
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(<InteractiveMap beaches={oneBeach} initialZoom={12} globeProjection globeIntro />);
        expect(getMapOptions()).toMatchObject({ center: [-135, 28], zoom: phoneZoom });
        const control = await screen.findByRole("button", { name: "Globe view" });
        fireEvent.click(control);
        expect(getMapInstance().flyTo).toHaveBeenLastCalledWith({ zoom: phoneZoom, duration: 3500 });
      } finally {
        width.mockRestore();
        height.mockRestore();
      }
    });

    it("shows and hides the Globe view control as soon as the camera rests", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={oneBeach} initialZoom={12} globeProjection />);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(screen.queryByRole("button", { name: "Globe view" })).not.toBeInTheDocument();
      mockMapZoom = 12;
      act(() => mockMapHandlers.moveend.forEach((handler) => handler()));
      expect(screen.getByRole("button", { name: "Globe view" })).toBeInTheDocument();
      mockMapZoom = 1.6;
      act(() => mockMapHandlers.moveend.forEach((handler) => handler()));
      expect(screen.queryByRole("button", { name: "Globe view" })).not.toBeInTheDocument();
    });

    it("hides the Globe view control from space and with the flag off", async () => {
      mockMapZoom = 2;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { unmount } = render(<InteractiveMap beaches={oneBeach} initialZoom={12} globeProjection />);
      await waitFor(() => expect(getMapInstance().getZoom).toHaveBeenCalled());
      expect(screen.queryByRole("button", { name: "Globe view" })).not.toBeInTheDocument();
      unmount();
      mockMapZoom = 12;
      render(<InteractiveMap beaches={oneBeach} initialZoom={12} />);
      await waitFor(() => expect(getMapInstance().getZoom).toHaveBeenCalled());
      expect(screen.queryByRole("button", { name: "Globe view" })).not.toBeInTheDocument();
    });

    it("shows no preload preview pills while the map loads", async () => {
      const originalFetch = global.fetch;
      global.fetch = jest.fn(() => new Promise<Response>(() => {})) as typeof fetch;
      const beach = { id: "preloaded-beach", name: "Preloaded Beach", lat: 32.75, lon: -117.25 } as import("@/types/database").Beach;
      mockFetchNearbyBeaches.mockResolvedValue({ data: [beach] });
      try {
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(
          <InteractiveMap
            disableBeachClustering
            initialCenter={[mockMapCenter.lat, mockMapCenter.lng]}
            verdictDotMarkers
          />,
        );
        await waitFor(() => expect(mockFetchNearbyBeaches).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(global.fetch).toHaveBeenCalled());
        expect(screen.getByTestId("map-loading-overlay")).toBeInTheDocument();
        expect(screen.queryByTestId("map-preload-preview")).not.toBeInTheDocument();
      } finally {
        global.fetch = originalFetch;
      }
    });

    it("draws no beach marker until its forecast resolves, and no wave pill", async () => {
      const originalFetch = global.fetch;
      let resolveForecast: ((response: Response) => void) | null = null;
      global.fetch = jest.fn((url: RequestInfo | URL) => {
        if (String(url).includes("/api/forecasts/bulk")) {
          return new Promise<Response>((resolve) => {
            resolveForecast = resolve;
          });
        }
        if (String(url).includes("/api/custom-spots/current-display")) {
          // The planet-view pill came from this path: a public spot's own wave label.
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ data: { displays: { "spot-1": { label: "5-6ft" } } } }),
          } as Response);
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: {} }) } as Response);
      }) as typeof fetch;
      const quiet = { id: "quiet-beach", name: "Quiet Cove", lat: 32.75, lon: -117.25 } as import("@/types/database").Beach;
      const peak = { id: "peak-beach", name: "Peak Point", lat: 32.77, lon: -117.27 } as import("@/types/database").Beach;
      mockFetchNearbyBeaches.mockResolvedValue({ data: [quiet, peak] });
      const customSpots = [{
        id: "spot-1",
        name: "Public Peak",
        lat: 32.76,
        lon: -117.26,
        nearestBeachId: "peak-beach",
        visibility: "public",
      }];
      const elements = (testId: string): HTMLElement[] => {
        const Marker = require("mapbox-gl").Marker;
        return Marker.mock.calls
          .map(([options]: [{ element?: HTMLElement }]) => options?.element)
          .filter((element: HTMLElement | undefined): element is HTMLElement =>
            element?.getAttribute("data-testid") === testId);
      };
      try {
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(
          <InteractiveMap
            customSpots={customSpots as never}
            disableBeachClustering
            markerDisplay="points"
            initialCenter={[32.75, -117.25]}
            verdictDotMarkers
          />,
        );
        await waitFor(() => expect(resolveForecast).not.toBeNull());
        await waitFor(() => expect(elements("custom-spot-marker").length).toBeGreaterThan(0));
        expect(elements("beach-marker")).toHaveLength(0);
        expect(screen.queryByTestId("map-preload-preview")).not.toBeInTheDocument();

        await act(async () => {
          resolveForecast?.({
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                forecasts: { [quiet.id]: 5.5, [peak.id]: 5.5 },
                displayForecasts: { [quiet.id]: { label: "5-6ft" }, [peak.id]: { label: "5-6ft" } },
                recommendationLabels: { [quiet.id]: null, [peak.id]: "Maybe" },
                swellPartitions: {},
              },
            }),
          } as Response);
        });

        await waitFor(() => expect(elements("beach-marker").length).toBeGreaterThan(0));
        await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining("/api/custom-spots/current-display"),
          expect.anything(),
        ));
        await act(async () => {
          await Promise.resolve();
        });
        const beachMarker = elements("beach-marker")
          .filter((element) => element.getAttribute("data-recommendation-label") === "No read")
          .at(-1) as HTMLElement;
        expect(beachMarker).toHaveAttribute("data-recommendation-label", "No read");
        const visual = beachMarker.querySelector("[data-marker-visual='true']") as HTMLElement;
        expect(visual.style.borderStyle).toBe("solid");
        expect(elements("custom-spot-marker").at(-1)).toHaveAttribute("data-recommendation-label", "Maybe");
        for (const element of elements("custom-spot-marker")) {
          expect(element).not.toHaveAttribute("data-wave-label");
          expect(element.textContent).toBe("");
        }
      } finally {
        global.fetch = originalFetch;
      }
    });

    function liveBeachMarker(beachId: string): HTMLElement | undefined {
      return mockMarkerInstances
        .filter((marker) => marker.remove.mock.calls.length === 0)
        .map((marker) => (marker as unknown as { getElement: () => HTMLElement }).getElement())
        .find((element) => element.getAttribute("data-beach-id") === beachId);
    }

    const maybePartition = {
      s1Dir: 180, s1HeightFt: 3, s1PeriodS: 12,
      s2Dir: null, s2HeightFt: null, s2PeriodS: null,
      windDir: null, windMph: null, recommendationLabel: "Maybe",
    };

    // Every beach reads "Maybe" at every hour of an 8-hour timeline.
    function labelledTimeline(ids: string[]): Record<string, unknown> {
      const response = timelineResponse(ids, "2026-07-10T20:00:00.000Z", 8, false) as {
        data: { hourlySwellTimeline: { partitionsByBeach: Record<string, unknown[]> } } & Record<string, unknown>;
      };
      const byBeach = response.data.hourlySwellTimeline.partitionsByBeach;
      for (const id of ids) byBeach[id] = byBeach[id].map(() => maybePartition);
      response.data.recommendationLabels = Object.fromEntries(ids.map((id) => [id, "Maybe"]));
      response.data.swellPartitions = Object.fromEntries(ids.map((id) => [id, maybePartition]));
      return response;
    }

    function respondWith(build: (ids: string[]) => Record<string, unknown>): typeof fetch {
      return jest.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "https://example.test");
        const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
        return { ok: true, status: 200, json: async () => build(ids) } as Response;
      }) as unknown as typeof fetch;
    }

    const beachA = { id: "beach-a", name: "Beach A", lat: 32.75, lon: -117.25 } as import("@/types/database").Beach;
    const beachB = { id: "beach-b", name: "Beach B", lat: 32.76, lon: -117.26 } as import("@/types/database").Beach;
    const searchCommand = { id: 7, source: "search" as const, center: { lat: 32.751, lon: -117.251 } };

    function globeTimelineProps(globe: boolean) {
      return {
        disableBeachClustering: true,
        markerDisplay: "points" as const,
        showSwellField: true,
        swellTimelineMode: "expandable-hourly" as const,
        initialZoom: 12,
        globeProjection: globe,
        verdictDotMarkers: globe,
        // The app always passes region dots with the globe on (null until they load).
        regionDots: globe ? null : undefined,
      };
    }

    // Beach dots show from the region zoom (5) up, so the dive starts above the coast, not in space.
    it("dives to a beach dot clicked above the coast, then opens its preview", async () => {
      mockMapZoom = 6;
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const onLocationClick = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} regionDots={null} onLocationClick={onLocationClick} />,
      );
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toBeInstanceOf(HTMLElement));
      const badge = liveBeachMarker(beachA.id)?.querySelector<HTMLElement>('[data-marker-badge="true"]');
      fireEvent.click(badge as HTMLElement);

      expect(getMapInstance().flyTo).toHaveBeenLastCalledWith({
        center: [-117.25, 32.75],
        zoom: 12,
        duration: 3500,
      });
      expect(onLocationClick).not.toHaveBeenCalled();
      mockMapZoom = 12;
      act(() => mockMapHandlers["once:moveend"]?.forEach((handler) => handler()));
      expect(onLocationClick).toHaveBeenCalledWith(
        expect.objectContaining({ id: beachA.id }),
        expect.anything(),
      );
    });

    it("dives to a spot dot clicked above the coast, with no page change", async () => {
      mockMapZoom = 6;
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const spot = { id: "spot-1", name: "Public Peak", lat: 32.76, lon: -117.26, nearestBeachId: beachA.id, visibility: "public" };
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[beachA]} customSpots={[spot] as never} {...globeTimelineProps(true)} regionDots={null} />);
      await waitFor(() => expect(getLastCustomSpotMarkerElement("spot-1")).toBeInstanceOf(HTMLElement));
      fireEvent.click(getLastCustomSpotMarkerElement("spot-1"));
      expect(getMapInstance().flyTo).toHaveBeenLastCalledWith({ center: [-117.26, 32.76], zoom: 12, duration: 3500 });
      expect(mockRouterPush).not.toHaveBeenCalled();
      expect(screen.queryByTestId("auth-modal")).not.toBeInTheDocument();
    });

    it("closes the open beach preview when the Globe view flies out", async () => {
      mockMapZoom = 12;
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} showConditionsOnTap />);
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toBeInstanceOf(HTMLElement));
      fireEvent.click(liveBeachMarker(beachA.id)?.querySelector<HTMLElement>('[data-marker-badge="true"]') as HTMLElement);
      const callout = mockMarkerInstances.find((marker) =>
        (marker as unknown as { getElement: () => HTMLElement }).getElement().getAttribute("data-conditions-callout") === "true");
      expect(callout?.remove).not.toHaveBeenCalled();
      fireEvent.click(await screen.findByRole("button", { name: "Globe view" }));
      expect(callout?.remove).toHaveBeenCalled();
    });

    it("closes the open beach preview popup when the Globe view flies out", async () => {
      mockMapZoom = 12;
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} />);
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toBeInstanceOf(HTMLElement));
      const Popup = require("mapbox-gl").Popup as jest.Mock;
      Popup.mockClear();
      fireEvent.click(liveBeachMarker(beachA.id)?.querySelector<HTMLElement>('[data-marker-badge="true"]') as HTMLElement);
      const popup = Popup.mock.results.at(-1)?.value as { remove: jest.Mock };
      expect(popup.remove).not.toHaveBeenCalled();
      fireEvent.click(await screen.findByRole("button", { name: "Globe view" }));
      expect(popup.remove).toHaveBeenCalled();
    });

    function calloutCount(): number {
      return mockMarkerInstances.filter((marker) =>
        (marker as unknown as { getElement: () => HTMLElement }).getElement().getAttribute("data-conditions-callout") === "true").length;
    }

    it("opens no conditions preview for a tap on the planet from space", async () => {
      mockMapZoom = 1.6;
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} showConditionsOnTap />);
      // From space the beach dot is hidden behind its region dot; wait for the beach's data instead.
      await screen.findByTestId("swell-day-timeline");
      const tap = (): void => act(() => {
        for (const handler of mockMapHandlers.click ?? []) handler({ lngLat: { lng: -117.26, lat: 32.74 } });
      });
      tap();
      expect(calloutCount()).toBe(0);
      expect(getMapInstance().flyTo).not.toHaveBeenCalled();
      mockMapZoom = 12;
      tap();
      expect(calloutCount()).toBe(1);
    });

    it("reports the zoom at the end of a user gesture", async () => {
      mockMapZoom = 1.6;
      const onUserCameraInteraction = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[]} globeProjection onUserCameraInteraction={onUserCameraInteraction} />);
      await waitFor(() => expect(mockMapHandlers.dragstart?.length).toBeGreaterThan(0));
      act(() => mockMapHandlers.dragstart[0]({ originalEvent: new MouseEvent("mousedown") }));
      act(() => mockMapHandlers.moveend?.forEach((handler) => handler()));
      expect(onUserCameraInteraction).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: "pan", phase: "end", zoom: 1.6 }),
      );
    });

    it("opens a dot clicked at the coast zoom at once, with no dive", async () => {
      mockMapZoom = 12;
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const onLocationClick = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} onLocationClick={onLocationClick} />,
      );
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toBeInstanceOf(HTMLElement));
      (getMapInstance().flyTo as jest.Mock).mockClear();
      fireEvent.click(liveBeachMarker(beachA.id)?.querySelector<HTMLElement>('[data-marker-badge="true"]') as HTMLElement);
      expect(getMapInstance().flyTo).not.toHaveBeenCalled();
      expect(onLocationClick).toHaveBeenCalledTimes(1);
    });

    it("never blinks a dot on screen while a list that keeps it loads batch by batch", async () => {
      mockMapZoom = 12;
      let releaseHeld!: () => void;
      const held = new Promise<void>((resolve) => { releaseHeld = resolve; });
      let holdBeachA = false;
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "https://example.test");
        const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
        if (holdBeachA && ids.includes(beachA.id)) await held;
        return { ok: true, status: 200, json: async () => labelledTimeline(ids) } as Response;
      }) as unknown as typeof fetch;
      const others = Array.from({ length: 20 }, (_, index) =>
        ({ id: `other-${index}`, name: `Other ${index}`, lat: 32.8 + index * 0.01, lon: -117.27 }) as import("@/types/database").Beach);
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} />);
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toBeInstanceOf(HTMLElement));
      const markerA = liveBeachMarker(beachA.id);
      holdBeachA = true;
      rerender(<InteractiveMap beaches={[beachA, ...others]} {...globeTimelineProps(true)} />);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(liveBeachMarker(beachA.id)).toBe(markerA);
      await act(async () => {
        releaseHeld();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      await waitFor(() => expect(liveBeachMarker("other-0")).toBeInstanceOf(HTMLElement));
    });

    function everBeachMarker(beachId: string, label: string): boolean {
      return mockMarkerInstances
        .map((marker) => (marker as unknown as { getElement: () => HTMLElement }).getElement())
        .some((element) =>
          element.getAttribute("data-beach-id") === beachId &&
          element.getAttribute("data-recommendation-label") === label);
    }

    // The label each beach marker had when it was built (a later refresh rewrites the element).
    function recordBuiltBeachLabels(): { labels: string[]; restore: () => void } {
      const Marker = require("mapbox-gl").Marker as jest.Mock;
      const build = Marker.getMockImplementation()!;
      const labels: string[] = [];
      Marker.mockImplementation((options?: { element?: HTMLElement }) => {
        const element = options?.element;
        if (element?.getAttribute("data-testid") === "beach-marker") {
          labels.push(`${element.getAttribute("data-beach-id")}:${element.getAttribute("data-recommendation-label")}`);
        }
        return build(options);
      });
      return { labels, restore: () => Marker.mockImplementation(build) };
    }

    it("draws a beach from a failed forecast batch as No read once the load ends", async () => {
      mockMapZoom = 12;
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "https://example.test");
        const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
        if (ids.includes(beachB.id)) return { ok: false, status: 500, json: async () => ({}) } as Response;
        return { ok: true, status: 200, json: async () => labelledTimeline(ids) } as Response;
      }) as unknown as typeof fetch;
      const coast = Array.from({ length: 20 }, (_, index) =>
        ({ id: `coast-${index}`, name: `Coast ${index}`, lat: 32.8 + index * 0.01, lon: -117.27 }) as import("@/types/database").Beach);
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap beaches={[...coast, beachB]} {...globeTimelineProps(true)} />);
      await waitFor(() => expect(liveBeachMarker("coast-0")).toHaveAttribute("data-recommendation-label", "Maybe"));
      await waitFor(() => expect(liveBeachMarker(beachB.id)).toHaveAttribute("data-recommendation-label", "No read"));
      // The marker refresh keeps it the small solid dot, not the dashed ring.
      await act(async () => Promise.resolve());
      const noRead = liveBeachMarker(beachB.id)!.querySelector<HTMLElement>("[data-marker-visual='true']")!;
      expect(noRead.style.borderStyle).toBe("solid");
      expect(noRead.style.width).toBe("12px");
      warn.mockRestore();
    });

    it("never draws a No read placeholder for a beach whose batch is still loading", async () => {
      mockMapZoom = 12;
      let releaseHeld!: () => void;
      const held = new Promise<void>((resolve) => { releaseHeld = resolve; });
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "https://example.test");
        const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
        if (ids.includes(beachB.id)) await held;
        return { ok: true, status: 200, json: async () => labelledTimeline(ids) } as Response;
      }) as unknown as typeof fetch;
      const coast = Array.from({ length: 20 }, (_, index) =>
        ({ id: `coast-${index}`, name: `Coast ${index}`, lat: 32.8 + index * 0.01, lon: -117.27 }) as import("@/types/database").Beach);
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const built = recordBuiltBeachLabels();
      try {
        render(<InteractiveMap beaches={[...coast, beachB]} {...globeTimelineProps(true)} />);
        await waitFor(() => expect(coast.some((beach) => everBeachMarker(beach.id, "Maybe"))).toBe(true));
        expect(liveBeachMarker(beachB.id)).toBeUndefined();
        await act(async () => {
          releaseHeld();
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        await waitFor(() => expect(liveBeachMarker(beachB.id)).toHaveAttribute("data-recommendation-label", "Maybe"));
        expect(built.labels).toContain(`${beachB.id}:Maybe`);
        expect(built.labels.filter((entry) => entry.endsWith(":No read"))).toEqual([]);
      } finally {
        built.restore();
      }
    });

    it("shows no empty note when the first batch of a new coast lands with no data", async () => {
      mockMapZoom = 12;
      let releaseHeld!: () => void;
      const held = new Promise<void>((resolve) => { releaseHeld = resolve; });
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "https://example.test");
        const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
        if (ids.includes(beachB.id)) {
          await held;
          return { ok: true, status: 200, json: async () => labelledTimeline(ids) } as Response;
        }
        if (ids.includes(beachA.id)) return { ok: true, status: 200, json: async () => labelledTimeline(ids) } as Response;
        return { ok: true, status: 200, json: async () => timelineResponse(ids, "2026-07-10T20:00:00.000Z", 8, false) } as Response;
      }) as unknown as typeof fetch;
      const coast = Array.from({ length: 20 }, (_, index) =>
        ({ id: `coast-${index}`, name: `Coast ${index}`, lat: 21.3 + index * 0.01, lon: -157.85 }) as import("@/types/database").Beach);
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} />);
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toBeInstanceOf(HTMLElement));
      rerender(<InteractiveMap beaches={[...coast, beachB]} {...globeTimelineProps(true)} />);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("coast-0"), expect.anything());
      expect(screen.queryByTestId("swell-field-empty-note")).not.toBeInTheDocument();
      await act(async () => {
        releaseHeld();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      await waitFor(() => expect(liveBeachMarker(beachB.id)).toBeInstanceOf(HTMLElement));
    });

    it("keeps the dots and the timeline on screen through a search on the globe", async () => {
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const onHourlyTimelineLoaded = jest.fn();
      const props = { ...globeTimelineProps(true), onHourlyTimelineLoaded };
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(<InteractiveMap beaches={[beachA]} {...props} />);
      await screen.findByTestId("swell-day-timeline");
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toBeInstanceOf(HTMLElement));

      rerender(<InteractiveMap beaches={[beachA]} {...props} cameraCommand={searchCommand} />);
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalled());
      await act(async () => Promise.resolve());
      expect(onHourlyTimelineLoaded).not.toHaveBeenCalledWith(null);
      expect(screen.getByTestId("swell-day-timeline")).toBeInTheDocument();
      expect(screen.queryByTestId("swell-field-loading-note")).not.toBeInTheDocument();
      expect(liveBeachMarker(beachA.id)).toBeInstanceOf(HTMLElement);
    });

    it("still clears the frame on a search with the globe off", async () => {
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const onHourlyTimelineLoaded = jest.fn();
      const props = { ...globeTimelineProps(false), onHourlyTimelineLoaded };
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(<InteractiveMap beaches={[beachA]} {...props} />);
      await screen.findByTestId("swell-day-timeline");
      expect(onHourlyTimelineLoaded).not.toHaveBeenCalled();

      rerender(<InteractiveMap beaches={[beachA]} {...props} cameraCommand={searchCommand} />);
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalled());
      expect(onHourlyTimelineLoaded).toHaveBeenLastCalledWith(null);
    });

    it("holds the playhead when the reload after a globe search brings the same hours", async () => {
      global.fetch = respondWith((ids) => labelledTimeline(ids));
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} />);
      const slider = await screen.findByRole("slider", { name: "Forecast time" });
      fireEvent.change(slider, { target: { value: "5" } });
      expect(slider).toHaveValue("5");
      const fetchesBefore = (global.fetch as jest.Mock).mock.calls.length;

      rerender(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} cameraCommand={searchCommand} />);
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalled());
      await act(async () => {
        mockMapHandlers.moveend?.forEach((handler) => handler());
        await new Promise((resolve) => setTimeout(resolve, 1600));
      });
      expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(fetchesBefore);
      expect(screen.getByRole("slider", { name: "Forecast time" })).toHaveValue("5");
    });

    it("clears the kept frame when the load after a globe search fails", async () => {
      let calls = 0;
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        calls += 1;
        if (calls > 1) return { ok: false, status: 500, json: async () => ({}) } as Response;
        const url = new URL(String(input), "https://example.test");
        const ids = (url.searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
        return { ok: true, status: 200, json: async () => labelledTimeline(ids) } as Response;
      }) as unknown as typeof fetch;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      const { rerender } = render(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} />);
      await screen.findByTestId("swell-day-timeline");
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toHaveAttribute("data-recommendation-label", "Maybe"));

      rerender(<InteractiveMap beaches={[beachA]} {...globeTimelineProps(true)} cameraCommand={searchCommand} />);
      await waitFor(() => expect(calls).toBeGreaterThan(1));
      await waitFor(() => expect(screen.queryByTestId("swell-day-timeline")).not.toBeInTheDocument());
      // The kept "Maybe" is gone; once the load has ended the beach still opens, as "No read".
      await waitFor(() => expect(liveBeachMarker(beachA.id)).toHaveAttribute("data-recommendation-label", "No read"));
    });
  });

  describe("region dots (map_globe_intro)", () => {
    const beachA = { id: "beach-a", name: "Beach A", lat: 32.75, lon: -117.25 } as import("@/types/database").Beach;
    const spot = { id: "spot-1", name: "Public Peak", lat: 32.76, lon: -117.26, nearestBeachId: null, visibility: "public" };
    const regions = [
      { id: "san-diego", name: "San Diego", center: { lat: 32.878, lon: -117.261 }, zoom: 8.5, best: "Worth it" as const },
      { id: "oregon", name: "Oregon", center: { lat: 44.023, lon: -124.211 }, zoom: 5.5, best: "Skip" as const },
      { id: "tofino", name: "Tofino", center: { lat: 49.094, lon: -125.826 }, zoom: 11.5, best: null },
    ];
    const labelled = {
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: { [beachA.id]: 3 }, recommendationLabels: { [beachA.id]: "Maybe" }, swellPartitions: {} } }),
    } as Response;
    const liveElements = (testId: string): HTMLElement[] =>
      mockMarkerInstances
        .filter((marker) => marker.remove.mock.calls.length === 0)
        .map((marker) => (marker as unknown as { getElement: () => HTMLElement }).getElement())
        .filter((element) => element.getAttribute("data-testid") === testId);
    const zoomTo = (zoom: number): void => {
      mockMapZoom = zoom;
      act(() => mockMapHandlers.zoom?.forEach((handler) => handler()));
    };
    let originalFetch: typeof fetch;
    let originalMatchMedia: typeof window.matchMedia;
    beforeEach(() => {
      originalFetch = global.fetch;
      originalMatchMedia = window.matchMedia;
      global.fetch = jest.fn(async () => labelled) as unknown as typeof fetch;
      // Region dots far apart on screen by default: a tap dives, as before the group step.
      mockProject.mockImplementation(([lon, lat]: [number, number]) => ({ x: (lon + 180) * 10, y: (90 - lat) * 10 }));
    });
    afterEach(() => {
      global.fetch = originalFetch;
      window.matchMedia = originalMatchMedia;
    });
    function mapProps(regionDots: typeof regions | null | undefined, onRegionSelect = jest.fn()) {
      return {
        beaches: [beachA],
        customSpots: [spot] as never,
        disableBeachClustering: true,
        markerDisplay: "points" as const,
        initialZoom: 12,
        globeProjection: regionDots !== undefined,
        verdictDotMarkers: regionDots !== undefined,
        regionDots,
        onRegionSelect,
      };
    }

    it("draws one dot per region and no beach or spot dots below zoom 5", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      await act(async () => Promise.resolve());
      expect(liveElements("beach-marker")).toHaveLength(0);
      expect(liveElements("custom-spot-marker")).toHaveLength(0);
      const sanDiego = liveElements("region-marker").find((el) => el.getAttribute("data-region-id") === "san-diego")!;
      const button = sanDiego.querySelector("button")!;
      expect(button).toHaveAttribute("aria-label", "San Diego: Worth it");
      expect(button.title).toBe("San Diego: Worth it");
      expect(button.textContent).toBe("");
      const tofino = liveElements("region-marker").find((el) => el.getAttribute("data-region-id") === "tofino")!;
      expect(tofino.querySelector("button")).toHaveAttribute("aria-label", "Tofino: No read");
    });

    it("swaps region dots for beach dots as the zoom crosses 5, and back", async () => {
      mockMapZoom = 4.9;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      zoomTo(5);
      await waitFor(() => expect(liveElements("beach-marker")).toHaveLength(1));
      expect(liveElements("region-marker")).toHaveLength(0);
      expect(liveElements("custom-spot-marker")).toHaveLength(1);
      zoomTo(4.5);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      expect(liveElements("beach-marker")).toHaveLength(0);
    });

    it("sets small region dot sizes on the planet and full sizes from zoom 4", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      // jsdom drops var() declarations, so the marker's own width is checked in the browser, not here.
      const container = (getMapInstance() as unknown as { getContainer: () => HTMLElement }).getContainer();
      expect(container.style.getPropertyValue("--region-dot-size")).toBe("11px");
      expect(container.style.getPropertyValue("--region-dot-hit")).toBe("24px");
      zoomTo(4);
      expect(container.style.getPropertyValue("--region-dot-size")).toBe("20px");
      expect(container.style.getPropertyValue("--region-dot-border")).toBe("2.5px");
      expect(container.style.getPropertyValue("--region-dot-hit")).toBe("44px");
    });

    it("pings only a Worth it region", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      const pinged = liveElements("region-marker").filter((el) => el.querySelector("[data-testid=region-ping]"));
      expect(pinged.map((el) => el.getAttribute("data-region-id"))).toEqual(["san-diego"]);
      const ring = pinged[0].querySelector<HTMLElement>("[data-testid=region-ping]")!;
      expect(ring.className).toBe("map-region-ping");
      expect(ring.style.boxShadow).toBe("");
    });

    it("draws no ring with reduced motion", async () => {
      window.matchMedia = jest.fn((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query, onchange: null,
        addListener: jest.fn(), removeListener: jest.fn(),
        addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
      })) as unknown as typeof window.matchMedia;
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      expect(document.querySelector("[data-testid=region-ping]")).toBeNull();
      for (const el of liveElements("region-marker")) expect(el.querySelector("[data-testid=region-ping]")).toBeNull();
    });

    it("hands a region dot click to the parent for the dive", async () => {
      mockMapZoom = 1.6;
      const onRegionSelect = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions, onRegionSelect)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      const oregon = liveElements("region-marker").find((el) => el.getAttribute("data-region-id") === "oregon")!;
      fireEvent.click(oregon.querySelector("button")!);
      expect(onRegionSelect).toHaveBeenCalledWith({ ...regions[1], zoom: 8.5 }, regions[1].center);
      // The marker's edge, outside the dot, is part of the hit area too.
      fireEvent.click(oregon);
      expect(onRegionSelect).toHaveBeenCalledTimes(2);
    });

    const regionTapEvents = (): unknown[] =>
      mockTrackEvent.mock.calls
        .filter(([event, options]) => event === "map_interaction" && options?.metadata?.action === "region_dot_tap")
        .map(([, options]) => options.metadata);

    it("reports a lone region dot tap as a dive", async () => {
      mockMapZoom = 1.6;
      const onRegionSelect = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions, onRegionSelect)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      const oregon = liveElements("region-marker").find((el) => el.getAttribute("data-region-id") === "oregon")!;
      fireEvent.click(oregon.querySelector("button")!);
      expect(onRegionSelect).toHaveBeenCalledWith({ ...regions[1], zoom: 8.5 }, regions[1].center);
      expect(regionTapEvents()).toEqual([
        { action: "region_dot_tap", region_id: "oregon", verdict: "Skip", zoom_level: 1.6, outcome: "region_dive" },
      ]);
    });

    it("steps toward a group of touching region dots before any dive", async () => {
      mockMapZoom = 1.6;
      mockMapCenter = { lat: 40, lng: -120 };
      // Oregon and Tofino 6 px apart; San Diego far away.
      mockProject.mockImplementation(([lon]: [number, number]) =>
        lon < -124 ? (lon < -125 ? { x: 100, y: 100 } : { x: 106, y: 100 }) : { x: 300, y: 300 });
      const onRegionSelect = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions, onRegionSelect)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      const flyTo = getMapInstance().flyTo as jest.Mock;
      flyTo.mockClear();
      const oregon = liveElements("region-marker").find((el) => el.getAttribute("data-region-id") === "oregon")!;
      fireEvent.click(oregon.querySelector("button")!);

      expect(onRegionSelect).not.toHaveBeenCalled();
      expect(flyTo).toHaveBeenCalledTimes(1);
      const [{ center, zoom, duration }] = flyTo.mock.calls[0];
      // The step centres on the tapped dot, not the group's mean.
      expect(center[0]).toBeCloseTo(-124.211, 6);
      expect(center[1]).toBeCloseTo(44.023, 6);
      expect(zoom).toBeCloseTo(1.6 + Math.log2(44 / 6), 6);
      expect(duration).toBe(3500);
      expect(regionTapEvents()).toEqual([
        { action: "region_dot_tap", region_id: "oregon", verdict: "Skip", zoom_level: 1.6, outcome: "group_step" },
      ]);
    });

    it("dives to the tapped region when touching dots still touch at the step cap", async () => {
      mockMapZoom = 4.7;
      mockMapCenter = { lat: 40, lng: -120 };
      mockProject.mockImplementation(() => ({ x: 100, y: 100 }));
      const onRegionSelect = jest.fn();
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions, onRegionSelect)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      const tofino = liveElements("region-marker").find((el) => el.getAttribute("data-region-id") === "tofino")!;
      fireEvent.click(tofino.querySelector("button")!);
      expect(onRegionSelect).toHaveBeenCalledWith(regions[2], regions[2].center);
      expect(regionTapEvents()).toEqual([
        { action: "region_dot_tap", region_id: "tofino", verdict: "No read", zoom_level: 4.7, outcome: "region_dive" },
      ]);
    });

    it("stacks a better verdict on top where region dots overlap", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(regions)} />);
      await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
      expect(liveElements("region-marker").map((el) => el.getAttribute("data-region-id"))).toEqual(["tofino", "oregon", "san-diego"]);
    });

    it("dives in 3.5 s to a region camera command", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(
        <InteractiveMap
          {...mapProps(regions)}
          cameraCommand={{ id: 3, source: "region", center: regions[1].center, zoom: 5.5 }}
        />,
      );
      await waitFor(() => expect(getMapInstance().flyTo).toHaveBeenCalledWith({
        center: [-124.211, 44.023],
        zoom: 5.5,
        duration: 3500,
      }));
    });

    it("draws no region dots while they load or after an error, and the beach dots stay hidden", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(null)} />);
      await waitFor(() => expect(global.fetch).toHaveBeenCalled());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
      expect(liveElements("region-marker")).toHaveLength(0);
      expect(liveElements("beach-marker")).toHaveLength(0);
      zoomTo(6);
      await waitFor(() => expect(liveElements("beach-marker")).toHaveLength(1));
    });

    describe("next-light region dots", () => {
      const timelineStart = Date.parse("2026-07-10T20:00:00.000Z");
      const timelineHour = (index: number): string => new Date(timelineStart + index * 60 * 60 * 1000).toISOString();
      const dark = { ...regions[1], basis: "next-light" as const, hour: timelineHour(3), best: "Maybe" as const };
      const withDark = [regions[0], dark, regions[2]];
      const timelineFetch = jest.fn(async (input: RequestInfo | URL) => {
        const ids = (new URL(String(input), "https://example.test").searchParams.get("beachIds") ?? "").split(",").filter(Boolean);
        const timestamps = Array.from({ length: 8 }, (_, index) => timelineHour(index));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              forecasts: {},
              recommendationLabels: {},
              swellPartitions: {},
              hourlySwellTimeline: {
                timestamps,
                partitionsByBeach: Object.fromEntries(ids.map((id) => [id, timestamps.map(() => null)])),
                hasMore: false,
                nextStart: null,
              },
            },
          }),
        } as Response;
      });
      function timelineProps(dots: Array<Record<string, unknown>>, onRegionSelect = jest.fn()) {
        return {
          ...mapProps(dots as typeof regions, onRegionSelect),
          showSwellField: true,
          swellTimelineMode: "expandable-hourly" as const,
        };
      }
      const slider = (): HTMLInputElement => screen.getByRole("slider", { name: "Forecast time" }) as HTMLInputElement;
      const tapRegion = (id: string): void => {
        const marker = liveElements("region-marker").find((el) => el.getAttribute("data-region-id") === id)!;
        fireEvent.click(marker.querySelector("button")!);
      };

      it("names the basis in a dark dot's label and shows one chip on the planet", async () => {
        mockMapZoom = 1.6;
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(<InteractiveMap {...mapProps(withDark as typeof regions)} />);
        await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
        const oregon = liveElements("region-marker").find((el) => el.getAttribute("data-region-id") === "oregon")!;
        expect(oregon.querySelector("button")).toHaveAttribute("aria-label", "Oregon: Maybe next daylight (dark now)");
        expect(oregon).toHaveAttribute("data-region-basis", "next-light");
        expect(screen.getAllByTestId("region-next-light-chip")).toHaveLength(1);
        expect(screen.getByTestId("region-next-light-chip")).toHaveTextContent("Dark coasts show their next daylight");
        zoomTo(6);
        await waitFor(() => expect(screen.queryByTestId("region-next-light-chip")).not.toBeInTheDocument());
      });

      it("shows no chip when every dot reads now", async () => {
        mockMapZoom = 1.6;
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(<InteractiveMap {...mapProps(regions)} />);
        await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
        expect(screen.queryByTestId("region-next-light-chip")).not.toBeInTheDocument();
      });

      it("moves the timeline to the hour behind a dark region's dot on the dive", async () => {
        mockMapZoom = 1.6;
        global.fetch = timelineFetch as unknown as typeof fetch;
        const onRegionSelect = jest.fn();
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(<InteractiveMap {...timelineProps(withDark, onRegionSelect)} />);
        await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
        await waitFor(() => expect(slider()).toHaveValue("0"));
        tapRegion("oregon");
        expect(onRegionSelect).toHaveBeenCalledWith({ ...dark, zoom: 8.5 }, dark.center);
        await waitFor(() => expect(slider()).toHaveValue("3"));
      });

      it("puts the timeline back on now when the map returns to the planet after a dark dive", async () => {
        mockMapZoom = 1.6;
        global.fetch = timelineFetch as unknown as typeof fetch;
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(<InteractiveMap {...timelineProps(withDark)} />);
        await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
        await waitFor(() => expect(slider()).toHaveValue("0"));
        tapRegion("oregon");
        await waitFor(() => expect(slider()).toHaveValue("3"));
        zoomTo(9);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(slider()).toHaveValue("3");
        zoomTo(1.6);
        await waitFor(() => expect(slider()).toHaveValue("0"));
      });

      it("leaves the timeline alone for a now region, or an hour it has not loaded", async () => {
        mockMapZoom = 1.6;
        global.fetch = timelineFetch as unknown as typeof fetch;
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        const unloaded = { ...dark, hour: timelineHour(30) };
        render(<InteractiveMap {...timelineProps([regions[0], unloaded, regions[2]])} />);
        await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
        await waitFor(() => expect(slider()).toHaveValue("0"));
        tapRegion("san-diego");
        tapRegion("oregon");
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(slider()).toHaveValue("0");
      });

      it("keeps the timeline on a group step; only the dive moves it", async () => {
        mockMapZoom = 1.6;
        mockMapCenter = { lat: 40, lng: -120 };
        // Oregon and Tofino 6 px apart; San Diego far away.
        mockProject.mockImplementation(([lon]: [number, number]) =>
          lon < -124 ? (lon < -125 ? { x: 100, y: 100 } : { x: 106, y: 100 }) : { x: 300, y: 300 });
        global.fetch = timelineFetch as unknown as typeof fetch;
        const onRegionSelect = jest.fn();
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(<InteractiveMap {...timelineProps(withDark, onRegionSelect)} />);
        await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
        await waitFor(() => expect(slider()).toHaveValue("0"));
        tapRegion("oregon");
        expect(onRegionSelect).not.toHaveBeenCalled();
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(slider()).toHaveValue("0");
      });

      it("lets a scrub after the dive win over the dive hour", async () => {
        mockMapZoom = 1.6;
        global.fetch = timelineFetch as unknown as typeof fetch;
        const { InteractiveMap } = await import("@/components/map/interactive-map");
        render(<InteractiveMap {...timelineProps(withDark)} />);
        await waitFor(() => expect(liveElements("region-marker")).toHaveLength(3));
        await waitFor(() => expect(slider()).toHaveValue("0"));
        tapRegion("oregon");
        await waitFor(() => expect(slider()).toHaveValue("3"));
        fireEvent.change(slider(), { target: { value: "5" } });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(slider()).toHaveValue("5");
      });
    });

    it("draws no region dots with the flag off, and the beach dots as today", async () => {
      mockMapZoom = 1.6;
      const { InteractiveMap } = await import("@/components/map/interactive-map");
      render(<InteractiveMap {...mapProps(undefined)} />);
      await waitFor(() => expect(liveElements("beach-marker")).toHaveLength(1));
      expect(liveElements("region-marker")).toHaveLength(0);
    });
  });
});
