import { setTimeout as sleep } from "node:timers/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { fetchWaterTemperature } from "@/lib/services/noaa-coops/api-client";
import { getStationDistanceKm } from "@/lib/services/noaa-coops/station-resolver";
import { COOPS_STATION_DETAILS } from "@/lib/services/noaa-coops/constants/station-coordinates";
import { COOPS_WATER_TEMP_FALLBACKS } from "@/lib/services/noaa-coops/constants/water-temp-fallbacks";
import { isWaterTempStationFallbackEnabled } from "@/lib/flags/water-temp-station-fallback";
import { NDBC_WATER_TEMP_BUOYS } from "@/lib/services/noaa-coops/constants/water-temp-buoys";
import { isWaterTempNdbcBuoyEnabled } from "@/lib/flags/water-temp-ndbc-buoy";
import type { Coordinates } from "@/lib/types/coordinates";
import { bearingFromTo, calculateDistance } from "@/lib/utils/distance-utils";
import { getNearestTideStation } from "@/lib/services/noaa-tide-service";
import { getBeachModelTides } from "@/lib/services/tides/model-tides";
import { hasNoaaTideCoverage } from "@/lib/services/tides/tide-provider";
import { getReviewedNwsPoint } from "@/lib/services/noaa-wavewatch/grid-utils";
import { ForecastDataSourceManager, NOAAWeatherDataSource } from "./forecast/data-source-manager";
import { ForecastStorageService } from "./forecast/storage-service";
import {
  ForecastBuilder,
} from "./forecast/forecast-builder";
import { hashString } from "./forecast/batch-update-coordinator";
import { chunk } from "@/lib/utils/chunk";
import { describeThrownError } from "./forecast/error-message";
import {
  DeadlineTracker,
  forecastWriteConcurrency,
  getRefreshSelectionWindowHours,
  loadBatchConfig,
  loadCdipBatchConfig,
  processBeachesInBatches,
  type BatchProcessConfig,
  type BatchProcessResult,
  type BeachProcessResult,
} from "./forecast/batch-beach-processor";
import type {
  CDIPBuoyDataDiagnostic,
  CDIPSkipReason,
} from "@/lib/services/cdip/types";
import {
  fetchStoredCDIPBuoyData,
  latestReadingMs,
} from "@/lib/services/cdip/stored-readings";
import {
  CALIBRATED_CDIP_HOLD_HOURS,
  STALENESS_THRESHOLDS,
} from "@/lib/config/forecast-staleness";
import type { Beach } from "@/types/database";
import { createContextLogger } from "@/lib/logger";
import { fetchHourlyCloudCover, type CloudCoverPoint } from "@/lib/services/open-meteo-cloud-service";
import { isForecastVerboseLoggingEnabled } from "@/lib/monitoring/forecast-logger";
import {
  FORECAST_CONSTANTS,
  TOTAL_FORECASTS,
  createConfidenceScore,
  createBeachId,
  createLatitude,
  createLongitude,
  type Location,
  type TimeRange,
  type ForecastTimePoint,
  type WeatherConditions,
  type WaveConditions,
  type TideConditions,
  type SwellComponent,
  type WaveDataSource,
  type TideDataSource,
  type WeatherDataSource,
  type WaveData,
  type TideData,
  type WeatherData,
  type EnhancedForecastEntity,
  type CDIPBuoyData,
  type EnhancedForecastWithRawData,
  type WaterTempObservation,
  type WaterTempStationFields,
} from "@/types/forecast";
import { toFaceHeightFeet } from "@/lib/utils/wave-formatters";
import { fetchNowcastAnchors } from "@/lib/services/observations/nowcast-anchor";
import type { NowcastAnchor } from "@/lib/services/observations/nowcast-anchor.types";
import {
  fetchSouthOcSanoShadowZoneSnapshot,
  type SouthOcSanoShadowZoneSnapshot,
} from "@/lib/services/forecast/south-oc-sano-shadow-guardrail";
import {
  ForecastError,
  ForecastErrorCode,
  DataSourceError,
  ValidationError,
  ApiError,
  StorageError,
  isNoaaForecastGridExpiredError,
  isNoaaInvalidPointError,
  isNoaaMarineForecastNotSupportedError,
  withForecastErrorHandling,
  withRetry,
  logError,
  TrustedForecastLayerError,
} from "@/lib/errors/forecast-errors";
const log = createContextLogger('EnhancedForecastService');

function getWaterTempStationLocation(
  beach: Pick<Beach, "lat" | "lon">,
  station: Coordinates | undefined,
  distanceKm?: number,
): Pick<WaterTempStationFields, "water_temp_station_km" | "water_temp_station_bearing"> {
  if (beach.lat == null || beach.lon == null || !station) return {};

  const from = { lat: beach.lat, lon: beach.lon };
  const km = distanceKm ?? calculateDistance(from, station, "km");
  if (!Number.isFinite(km)) return {};

  return {
    water_temp_station_km: Number(km.toFixed(1)),
    water_temp_station_bearing: bearingFromTo(from, station),
  };
}

interface CDIPForecastDiagnostic {
  stationId: string | null;
  skipReason: CDIPSkipReason;
}

function shouldTryExplicitCDIPStationFailover(
  diagnostic: CDIPBuoyDataDiagnostic,
): boolean {
  if (
    diagnostic.skipReason === "cdip_400" ||
    diagnostic.skipReason === "cdip_404" ||
    diagnostic.skipReason === "blacklisted_station"
  ) {
    return true;
  }

  // A no-row ERDDAP response is the only unavailable result without either
  // an HTTP status or an error message. Keep 5xx, network, timeout, breaker,
  // and rate-limit failures on their existing fallback path.
  return (
    diagnostic.skipReason === "cdip_unavailable" &&
    diagnostic.status === undefined &&
    diagnostic.errorMessage === undefined
  );
}

/**
 * A calibrated beach reads its own buoy from storage when the live fetch has
 * nothing usable: a failed fetch, or a latest reading older than the live
 * nowcast window. Unknown and blacklisted stations stay off.
 */
