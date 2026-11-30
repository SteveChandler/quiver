/**
 * @jest-environment node
 */
import {
  runSwellEventSnapshotCron,
  type SnapshotBeach,
  type SwellEventSnapshotRunDependencies,
} from "@/lib/cron/swell-event-snapshot-runner";
import {
  SWELL_EVENT_DETECTOR_VERSION,
  SWELL_STORM_EVENT_DETECTOR_VERSION,
  type SwellEventForecastRow,
  type SwellEventSnapshot,
  type SwellEventSnapshotRow,
} from "@/lib/alerts/swell-events";
import { SWELL_STORM_SNAPSHOTS_FLAG } from "@/lib/flags/swell-storm-snapshots";
import { FLAT, NOW, dayRows, type PartitionSpec } from "@/__tests__/helpers/swell-events";
import { expectConsoleWarnings } from "@/__tests__/setup/test-utils";

jest.mock("@/lib/supabase/server", () => ({ createSupabaseServiceRoleClient: jest.fn() }));

const BEACH_ID = "cccccccc-0000-4000-8000-000000000001";
const STORM: PartitionSpec = { heightFt: 7, periodS: 8, direction: 270 };
const GROUNDSWELL: PartitionSpec = { heightFt: 4, periodS: 16, direction: 270 };

const BEACH: SnapshotBeach = {
  id: BEACH_ID, name: "Storm Beach", slug: "storm-beach", timezone: "America/Los_Angeles",
  swell_window_center_deg: 270, swell_window_halfwidth_deg: 30, swell_access_factors: null,
  terrain_enabled: false, shoaling_factors: null, deepwater_decay_factor: null, lat: 32.7, lon: -117.25,
};

function toSnapshot(row: SwellEventSnapshotRow): SwellEventSnapshot {
  return {
    beachId: row.beach_id, eventKey: row.event_key, detectorVersion: row.detector_version, runDate: row.run_date,
    detectedAt: row.detected_at, directionDeg: row.direction_deg, directionBand: row.direction_band, periodS: row.period_s,
    peakOffshoreHeightFt: row.peak_offshore_height_ft, peakFaceHeightFt: row.peak_face_height_ft, exposure: row.exposure,
    energyRatio: row.energy_ratio, arrivalAt: row.arrival_at, peakAt: row.peak_at, fadeAt: row.fade_at,
    crossingDirectionDeg: null, crossingPeriodS: null, crossingOffshoreHeightFt: null,
  };
}

/** A storm on stormDay and a long-period swell on day 6, both over a flat sea. */
function week(stormDay: number): SwellEventForecastRow[] {
  return Array.from({ length: 8 }, (_, day) => {
    if (day === stormDay) return dayRows(day, STORM, { noonBumpFt: 0.2 });
    if (day === 6) return dayRows(day, GROUNDSWELL, { noonBumpFt: 0.2 });
    return dayRows(day, FLAT);
  }).flat();
}

function harness(): {
  deps: SwellEventSnapshotRunDependencies;
  store: SwellEventSnapshotRow[];
  setStormDay: (day: number) => void;
} {
  const store: SwellEventSnapshotRow[] = [];
  let stormDay = 3;
  const byVersion = (version: string) => async (ids: string[], since: Date) => store.filter((row) => (
    ids.includes(row.beach_id) && Date.parse(row.detected_at) >= since.getTime() && row.detector_version === version
  )).map(toSnapshot);
  const deps: SwellEventSnapshotRunDependencies = {
    loadBeaches: async () => [BEACH],
    loadLatestForecastUpdates: async (ids) => new Map(ids.map((id) => [id, { updatedAt: "2026-09-25T12:00:00.000Z", dataSource: "NOAA_NWS" }])),
    loadForecasts: async (ids) => new Map(ids.map((id) => [id, week(stormDay)])),
    loadSnapshots: byVersion(SWELL_EVENT_DETECTOR_VERSION),
    loadStormSnapshots: byVersion(SWELL_STORM_EVENT_DETECTOR_VERSION),
    writeSnapshots: async (rows) => {
      for (const row of rows) {
        const existing = store.findIndex((item) => item.beach_id === row.beach_id
          && item.event_key === row.event_key && item.run_date === row.run_date);
        if (existing >= 0) store.splice(existing, 1, row);
        else store.push(row);
      }
      return rows.length;
    },
    isStale: () => false,
  };
  return { deps, store, setStormDay: (day) => { stormDay = day; } };
}

const ofVersion = (store: SwellEventSnapshotRow[], version: string) => store.filter((row) => row.detector_version === version);

