import type mapboxgl from "mapbox-gl";
import type { MapCameraCommand } from "@/components/map/map-camera-command";
import type { ClusterClickBehavior } from "@/components/map/map-cluster-renderer";
import type {
  MapDisplayMode,
  MapMarkerDisplay,
  RegionDot,
} from "@/components/map/map-marker-builder";
import type {
  MapSpotConditions,
  MapSpotConditionsContext,
} from "@/components/map/map-spot-conditions";
import type { SwellLayerId } from "@/components/map/swell-map-theme";
import type { CustomSpot } from "@/hooks/use-custom-spots";
import type { HourlySwellTimeline } from "@/lib/domains/conditions/map-forecast";
import type { ForecastDisplay } from "@/lib/services/forecast/today-headline";
import type { Beach } from "@/types/database";

/** Captured zoom limits so the free camera can be restored exactly on toggle-off. */
export interface CapturedZoomLimits {
  minZoom: number;
  maxZoom: number;
}

export interface InteractiveMapProps {
  initialCenter?: [number, number]; // [lat, lng]
  initialZoom?: number;
  onLocationClick?: (beach: Beach, conditions: MapSpotConditions) => void;
  onMapClick?: (latlng: mapboxgl.LngLat) => void;
  cameraCommand?: MapCameraCommand | null;
  onUserCameraInteraction?: (interaction: {
    action: "pan" | "zoom" | "rotate";
    center: { lat: number; lon: number };
    phase: "start" | "end";
    /** Camera zoom at the end of the gesture (end phase only). */
    zoom?: number;
  }) => void;
  onLocationMove?: (latlng: mapboxgl.LngLat, beach: Beach) => void;
  onBoundsChange?: (
    bounds: { west: number; south: number; east: number; north: number },
    metadata: { interactionSource: "initial" | "programmatic" | "user" },
  ) => void;
  onWaveHeightsChange?: (map: Map<string, number | undefined>) => void;
  onDisplayForecastsChange?: (map: Map<string, ForecastDisplay | undefined>) => void;
  onMapReady?: () => void;
  onMapPresentationReady?: () => void;
  className?: string;
  regionViewport?: {
    region: string;
    key: string;
    center: [number, number];
    bounds?: [[number, number], [number, number]];
    zoom?: number;
  } | null;
  initialNearbyBeachesPromise?: Promise<unknown> | null;
  initialForecastResponsePromise?: Promise<unknown> | null;
  authGeneration?: number;
  skillLevel?: string;
  getAccessToken?: () => string | null;
  getAuthGeneration?: () => number;
  onAuthTokenExpired?: () => void;
  beaches?: Beach[]; // Filtered beaches to display on map (if provided, skips API fetch)
  customSpots?: CustomSpot[];
  onCustomSpotClick?: (spot: CustomSpot) => void;
  autoNavigateOnMarkerClick?: boolean; // Whether marker clicks auto-navigate to beach page (default: true)
  displayMode?: MapDisplayMode; // What data to show in markers: 'wave-height' (default) or 'water-temp'
  markerDisplay?: MapMarkerDisplay; // Full forecast markers (default) or compact point markers.
  disableBeachClustering?: boolean; // Render beach points directly instead of clustered count markers.
  clusterClickBehavior?: ClusterClickBehavior; // Whether clusters expand or show grouped spot details
  showSwellField?: boolean;
  swellFieldStage?: "light" | "dark";
  mapChromeTopOffsetPx?: number;
  showConditionsOnTap?: boolean; // Embed-only: tap open water shows a nearest-beach conditions callout.
  swellLayerId?: SwellLayerId;
  onSwellLayerChange?: (id: SwellLayerId) => void;
  /** Forecast-step labels for the timeline scrubber (e.g. ["Now","+3h"]). */
  swellTimelineSteps?: string[];
  swellTimelineIndex?: number;
  onSwellTimelineChange?: (index: number) => void;
  swellTimelineMode?: "legacy" | "hourly" | "expandable-hourly";
  swellTimelineStart?: string;
  onHourlyTimelineLoaded?: (timeline: HourlySwellTimeline | null) => void;
  viewTimezone?: string;
  timelineFocusBeachId?: string | null;
  showMapChrome?: boolean;
  placementPin?: { lat: number; lon: number } | null;
  placementPinDraggable?: boolean;
  onPlacementPinChange?: (latlng: mapboxgl.LngLat) => void;
  onMapLoadFailure?: (reason: string) => void;
  /** Globe projection with the Deep Twilight atmosphere. Read once at mount. */
  globeProjection?: boolean;
  /**
   * Open at the planet view and stay there until the user acts. Opening location
   * commands only turn the globe to face that coast. Read at mount to start;
   * turning false later (an explicit command) ends the opening at once.
   */
  globeIntro?: boolean;
  /** With globeIntro: the planet turns slowly until the first input. Read at mount. */
  globeIntroTurn?: boolean;
  /**
   * map_globe_intro markers: verdict dots only. No wave-height pills, no beach
   * marker before its forecast resolves, and "No read" as a plain solid dot.
   */
  verdictDotMarkers?: boolean;
  /**
   * map_globe_intro region dots. Undefined = off. Below the region zoom the map
   * draws these and no beach or spot dots; null (loading, error) draws none.
   */
  regionDots?: RegionDot[] | null;
  /** A click on a region dot; the parent dives there and loads its beaches. */
  /** diveCenter: where the dive flies, so the region's best beach stays clear of the chips and timeline. */
  onRegionSelect?: (region: RegionDot, diveCenter: { lat: number; lon: number }) => void;
}

export type SwellFieldLoadStatus = "loading" | "ready" | "empty" | "unavailable";
export type MapLoadFailure = "token_invalid" | "webgl_unsupported" | "timeout";
export type MapFailureReason =
  | MapLoadFailure
  | "network"
  | "tile_error"
  | "unknown";

export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface MapViewport {
  lat: number;
  lon: number;
  zoom: number;
}

export interface ActiveCallout {
  marker: mapboxgl.Marker;
  beachId: string;
}

/** Latest map data that callout and marker handlers read synchronously. */
export interface CalloutConditions extends MapSpotConditionsContext {
  stepsLen: number;
  forecastAt: string | undefined;
  bounds: MapBounds;
  waterTempMap: Map<string, string | undefined>;
}