function shouldReadStoredCDIPReadings(
  diagnostic: CDIPBuoyDataDiagnostic,
  nowMs: number,
): boolean {
  if (
    diagnostic.skipReason === "unknown_station" ||
    diagnostic.skipReason === "blacklisted_station" ||
    diagnostic.skipReason === "no_station"
  ) {
    return false;
  }
  const latest = latestReadingMs(diagnostic.data);
  if (latest === null) return true;
  return nowMs - latest > STALENESS_THRESHOLDS.CDIP * 3_600_000;
}

interface ComprehensiveForecastDiagnosticResult {
  forecasts: EnhancedForecastWithRawData[];
  cdip: CDIPForecastDiagnostic;
}

/** Beaches per `v_enhanced_forecast_latest` read; ~8 ms per beach cold, so 50 stays far under the 8 s cap. */
const LATEST_VIEW_READ_CHUNK = 50;

export class EnhancedForecastService {
  private readonly warnedSchemaColumns = new Set<string>();
  private dataSourceManager: ForecastDataSourceManager;
  private storageService: ForecastStorageService;

  constructor() {
    this.dataSourceManager = new ForecastDataSourceManager();
    this.storageService = new ForecastStorageService();
  }

  /**
   * Generate comprehensive 12-day forecast for a beach
   *
   * @param nowcastAnchor Optional buoy observation anchor (see
   *   fetchNowcastAnchors). When set and the beach opts into the
   *   `observation_anchor` feature flag, ForecastBuilder uses it as
   *   the Hs input for rows within the ±1.5h nowcast window. Cron
   *   paths fetch the batch once per invocation and pass the relevant
   *   entry per beach; single-beach admin paths may pass null.
   */
  async generateComprehensiveForecast(
    beach: Beach,
    nowcastAnchor: NowcastAnchor | null = null,
    southOcSanoShadowZoneSnapshot: SouthOcSanoShadowZoneSnapshot | null = null,
    buildAnchorAt: Date | null = null,
  ): Promise<EnhancedForecastEntity[]> {
    const result = await this.generateComprehensiveForecastWithDiagnostics(
      beach,
      nowcastAnchor,
      southOcSanoShadowZoneSnapshot,
      buildAnchorAt,
    );
    return result.forecasts;
  }

  async generateComprehensiveForecastWithDiagnostics(
    beach: Beach,
    nowcastAnchor: NowcastAnchor | null = null,
    southOcSanoShadowZoneSnapshot: SouthOcSanoShadowZoneSnapshot | null = null,
    buildAnchorAt: Date | null = null,
  ): Promise<ComprehensiveForecastDiagnosticResult> {
    return withForecastErrorHandling(
      async () => {
        // Validate input
        if (!beach.id || !beach.lat || !beach.lon) {
          throw new ValidationError(
            "beach",
            beach,
            "Beach must have valid ID, latitude, and longitude"
          );
        }

        // Fetch display data sources in parallel with error handling
        // Note: NDBC buoy fetch was removed — it picked a random buoy (no geographic
        // filtering) so its wave/temp data was incorrect for non-local beaches.
        // Water temp is now sourced from IOOS; wave data from CDIP + WaveWatch.
        const [waveData, tideData, weatherData, cdipData, ioosWaterTempResult, coopsWaterTempResult, ndbcWaterTempResult, cloudCoverData] =
          await Promise.allSettled([
            this.fetchWaveDataWithRetry(beach),
            this.fetchTidalDataWithRetry(beach),
            this.fetchWeatherDataWithRetry(beach),
            this.fetchCDIPDataWithRetry(beach),
            this.fetchIOOSWaterTemp(beach),
            this.fetchCOOPSWaterTemp(beach),
            this.fetchNDBCWaterTemp(beach),
            fetchHourlyCloudCover(beach.lat, beach.lon, 14),
          ]);
        // Process results and handle failures gracefully
        const processedData = {
          beach,
          waveData: waveData.status === "fulfilled" ? waveData.value : null,
          tideData: tideData.status === "fulfilled" ? tideData.value : null,
          weatherData:
            weatherData.status === "fulfilled" ? weatherData.value : [],
          cloudCoverData: cloudCoverData.status === "fulfilled" ? cloudCoverData.value : null,
          buoyData: null,
          cdipData: cdipData.status === "fulfilled" ? cdipData.value.data : null,
          ioosWaterTemperature: ioosWaterTempResult.status === "fulfilled" ? ioosWaterTempResult.value : null,
          coopsWaterTemperature: coopsWaterTempResult.status === "fulfilled" ? coopsWaterTempResult.value : null,
          ndbcWaterTemperature: ndbcWaterTempResult.status === "fulfilled" ? ndbcWaterTempResult.value : null,
          nowcastAnchor,
          southOcSanoShadowZoneSnapshot,
          buildAnchorAt,
        };

        const cdipDiagnostic: CDIPForecastDiagnostic =
          cdipData.status === "fulfilled"
            ? {
                stationId: cdipData.value.stationId,
                skipReason: cdipData.value.skipReason,
              }
            : {
                stationId: null,
                skipReason: "cdip_unavailable",
              };

        // Log any data source failures
        if (waveData.status === "rejected")
          logError(waveData.reason, { beachId: beach.id, dataSource: "wave" });
        if (tideData.status === "rejected")
          logError(tideData.reason, { beachId: beach.id, dataSource: "tide" });
        if (weatherData.status === "rejected")
          logError(
            weatherData.reason,
            { beachId: beach.id, dataSource: "weather" },
            { handled: true },
          );
        if (cdipData.status === "rejected")
          logError(cdipData.reason, { beachId: beach.id, dataSource: "cdip" });
        if (cloudCoverData.status === "rejected")
          logError(cloudCoverData.reason, { beachId: beach.id, dataSource: "cloud_cover" });
        if (ioosWaterTempResult.status === "rejected")
          logError(ioosWaterTempResult.reason, {
            beachId: beach.id,
            dataSource: "ioos_water_temp",
          });
        if (coopsWaterTempResult.status === "rejected")
          logError(coopsWaterTempResult.reason, {
            beachId: beach.id,
            dataSource: "coops_water_temp",
          });
        if (ndbcWaterTempResult.status === "rejected")
          logError(ndbcWaterTempResult.reason, {
            beachId: beach.id,
            dataSource: "ndbc_water_temp",
          });
        // Process and combine all data sources
        const forecasts = await this.combineDataSources(processedData);
        return {
          forecasts,
          cdip: cdipDiagnostic,
        };
      },
      { beachId: beach.id }
    )();
  }