describe("runSwellEventSnapshotCron storm snapshots", () => {
  const savedFlag = process.env[SWELL_STORM_SNAPSHOTS_FLAG];
  afterEach(() => {
    if (savedFlag === undefined) delete process.env[SWELL_STORM_SNAPSHOTS_FLAG];
    else process.env[SWELL_STORM_SNAPSHOTS_FLAG] = savedFlag;
  });

  it("stores the storm Home shows under its own version and leaves the swell rows as they were", async () => {
    const withStorms = harness();
    const summary = await runSwellEventSnapshotCron({ now: NOW, dependencies: withStorms.deps });
    const storms = ofVersion(withStorms.store, SWELL_STORM_EVENT_DETECTOR_VERSION);
    expect(storms).toHaveLength(1);
    expect(storms[0]).toMatchObject({ beach_id: BEACH_ID, period_s: 8, crossing_direction_deg: null });
    expect(storms[0].event_key).toMatch(/^cccccccc-0000-4000-8000-000000000001:W:2026-09-28:s$/);
    expect(storms[0].peak_face_height_ft).toBeGreaterThanOrEqual(5);
    expect(summary).toMatchObject({ stormsDetected: 1 });

    const without = harness();
    delete without.deps.loadStormSnapshots;
    await runSwellEventSnapshotCron({ now: NOW, dependencies: without.deps });
    expect(ofVersion(without.store, SWELL_STORM_EVENT_DETECTOR_VERSION)).toEqual([]);
    expect(ofVersion(withStorms.store, SWELL_EVENT_DETECTOR_VERSION))
      .toEqual(ofVersion(without.store, SWELL_EVENT_DETECTOR_VERSION));
    expect(ofVersion(without.store, SWELL_EVENT_DETECTOR_VERSION)).toHaveLength(1);
  });

  it("keeps a storm's key when its peak moves a day in a later run", async () => {
    const { deps, store, setStormDay } = harness();
    await runSwellEventSnapshotCron({ now: NOW, dependencies: deps });
    const [first] = ofVersion(store, SWELL_STORM_EVENT_DETECTOR_VERSION);

    await runSwellEventSnapshotCron({ now: new Date(NOW.getTime() + 3_600_000), dependencies: deps });
    expect(ofVersion(store, SWELL_STORM_EVENT_DETECTOR_VERSION)).toHaveLength(1);

    setStormDay(4);
    await runSwellEventSnapshotCron({ now: new Date(NOW.getTime() + 86_400_000), dependencies: deps });
    const next = ofVersion(store, SWELL_STORM_EVENT_DETECTOR_VERSION).filter((row) => row.run_date === "2026-09-26");
    expect(next).toHaveLength(1);
    expect(next[0].event_key).toBe(first.event_key);
    expect(next[0].peak_at.startsWith("2026-09-29")).toBe(true);
  });

  it("stores no storms and reads no storm history when the flag is false", async () => {
    process.env[SWELL_STORM_SNAPSHOTS_FLAG] = "false";
    const { deps, store } = harness();
    const loadStormSnapshots = jest.fn(deps.loadStormSnapshots);
    deps.loadStormSnapshots = loadStormSnapshots;
    const summary = await runSwellEventSnapshotCron({ now: NOW, dependencies: deps });
    expect(loadStormSnapshots).not.toHaveBeenCalled();
    expect(ofVersion(store, SWELL_STORM_EVENT_DETECTOR_VERSION)).toEqual([]);
    expect(ofVersion(store, SWELL_EVENT_DETECTOR_VERSION)).toHaveLength(1);
    expect(summary).toMatchObject({ stormsDetected: 0 });
  });

  it("still stores the swell rows when the storm history read fails", async () => {
    const { deps, store } = harness();
    deps.loadStormSnapshots = async () => { throw new Error("storm history down"); };
    const summary = await runSwellEventSnapshotCron({ now: NOW, dependencies: deps });
    expect(ofVersion(store, SWELL_STORM_EVENT_DETECTOR_VERSION)).toEqual([]);
    expect(ofVersion(store, SWELL_EVENT_DETECTOR_VERSION)).toHaveLength(1);
    expect(summary).toMatchObject({ chunksFailed: 1, stormsDetected: 0 });
    expectConsoleWarnings([/storm history failed/]);
  });

  it("a swell snapshot failure is not a storm history failure", async () => {
    const { deps, store } = harness();
    deps.loadSnapshots = async () => { throw new Error("swell history down"); };
    const summary = await runSwellEventSnapshotCron({ now: NOW, dependencies: deps });
    expect(store).toEqual([]);
    expect(summary).toMatchObject({ chunksFailed: 1, stormsDetected: 0 });
    expectConsoleWarnings([/chunk failed/]);
  });
});
