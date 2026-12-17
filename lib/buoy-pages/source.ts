/**
 * Everything a buoy page reads, behind one interface so tests and local
 * fixture runs can render real-shaped data without the remote catalogue.
 */

import {
  getBeachesForStation,
  getLatestObservation,
  getNearbyStations,
  getObservationHistory,
  getStationPageObservationHistory,
  getStationBySlug,
  getStationForBeach,
  getStationSlugById,
  listStations,
  type BeachStationLookup,
  type LatestObservation,
  type ListStationsFilter,
  type NearbyWaveStation,
  type StationBeaches,
} from "@/lib/services/wave-stations";
import {
  findStationsByAlternateId,
  getLatestWaveObservations,
  type LatestWaveReading,
  type StationIdMatch,
} from "@/lib/services/wave-stations/lookup";
import type { WaveStationHistoryRow, WaveStationObservationRow, WaveStationRow } from "@/lib/services/wave-stations/types";
import { getBeachForecastSummaries, type BeachForecastSummary } from "./beach-summaries";
import { fetchModelAtBuoy, type ModelSeries } from "./model-at-buoy";

export interface BuoyPageSource {
  getStationBySlug(slug: string): Promise<WaveStationRow | null>;
  getStationSlugById(id: string): Promise<string | null>;
  findStationsByAlternateId(alternateId: string): Promise<StationIdMatch[]>;
  listStations(filter: ListStationsFilter): Promise<WaveStationRow[]>;
  getLatestObservation(stationId: string): Promise<LatestObservation>;
  getObservationHistory(
    stationId: string,
    hours: number,
    stationPage?: { lastWaveObservedAt: string | null },
  ): Promise<WaveStationHistoryRow[]>;
  getNearbyStations(lat: number, lon: number, limit: number): Promise<NearbyWaveStation[]>;
  getLatestWaveObservations(
    stations: Array<Pick<WaveStationRow, "id" | "last_wave_observed_at">>,
  ): Promise<Map<string, LatestWaveReading>>;
  getBeachesForStation(stationId: string, station?: WaveStationRow): Promise<StationBeaches>;
  getStationForBeach(beachId: string): Promise<BeachStationLookup>;
  getBeachForecastSummaries(beachIds: string[], now: Date): Promise<Map<string, BeachForecastSummary>>;
  fetchModelAtBuoy(lat: number, lon: number): Promise<ModelSeries | null>;
}

const catalogueSource: BuoyPageSource = {
  getStationBySlug: (slug) => getStationBySlug(slug),
  getStationSlugById: (id) => getStationSlugById(id),
  findStationsByAlternateId: (alternateId) => findStationsByAlternateId(alternateId),
  listStations: (filter) => listStations(filter),
  getLatestObservation: (stationId) => getLatestObservation(stationId),
  getObservationHistory: (stationId, hours, stationPage) =>
    stationPage
      ? getStationPageObservationHistory(stationId, hours, stationPage.lastWaveObservedAt)
      : getObservationHistory(stationId, hours),
  getNearbyStations: (lat, lon, limit) => getNearbyStations(lat, lon, limit),
  getLatestWaveObservations: (stations) => getLatestWaveObservations(stations),
  getBeachesForStation: (stationId, station) => getBeachesForStation(station ?? stationId),
  getStationForBeach: (beachId) => getStationForBeach(beachId),
  getBeachForecastSummaries: (beachIds, now) => getBeachForecastSummaries(beachIds, now),
  fetchModelAtBuoy: (lat, lon) => fetchModelAtBuoy(lat, lon),
};

/**
 * `next dev` with BUOY_PAGES_FIXTURES=1 renders from the captured NDBC files in
 * __tests__/fixtures (read from disk at run time, never bundled). Production
 * and preview builds always read the catalogue.
 */
export async function getBuoyPageSource(): Promise<BuoyPageSource> {
  if (process.env.NODE_ENV === "development" && process.env.BUOY_PAGES_FIXTURES === "1") {
    const { createFixtureSource } = await import("./dev-fixture-source");
    return createFixtureSource({ shiftToNow: true });
  }
  return catalogueSource;
}