  /**
   * Fetch wave data with retry logic
   */
  private async fetchWaveDataWithRetry(beach: Beach) {
    // fetchWaveWatchForecast already tried NOAA and Open-Meteo and returns
    // null rather than throwing, so a null is final: retrying would repeat
    // both fetches for every beach during an upstream outage.
    const result = await withRetry(() =>
      this.dataSourceManager.getWaveWatchService().fetchWaveWatchForecast(
        beach.lat ?? 0,
        beach.lon ?? 0,
        FORECAST_CONSTANTS.DAYS,
        getReviewedNwsPoint(beach.preference_model, beach.lat ?? 0, beach.lon ?? 0),
        beach.aspect_deg,
      )
    );
    if (!result) {
      throw new DataSourceError(
        "WaveWatch",
        new Error("No wave data returned")
      );
    }
    return result;
  }

  /**
   * Fetch tidal data with retry logic
   *
   * Prefers cached tide data from tide_forecasts table (deterministic, populated twice weekly)
   * Falls back to live CO-OPS API if cache is empty.
   */
  private async fetchTidalDataWithRetry(beach: Beach) {
    return withRetry(async () => {
      try {
        // First, try to get cached tide data from the database
        // This is the preferred path as tides are deterministic and cached twice weekly
        const cachedTides = await this.dataSourceManager.getCOOPSService().fetchCachedTides(
          beach.id,
          FORECAST_CONSTANTS.DAYS
        );

        if (cachedTides && cachedTides.tides.length > 0) {
          log.debug(`Using cached tide data for beach ${beach.name}: ${cachedTides.tides.length} extremes`);
          return cachedTides;
        }

        // Fallback to live API if no cached data (should be rare after initial population).
        // Resolve the station the way the tide cron does, nearest NOAA station within
        // range, so these rows never carry a far or name-matched station's tides:
        // "Scorpion Bay (San Juanico)" name-matched San Juan, Puerto Rico. No station
        // in range means no tides, as in tide_forecasts.
        // Beaches with model constants never borrow a station, also as in the cron.
        if (!hasNoaaTideCoverage(beach) || getBeachModelTides(beach.id)) return null;
        log.warn(`No cached tides for beach ${beach.name}, falling back to live CO-OPS API`);
        if (beach.lat == null || beach.lon == null) return null;
        const station = await getNearestTideStation(beach.lat, beach.lon);
        if (!station) return null;
        return this.dataSourceManager.getCOOPSService().fetchCOOPSData(
          station.id,
          FORECAST_CONSTANTS.DAYS
        );
      } catch (error) {
        throw new DataSourceError("CO-OPS", error as Error, {
          beachId: beach.id,
          location: { lat: beach.lat ?? 0, lng: beach.lon ?? 0 },
        });
      }
    });
  }

  /**
   * Fetch weather data with retry logic
   */
  private async fetchWeatherDataWithRetry(beach: Beach) {
    return withRetry(async () => {
      const weatherSource = new NOAAWeatherDataSource();
      const location = {
        latitude: beach.lat as any, // Type assertion for now
        longitude: beach.lon as any,
      };
      try {
        const result = await weatherSource.fetchWeatherData(
          location,
          FORECAST_CONSTANTS.DAYS
        );
        return result.periods;
      } catch (error) {
        // Expected for some beaches (e.g. outside NWS coverage like Baja): treat as "no weather coverage".
        if (isNoaaInvalidPointError(error)) {
          return [];
        }
        // Expected for some coast/offshore points: hourly marine forecasts not supported.
        if (isNoaaMarineForecastNotSupportedError(error)) {
          return [];
        }
        // The office's grid is stale upstream; same outcome as a rejected fetch, without retries or an error log.
        if (isNoaaForecastGridExpiredError(error)) {
          log.warn(`NWS forecast grid expired for ${beach.id}; no NWS weather this run`);
          return [];
        }
        throw error;
      }
    });
  }

  /**
   * Fetch CDIP data with retry logic
   */
  private async fetchCDIPDataWithRetry(beach: Beach): Promise<CDIPBuoyDataDiagnostic> {
    log.debug(`fetchCDIPDataWithRetry called for beach: ${beach.name} (${beach.lat}, ${beach.lon})`);
    return withRetry(async () => {
      try {
        // Prefer explicit override when present
        let selectedStation: string | null = null;
        const beachAny = beach as any;
        if (beachAny.cdip_station) {
          selectedStation = beachAny.cdip_station;
          log.debug(`Using CDIP override station ${selectedStation} for ${beach.name}`);
        } else {
          log.debug(`Looking for nearest CDIP station for ${beach.name}`);
          selectedStation = await this.dataSourceManager.getCDIPService().getNearestStation(
            beach.lat ?? 0,
            beach.lon ?? 0,
            150 // 150km radius to cover regional gaps (CDIP station density varies)
          );
        }

        if (!selectedStation) {
          log.warn(`No nearby CDIP station found for ${beach.name} within 150km`);
          return {
            data: null,
            stationId: null,
            skipReason: "no_station",
          };
        }

        log.debug(`Selected CDIP station ${selectedStation} for ${beach.name}`);

        // Fetch CDIP data from the selected station.
        log.debug("Fetching CDIP data from station " + selectedStation + " for " + beach.name);
        const cdipService = this.dataSourceManager.getCDIPService();
        let cdipData = await cdipService.fetchBuoyDataWithDiagnostics(selectedStation);

        // A calibrated beach's buckets fit only its own buoy, so it never
        // fails over to another one; it holds its own buoy's stored readings
        // instead, then falls back to the model.
        const calibrated = beachAny.shoaling_factors != null;

        // Explicit overrides are operator intent, but a deterministic ERDDAP
        // 400/404, blacklist, or no-row response should not discard a nearby
        // configured buoy that is demonstrably serving data. Never fail over
        // 5xx/network/timeout/breaker/rate-limit failures.
        if (
          beachAny.cdip_station &&
          !calibrated &&
          shouldTryExplicitCDIPStationFailover(cdipData)
        ) {
          const alternateStation = await cdipService.getNearestStation(
            beach.lat ?? 0,
            beach.lon ?? 0,
            150,
            [selectedStation],
          );
          if (alternateStation !== null) {
            log.warn(
              "CDIP override station " + selectedStation + " returned " +
                cdipData.skipReason + "; trying nearby station " +
                alternateStation + " for " + beach.name,
            );
            cdipData = await cdipService.fetchBuoyDataWithDiagnostics(
              alternateStation,
            );
          }
        }

        if (
          beachAny.cdip_station &&
          calibrated &&
          shouldReadStoredCDIPReadings(cdipData, Date.now())
        ) {
          const stored = await fetchStoredCDIPBuoyData(
            selectedStation,
            CALIBRATED_CDIP_HOLD_HOURS,
          );
          const storedLatest = latestReadingMs(stored);
          const liveLatest = latestReadingMs(cdipData.data);
          if (
            stored &&
            storedLatest !== null &&
            (liveLatest === null || storedLatest > liveLatest)
          ) {
            log.warn(
              "CDIP station " + selectedStation + " returned " +
                cdipData.skipReason + "; using stored readings from " +
                new Date(storedLatest).toISOString() + " for " + beach.name,
            );
            cdipData = {
              data: stored,
              stationId: selectedStation,
              skipReason: "success",
            };
          }
        }

        const resolvedStation = cdipData.stationId ?? selectedStation;
        if (cdipData.data) {
          log.debug(`Successfully fetched CDIP data for ${beach.name} from station ${resolvedStation}`);
        } else {
          log.warn(
            `CDIP data fetch returned ${cdipData.skipReason} for ${beach.name} from station ${resolvedStation}`
          );
        }

        return cdipData;
      } catch (error) {
        log.error(`Error fetching CDIP data for ${beach.name}:`, error);
        throw new DataSourceError("CDIP", error as Error, {
          beachId: beach.id,
          location: { lat: beach.lat ?? 0, lng: beach.lon ?? 0 },
        });
      }
    });
  }

  /** Maximum age (in hours) for IOOS water temperature observations to be considered valid */
  private static readonly IOOS_STALENESS_HOURS = 48;

  /**
   * Fetch the latest IOOS water temperature for a beach.
   * Uses ioos_stations.nearest_beach_id to find assigned stations,
   * then gets the most recent water_temp_c observation.
   */
  private async fetchIOOSWaterTemp(beach: Beach): Promise<WaterTempObservation | null> {
    return withRetry(async () => {
      const supabase = await createSupabaseServiceRoleClient();

      // Find IOOS stations assigned to this beach
      const { data: stations, error: stationError } = await supabase
        .from("ioos_stations")
        .select("station_id, name, latitude, longitude")
        .eq("nearest_beach_id", beach.id)
        .eq("active", true)
        .limit(5);

      if (stationError || !stations || stations.length === 0) {
        return null;
      }

      const stationIds = stations.map(s => s.station_id);
      const stalenessMs = EnhancedForecastService.IOOS_STALENESS_HOURS * 60 * 60 * 1000;
      const cutoff = new Date(Date.now() - stalenessMs).toISOString();

      // Get latest water temp observation from any of these stations
      const { data: obs, error: obsError } = await supabase
        .from("ioos_observations")
        .select("station_id, water_temp_c, observed_at")
        .in("station_id", stationIds)
        .not("water_temp_c", "is", null)
        .gte("observed_at", cutoff)
        .order("observed_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (obsError || !obs) {
        return null;
      }

      // Only use if observation is recent
      const observedAtMs = new Date(obs.observed_at).getTime();
      const obsAge = Date.now() - observedAtMs;
      if (obsAge > stalenessMs) {
        log.debug(`IOOS water temp for ${beach.name} is stale (${Math.round(obsAge / 3600000)}h old), skipping`);
        return null;
      }

      const tempC = Number(obs.water_temp_c);
      if (!isFinite(tempC)) return null;

      const station = stations.find((candidate) => candidate.station_id === obs.station_id);
      const coordinates = station && { lat: station.latitude, lon: station.longitude };
      return {
        tempC,
        station: {
          ...(obs.station_id && { water_temp_station_id: obs.station_id }),
          ...(station?.name && { water_temp_station_name: station.name }),
          ...getWaterTempStationLocation(beach, coordinates),
          ...(Number.isFinite(observedAtMs) && {
            water_temp_observed_at: new Date(observedAtMs).toISOString(),
          }),
        },
      };
    });
  }

  /** Maximum age (in hours) for CO-OPS water temperature to be considered valid */
  private static readonly COOPS_STALENESS_HOURS = 48;

  /**
   * Farthest a CO-OPS water-temperature station may be from the beach.
   * Wider than the tide rule's 120 km: against the nearest buoy, stations
   * 120-200 km away read within ~1.3°F (median, n=19) and all beat the
   * latitude estimate that replaces them; past 400 km they were ~17°F off.
   */
  private static readonly COOPS_WATER_TEMP_MAX_KM = 200;

  /**
   * Fetch the latest CO-OPS water temperature for a beach.
   * Reads the tide station from the CO-OPS resolver, then, when it gives no
   * reading, each station COOPS_WATER_TEMP_FALLBACKS lists for it.
   */
  private async fetchCOOPSWaterTemp(beach: Beach): Promise<WaterTempObservation | null> {
    const { lat, lon } = beach;
    if (lat == null || lon == null) return null;
    if (!hasNoaaTideCoverage(beach)) return null;

    const tideStationId = this.dataSourceManager
      .getCOOPSService()
      .getStationForLocation(beach.name, lat, lon);
    // The tide station can lack a water sensor or lose it for weeks (Newport Bay
    // Entrance, Golden Gate); without a next station the row fell to the estimate.
    const stationIds = isWaterTempStationFallbackEnabled()
      ? [tideStationId, ...(COOPS_WATER_TEMP_FALLBACKS[tideStationId] ?? [])]
      : [tideStationId];

    for (const stationId of stationIds) {
      // Past its name matches the resolver falls back to the nearest region at
      // any range: Scorpion Bay (San Juanico) resolves to San Diego, 850 km
      // north. A station too far away to share this beach's water is no reading.
      const stationKm = getStationDistanceKm(stationId, lat, lon);
      if (stationKm === null || stationKm > EnhancedForecastService.COOPS_WATER_TEMP_MAX_KM) {
        log.debug(
          `CO-OPS station ${stationId} is ${stationKm === null ? "unlocated" : `${Math.round(stationKm)} km`} from ${beach.name}, skipping water temp`
        );
        continue;
      }

      // fetchWaterTemperature returns null on a request error, so a timeout also
      // moves on to the next station; only a throw from elsewhere rejects here.
      const observation = await withRetry(() => this.readCOOPSWaterTemp(beach, stationId, stationKm));
      if (observation) return observation;
    }
    return null;
  }

  private async readCOOPSWaterTemp(
    beach: Beach,
    stationId: string,
    stationKm: number,
  ): Promise<WaterTempObservation | null> {
    const result = await fetchWaterTemperature(stationId);

    if (!result) {
      return null;
    }

    // Staleness check
    const observedAtMs = new Date(result.observedAt).getTime();
    const obsAge = Date.now() - observedAtMs;
    const stalenessMs =
      EnhancedForecastService.COOPS_STALENESS_HOURS * 60 * 60 * 1000;
    if (obsAge > stalenessMs) {
      log.debug(
        `CO-OPS water temp for ${beach.name} from ${stationId} is stale (${Math.round(obsAge / 3600000)}h old), skipping`
      );
      return null;
    }

    const station = COOPS_STATION_DETAILS[stationId];
    return {
      tempC: result.tempC,
      station: {
        water_temp_station_id: stationId,
        ...(station?.name && { water_temp_station_name: station.name }),
        ...getWaterTempStationLocation(beach, station, stationKm),
        ...(Number.isFinite(observedAtMs) && {
          water_temp_observed_at: new Date(observedAtMs).toISOString(),
        }),
      },
    };
  }

  /** Maximum age (in hours) for an NDBC buoy water temperature to be considered valid */
  private static readonly NDBC_STALENESS_HOURS = 48;

  /**
   * Fetch the latest water temperature from the NDBC buoy that
   * NDBC_WATER_TEMP_BUOYS maps to this beach's tide station. Reads the
   * wave_station_observations row the buoy pages show; name, place and time
   * come from that one station and row.
   */
  private async fetchNDBCWaterTemp(beach: Beach): Promise<WaterTempObservation | null> {
    const { lat, lon } = beach;
    if (lat == null || lon == null) return null;
    if (!isWaterTempNdbcBuoyEnabled() || !hasNoaaTideCoverage(beach)) return null;

    const tideStationId = this.dataSourceManager
      .getCOOPSService()
      .getStationForLocation(beach.name, lat, lon);
    const buoy = NDBC_WATER_TEMP_BUOYS[tideStationId];
    if (!buoy) return null;

    return withRetry(async () => {
      // wave_stations is not in the generated types (lib/services/wave-stations reads it untyped too).
      const supabase = (await createSupabaseServiceRoleClient()) as unknown as SupabaseClient;
      const stationKey = `ndbc:${buoy.stationId}`;
      const stalenessMs = EnhancedForecastService.NDBC_STALENESS_HOURS * 60 * 60 * 1000;
      const cutoff = new Date(Date.now() - stalenessMs).toISOString();

      const [stationResult, obsResult] = await Promise.all([
        supabase.from("wave_stations").select("name, lat, lon").eq("id", stationKey).maybeSingle(),
        supabase
          .from("wave_station_observations")
          .select("water_temp_c, observed_at")
          .eq("station_id", stationKey)
          .not("water_temp_c", "is", null)
          .gte("observed_at", cutoff)
          .order("observed_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      // A failed read is an error for logError, not "no buoy reading".
      if (stationResult.error) throw new Error(`wave_stations read failed: ${stationResult.error.message}`);
      if (obsResult.error) throw new Error(`wave_station_observations read failed: ${obsResult.error.message}`);

      const station = stationResult.data as { name: string | null; lat: number; lon: number } | null;
      const obs = obsResult.data as { water_temp_c: number; observed_at: string } | null;
      if (!station || !obs) return null;

      const coordinates = { lat: Number(station.lat), lon: Number(station.lon) };
      const km = calculateDistance({ lat, lon }, coordinates, "km");
      if (!Number.isFinite(km) || km > buoy.maxKm) {
        log.debug(`NDBC buoy ${buoy.stationId} is ${Math.round(km)} km from ${beach.name}, past its ${buoy.maxKm} km cap`);
        return null;
      }

      const tempC = Number(obs.water_temp_c);
      const observedAtMs = new Date(obs.observed_at).getTime();
      if (!Number.isFinite(tempC) || !Number.isFinite(observedAtMs)) return null;

      return {
        tempC,
        station: {
          water_temp_station_id: buoy.stationId,
          ...(station.name && { water_temp_station_name: station.name }),
          ...getWaterTempStationLocation(beach, coordinates, km),
          water_temp_observed_at: new Date(observedAtMs).toISOString(),
        },
      };
    });
  }

  /**
   * Combine all data sources into comprehensive forecast
   */
  private async combineDataSources({
    beach,
    waveData,
    tideData,
    weatherData,
    cloudCoverData,
    buoyData,
    cdipData,
    ioosWaterTemperature,
    coopsWaterTemperature,
    ndbcWaterTemperature,
    nowcastAnchor,
    southOcSanoShadowZoneSnapshot,
    buildAnchorAt,
  }: {
    beach: Beach;
    waveData: any;
    tideData: any;
    weatherData: any[];
    cloudCoverData: CloudCoverPoint[] | null;
    buoyData: any;
    cdipData: CDIPBuoyData | null;
    ioosWaterTemperature: WaterTempObservation | null;
    coopsWaterTemperature: WaterTempObservation | null;
    ndbcWaterTemperature: WaterTempObservation | null;
    nowcastAnchor: NowcastAnchor | null;
    southOcSanoShadowZoneSnapshot: SouthOcSanoShadowZoneSnapshot | null;
    buildAnchorAt: Date | null;
  }): Promise<EnhancedForecastWithRawData[]> {
    // Use ForecastBuilder to build forecasts
    const builder = new ForecastBuilder({
      getWaveDirectionText: (deg) =>
        this.dataSourceManager.getWaveWatchService().getWaveDirectionText(deg),
      getTideStatusAtTime: (tides, time) =>
        this.dataSourceManager.getCOOPSService().getTideStatusAtTime(tides, time),
      getTideHeightAtTime: (tides, time) =>
        this.dataSourceManager.getCOOPSService().getTideHeightAtTime(tides, time),
      getNextTideFromTime: (tides, time) =>
        this.dataSourceManager.getCOOPSService().getNextTideFromTime(tides, time),
      getDataQualityScore: (cdipData) =>
        this.dataSourceManager.getCDIPService().getDataQualityScore(cdipData),
    }, isForecastVerboseLoggingEnabled());

    const forecasts = await builder.buildForecasts({
      beach,
      waveData,
      tideData,
      weatherData,
      cloudCoverData,
      buoyData,
      cdipData,
      ioosWaterTempC: ioosWaterTemperature?.tempC ?? null,
      coopsWaterTempC: coopsWaterTemperature?.tempC ?? null,
      ndbcWaterTempC: ndbcWaterTemperature?.tempC ?? null,
      waterTempStations: {
        ioos: ioosWaterTemperature?.station,
        coops: coopsWaterTemperature?.station,
        ndbc: ndbcWaterTemperature?.station,
      },
      nowcastAnchor,
      southOcSanoShadowZoneSnapshot,
      buildAnchorAt: buildAnchorAt ?? undefined,
    });

    return forecasts;
  }

  /**
   * Store enhanced forecasts in database
   * Delegates to ForecastStorageService
   */
  async storeEnhancedForecasts(
    beach: Beach,
    forecasts: EnhancedForecastEntity[],
    deadlineTracker?: DeadlineTracker,
  ) {
    return this.storageService.storeEnhancedForecasts(beach, forecasts, deadlineTracker);
  }

  async processBeachForecastUpdate(
    beach: Beach,
    nowcastAnchor: NowcastAnchor | null = null,
    southOcSanoShadowZoneSnapshot: SouthOcSanoShadowZoneSnapshot | null = null,
    deadlineTracker?: DeadlineTracker,
  ): Promise<BeachProcessResult> {
    try {
      const { forecasts, cdip } = await this.generateComprehensiveForecastWithDiagnostics(
        beach,
        nowcastAnchor,
        southOcSanoShadowZoneSnapshot,
      );
      const result = await this.storeEnhancedForecasts(beach, forecasts, deadlineTracker);

      if (result.success) {
        console.log(`${beach.name}: ${forecasts.length} forecasts stored`);
      } else {
        console.warn(`${beach.name}: store failed - ${result.error}`);
      }

      return {
        beach: beach.name,
        success: result.success,
        error: result.error,
        cdip_skip_reason: cdip.skipReason,
        cdip_station: cdip.stationId,
      };
    } catch (error) {
      const errorMsg = describeThrownError(error);
      console.error(`${beach.name}: ${errorMsg}`);
      return {
        beach: beach.name,
        success: false,
        error: errorMsg,
        cdip_skip_reason:
          error instanceof TrustedForecastLayerError
            ? "trusted_forecast_failed"
            : "cdip_unavailable",
        cdip_station: null,
      };
    }
  }

  /**
   * Update all beaches with enhanced forecasts
   * Uses batch processing to avoid overwhelming external APIs and preventing timeouts
   * Pre-fetches shared data (tide stations) to avoid duplicate API calls
   *
   * Supports sharding for horizontal scaling:
   * - shard: 0-based shard index
   * - shardCount: total number of shards
   * When both are set, only beaches where hash(beach_id) % shardCount === shard are processed.
   */
  async updateAllEnhancedForecasts(options: { deadlineMs?: number; shard?: number; shardCount?: number } = {}): Promise<BatchProcessResult> {
    const { shard, shardCount } = options;
    const isSharded = typeof shard === "number" && typeof shardCount === "number" && shardCount > 0;
    const shardInfo = isSharded ? ` [shard ${shard}/${shardCount}]` : "";
    log.info(`updateAllEnhancedForecasts() starting (v3 with proactive refresh)${shardInfo}`);

    const config = loadBatchConfig();
    const deadlineTracker = new DeadlineTracker(options.deadlineMs);

    try {
      const beaches = await this.selectBeachesForUpdate(config, shard, shardCount);
      if (!beaches) {
        return { success: true, results: [] };
      }

      log.info(
        `Starting batch forecast update for ${beaches.selected.length}/${beaches.eligible.length} beaches${shardInfo} ` +
        `(missing: ${beaches.stats.missing}, due>${beaches.refreshSelectionWindowHours}h: ${beaches.stats.dueForRefresh}, ` +
        `stale at ${config.freshnessWindowHours}h, ` +
        `selectedMissing: ${beaches.stats.selectedMissing}, max ${config.maxBeachesPerRun} per run, batch size: ${forecastWriteConcurrency(config.batchSize)})`
      );

      // Fetch nowcast observation anchors once per cron invocation. Failure
      // returns an empty Map (reported to Sentry once for this run), so the
      // downstream per-beach builds fall through to the forecast-only path.
      const supabase = await createSupabaseServiceRoleClient();
      const nowcastAnchors = await fetchNowcastAnchors(supabase, { reportScope: "run" });
      log.info(`Loaded ${nowcastAnchors.size} nowcast anchors for this run`);
      const southOcSanoShadowZoneSnapshot =
        await fetchSouthOcSanoShadowZoneSnapshot(supabase);
      log.info(
        `Loaded South OC/SanO shadow snapshot with ` +
        `${southOcSanoShadowZoneSnapshot.confirmedNearshore ? "nearshore confirmation" : "no nearshore confirmation"}`
      );

      const result = await processBeachesInBatches({
        beaches: beaches.selected,
        config,
        deadlineTracker,
        processBeach: (beach) =>
          this.processBeachForecastUpdate(
            beach,
            nowcastAnchors.get(beach.id) ?? null,
            southOcSanoShadowZoneSnapshot,
            deadlineTracker,
          ),
        prefetchCallback: (beaches) => this.prefetchTideStations(beaches),
        logPrefix: "📦 ",
      });

      log.info(
        `Forecast update complete in ${result.summary?.duration}: ${result.summary?.successful}/${beaches.selected.length} successful${
          result.summary?.stoppedEarly ? " (stopped early)" : ""
        }`
      );

      return result;
    } catch (error) {
      log.error("Error updating all enhanced forecasts:", error);
      return {
        success: false,
        results: [],
        error: describeThrownError(error),
      };
    }
  }

  /**
   * Read `v_enhanced_forecast_latest` for a bounded set of beaches.
   *
   * The view runs a correlated lookup per beach (next-72h rows, timezone-ordered),
   * so an unfiltered read of all ~570 beaches costs ~0.7-8 s and hits the 8 s
   * PostgREST statement timeout on slow nights. Reading only the beaches this
   * run can touch, in fixed-size chunks, keeps every statement well under it.
   */
  private async fetchLatestForecastRows<T>(
    supabase: Awaited<ReturnType<typeof createSupabaseServiceRoleClient>>,
    beachIds: readonly string[],
    columns: string,
  ): Promise<T[]> {
    const rows: T[] = [];
    for (const ids of chunk(beachIds, LATEST_VIEW_READ_CHUNK)) {
      const { data, error } = await supabase
        .from("v_enhanced_forecast_latest")
        .select(columns)
        .in("beach_id", ids);
      if (error) throw error;
      rows.push(...((data ?? []) as T[]));
    }
    return rows;
  }

  /**
   * Select beaches for update before staleness, with optional sharding.
   */
  private async selectBeachesForUpdate(
    config: Pick<BatchProcessConfig, "freshnessWindowHours" | "refreshLeadHours" | "maxBeachesPerRun">,
    shard?: number,
    shardCount?: number
  ) {
    const supabase = await createSupabaseServiceRoleClient();
    const isSharded = typeof shard === "number" && typeof shardCount === "number" && shardCount > 0;
    const shardInfo = isSharded ? ` [shard ${shard}/${shardCount}]` : "";
    const refreshSelectionWindowHours = getRefreshSelectionWindowHours(config);
    const refreshThresholdMs = Date.now() - refreshSelectionWindowHours * 60 * 60 * 1000;

    // Get all beaches
    const { data: allBeaches, error: beachError } = await supabase
      .from("beaches")
      .select("*");

    if (beachError) throw beachError;
    if (!allBeaches || allBeaches.length === 0) {
      log.info("No beaches found to update");
      return null;
    }

    // Apply shard filtering
    let eligibleBeaches = allBeaches;
    if (isSharded) {
      eligibleBeaches = allBeaches.filter((b) => hashString(b.id) % (shardCount as number) === shard);
      log.info(`Shard ${shard}/${shardCount}: ${eligibleBeaches.length}/${allBeaches.length} beaches in this shard`);
    }

    // Build latest updated_at map for the beaches this run can touch
    const latestUpdatedAtByBeachMs = new Map<string, number>();
    const latestRows = await this.fetchLatestForecastRows<{ beach_id: string; updated_at: string | null }>(
      supabase,
      eligibleBeaches.map((b) => b.id),
      "beach_id, updated_at",
    );

    for (const row of latestRows) {
      if (!row?.beach_id || !row.updated_at) continue;
      const ts = new Date(row.updated_at).getTime();
      if (Number.isFinite(ts)) latestUpdatedAtByBeachMs.set(row.beach_id, ts);
    }

    // Filter beaches
    const missingBeaches = eligibleBeaches.filter((b) => !latestUpdatedAtByBeachMs.has(b.id));
    const dueForRefreshBeaches = eligibleBeaches
      .filter((b) => {
        const updatedAtMs = latestUpdatedAtByBeachMs.get(b.id);
        return Boolean(updatedAtMs && updatedAtMs < refreshThresholdMs);
      })
      .sort((a, b) => (latestUpdatedAtByBeachMs.get(a.id) ?? 0) - (latestUpdatedAtByBeachMs.get(b.id) ?? 0));

    let beachesToUpdate = [...missingBeaches, ...dueForRefreshBeaches];

    // If everything is fresh, rotate oldest 5
    if (beachesToUpdate.length === 0) {
      log.info(`All beaches have fresh forecasts${shardInfo}, updating oldest 5 for rotation`);
      beachesToUpdate = eligibleBeaches
        .filter((b) => latestUpdatedAtByBeachMs.has(b.id))
        .sort((a, b) => (latestUpdatedAtByBeachMs.get(a.id) ?? 0) - (latestUpdatedAtByBeachMs.get(b.id) ?? 0))
        .slice(0, 5);
    }

    const selected = beachesToUpdate.slice(0, config.maxBeachesPerRun);
    return {
      selected,
      eligible: eligibleBeaches,
      refreshSelectionWindowHours,
      stats: {
        missing: missingBeaches.length,
        dueForRefresh: dueForRefreshBeaches.length,
        selectedMissing: selected.filter((b) => !latestUpdatedAtByBeachMs.has(b.id)).length,
      },
    };
  }

  /**
   * Update CDIP-sourced beaches with a shorter freshness window.
   *
   * Purpose: keep CDIP-backed enhanced forecasts fresh enough for strict cache
   * consumers (e.g. discovery, which treats CDIP as near-real-time).
   *
   * This is intentionally separate from the main rotation updater, which uses a
   * broader freshness window (default 12h) to fit within cron time budgets.
   */
  async updateCdipEnhancedForecasts(options: { deadlineMs?: number } = {}): Promise<BatchProcessResult> {
    log.info("updateCdipEnhancedForecasts() starting (CDIP-only refresh)");

    const config = loadCdipBatchConfig();
    const deadlineTracker = new DeadlineTracker(options.deadlineMs);

    try {
      const beaches = await this.selectCdipBeachesForUpdate(config);
      if (!beaches) {
        return { success: true, results: [] };
      }

      log.info(
        `Starting CDIP-only update for ${beaches.selected.length}/${beaches.totalDueForRefresh} CDIP beaches due for refresh ` +
        `(due>${beaches.refreshSelectionWindowHours}h, target ${config.freshnessWindowHours}h, ` +
        `max ${config.maxBeachesPerRun} per run, batch size: ${forecastWriteConcurrency(config.batchSize)})`
      );

      // Fetch nowcast observation anchors once per CDIP cron invocation, mirroring
      // updateAllEnhancedForecasts(). Without this, the hourly CDIP refresh
      // silently overwrites anchored values produced by the main rotation cron
      // for any beach with the `observation_anchor` feature flag set.
      const supabase = await createSupabaseServiceRoleClient();
      const nowcastAnchors = await fetchNowcastAnchors(supabase, { reportScope: "run" });
      log.info(`Loaded ${nowcastAnchors.size} nowcast anchors for this CDIP run`);
      const southOcSanoShadowZoneSnapshot =
        await fetchSouthOcSanoShadowZoneSnapshot(supabase);
      log.info(
        `Loaded South OC/SanO shadow snapshot for CDIP run with ` +
        `${southOcSanoShadowZoneSnapshot.confirmedNearshore ? "nearshore confirmation" : "no nearshore confirmation"}`
      );

      const result = await processBeachesInBatches({
        beaches: beaches.selected,
        config,
        deadlineTracker,
        processBeach: (beach) =>
          this.processBeachForecastUpdate(
            beach,
            nowcastAnchors.get(beach.id) ?? null,
            southOcSanoShadowZoneSnapshot,
            deadlineTracker,
          ),
        prefetchCallback: (beaches) => this.prefetchTideStations(beaches),
        logPrefix: "CDIP ",
      });

      log.info(
        `CDIP-only update complete in ${result.summary?.duration}: ${result.summary?.successful}/${beaches.selected.length} successful${
          result.summary?.stoppedEarly ? " (stopped early)" : ""
        }`
      );

      return result;
    } catch (error) {
      log.error("Error updating CDIP enhanced forecasts:", error);
      return {
        success: false,
        results: [],
        error: describeThrownError(error),
      };
    }
  }

  /**
   * Select CDIP beaches before their refresh target expires.
   *
   * FIXED: Previously this method only selected beaches that already had data_source='CDIP',
   * which meant beaches not initially seeded with CDIP data were never updated by the CDIP cron.
   * Now we use the cdip_eligible column to determine which beaches should receive CDIP updates,
   * regardless of their current data_source.
   */
  private async selectCdipBeachesForUpdate(
    config: Pick<BatchProcessConfig, "freshnessWindowHours" | "refreshLeadHours" | "maxBeachesPerRun">
  ) {
    const supabase = await createSupabaseServiceRoleClient();
    const refreshSelectionWindowHours = getRefreshSelectionWindowHours(config);
    const refreshThresholdMs = Date.now() - refreshSelectionWindowHours * 60 * 60 * 1000;

    // Load CDIP-eligible beaches from DB (not all beaches)
    const { data: cdipBeaches, error: beachError } = await supabase
      .from("beaches")
      .select("*")
      .eq("cdip_eligible", true);

    if (beachError) throw beachError;
    if (!cdipBeaches || cdipBeaches.length === 0) {
      log.info("No CDIP-eligible beaches found");
      return null;
    }

    // Get latest forecast data for the CDIP-eligible beaches only
    const latestRows = await this.fetchLatestForecastRows<{
      beach_id: string;
      updated_at: string | null;
      data_source: string | null;
    }>(supabase, cdipBeaches.map((b) => b.id), "beach_id, updated_at, data_source");

    const latestByBeach = new Map<string, { updated_at: string; data_source: string | null }>();
    for (const row of latestRows) {
      if (!row?.beach_id || !row.updated_at) continue;
      latestByBeach.set(row.beach_id, { updated_at: row.updated_at, data_source: row.data_source ?? null });
    }

    // Select due OR missing beaches (DO NOT filter by data_source)
    const cdipDueForRefresh = cdipBeaches
      .filter((b) => {
        const latest = latestByBeach.get(b.id);
        // FIXED: Missing forecast data = needs update (was incorrectly returning false)
        if (!latest) return true;
        // FIXED: Removed data_source check - we want to update based on eligibility, not current source
        const ts = new Date(latest.updated_at).getTime();
        return Number.isFinite(ts) && ts < refreshThresholdMs;
      })
      .sort((a, b) => {
        // Sort missing first, then by oldest updated
        const aLatest = latestByBeach.get(a.id);
        const bLatest = latestByBeach.get(b.id);
        if (!aLatest && bLatest) return -1;
        if (aLatest && !bLatest) return 1;
        if (!aLatest && !bLatest) return 0;
        return new Date(aLatest!.updated_at).getTime() - new Date(bLatest!.updated_at).getTime();
      });

    return {
      selected: cdipDueForRefresh.slice(0, config.maxBeachesPerRun),
      totalDueForRefresh: cdipDueForRefresh.length,
      refreshSelectionWindowHours,
    };
  }

  /**
   * Pre-fetch tide data for all unique stations to populate the cache
   * This avoids duplicate API calls when multiple beaches share the same station
   */
  private async prefetchTideStations(beaches: Beach[]): Promise<void> {
    // Get unique station IDs for all beaches
    const stationIds = new Set<string>();
    for (const beach of beaches) {
      if (!hasNoaaTideCoverage(beach)) continue;
      const stationId = this.dataSourceManager.getCOOPSService().getStationForLocation(
        beach.name,
        beach.lat ?? undefined,
        beach.lon ?? undefined
      );
      stationIds.add(stationId);
    }

    const uniqueStations = Array.from(stationIds);
    log.debug(
      `Pre-fetching tide data for ${uniqueStations.length} unique stations (covering ${beaches.length} beaches)`
    );

    // Fetch in small batches to avoid overwhelming the API
    const STATION_BATCH_SIZE = 5;
    for (let i = 0; i < uniqueStations.length; i += STATION_BATCH_SIZE) {
      const batch = uniqueStations.slice(i, i + STATION_BATCH_SIZE);
      await Promise.allSettled(
        batch.map((stationId) =>
          this.dataSourceManager.getCOOPSService().fetchCOOPSData(stationId, FORECAST_CONSTANTS.DAYS)
        )
      );
      // Small delay between station batches
      if (i + STATION_BATCH_SIZE < uniqueStations.length) {
        await sleep(500);
      }
    }

    log.debug("Tide station pre-fetch complete");
  }
}
