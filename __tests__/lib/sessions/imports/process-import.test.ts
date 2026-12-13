/** @jest-environment node */
/* eslint-disable jest/no-conditional-expect -- parameterized failure cases assert only their relevant state */
jest.mock("server-only", () => ({}));
jest.mock("@/lib/sessions/wave-detection/detect-waves", () => {
  const actual = jest.requireActual("@/lib/sessions/wave-detection/detect-waves");
  return { ...actual, detectWaves: jest.fn(actual.detectWaves) };
});

import { createHash } from "node:crypto";
import { FitBaseType, FitEncoder } from "fit-file-parser";
import type { SupabaseClient } from "@supabase/supabase-js";
import watchFixture from "@/__tests__/fixtures/session-tracks/watch-ob-2026-10-17.json";
import { encodeWatchTrack } from "@/test-utils/session-tracks/watch-encode";
import type { NormalizedTrack } from "@/lib/sessions/tracks/types";
import fixture from "@/__tests__/fixtures/session-tracks/ob-2026-10-17.json";
import { processImport, persistDetection } from "@/lib/sessions/imports/process-import";
import { readTrackFile } from "@/lib/sessions/tracks/read-track-file";
import { haversineM } from "@/lib/sessions/tracks/track-geometry";
import { summarizeTrack } from "@/lib/sessions/tracks/summarize-track";
import { detectWaves, WAVE_DETECTION_VERSION } from "@/lib/sessions/wave-detection/detect-waves";

const userId = "user-1";
const importId = "import-1";
const now = new Date("2026-10-20T18:00:00Z");
const beach = { id: "beach-1", name: "OB", ...fixture.beach };

function fixtureBytes(gps = true, withHr = false): Uint8Array {
  const encoder = new FitEncoder();
  encoder.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: FitEncoder.toFitTimestamp(new Date(fixture.track.meta.endedAt)) },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 38 },
    { number: 6, size: 1, baseType: FitBaseType.Enum, value: 0 },
  ]);
  for (const sample of fixture.track.samples) {
    encoder.writeMessage(20, [
      { number: 253, size: 4, baseType: FitBaseType.Uint32, value: FitEncoder.toFitTimestamp(new Date(sample.t)) },
      ...(gps && sample.lat !== null && sample.lon !== null ? [
        { number: 0, size: 4, baseType: FitBaseType.Sint32, value: Math.round(sample.lat * 2 ** 31 / 180) },
        { number: 1, size: 4, baseType: FitBaseType.Sint32, value: Math.round(sample.lon * 2 ** 31 / 180) },
      ] : []),
      ...(sample.speedMps === null ? [] : [{ number: 6, size: 2, baseType: FitBaseType.Uint16, value: Math.round(sample.speedMps * 1000) }]),
      ...(withHr && sample.hr !== null ? [{ number: 3, size: 1, baseType: FitBaseType.Uint8, value: sample.hr }] : []),
      ...(sample.tempC === null ? [] : [{ number: 13, size: 1, baseType: FitBaseType.Sint8, value: sample.tempC }]),
    ]);
  }
  return encoder.close();
}

type Row = Record<string, any>;
type Mutation = { client: string; table: string; operation: string; payload: any };
let rows: Record<string, Row[]>;
let mutations: Mutation[];
let sessionInsertCount: number;
let bytes: Uint8Array;
let nearby: Row[];
let rpcError: unknown;
let download: jest.Mock;
let remove: jest.Mock;
let selections: Array<{ table: string; columns: string | undefined }>;
let accesses: Array<{ table: string; operation: string; equalities: [string, unknown][]; owners: unknown[] }>;
let queryFailure: (mutation: Mutation) => unknown;

function client(name: string): SupabaseClient {
  return {
    storage: { from: jest.fn((bucket: string) => {
      expect(bucket).toBe("session-tracks");
      return { download, remove };
    }) },
    rpc: jest.fn(async () => ({ data: nearby, error: rpcError })),
    from: (table: string) => {
      let operation = "select";
      let payload: Row | Row[];
      const filters: ((row: Row) => boolean)[] = [];
      const equalities: [string, unknown][] = [];
      let single = false;
      const query: any = {
        select: (columns?: string) => { selections.push({ table, columns }); return query; },
        limit: () => query,
        order: () => query,
        insert: (value: Row | Row[]) => { operation = "insert"; payload = value; return query; },
        update: (value: Row) => { operation = "update"; payload = value; return query; },
        delete: () => { operation = "delete"; return query; },
        eq: (key: string, value: unknown) => { equalities.push([key, value]); filters.push(row => row[key] === value); return query; },
        neq: (key: string, value: unknown) => { filters.push(row => row[key] !== value); return query; },
        is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return query; },
        gte: (key: string, value: string) => { filters.push(row => row[key] >= value); return query; },
        lte: (key: string, value: string) => { filters.push(row => row[key] <= value); return query; },
        in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query; },
        or: (expression: string) => {
          const clauses = expression.split(",").map(clause => {
            const [key, operator, ...rest] = clause.split(".");
            const value = rest.join(".");
            if (operator === "is" && value === "null") return (row: Row) => (row[key] ?? null) === null;
            if (operator === "eq") return (row: Row) => row[key] === value;
            throw new Error(`Unsupported or clause: ${clause}`);
          });
          filters.push(row => clauses.some(clause => clause(row)));
          return query;
        },
        single: () => { single = true; return query; },
        maybeSingle: () => { single = true; return query; },
        then: (resolve: (value: unknown) => unknown) => {
          const failure = queryFailure({ client: name, table, operation, payload });
          if (failure) return Promise.resolve({ data: null, error: failure }).then(resolve);
          rows[table] ??= [];
          let matched = rows[table].filter(row => filters.every(filter => filter(row)));
          accesses.push({ table, operation, equalities: [...equalities], owners: operation === "insert" ? [] : matched.map(row => row.user_id) });
          if (operation !== "select") mutations.push({ client: name, table, operation, payload });
          if (operation === "insert") {
            matched = (Array.isArray(payload) ? payload : [payload]).map(row => ({ id: table === "sessions" && sessionInsertCount++ > 0 ? `new-sessions-${sessionInsertCount}` : `new-${table}`, ...row }));
            rows[table].push(...matched);
          }
          if (operation === "update") matched.forEach(row => Object.assign(row, payload));
          if (operation === "delete") rows[table] = rows[table].filter(row => !matched.includes(row));
          return Promise.resolve({ data: single ? matched[0] ?? null : matched, error: null, count: matched.length }).then(resolve);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

let deps: { userClient: SupabaseClient; serviceClient: SupabaseClient; now: Date };
const inserts = (table: string): Mutation[] => mutations.filter(m => m.table === table && m.operation === "insert");

beforeEach(() => {
  bytes = fixtureBytes();
  nearby = [beach];
  rpcError = null;
  mutations = [];
  sessionInsertCount = 0;
  selections = [];
  accesses = [];
  remove = jest.fn(async () => ({ data: [], error: null }));
  queryFailure = () => null;
  rows = {
    session_imports: [{ id: importId, user_id: userId, storage_path: "import-1/user-1/watch.fit", original_filename: "watch.fit", status: "uploaded" }],
    beaches: [{ ...beach, swell_window_center_deg: beach.swellWindowCenterDeg }],
    sessions: [], session_tracks: [], session_waves: [],
  };
  download = jest.fn(async () => ({ data: { size: bytes.length, arrayBuffer: async () => bytes.slice().buffer }, error: null }));
  deps = { userClient: client("user"), serviceClient: client("service"), now };
});

it("parses OB bytes, creates a private completed session, stores waves and preserves their full detail", async () => {
  const track = readTrackFile(bytes, "watch.fit", now);
  const summary = summarizeTrack(track);
  const waves = detectWaves(track, summary, beach);
  const result = await processImport(deps, importId, userId);
  expect(result).toMatchObject({ status: "completed", attached: false, summary: { detectionVersion: WAVE_DETECTION_VERSION } });
  expect(inserts("sessions")[0]).toMatchObject({ client: "user", payload: {
    user_id: userId, is_public: false, source: "file_import", status: "completed", beach_id: beach.id, beach_name: beach.name,
    arrival_time: summary.inWaterStart, duration_minutes: Math.round((Date.parse(summary.inWaterEnd) - Date.parse(summary.inWaterStart)) / 60000),
  } });
  expect(result.status).toBe("completed");
  if (result.status !== "completed") throw new Error("Expected completed import");
  expect(result.summary.waveCount).toBeGreaterThanOrEqual(2);
  expect(result.summary.waveCount).toBeLessThanOrEqual(4);
  expect(rows.session_waves).toHaveLength(waves.length);
  expect(rows.session_waves.every(w => /^[0-9a-f-]{36}$/.test(w.id) && w.is_current && w.user_id === userId)).toBe(true);
  const persisted = summarizeTrack(track, waves.map(w => ({ start: w.startedAt, end: w.endedAt })));
  expect(inserts("session_tracks")[0]).toMatchObject({ client: "service", payload: {
    import_id: importId, recorded_by: track.meta.recordedBy, sport: track.meta.sport, sub_sport: track.meta.subSport,
    started_at: track.meta.startedAt, ended_at: track.meta.endedAt, sample_count: summary.sampleCount,
    max_gap_s: summary.maxGapS, gps_coverage: summary.gpsCoverage, speed_reliable: summary.speedReliable,
    track_geojson: persisted.trackGeojson, speed_series: persisted.speedSeries, water_temp_c: summary.waterTempC,
    water_temp_start_c: summary.waterTempStartC, water_temp_end_c: summary.waterTempEndC, calories: null,
    sha256: createHash("sha256").update(bytes).digest("hex"), timing_from_track: true,
  } });
  expect(rows.sessions[0]).toMatchObject({ water_temp: Math.round(summary.waterTempC! * 9 / 5 + 32), water_temp_source: "watch" });
  expect(rows.session_imports[0]).toMatchObject({ status: "completed", session_id: rows.sessions[0].id, error: null });
  expect(rows.user_events).toContainEqual(expect.objectContaining({ event_type: "session_created", metadata: expect.objectContaining({
    source: "web-file-import", surface: "web-file-import", is_historical: true, format: "fit", gps_coverage: summary.gpsCoverage,
    wave_count: expect.any(Number), recorded_by_family: expect.any(String),
  }) }));
  expect(download).toHaveBeenCalledWith("import-1/user-1/watch.fit");
});

it.each(["42703", "PGRST204"])("imports tracks before the watch stats columns exist (%s)", async code => {
  let rejected = false;
  queryFailure = mutation => {
    if (!rejected && mutation.table === "session_tracks" && mutation.operation === "insert"
      && mutation.payload?.water_temp_start_c !== undefined) {
      rejected = true;
      return { code, message: "column missing" };
    }
    return null;
  };
  const result = await processImport(deps, importId, userId);
  expect(result.status).toBe("completed");
  expect(rejected).toBe(true);
  expect(rows.session_tracks).toHaveLength(1);
  expect(rows.session_tracks[0].water_temp_start_c).toBeUndefined();
});

it("attaches a planned session 60 minutes away and preserves user timing and temperature", async () => {
  const summary = summarizeTrack(readTrackFile(bytes, "watch.fit", now));
  const arrival = new Date(Date.parse(summary.inWaterStart) - 3600000).toISOString();
  rows.sessions.push({ id: "existing", user_id: userId, beach_id: beach.id, arrival_time: arrival, duration_minutes: 90, status: "planned", water_temp: 65 });
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", sessionId: "existing", attached: true });
  expect(inserts("sessions")).toHaveLength(0);
  expect(rows.sessions[0]).toMatchObject({ arrival_time: summary.inWaterStart, status: "completed", water_temp: 65 });
  expect(rows.session_tracks[0]).toMatchObject({ user_arrival_time: arrival, user_duration_minutes: 90 });
  expect(inserts("user_events")).toHaveLength(0);
});

it("returns duplicate for an attach target that already has a track", async () => {
  rows.sessions.push({ id: "existing", user_id: userId, beach_id: beach.id, arrival_time: summarizeTrack(readTrackFile(bytes, "watch.fit", now)).inWaterStart });
  rows.session_tracks.push({ session_id: "existing" });
  expect(await processImport(deps, importId, userId)).toEqual({ status: "duplicate", sessionId: "existing" });
  expect(inserts("sessions")).toHaveLength(0);
});

it("recognizes the same sha even when its live session is outside the attach window", async () => {
  rows.session_imports.push({ id: "old", user_id: userId, sha256: createHash("sha256").update(bytes).digest("hex"), status: "completed", session_id: "old-session" });
  rows.sessions.push({ id: "old-session", user_id: userId, arrival_time: "2020-01-01T00:00:00Z", deleted_at: null });
  expect(await processImport(deps, importId, userId)).toEqual({ status: "duplicate", sessionId: "old-session" });
  expect(inserts("sessions")).toHaveLength(0);
});

it.each(["deleted", "missing", "uploaded", "failed", "needs_beach"])("reclaims sha from %s imports without repointing the old import", async (state) => {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const old = { id: "old", user_id: userId, sha256: sha, status: ["deleted", "missing"].includes(state) ? "completed" : state, session_id: "old-session" };
  rows.session_imports.push(old);
  if (state === "deleted") rows.sessions.push({ id: "old-session", user_id: userId, deleted_at: "2026-10-18T00:00:00Z" });
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: false });
  expect(old).toMatchObject({ sha256: null, session_id: "old-session" });
  expect(rows.session_imports[0]).toMatchObject({ sha256: sha, session_id: "new-sessions" });
});

it("fails no-GPS FIT files before inserting a session, track, or wave", async () => {
  bytes = fixtureBytes(false);
  await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ code: "no_gps" });
  expect(rows.session_imports[0]).toMatchObject({ status: "failed", error: "no_gps" });
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("session_tracks")).toHaveLength(0);
  expect(inserts("session_waves")).toHaveLength(0);
  expect(rows.user_events).toContainEqual(expect.objectContaining({ user_id: userId, event_type: "session_import_failed", metadata: { code: "no_gps" } }));
});

it("rejects objects above 10485760 bytes before reading their contents", async () => {
  const arrayBuffer = jest.fn();
  download.mockResolvedValue({ data: { size: 10485761, arrayBuffer }, error: null });
  await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ code: "corrupt" });
  expect(arrayBuffer).not.toHaveBeenCalled();
  expect(inserts("sessions")).toHaveLength(0);
});

it("stores a summary and requests a beach when the RPC has no nearby beaches", async () => {
  nearby = [];
  rows.user_location_snapshots = [{ user_id: userId, lat: beach.lat, lon: beach.lon,
    captured_at: fixture.track.meta.startedAt }];
  expect(await processImport(deps, importId, userId)).toEqual({ status: "needs_beach", importId, candidates: [] });
  expect(rows.session_imports[0]).toMatchObject({ status: "needs_beach", summary: expect.objectContaining({ gpsCoverage: expect.any(Number) }) });
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("session_tracks")).toHaveLength(0);
  expect(accesses.some(access => access.table === "user_location_snapshots")).toBe(false);
});

it("uses the explicit beach to finish a needs_beach import", async () => {
  nearby = [];
  rows.session_imports[0].status = "needs_beach";
  expect(await processImport(deps, importId, userId, beach.id)).toMatchObject({ status: "completed" });
  expect(rows.sessions[0].beach_id).toBe(beach.id);
});

it("turns raw Postgrest errors into Error rejections", async () => {
  rpcError = { message: "RPC unavailable", code: "XX000" };
  await expect(processImport(deps, importId, userId)).rejects.toThrow("RPC unavailable");
  expect(inserts("sessions")).toHaveLength(0);
});

it("replaces only this detection version and retires other versions without touching other sessions", async () => {
  rows.session_waves = [
    { id: "same", session_id: "s1", detection_version: WAVE_DETECTION_VERSION, is_current: true },
    { id: "old", session_id: "s1", detection_version: "wd-old", is_current: true },
    { id: "other", session_id: "s2", detection_version: WAVE_DETECTION_VERSION, is_current: true },
  ];
  const track = readTrackFile(bytes, "watch.fit", now);
  const detected = await persistDetection(deps.serviceClient, "s1", userId, track, summarizeTrack(track), beach);
  expect(detected.length).toBeGreaterThan(0);
  expect(rows.session_waves.find(w => w.id === "same")).toBeUndefined();
  expect(rows.session_waves.find(w => w.id === "old")?.is_current).toBe(false);
  expect(rows.session_waves.find(w => w.id === "other")?.is_current).toBe(true);
  expect(rows.session_waves.filter(w => w.session_id === "s1" && w.is_current)).toHaveLength(detected.length);
  expect(inserts("session_tracks")).toHaveLength(0);
});

it("returns duplicate when the same file is uploaded and processed twice", async () => {
  const first = await processImport(deps, importId, userId);
  if (first.status !== "completed") throw new Error("Expected the first import to complete");
  rows.session_imports.push({ id: "second", user_id: userId, storage_path: "second/user-1/watch.fit", original_filename: "watch.fit", status: "uploaded" });
  expect(await processImport(deps, "second", userId)).toEqual({ status: "duplicate", sessionId: first.sessionId });
  expect(inserts("sessions")).toHaveLength(1);
  expect(inserts("session_tracks")).toHaveLength(1);
});

it("resumes its own live session without a track even after its timing was edited", async () => {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  Object.assign(rows.session_imports[0], { status: "completed", sha256, session_id: "edited-session" });
  rows.sessions.push({ id: "edited-session", user_id: userId, arrival_time: "2020-01-01T00:00:00Z", deleted_at: null });
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", sessionId: "edited-session", attached: false });
  expect(inserts("sessions")).toHaveLength(0);
});


it.each(["other/user-1/watch.fit", "import-1/other/watch.fit", "import-1/user-1-other/watch.fit"])("rejects storage outside this import and owner: %s", async storagePath => {
  rows.session_imports[0].storage_path = storagePath;
  await expect(processImport(deps, importId, userId)).rejects.toThrow("Import not found");
  expect(download).not.toHaveBeenCalled();
  expect(mutations).toHaveLength(0);
});

it.each(["session_waves", "session_tracks"])("resumes its new session after %s insertion fails", async table => {
  let failed = false;
  queryFailure = mutation => {
    if (!failed && mutation.table === table && mutation.operation === "insert") {
      failed = true;
      return { message: "temporary persistence failure" };
    }
    return null;
  };
  await expect(processImport(deps, importId, userId)).rejects.toThrow("temporary persistence failure");
  expect(rows.session_imports[0]).toMatchObject({ session_id: "new-sessions", status: "uploaded" });
  expect(inserts("user_events")).toHaveLength(0);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: false, sessionId: "new-sessions" });
  expect(inserts("sessions")).toHaveLength(1);
  expect(rows.session_tracks).toHaveLength(1);
  expect(rows.session_tracks[0]).toMatchObject({ user_arrival_time: null, user_duration_minutes: null });
  expect(rows.session_imports[0].status).toBe("completed");
  expect(rows.user_events.filter(row => row.event_type === "session_created")).toHaveLength(1);
});

it.each(["water_temp", "completed"])("finishes an existing own track after the %s update fails", async point => {
  let failed = false;
  queryFailure = mutation => {
    const matches = point === "water_temp"
      ? mutation.table === "sessions" && mutation.payload?.water_temp !== undefined
      : mutation.table === "session_imports" && mutation.payload?.status === "completed";
    if (!failed && mutation.operation === "update" && matches) {
      failed = true;
      return { message: "temporary finalization failure" };
    }
    return null;
  };
  await expect(processImport(deps, importId, userId)).rejects.toThrow("temporary finalization failure");
  expect(rows.session_tracks).toHaveLength(1);
  expect(rows.session_imports[0]).toMatchObject({ session_id: "new-sessions", status: "uploaded" });
  const waveIds = rows.session_waves.map(row => row.id);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: false, sessionId: "new-sessions" });
  expect(inserts("sessions")).toHaveLength(1);
  expect(inserts("session_tracks")).toHaveLength(1);
  expect(rows.session_waves.map(row => row.id)).toEqual(waveIds);
  expect(rows.session_tracks[0]).toMatchObject({ user_arrival_time: null, user_duration_minutes: null });
  expect(rows.sessions[0]).toMatchObject({ water_temp: expect.any(Number), water_temp_source: "watch" });
  expect(rows.user_events.filter(row => row.event_type === "session_created")).toHaveLength(1);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: false });
  expect(rows.user_events.filter(row => row.event_type === "session_created")).toHaveLength(1);
});

it("finishes a track attached to a pre-existing session without emitting session_created", async () => {
  const arrival = summarizeTrack(readTrackFile(bytes, "watch.fit", now)).inWaterStart;
  rows.sessions.push({ id: "attached", user_id: userId, beach_id: beach.id, arrival_time: arrival, duration_minutes: 90, status: "completed" });
  let failed = false;
  queryFailure = mutation => {
    if (!failed && mutation.table === "session_imports" && mutation.payload?.status === "completed") {
      failed = true;
      return { message: "completion failed" };
    }
    return null;
  };
  await expect(processImport(deps, importId, userId)).rejects.toThrow("completion failed");
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", sessionId: "attached", attached: true });
  expect(rows.session_tracks[0]).toMatchObject({ user_arrival_time: arrival, user_duration_minutes: 90 });
  expect(inserts("session_tracks")).toHaveLength(1);
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("user_events")).toHaveLength(0);
});

it.each(["returned", "thrown"])("preserves the no_gps TrackFileError when failure bookkeeping errors are %s", async mode => {
  bytes = fixtureBytes(false);
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const attempted: string[] = [];
  queryFailure = mutation => {
    if ((mutation.table === "session_imports" && mutation.payload?.status === "failed") || mutation.table === "user_events") {
      attempted.push(mutation.table);
      if (mode === "thrown") throw new Error("bookkeeping failed");
      return { message: "bookkeeping failed" };
    }
    return null;
  };
  try {
    await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ name: "TrackFileError", code: "no_gps" });
    expect(attempted).toEqual(["session_imports", "user_events"]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(inserts("sessions")).toHaveLength(0);
  } finally {
    warn.mockRestore();
  }
});

it("resolves a concurrent SHA unique violation to the winning live session", async () => {
  let collided = false;
  queryFailure = mutation => {
    if (!collided && mutation.table === "session_imports" && mutation.payload?.sha256) {
      collided = true;
      rows.session_imports.push({ id: "winner", user_id: userId, sha256: mutation.payload.sha256, status: "uploaded", session_id: "winning-session" });
      rows.sessions.push({ id: "winning-session", user_id: userId, deleted_at: null });
      return { code: "23505", message: "duplicate key value violates unique constraint" };
    }
    return null;
  };
  expect(await processImport(deps, importId, userId)).toEqual({ status: "duplicate", sessionId: "winning-session" });
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("session_tracks")).toHaveLength(0);
});

it.each(["unlinked", "missing", "deleted"])("returns a null-session duplicate immediately when the SHA winner is %s", async state => {
  let collided = false;
  let winnerReads = 0;
  queryFailure = mutation => {
    if (collided && mutation.table === "session_imports" && mutation.operation === "select") winnerReads += 1;
    if (!collided && mutation.table === "session_imports" && mutation.payload?.sha256) {
      collided = true;
      rows.session_imports.push({
        id: "winner", user_id: userId, sha256: mutation.payload.sha256, status: "uploaded",
        session_id: state === "unlinked" ? null : "winning-session",
      });
      if (state === "deleted") rows.sessions.push({ id: "winning-session", user_id: userId, deleted_at: "2026-10-20T17:00:00Z" });
      return { code: "23505", message: "duplicate key value violates unique constraint" };
    }
    return null;
  };
  expect(await processImport(deps, importId, userId)).toEqual({ status: "duplicate", sessionId: null });
  expect(winnerReads).toBe(1);
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("session_tracks")).toHaveLength(0);
  expect(inserts("session_waves")).toHaveLength(0);
});


it.each(["session_waves", "session_tracks", "session_timing", "completed"])("preserves the original attach timing across a %s failure and retry", async (point) => {
  const summary = summarizeTrack(readTrackFile(bytes, "watch.fit", now));
  const arrival = new Date(Date.parse(summary.inWaterStart) - 3600000).toISOString();
  rows.sessions.push({ id: "attached", user_id: userId, beach_id: beach.id, arrival_time: arrival, duration_minutes: 90, status: "planned" });
  let failed = false;
  queryFailure = mutation => {
    const matches = point === "session_timing"
      ? mutation.table === "sessions" && mutation.operation === "update" && mutation.payload?.arrival_time !== undefined
      : point === "completed"
        ? mutation.table === "session_imports" && mutation.payload?.status === "completed"
        : mutation.table === point && mutation.operation === "insert";
    if (!failed && matches) { failed = true; return { message: "retry attach" }; }
    return null;
  };
  await expect(processImport(deps, importId, userId)).rejects.toThrow("retry attach");
  if (point === "session_timing") {
    expect(rows.session_tracks).toHaveLength(1);
    expect(rows.sessions[0]).toMatchObject({ arrival_time: arrival, duration_minutes: 90, status: "planned" });
  }
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: true, sessionId: "attached" });
  expect(rows.session_tracks).toHaveLength(1);
  expect(rows.session_tracks[0]).toMatchObject({ import_id: importId, user_arrival_time: arrival, user_duration_minutes: 90 });
  expect(rows.sessions[0]).toMatchObject({ arrival_time: summary.inWaterStart, status: "completed" });
  expect(inserts("user_events")).toHaveLength(0);
  const insertIndex = mutations.findIndex(mutation => mutation.table === "session_tracks" && mutation.operation === "insert");
  const timingIndex = mutations.findIndex(mutation => mutation.table === "sessions" && mutation.payload?.arrival_time !== undefined);
  expect(insertIndex).toBeLessThan(timingIndex);
});

it.each(["session_waves", "session_tracks"])("adopts the prior file-import orphan on a fresh web retry after %s failure", async (point) => {
  let failed = false;
  queryFailure = mutation => {
    if (!failed && mutation.table === point && mutation.operation === "insert") {
      failed = true;
      return { message: "web attempt failed" };
    }
    return null;
  };
  await expect(processImport(deps, importId, userId)).rejects.toThrow("web attempt failed");
  const orphanId = rows.session_imports[0].session_id;
  rows.session_imports.push({ id: "retry", user_id: userId, storage_path: "retry/user-1/watch.fit", original_filename: "watch.fit", status: "uploaded" });
  expect(await processImport(deps, "retry", userId)).toMatchObject({ status: "completed", sessionId: orphanId, attached: false });
  expect(rows.session_imports[0]).toMatchObject({ sha256: null, session_id: orphanId });
  expect(rows.session_imports[1]).toMatchObject({ sha256: createHash("sha256").update(bytes).digest("hex"), session_id: orphanId });
  expect(inserts("sessions")).toHaveLength(1);
  expect(rows.session_tracks).toHaveLength(1);
  expect(rows.session_tracks[0]).toMatchObject({ import_id: "retry", user_arrival_time: null, user_duration_minutes: null });
  expect(rows.user_events.filter(row => row.event_type === "session_created")).toHaveLength(1);
  expect(await processImport(deps, "retry", userId)).toMatchObject({ status: "completed", attached: false });
  expect(rows.user_events.filter(row => row.event_type === "session_created")).toHaveLength(1);
});

it.each(["attach target", "completed SHA", "SHA collision"])("marks the duplicate failed and removes its unreferenced object: %s", async (path) => {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (path === "attach target") {
    rows.sessions.push({ id: "winner", user_id: userId, beach_id: beach.id, arrival_time: summarizeTrack(readTrackFile(bytes, "watch.fit", now)).inWaterStart });
    rows.session_tracks.push({ session_id: "winner", import_id: "winning-import", storage_path: "winner/user-1/watch.fit" });
  } else if (path === "completed SHA") {
    rows.sessions.push({ id: "winner", user_id: userId, arrival_time: "2020-01-01T00:00:00Z" });
    rows.session_imports.push({ id: "winning-import", user_id: userId, sha256, status: "completed", session_id: "winner" });
  } else {
    let collided = false;
    queryFailure = mutation => {
      if (!collided && mutation.table === "session_imports" && mutation.payload?.sha256) {
        collided = true;
        rows.session_imports.push({ id: "winning-import", user_id: userId, sha256, status: "uploaded", session_id: null });
        return { code: "23505", message: "sha claimed" };
      }
      return null;
    };
  }
  expect(await processImport(deps, importId, userId)).toEqual({ status: "duplicate", sessionId: path === "SHA collision" ? null : "winner" });
  expect(rows.session_imports[0]).toMatchObject({ status: "failed", error: "duplicate" });
  expect(remove).toHaveBeenCalledWith(["import-1/user-1/watch.fit"]);
  expect(inserts("sessions")).toHaveLength(0);
});

it("keeps a duplicate object referenced by a track", async () => {
  rows.sessions.push({ id: "winner", user_id: userId, beach_id: beach.id, arrival_time: summarizeTrack(readTrackFile(bytes, "watch.fit", now)).inWaterStart });
  rows.session_tracks.push({ session_id: "winner", import_id: "winning-import", storage_path: "import-1/user-1/watch.fit" });
  expect(await processImport(deps, importId, userId)).toEqual({ status: "duplicate", sessionId: "winner" });
  expect(rows.session_imports[0]).toMatchObject({ status: "failed", error: "duplicate" });
  expect(remove).not.toHaveBeenCalled();
});

it.each(["returned", "thrown", "reference lookup"])("preserves the duplicate result on cleanup failure: %s", async (point) => {
  rows.sessions.push({ id: "winner", user_id: userId, beach_id: beach.id, arrival_time: summarizeTrack(readTrackFile(bytes, "watch.fit", now)).inWaterStart });
  rows.session_tracks.push({ session_id: "winner", import_id: "winning-import" });
  if (point === "returned") remove.mockResolvedValue({ data: null, error: { message: "storage down" } });
  else if (point === "thrown") remove.mockRejectedValue(new Error("storage down"));
  else queryFailure = mutation => mutation.client === "service" && mutation.table === "session_tracks" ? { message: "reference lookup failed" } : null;
  const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    expect(await processImport(deps, importId, userId)).toEqual({ status: "duplicate", sessionId: "winner" });
    expect(rows.session_imports[0]).toMatchObject({ status: "failed", error: "duplicate" });
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.anything());
    if (point === "reference lookup") expect(remove).not.toHaveBeenCalled();
  } finally { warn.mockRestore(); }
});

it("loads only the track fields needed to resume an import", async () => {
  await processImport(deps, importId, userId);
  selections = [];
  await processImport(deps, importId, userId);
  expect(selections.filter(query => query.table === "session_tracks").map(query => query.columns)).toEqual([
    "session_id, import_id, user_arrival_time, user_duration_minutes, user_wave_count",
  ]);
});


function setWatchImport(track?: NormalizedTrack, rating: number | null = 3, waveHeightFt?: number | null): NormalizedTrack {
  const file = track ? encodeWatchTrack(track) : structuredClone(watchFixture);
  file.header.rating = rating;
  if (waveHeightFt !== undefined) Object.assign(file.header, { waveHeightFt });
  bytes = new TextEncoder().encode(JSON.stringify(file));
  Object.assign(rows.session_imports[0], { origin: "garmin_watch", original_filename: "watch.json" });
  return readTrackFile(bytes, "watch.json", now);
}

it("stores the watch observation on a new session", async () => {
  setWatchImport(undefined, 3, 3.5);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed" });
  expect(rows.sessions[0].wave_height_ft).toBe(3.5);
});

it("times a watch session from its lineup start but keeps track stats on the wave span", async () => {
  // Five minutes sitting where the watch started, the surf about 70 m out, then a walk to the sand 250 m in.
  const startMs = Date.parse("2026-10-20T14:30:00.000Z");
  const metres = (second: number): number => second < 300 ? (second % 7) - 3
    : second < 330 ? (second - 300) * (70 / 30)
      : second < 1500 ? 70 + 20 * Math.sin((second - 330) / 45)
        : second < 1700 ? 70 - (second - 1500) * 1.6 : -250 + (second % 5) - 2;
  const samples = Array.from({ length: 1800 }, (_, second) => ({
    t: new Date(startMs + second * 1000).toISOString(), lat: beach.lat,
    lon: beach.lon + metres(second) / (111_320 * Math.cos(beach.lat * Math.PI / 180)),
    speedMps: null, hr: null, tempC: 18, cadence: null,
  }));
  const track = setWatchImport({ meta: { format: "quiver_watch", sport: "surfing", subSport: null, recordedBy: null,
    startedAt: samples[0].t, endedAt: samples.at(-1)!.t }, samples });
  const summary = summarizeTrack(track);
  expect(summary.sessionStart).toBe(samples[0].t);
  expect(summary.inWaterStart > summary.sessionStart).toBe(true);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed" });
  expect(rows.sessions[0]).toMatchObject({ arrival_time: summary.sessionStart,
    duration_minutes: Math.round((Date.parse(summary.sessionEnd) - Date.parse(summary.sessionStart)) / 60000) });
  expect(rows.session_tracks[0]).toMatchObject({ gps_coverage: summary.gpsCoverage, max_gap_s: summary.maxGapS });
});

it("links a recent exposed call for a new watch session", async () => {
  const track = setWatchImport(undefined, 3, 3.5);
  const arrivalTime = summarizeTrack(track).inWaterStart;
  rows.user_events = [{ user_id: userId, beach_id: beach.id, event_type: "board_pick_exposed",
    created_at: new Date(Date.parse(arrivalTime) - 3600000).toISOString(),
    metadata: { is_personal: true, call_id: "call-1", forecast_at: arrivalTime } }];
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed" });
  expect(rows.sessions[0].call_id).toBe("call-1");
});

it("links a recent exposed call when a watch surf attaches", async () => {
  const track = setWatchImport();
  const arrivalTime = summarizeTrack(track).inWaterStart;
  rows.sessions.push({ id: "attached", user_id: userId, beach_id: beach.id,
    arrival_time: arrivalTime, duration_minutes: 90, status: "completed", call_id: null });
  rows.user_events = [{ user_id: userId, beach_id: beach.id, event_type: "board_pick_exposed",
    created_at: new Date(Date.parse(arrivalTime) - 3600000).toISOString(),
    metadata: { is_personal: true, call_id: "call-2", selected_forecast_at: arrivalTime } }];
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: true });
  expect(rows.sessions[0].call_id).toBe("call-2");
});

it.each([false, true])("uses the existing session's beach for a watch call link (resuming: %s)", async resuming => {
  const track = setWatchImport();
  const arrivalTime = summarizeTrack(track).inWaterStart;
  const sessionBeachId = "session-beach";
  rows.sessions.push({ id: "attached", user_id: userId, beach_id: sessionBeachId,
    beaches: { lat: beach.lat, lon: beach.lon },
    arrival_time: arrivalTime, duration_minutes: 90, status: "completed", call_id: null });
  rows.beaches.push({ ...rows.beaches[0], id: sessionBeachId });
  if (resuming) rows.session_imports[0].session_id = "attached";
  rows.user_events = [beach.id, sessionBeachId].map(beachId => ({
    user_id: userId, beach_id: beachId, event_type: "board_pick_exposed",
    created_at: new Date(Date.parse(arrivalTime) - 3600000).toISOString(),
    metadata: { is_personal: true, call_id: `call-${beachId}`, forecast_at: arrivalTime },
  }));
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", sessionId: "attached" });
  expect(rows.sessions[0].call_id).toBe(`call-${sessionBeachId}`);
  expect(selections).toContainEqual({ table: "sessions", columns: "id, beach_id, arrival_time, duration_minutes, status, rating, wave_height_ft, wave_height_source, water_temp, timing_user_set" });
});

it("skips the wave-height write and call link for a file import", async () => {
  const track = readTrackFile(bytes, "watch.fit", now);
  const arrivalTime = summarizeTrack(track).inWaterStart;
  rows.sessions.push({ id: "attached", user_id: userId, beach_id: beach.id,
    arrival_time: arrivalTime, duration_minutes: 90, status: "completed", wave_height_ft: null, call_id: null });
  rows.user_events = [{ user_id: userId, beach_id: beach.id, event_type: "board_pick_exposed",
    created_at: new Date(Date.parse(arrivalTime) - 3600000).toISOString(),
    metadata: { is_personal: true, call_id: "file-call", forecast_at: arrivalTime } }];
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: true });
  expect(rows.sessions[0]).toMatchObject({ wave_height_ft: null, call_id: null });
  expect(mutations.filter(mutation => mutation.table === "sessions" && mutation.payload.wave_height_ft !== undefined)).toHaveLength(0);
  expect(accesses.filter(access => access.table === "user_events" && access.operation === "select")).toHaveLength(0);
});

it("completes a watch import when recent-call lookup fails", async () => {
  setWatchImport();
  queryFailure = mutation => mutation.table === "user_events" && mutation.operation === "select"
    ? { message: "lookup failed" } : null;
  const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed" });
    expect(rows.session_imports[0].status).toBe("completed");
    expect(warn).toHaveBeenCalledWith("[session_import] failed to link recent call:", expect.anything());
  } finally { warn.mockRestore(); }
});

it.each([
  { existing: null, source: null, expected: { wave_height_ft: 3.5, wave_height_source: "user" } },
  { existing: 4, source: "forecast_prefill", expected: { wave_height_ft: 3.5, wave_height_source: "user" } },
  // A chip midpoint equal to the prefill still becomes the surfer's own height.
  { existing: 3.5, source: "forecast_prefill", expected: { wave_height_ft: 3.5, wave_height_source: "user" } },
  { existing: 7, source: "user", expected: { wave_height_ft: 7, wave_height_source: "user" } },
  { existing: 7, source: null, expected: { wave_height_ft: 7, wave_height_source: null } },
])("writes the attached wave height only over an empty or forecast-prefilled one ($existing, $source)", async ({ existing, source, expected }) => {
  const track = setWatchImport(undefined, 3, 3.5);
  rows.sessions.push({ id: "attached", user_id: userId, beach_id: beach.id,
    arrival_time: summarizeTrack(track).inWaterStart, duration_minutes: 90,
    status: "completed", wave_height_ft: existing, wave_height_source: source });
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: true });
  expect(rows.sessions[0]).toMatchObject(expected);
  const sizeUpdates = mutations.filter(mutation => mutation.table === "sessions" && mutation.operation === "update"
    && mutation.payload.wave_height_ft !== undefined);
  expect(sizeUpdates).toHaveLength(1);
  expect(sizeUpdates[0].payload).toEqual({ wave_height_ft: 3.5, wave_height_source: "user" });
});

it("leaves wave_height_source unset on a new watch session", async () => {
  setWatchImport(undefined, 3, 3.5);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: false });
  expect(inserts("sessions")[0].payload).not.toHaveProperty("wave_height_source");
});

function watchSlice(seconds: number): NormalizedTrack {
  const track = readTrackFile(new TextEncoder().encode(JSON.stringify(watchFixture)), "watch.json", now);
  const start = Date.parse("2026-10-17T16:20:00Z");
  const samples = track.samples.filter(sample => Date.parse(sample.t) >= start && Date.parse(sample.t) <= start + seconds * 1000);
  return { ...track, samples, meta: { ...track.meta, startedAt: samples[0].t, endedAt: samples.at(-1)!.t } };
}

it("publishes the Ocean Beach watch surf with three qualifying rides and stores its stats", async () => {
  const track = setWatchImport();
  deps.userClient = deps.serviceClient;
  const summary = summarizeTrack(track);
  const hr = track.samples.filter(sample => sample.t >= summary.inWaterStart && sample.t <= summary.inWaterEnd && sample.hr !== null).map(sample => sample.hr!);
  expect(await processImport(deps, importId, userId)).toMatchObject({
    status: "completed", attached: false, summary: { waveCount: 3, detectedWaveCount: 3 },
  });
  expect(rows.sessions[0]).toMatchObject({ source: "garmin_watch", is_public: true, rating: 3, status: "completed" });
  expect(rows.session_tracks[0]).toMatchObject({
    format: "quiver_watch", source_device: "Forerunner 165",
    hr_avg: Math.round(hr.reduce((sum, value) => sum + value, 0) / hr.length), hr_max: Math.max(...hr),
  });
  expect(rows.session_tracks[0].paddle_distance_m).toBeGreaterThan(0);
  expect(rows.user_events).toContainEqual(expect.objectContaining({ event_type: "session_created", metadata: expect.objectContaining({ source: "garmin-watch", surface: "garmin-watch", beach_source: "gps" }) }));
  const sessionIndex = mutations.findIndex(mutation => mutation.table === "sessions" && mutation.operation === "insert");
  const waveIndex = mutations.findIndex(mutation => mutation.table === "session_waves" && mutation.operation === "insert");
  expect(sessionIndex).toBeLessThan(waveIndex);
});

it("stores valid watch header calories and returns them with the imported summary", async () => {
  const file = structuredClone(watchFixture);
  Object.assign(file.header, { calories: 432 });
  bytes = new TextEncoder().encode(JSON.stringify(file));
  Object.assign(rows.session_imports[0], { origin: "garmin_watch", original_filename: "watch.json" });
  const result = await processImport(deps, importId, userId);
  expect(result).toMatchObject({ status: "completed", summary: { calories: 432 } });
  expect(rows.session_tracks[0].calories).toBe(432);
});

it("keeps a seven-minute fixture slice with no counted waves private", async () => {
  const track = setWatchImport(watchSlice(420));
  const summary = summarizeTrack(track);
  const spanS = (Date.parse(summary.inWaterEnd) - Date.parse(summary.inWaterStart)) / 1000;
  expect(spanS).toBeGreaterThanOrEqual(300);
  expect(spanS).toBeLessThan(600);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", summary: { waveCount: 0 } });
  expect(rows.sessions[0]).toMatchObject({ source: "garmin_watch", is_public: false });
});

it("fails a four-minute Garmin slice as too_short before persisting a session", async () => {
  setWatchImport(watchSlice(240));
  await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ code: "too_short" });
  expect(rows.session_imports[0]).toMatchObject({ status: "failed", error: "too_short" });
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("session_tracks")).toHaveLength(0);
  expect(inserts("session_waves")).toHaveLength(0);
  expect(rows.user_events).toContainEqual(expect.objectContaining({ event_type: "session_import_failed", metadata: { code: "too_short" } }));
});

it("preserves file-import behavior for a four-minute GPX track", async () => {
  const track = watchSlice(240);
  const points = track.samples.filter(sample => sample.lat !== null && sample.lon !== null)
    .map(sample => `<trkpt lat="${sample.lat}" lon="${sample.lon}"><time>${sample.t}</time></trkpt>`).join("");
  bytes = new TextEncoder().encode(`<gpx><trk><trkseg>${points}</trkseg></trk></gpx>`);
  rows.session_imports[0].origin = "file";
  rows.session_imports[0].original_filename = "short.gpx";
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed" });
  expect(rows.session_imports[0]).toMatchObject({ status: "completed", error: null });
  expect(inserts("sessions")).toHaveLength(1);
  expect(inserts("sessions")[0]).toMatchObject({ payload: { source: "file_import" } });
  expect(inserts("session_tracks")).toHaveLength(1);
});

it.each([null, 5])("fills only a null attachment rating and preserves source and visibility (rating %s)", async rating => {
  const track = setWatchImport();
  rows.sessions.push({ id: "attached", user_id: userId, beach_id: beach.id, arrival_time: summarizeTrack(track).inWaterStart, duration_minutes: 90, status: "planned", rating, source: "manual", is_public: false });
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: true });
  expect(rows.sessions[0]).toMatchObject({ rating: rating ?? 3, source: "manual", is_public: false, status: "completed" });
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("user_events")).toHaveLength(0);
});

it("rejects a watch-format track uploaded through a file import before creating a session", async () => {
  setWatchImport();
  rows.session_imports[0].origin = "file";
  rows.session_imports[0].original_filename = "spoofed.fit";
  await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ code: "unsupported_format" });
  expect(rows.session_imports[0]).toMatchObject({ status: "failed", error: "unsupported_format" });
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("session_tracks")).toHaveLength(0);
  expect(inserts("session_waves")).toHaveLength(0);
});

it("stores null HR and source device for a file import without HR", async () => {
  rows.session_imports[0].origin = "file";
  await processImport(deps, importId, userId);
  expect(rows.session_tracks[0]).toMatchObject({ hr_avg: null, hr_max: null, source_device: null });
  expect(rows.session_tracks[0].paddle_distance_m).toBeGreaterThan(0);
});


function boundaryTrack(seconds: number, direction: number = 1): NormalizedTrack {
  const start = Date.parse("2026-10-17T16:20:00Z");
  const samples = Array.from({ length: seconds + 1 }, (_, index) => ({
    t: new Date(start + index * 1000).toISOString(), lat: beach.lat,
    lon: beach.lon + direction * Math.max(0, Math.min(10, index - 20)) * 0.00004,
    speedMps: index >= 20 && index <= 30 ? 4 : 0, hr: null, tempC: null, cadence: null,
  }));
  return { meta: { format: "quiver_watch", sport: "surfing", subSport: null, recordedBy: null, startedAt: samples[0].t, endedAt: samples.at(-1)!.t }, samples };
}

function noGpsWatch(): NormalizedTrack {
  const start = Date.parse("2026-10-17T16:20:00Z");
  const samples = Array.from({ length: 601 }, (_, index) => ({
    t: new Date(start + index * 1000).toISOString(), lat: null, lon: null,
    speedMps: null, hr: 120, tempC: index < 300 ? 18 : 20, cadence: null,
  }));
  const track: NormalizedTrack = {
    meta: { format: "quiver_watch", sport: "surfing", subSport: null, recordedBy: null,
      startedAt: samples[0].t, endedAt: samples.at(-1)!.t }, samples,
  };
  setWatchImport(track, 4, 3.5);
  return track;
}

it("keeps a zero-fix watch surf private with water temperature and no track or waves", async () => {
  const track = noGpsWatch();
  rows.user_location_snapshots = [{ user_id: userId, lat: beach.lat, lon: beach.lon,
    captured_at: track.meta.startedAt }];
  const detectionCalls = jest.mocked(detectWaves).mock.calls.length;
  expect(await processImport(deps, importId, userId)).toMatchObject({
    status: "completed", attached: false, summary: { waveCount: 0, gpsCoverage: 0 },
  });
  expect(rows.sessions[0]).toMatchObject({ source: "garmin_watch", is_public: false,
    beach_id: beach.id, rating: 4, wave_height_ft: 3.5, water_temp: 68, water_temp_source: "watch" });
  expect(inserts("session_tracks")).toHaveLength(0);
  expect(inserts("session_waves")).toHaveLength(0);
  expect(jest.mocked(detectWaves).mock.calls).toHaveLength(detectionCalls);
  expect(rows.user_events).toContainEqual(expect.objectContaining({ event_type: "session_created",
    metadata: expect.objectContaining({ beach_source: "phone_location", gps_coverage: 0, wave_count: 0 }) }));
});

it("holds an ambiguous zero-fix watch surf for a user beach choice, then completes it", async () => {
  const track = noGpsWatch();
  rows.user_location_snapshots = [{ user_id: userId, lat: beach.lat + 0.00005, lon: beach.lon,
    captured_at: track.meta.startedAt }];
  nearby = [beach, { ...beach, id: "beach-2", name: "Neighbor", lat: beach.lat + 0.0001 }];
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "needs_beach",
    candidates: [{ id: beach.id }, { id: "beach-2" }] });
  expect(rows.session_imports[0]).toMatchObject({ status: "needs_beach", summary: { centroid: null,
    startedAt: track.meta.startedAt, endedAt: track.meta.endedAt } });
  expect(inserts("sessions")).toHaveLength(0);
  expect(await processImport(deps, importId, userId, beach.id)).toMatchObject({ status: "completed" });
  expect(rows.sessions[0]).toMatchObject({ beach_id: beach.id, is_public: false });
  expect(inserts("session_tracks")).toHaveLength(0);
  expect(rows.user_events).toContainEqual(expect.objectContaining({ metadata: expect.objectContaining({ beach_source: "user" }) }));
});

it("attaches a zero-fix surf to a logged session at another beach", async () => {
  const track = noGpsWatch();
  rows.beaches.push({ ...beach, id: "logged-beach", name: "Logged Beach" });
  rows.sessions.push({ id: "logged", user_id: userId, beach_id: "logged-beach",
    arrival_time: track.meta.startedAt, duration_minutes: 90, status: "completed", rating: null, is_public: true });
  expect(await processImport(deps, importId, userId)).toMatchObject({
    status: "completed", sessionId: "logged", attached: true });
  // The user chose this session's visibility when logging it; a zero-fix watch surf must not change it.
  expect(rows.sessions[0]).toMatchObject({ rating: 4, wave_height_ft: 3.5, water_temp: 68, is_public: true });
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("session_tracks")).toHaveLength(0);
});

it("deduplicates a completed zero-fix watch surf without a session_tracks row", async () => {
  const track = noGpsWatch();
  rows.user_location_snapshots = [{ user_id: userId, lat: beach.lat, lon: beach.lon,
    captured_at: track.meta.startedAt }];
  const first = await processImport(deps, importId, userId);
  if (first.status !== "completed") throw new Error("Expected completion");
  await expect(processImport(deps, importId, userId)).resolves.toMatchObject({
    status: "completed", sessionId: first.sessionId,
  });
  rows.session_imports.push({ id: "repeat", user_id: userId, origin: "garmin_watch",
    storage_path: "repeat/user-1/watch.json", original_filename: "watch.json", status: "uploaded" });
  expect(await processImport(deps, "repeat", userId)).toEqual({ status: "duplicate", sessionId: first.sessionId });
  expect(inserts("sessions")).toHaveLength(1);
});

it("creates separate sessions for zero-fix watch surfs 60 minutes apart", async () => {
  const firstTrack = noGpsWatch();
  rows.user_location_snapshots = [{ user_id: userId, lat: beach.lat, lon: beach.lon,
    captured_at: firstTrack.meta.startedAt }];
  const first = await processImport(deps, importId, userId);
  if (first.status !== "completed") throw new Error("Expected the first watch surf to complete");

  const later = (value: string): string => new Date(Date.parse(value) + 60 * 60 * 1000).toISOString();
  const secondTrack = { ...firstTrack,
    meta: { ...firstTrack.meta, startedAt: later(firstTrack.meta.startedAt), endedAt: later(firstTrack.meta.endedAt) },
    samples: firstTrack.samples.map(sample => ({ ...sample, t: later(sample.t) })) };
  setWatchImport(secondTrack);
  rows.user_location_snapshots[0].captured_at = secondTrack.meta.startedAt;
  rows.session_imports.push({ id: "second-no-gps", user_id: userId, origin: "garmin_watch",
    storage_path: "second-no-gps/user-1/watch.json", original_filename: "watch.json", status: "uploaded" });
  const second = await processImport(deps, "second-no-gps", userId);
  expect(second).toMatchObject({ status: "completed", attached: false });
  if (second.status !== "completed") throw new Error("Expected the second watch surf to complete");
  expect(second.sessionId).not.toBe(first.sessionId);
  expect(rows.sessions).toHaveLength(2);
  expect(inserts("session_tracks")).toHaveLength(0);
});

it("creates a separate GPS watch session beside a zero-fix watch session", async () => {
  const firstTrack = noGpsWatch();
  rows.user_location_snapshots = [{ user_id: userId, lat: beach.lat, lon: beach.lon,
    captured_at: firstTrack.meta.startedAt }];
  const first = await processImport(deps, importId, userId);
  if (first.status !== "completed") throw new Error("Expected the zero-fix watch surf to complete");

  const later = (value: string): string => new Date(Date.parse(value) + 60_000).toISOString();
  const gpsTrack = boundaryTrack(600);
  setWatchImport({ ...gpsTrack,
    meta: { ...gpsTrack.meta, startedAt: later(gpsTrack.meta.startedAt), endedAt: later(gpsTrack.meta.endedAt) },
    samples: gpsTrack.samples.map(sample => ({ ...sample, t: later(sample.t) })) });
  rows.session_imports.push({ id: "gps-near-watch", user_id: userId, origin: "garmin_watch",
    storage_path: "gps-near-watch/user-1/watch.json", original_filename: "watch.json", status: "uploaded" });
  const second = await processImport(deps, "gps-near-watch", userId);
  expect(second).toMatchObject({ status: "completed", attached: false });
  if (second.status !== "completed") throw new Error("Expected the GPS watch surf to complete");
  expect(second.sessionId).not.toBe(first.sessionId);
  expect(rows.sessions).toHaveLength(2);
  expect(rows.session_tracks).toHaveLength(1);
});

it("rejects a zero-fix watch surf shorter than 300 seconds", async () => {
  const longTrack = noGpsWatch();
  const samples = longTrack.samples.slice(0, 241);
  setWatchImport({ ...longTrack, samples, meta: { ...longTrack.meta, endedAt: samples.at(-1)!.t } });
  await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ code: "too_short" });
  expect(inserts("sessions")).toHaveLength(0);
});

// GPS locks only in the last 128 s of a 65 min 38 s recording, all within about 13 m of the beach.
function lateGpsWatch(seconds: number): NormalizedTrack {
  const start = Date.parse("2026-10-17T16:20:00Z");
  const samples = Array.from({ length: seconds + 1 }, (_, index) => {
    const fix = index > seconds - 128;
    const jitter = (index % 9) - 4;
    return { t: new Date(start + index * 1000).toISOString(),
      lat: fix ? beach.lat + jitter * 1e-5 : null, lon: fix ? beach.lon + jitter * 1e-5 : null,
      speedMps: null, hr: null, tempC: 19, cadence: null };
  });
  return { meta: { format: "quiver_watch", sport: "surfing", subSport: null, recordedBy: null,
    startedAt: samples[0].t, endedAt: samples.at(-1)!.t }, samples };
}

it("completes a watch surf whose GPS locked only in the last two minutes, timed from the recording", async () => {
  const track = lateGpsWatch(3938);
  setWatchImport(track);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed" });
  expect(rows.session_imports[0]).toMatchObject({ status: "completed", error: null });
  expect(inserts("sessions")).toHaveLength(1);
  expect(rows.sessions[0]).toMatchObject({ source: "garmin_watch", beach_id: beach.id,
    arrival_time: track.samples[0].t, duration_minutes: 66 });
  expect(rows.session_imports[0].summary.gpsCoverage).toBeLessThan(0.05);
});

it("still rejects a watch recording shorter than 300 seconds as too_short", async () => {
  setWatchImport(lateGpsWatch(240));
  await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ code: "too_short" });
  expect(inserts("sessions")).toHaveLength(0);
});

it.each([
  { elapsed: 300, tail: 0, gps: true },
  { elapsed: 300, tail: 1, gps: true },
  { elapsed: 300, tail: 1, gps: false },
  { elapsed: 301, tail: 0, gps: true },
])("imports the watch timer boundary with a first tick at +1s %j", async ({ elapsed, tail, gps }) => {
  const original = boundaryTrack(elapsed);
  const samples = original.samples.slice(1, elapsed + 1 - tail)
    .map(point => gps ? point : { ...point, lat: null, lon: null, speedMps: null });
  const track = setWatchImport({ ...original, samples });
  rows.user_location_snapshots = [{ user_id: userId, lat: beach.lat, lon: beach.lon, captured_at: track.meta.startedAt }];
  const summary = summarizeTrack(track);
  expect(summary.inWaterStart).toBe(samples[0].t);
  expect(summary.inWaterEnd).toBe(samples.at(-1)!.t);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed" });
  expect(rows.sessions).toHaveLength(1);
  expect(rows.sessions[0]).toMatchObject({ duration_minutes: 5, is_public: false });
  if (elapsed === 300) expect(rows.sessions[0].arrival_time).toBe(track.meta.startedAt);
});

it.each([
  { elapsed: 299, first: 1, last: 299, gap: false },
  { elapsed: 300, first: 2, last: 300, gap: false },
  { elapsed: 300, first: 1, last: 298, gap: false },
  { elapsed: 300, first: 1, last: 300, gap: true },
  { elapsed: 600, first: 1, last: 300, gap: false },
])("rejects a short or incomplete watch track %j", async ({ elapsed, first, last, gap }) => {
  const original = boundaryTrack(elapsed);
  const samples = original.samples.slice(first, last + 1).filter((_, i) => !gap || i !== 90);
  setWatchImport({ ...original, samples });
  await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ code: "too_short" });
  expect(inserts("sessions")).toHaveLength(0);
});

it.each([300, 599, 600])("accepts a %s s in-water span and publishes only at 600 s with a counted wave", async seconds => {
  const track = setWatchImport(boundaryTrack(seconds), null);
  const summary = summarizeTrack(track);
  expect((Date.parse(summary.inWaterEnd) - Date.parse(summary.inWaterStart)) / 1000).toBe(seconds);
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", summary: { waveCount: 1 } });
  expect(rows.sessions[0]).toMatchObject({ is_public: seconds >= 600, rating: null });
});

it("does not publish or exclude paddling for low-confidence waves even in a ten-minute surf", async () => {
  const track = setWatchImport(boundaryTrack(600, -1));
  expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", summary: { waveCount: 0 } });
  expect(rows.session_waves.length).toBeGreaterThan(0);
  expect(rows.sessions[0]).toMatchObject({ is_public: false });
  const allDistance = track.samples.slice(1).reduce((sum, sample, index) => sum + haversineM(
    { lat: track.samples[index].lat!, lon: track.samples[index].lon! }, { lat: sample.lat!, lon: sample.lon! },
  ), 0);
  expect(rows.session_tracks[0].paddle_distance_m).toBeCloseTo(allDistance, 5);
});

it("stores HR from FIT file imports", async () => {
  bytes = fixtureBytes(true, true);
  rows.session_imports[0].origin = "file";
  await processImport(deps, importId, userId);
  expect(rows.session_tracks[0]).toMatchObject({ hr_avg: expect.any(Number), hr_max: expect.any(Number), source_device: null });
  expect(rows.session_tracks[0].hr_avg).toBeGreaterThan(0);
  expect(rows.session_tracks[0].hr_max).toBeGreaterThanOrEqual(rows.session_tracks[0].hr_avg);
});

it("preserves a rating written concurrently while attaching a watch import", async () => {
  const track = setWatchImport();
  rows.sessions.push({ id: "attached", user_id: userId, beach_id: beach.id, arrival_time: summarizeTrack(track).inWaterStart, duration_minutes: 90, status: "completed", rating: null });
  let attemptedRating = false;
  queryFailure = mutation => {
    if (mutation.table === "sessions" && mutation.operation === "update" && mutation.payload?.rating !== undefined) {
      attemptedRating = true;
      rows.sessions[0].rating = 5;
    }
    return null;
  };
  await processImport(deps, importId, userId);
  expect(attemptedRating).toBe(true);
  expect(rows.sessions[0].rating).toBe(5);
});


it("rejects a FIT track uploaded through a watch import before creating a session", async () => {
  rows.session_imports[0].origin = "garmin_watch";
  rows.session_imports[0].original_filename = "watch.json";
  await expect(processImport(deps, importId, userId)).rejects.toMatchObject({ code: "unsupported_format" });
  expect(rows.session_imports[0]).toMatchObject({ status: "failed", error: "unsupported_format" });
  expect(inserts("sessions")).toHaveLength(0);
  expect(inserts("session_tracks")).toHaveLength(0);
  expect(inserts("session_waves")).toHaveLength(0);
});

it("keeps both sessions and tracks for different watch surfs at the same beach 60 minutes apart", async () => {
  const firstTrack = setWatchImport(boundaryTrack(600));
  const first = await processImport(deps, importId, userId);
  expect(first).toMatchObject({ status: "completed", attached: false });
  if (first.status !== "completed") throw new Error("Expected the first watch surf to complete");
  const later = (value: string): string => new Date(Date.parse(value) + 60 * 60 * 1000).toISOString();
  setWatchImport({
    ...firstTrack,
    meta: { ...firstTrack.meta, startedAt: later(firstTrack.meta.startedAt), endedAt: later(firstTrack.meta.endedAt) },
    samples: firstTrack.samples.map(sample => ({ ...sample, t: later(sample.t) })),
  });
  rows.session_imports.push({ id: "split", user_id: userId, origin: "garmin_watch", storage_path: "split/user-1/watch.json", original_filename: "watch.json", status: "uploaded" });
  const second = await processImport(deps, "split", userId);
  expect(second).toMatchObject({ status: "completed", attached: false });
  if (second.status !== "completed") throw new Error("Expected the second watch surf to complete");
  expect(second.sessionId).not.toBe(first.sessionId);
  expect(rows.sessions).toHaveLength(2);
  expect(rows.session_tracks).toHaveLength(2);
  expect(rows.session_tracks).toEqual(expect.arrayContaining([
    expect.objectContaining({ session_id: first.sessionId, import_id: importId, storage_path: "import-1/user-1/watch.fit" }),
    expect.objectContaining({ session_id: second.sessionId, import_id: "split", storage_path: "split/user-1/watch.json" }),
  ]));
  expect(rows.session_imports.map(row => row.status)).toEqual(["completed", "completed"]);
  expect(rows.user_events.filter(row => row.event_type === "session_created")).toHaveLength(2);
  expect(remove).not.toHaveBeenCalled();
});

it("still rejects identical watch bytes as a SHA duplicate", async () => {
  setWatchImport(boundaryTrack(600));
  const first = await processImport(deps, importId, userId);
  if (first.status !== "completed") throw new Error("Expected the first watch surf to complete");
  rows.session_imports.push({ id: "duplicate", user_id: userId, origin: "garmin_watch", storage_path: "duplicate/user-1/watch.json", original_filename: "watch.json", status: "uploaded" });
  expect(await processImport(deps, "duplicate", userId)).toEqual({ status: "duplicate", sessionId: first.sessionId });
  expect(rows.sessions).toHaveLength(1);
  expect(rows.session_tracks).toHaveLength(1);
  expect(remove).toHaveBeenCalledWith(["duplicate/user-1/watch.json"]);
});

it.each(["session_waves", "session_tracks"])("adopts a watch orphan on a fresh retry after %s failure", async table => {
  setWatchImport(boundaryTrack(600));
  let failed = false;
  queryFailure = mutation => {
    if (!failed && mutation.table === table && mutation.operation === "insert") {
      failed = true;
      return { message: "watch persistence failed" };
    }
    return null;
  };
  await expect(processImport(deps, importId, userId)).rejects.toThrow("watch persistence failed");
  const orphanId = rows.session_imports[0].session_id;
  rows.sessions[0].arrival_time = "2020-01-01T00:00:00Z";
  rows.session_imports.push({ id: "retry", user_id: userId, origin: "garmin_watch", storage_path: "retry/user-1/watch.json", original_filename: "watch.json", status: "uploaded" });
  expect(await processImport(deps, "retry", userId)).toMatchObject({ status: "completed", sessionId: orphanId, attached: false });
  expect(rows.sessions).toHaveLength(1);
  expect(rows.session_tracks).toHaveLength(1);
  expect(rows.session_tracks[0]).toMatchObject({ session_id: orphanId, import_id: "retry", user_arrival_time: null, user_duration_minutes: null });
  expect(rows.session_imports[0]).toMatchObject({ sha256: null, session_id: orphanId });
  expect(rows.user_events.filter(row => row.event_type === "session_created")).toHaveLength(1);
  expect(await processImport(deps, "retry", userId)).toMatchObject({ status: "completed", sessionId: orphanId, attached: false });
  expect(rows.user_events.filter(row => row.event_type === "session_created")).toHaveLength(1);
});

it.each([false, true])("persists a supplied wave list without recomputing it (empty: %s)", async empty => {
  const track = readTrackFile(bytes, "watch.fit", now);
  const summary = summarizeTrack(track);
  const precomputed = empty ? [] : detectWaves(track, summary, beach).slice(0, 1);
  const callsBefore = jest.mocked(detectWaves).mock.calls.length;
  expect(await persistDetection(deps.serviceClient, "s1", userId, track, summary, beach, precomputed)).toBe(precomputed);
  expect(jest.mocked(detectWaves).mock.calls).toHaveLength(callsBefore);
  expect(rows.session_waves).toHaveLength(precomputed.length);
  expect(rows.session_waves.map(wave => wave.started_at)).toEqual(precomputed.map(wave => wave.startedAt));
});

it("uses one detection for watch visibility, persistence and the returned wave count", async () => {
  setWatchImport(boundaryTrack(600));
  const callsBefore = jest.mocked(detectWaves).mock.calls.length;
  const result = await processImport(deps, importId, userId);
  expect(jest.mocked(detectWaves).mock.calls).toHaveLength(callsBefore + 1);
  expect(result).toMatchObject({ status: "completed", summary: { waveCount: 1 } });
  expect(rows.sessions[0].is_public).toBe(true);
  expect(rows.session_waves).toHaveLength(1);
});


it("isolates a watch import from another user's matching SHA, attach candidate, track and waves with one service client", async () => {
  const track = setWatchImport();
  deps.userClient = deps.serviceClient;
  const otherUserId = "user-2";
  const otherSessionId = "user-2-session";
  const otherImportId = "user-2-import";
  rows.sessions.push({
    id: otherSessionId, user_id: otherUserId, beach_id: beach.id,
    arrival_time: summarizeTrack(track).inWaterStart, duration_minutes: 90,
    source: "garmin_watch", status: "completed", rating: 5, water_temp: 65,
  });
  rows.session_imports.push({
    id: otherImportId, user_id: otherUserId, origin: "garmin_watch", status: "completed",
    session_id: otherSessionId, sha256: createHash("sha256").update(bytes).digest("hex"),
    storage_path: `${otherImportId}/${otherUserId}/watch.json`, original_filename: "watch.json",
  });
  rows.session_tracks.push({ id: "user-2-track", user_id: otherUserId, session_id: otherSessionId, import_id: otherImportId });
  rows.session_waves.push(
    { id: "user-2-wave-current", user_id: otherUserId, session_id: otherSessionId, detection_version: WAVE_DETECTION_VERSION, is_current: true },
    { id: "user-2-wave-old", user_id: otherUserId, session_id: otherSessionId, detection_version: "previous-version", is_current: true },
  );
  const ownedTables = ["sessions", "session_imports", "session_tracks", "session_waves"];
  const otherRowsBefore = ownedTables.map(table => structuredClone(rows[table].filter(row => row.user_id === otherUserId)));

  expect(deps.userClient).toBe(deps.serviceClient);
  const result = await processImport(deps, importId, userId);
  expect(result).toMatchObject({ status: "completed", attached: false, sessionId: "new-sessions" });
  expect(inserts("sessions")).toHaveLength(1);
  expect(inserts("sessions")[0]).toMatchObject({ client: "service", payload: { user_id: userId, source: "garmin_watch" } });
  expect(rows.session_imports[0]).toMatchObject({ status: "completed", session_id: "new-sessions" });
  expect(rows.session_tracks.filter(row => row.user_id === userId)).toEqual([
    expect.objectContaining({ session_id: "new-sessions", import_id: importId }),
  ]);
  expect(rows.session_waves.filter(row => row.user_id === userId).length).toBeGreaterThan(0);
  expect(ownedTables.map(table => rows[table].filter(row => row.user_id === otherUserId))).toEqual(otherRowsBefore);
  const privateAccesses = accesses.filter(access => ownedTables.includes(access.table));
  expect(privateAccesses.length).toBeGreaterThan(0);
  for (const access of privateAccesses) {
    expect(access.owners).not.toContain(otherUserId);
    expect(access.equalities.map(([, value]) => value)).not.toEqual(expect.arrayContaining([otherSessionId]));
    expect(access.equalities.map(([, value]) => value)).not.toEqual(expect.arrayContaining([otherImportId]));
    expect(access.equalities).not.toContainEqual(["user_id", otherUserId]);
  }
  for (const mutation of mutations.filter(value => ownedTables.includes(value.table) && value.operation === "insert")) {
    const inserted = Array.isArray(mutation.payload) ? mutation.payload : [mutation.payload];
    expect(inserted.every(row => row.user_id === userId && row.session_id !== otherSessionId && row.import_id !== otherImportId)).toBe(true);
  }
});

describe("phone-claimed watch recordings", () => {
  // 2026-11-03 (user 73040cff): watch in water 14:30:00–15:59:24, phone form opened 15:54:56
  // and saved its default "now" time for 60 min at 16:00:38; import completed 16:01:59. Shifted
  // to the fixture day so the track stays before `now`.
  const inWaterStart = "2026-10-20T14:30:00.000Z";
  const inWaterEnd = "2026-10-20T15:59:24.000Z";
  const phoneDefaultArrival = "2026-10-20T15:54:56.000Z";
  const phoneSavedAt = "2026-10-20T16:00:38.000Z";
  const minutes = (iso: string, delta: number): string => new Date(Date.parse(iso) + delta * 60000).toISOString();

  function stationaryWatch(start = inWaterStart, end = inWaterEnd, rating: number | null = 3, waveHeightFt: number | null = 3.5) {
    const startMs = Date.parse(start);
    const count = Math.floor((Date.parse(end) - startMs) / 4000) + 1;
    const samples = Array.from({ length: count }, (_, index) => ({
      t: new Date(startMs + index * 4000).toISOString(), lat: beach.lat, lon: beach.lon,
      speedMps: 0, hr: null, tempC: 18, cadence: null,
    }));
    const track: NormalizedTrack = { meta: { format: "quiver_watch", sport: "surfing", subSport: null,
      recordedBy: null, startedAt: samples[0].t, endedAt: samples.at(-1)!.t }, samples };
    setWatchImport(track, rating, waveHeightFt);
    rows.session_imports[0].device_id = "device-1";
    deps.userClient = deps.serviceClient;
    const summary = summarizeTrack(readTrackFile(bytes, "watch.json", now));
    expect([summary.inWaterStart, summary.inWaterEnd]).toEqual([start, end]);
    return summary;
  }

  function phoneSession(id: string, arrival: string, extra: Row = {}): Row {
    const session = { id, user_id: userId, beach_id: beach.id, arrival_time: arrival, duration_minutes: 60,
      status: "completed", source: "manual", rating: 4, wave_height_ft: null, wave_height_source: null,
      water_temp: null, timing_user_set: false, ...extra };
    rows.sessions.push(session);
    return session;
  }

  function claim(sessionId: string, extra: Row = {}): Row {
    const row = { session_id: sessionId, user_id: userId, device_id: "device-1",
      window_start: minutes(phoneDefaultArrival, -120), window_end: minutes(phoneSavedAt, 30),
      created_at: phoneSavedAt, claimed_import_id: null, claimed_at: null, merge_result: null, ...extra };
    (rows.session_watch_claims ??= []).push(row);
    return row;
  }

  it("attaches today's exact timeline by claim and takes the watch's time over the phone's default", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival, { wave_height_ft: 4, wave_height_source: "forecast_prefill" });
    const claimRow = claim("phone");
    expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", sessionId: "phone", attached: true });
    expect(inserts("sessions")).toHaveLength(0);
    expect(rows.sessions[0]).toMatchObject({ arrival_time: inWaterStart, duration_minutes: 89, rating: 4,
      wave_height_ft: 3.5, wave_height_source: "user", water_temp: 64, water_temp_source: "watch" });
    expect(rows.session_tracks[0]).toMatchObject({ user_arrival_time: phoneDefaultArrival, user_duration_minutes: 60,
      timing_from_track: true });
    expect(claimRow).toMatchObject({ claimed_import_id: importId, claimed_at: now.toISOString(), merge_result: {
      mergedFields: ["arrival_time", "duration_minutes", "wave_height_ft", "water_temp"],
      keptFields: [{ field: "rating", phoneValue: 4, watchValue: 3 }],
    } });
  });

  it("attaches by claim even when the phone time is outside every time window", async () => {
    stationaryWatch();
    const lateArrival = minutes(inWaterEnd, 110);
    phoneSession("claimed", lateArrival);
    claim("claimed", { window_start: minutes(inWaterStart, -60), window_end: minutes(lateArrival, 10) });
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "claimed", attached: true });
    expect(inserts("sessions")).toHaveLength(0);
  });

  it("prefers the claimed session over a closer time match", async () => {
    stationaryWatch();
    phoneSession("time-match", inWaterStart);
    phoneSession("claimed", minutes(inWaterEnd, 100));
    claim("claimed", { window_start: minutes(inWaterStart, -60), window_end: minutes(inWaterEnd, 110) });
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "claimed", attached: true });
    expect(rows.sessions.find(row => row.id === "time-match")).toMatchObject({ arrival_time: inWaterStart, duration_minutes: 60 });
    expect(rows.session_tracks).toEqual([expect.objectContaining({ session_id: "claimed" })]);
  });

  it("prefers the claim from the recording device", async () => {
    stationaryWatch();
    phoneSession("other-device", phoneDefaultArrival);
    phoneSession("same-device", phoneDefaultArrival);
    claim("other-device", { device_id: "device-2", created_at: minutes(phoneSavedAt, 5) });
    claim("same-device");
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "same-device" });
    expect(rows.session_watch_claims.map(row => row.claimed_import_id)).toEqual([null, importId]);
  });

  it("keeps the phone's time when the user set it, and records both values", async () => {
    stationaryWatch();
    const userArrival = "2026-10-20T14:15:00.000Z";
    phoneSession("phone", userArrival, { duration_minutes: 120, status: "planned", timing_user_set: true,
      wave_height_ft: 2, wave_height_source: "user" });
    const claimRow = claim("phone", { window_start: userArrival, window_end: minutes(userArrival, 150) });
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "phone", attached: true });
    expect(rows.sessions[0]).toMatchObject({ arrival_time: userArrival, duration_minutes: 120, status: "completed", rating: 4 });
    expect(rows.session_tracks[0]).toMatchObject({ timing_from_track: false, user_arrival_time: userArrival });
    expect(claimRow.merge_result).toEqual({
      mergedFields: ["water_temp"],
      keptFields: [
        { field: "arrival_time", phoneValue: userArrival, watchValue: inWaterStart },
        { field: "duration_minutes", phoneValue: 120, watchValue: 89 },
        { field: "rating", phoneValue: 4, watchValue: 3 },
        { field: "wave_height_ft", phoneValue: 2, watchValue: 3.5 },
      ],
    });
  });

  it("never overwrites a user-set wave height or water temperature", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival, { wave_height_ft: 5, wave_height_source: "user", water_temp: 60 });
    claim("phone");
    await processImport(deps, importId, userId);
    expect(rows.sessions[0]).toMatchObject({ wave_height_ft: 5, wave_height_source: "user", water_temp: 60, rating: 4 });
  });

  it("never merges a watch surf into a conditions report, by claim or by time", async () => {
    stationaryWatch();
    phoneSession("report", inWaterStart, { source: "conditions_report", duration_minutes: 0, rating: null });
    const claimRow = claim("report");
    const result = await processImport(deps, importId, userId);
    expect(result).toMatchObject({ status: "completed", attached: false });
    expect(result).not.toMatchObject({ sessionId: "report" });
    expect(inserts("sessions")).toHaveLength(1);
    expect(rows.sessions.find(row => row.id === "report")).toMatchObject({ arrival_time: inWaterStart, duration_minutes: 0 });
    expect(claimRow.claimed_import_id).toBeNull();
  });

  it("is idempotent: a retry keeps the claim, its time and its first merge record", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival);
    const claimRow = claim("phone");
    await processImport(deps, importId, userId);
    const first = structuredClone(claimRow);
    Object.assign(rows.session_imports[0], { status: "uploaded" });
    expect(await processImport({ ...deps, now: new Date(now.getTime() + 60000) }, importId, userId))
      .toMatchObject({ status: "completed", sessionId: "phone" });
    expect(claimRow).toEqual(first);
    expect(rows.sessions).toHaveLength(1);
    expect(rows.session_tracks).toHaveLength(1);
  });

  it("does not reuse a claim another import already took", async () => {
    stationaryWatch();
    phoneSession("phone", minutes(inWaterEnd, 110));
    const claimRow = claim("phone", { claimed_import_id: "other-import", claimed_at: phoneSavedAt,
      window_end: minutes(inWaterEnd, 120) });
    expect(await processImport(deps, importId, userId)).toMatchObject({ attached: false });
    expect(inserts("sessions")[0]).toMatchObject({ payload: { source: "garmin_watch" } });
    expect(claimRow.claimed_import_id).toBe("other-import");
  });

  it("falls through a claim whose session was deleted", async () => {
    stationaryWatch();
    phoneSession("deleted", phoneDefaultArrival, { deleted_at: phoneSavedAt });
    claim("deleted");
    expect(await processImport(deps, importId, userId)).toMatchObject({ attached: false });
    expect(inserts("sessions")[0]).toMatchObject({ payload: { source: "garmin_watch" } });
  });

  it("never attaches to another user's claimed session", async () => {
    stationaryWatch();
    phoneSession("theirs", phoneDefaultArrival, { user_id: "user-2" });
    const theirs = claim("theirs", { user_id: "user-2", device_id: null });
    expect(await processImport(deps, importId, userId)).toMatchObject({ attached: false });
    expect(rows.sessions.find(row => row.id === "theirs")).toMatchObject({ arrival_time: phoneDefaultArrival, duration_minutes: 60 });
    expect(theirs.claimed_import_id).toBeNull();
    expect(inserts("sessions")[0]).toMatchObject({ payload: { user_id: userId, source: "garmin_watch" } });
  });

  it("attaches an untouched phone session saved an hour after the surf without a claim", async () => {
    stationaryWatch();
    phoneSession("after", minutes(inWaterEnd, 60), { created_at: minutes(inWaterEnd, 61) });
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "after", attached: true });
    expect(inserts("sessions")).toHaveLength(0);
  });

  it.each(["2026-10-20T09:15:00.000Z", "2026-10-20T09:35:00.000Z"])(
    "keeps a late-synced dawn surf off a later surf whose time the user set (%s)", async arrival => {
      stationaryWatch("2026-10-20T06:00:00.000Z", "2026-10-20T08:00:00.000Z");
      phoneSession("later-surf", arrival, { timing_user_set: true, created_at: arrival });
      expect(await processImport(deps, importId, userId)).toMatchObject({ attached: false });
      expect(rows.sessions.find(row => row.id === "later-surf")).toMatchObject({ arrival_time: arrival, duration_minutes: 60 });
      expect(inserts("sessions")[0]).toMatchObject({ payload: { source: "garmin_watch", arrival_time: "2026-10-20T06:00:00.000Z" } });
      expect(rows.session_watch_claims ?? []).toHaveLength(0);
    });

  it("attaches an untouched \"now\" phone save made 40 minutes after a dawn surf", async () => {
    stationaryWatch("2026-10-20T06:00:00.000Z", "2026-10-20T08:00:00.000Z");
    phoneSession("saved-now", "2026-10-20T08:40:00.000Z", { created_at: "2026-10-20T08:41:00.000Z" });
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "saved-now", attached: true });
    expect(inserts("sessions")).toHaveLength(0);
  });

  it("keeps a dawn surf off an old-build phone log whose time was set long before it was saved", async () => {
    stationaryWatch("2026-10-20T06:00:00.000Z", "2026-10-20T08:00:00.000Z");
    phoneSession("old-build", "2026-10-20T09:15:00.000Z", { timing_user_set: false, created_at: "2026-10-20T12:00:00.000Z" });
    expect(await processImport(deps, importId, userId)).toMatchObject({ attached: false });
    expect(rows.sessions.find(row => row.id === "old-build")).toMatchObject({ arrival_time: "2026-10-20T09:15:00.000Z", duration_minutes: 60 });
    expect(inserts("sessions")[0]).toMatchObject({ payload: { source: "garmin_watch", arrival_time: "2026-10-20T06:00:00.000Z" } });
  });

  it("records a claimed merge for a time-matched attach with no claim row", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival);
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "phone", attached: true });
    expect(rows.session_watch_claims).toEqual([expect.objectContaining({ session_id: "phone", user_id: userId,
      device_id: "device-1", window_start: inWaterStart, window_end: inWaterEnd, claimed_import_id: importId,
      claimed_at: now.toISOString(), merge_result: expect.objectContaining({
        mergedFields: expect.arrayContaining(["arrival_time", "duration_minutes"]) }) })]);
  });

  it("leaves a claim held by another import alone on a time-matched attach", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival);
    const claimRow = claim("phone", { claimed_import_id: "other-import", claimed_at: phoneSavedAt });
    const before = structuredClone(claimRow);
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "phone", attached: true });
    expect(rows.session_watch_claims).toEqual([before]);
  });

  it("compares phone and watch times as instants and numbers, not strings", async () => {
    stationaryWatch();
    phoneSession("phone", "2026-10-20T14:30:00+00:00", { duration_minutes: 89, timing_user_set: true,
      wave_height_ft: 3.5, wave_height_source: "user", water_temp: 64 });
    const claimRow = claim("phone");
    await processImport(deps, importId, userId);
    expect(claimRow.merge_result.keptFields).toEqual([{ field: "rating", phoneValue: 4, watchValue: 3 }]);
  });

  it("releases a reserved claim when the import loses the SHA race", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival);
    const claimRow = claim("phone");
    let collided = false;
    queryFailure = mutation => {
      if (!collided && mutation.table === "session_imports" && mutation.payload?.sha256) {
        collided = true;
        expect(claimRow.claimed_import_id).toBe(importId);
        rows.session_imports.push({ id: "winner", user_id: userId, sha256: mutation.payload.sha256, status: "uploaded", session_id: "winning-session" });
        rows.sessions.push({ id: "winning-session", user_id: userId, deleted_at: null });
        return { code: "23505", message: "duplicate key value violates unique constraint" };
      }
      return null;
    };
    expect(await processImport(deps, importId, userId)).toEqual({ status: "duplicate", sessionId: "winning-session" });
    expect(claimRow).toMatchObject({ claimed_import_id: null, claimed_at: null, merge_result: null });
  });

  it("releases a reserved claim when the import throws after reserving, and the retry takes it", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival);
    const claimRow = claim("phone");
    let failed = false;
    queryFailure = mutation => {
      if (!failed && mutation.table === "session_tracks" && mutation.operation === "insert") {
        failed = true;
        return { code: "57014", message: "statement timeout" };
      }
      return null;
    };
    await expect(processImport(deps, importId, userId)).rejects.toThrow("statement timeout");
    expect(claimRow).toMatchObject({ claimed_import_id: null, claimed_at: null, merge_result: null });
    expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", sessionId: "phone", attached: true });
    expect(claimRow.claimed_import_id).toBe(importId);
  });

  it("deletes the claim row it created when the import throws after a time-matched attach", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival);
    let failed = false;
    queryFailure = mutation => {
      if (!failed && mutation.table === "session_tracks" && mutation.operation === "insert") {
        failed = true;
        return { code: "57014", message: "statement timeout" };
      }
      return null;
    };
    await expect(processImport(deps, importId, userId)).rejects.toThrow("statement timeout");
    expect(rows.session_watch_claims ?? []).toHaveLength(0);
  });

  it("settles a claim whose window missed when the session attaches by time", async () => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival);
    const claimRow = claim("phone", { window_start: minutes(inWaterEnd, 10), window_end: minutes(inWaterEnd, 40) });
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "phone", attached: true });
    expect(claimRow).toMatchObject({ claimed_import_id: importId, merge_result: expect.objectContaining({
      mergedFields: expect.arrayContaining(["arrival_time"]) }) });
  });

  it("creates a new session for a phone log two hours after the surf without a claim", async () => {
    stationaryWatch();
    phoneSession("later", minutes(inWaterEnd, 120));
    expect(await processImport(deps, importId, userId)).toMatchObject({ attached: false });
    expect(inserts("sessions")[0]).toMatchObject({ payload: { source: "garmin_watch", arrival_time: inWaterStart } });
  });

  it("keeps the watch-first path: no phone session creates a garmin_watch session and touches no claim", async () => {
    stationaryWatch();
    expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", attached: false });
    expect(inserts("sessions")[0]).toMatchObject({ payload: { source: "garmin_watch", arrival_time: inWaterStart,
      duration_minutes: 89, rating: 3, wave_height_ft: 3.5 } });
    expect(mutations.filter(mutation => mutation.table === "session_watch_claims" && mutation.payload?.claimed_import_id))
      .toHaveLength(0);
  });

  it.each(["42P01", "PGRST205"])("imports before the claims table exists (%s)", async code => {
    stationaryWatch();
    phoneSession("phone", phoneDefaultArrival);
    queryFailure = mutation => mutation.table === "session_watch_claims" ? { code, message: "missing" } : null;
    expect(await processImport(deps, importId, userId)).toMatchObject({ status: "completed", sessionId: "phone", attached: true });
  });

  it("treats phone time as a default before the timing_user_set column exists", async () => {
    stationaryWatch();
    delete phoneSession("phone", phoneDefaultArrival).timing_user_set;
    claim("phone");
    let rejected = false;
    const read = deps.userClient.from.bind(deps.userClient);
    deps.userClient = { ...deps.userClient, from: (table: string) => {
      const query: any = read(table);
      if (table !== "sessions") return query;
      const select = query.select;
      query.select = (columns?: string) => {
        if (columns?.includes("timing_user_set") && !rejected) {
          rejected = true;
          return { eq: () => ({ eq: () => ({ is: () => ({ single: () => Promise.resolve({ data: null, error: { code: "42703", message: "no column" } }) }) }) }) };
        }
        return select(columns);
      };
      return query;
    } } as unknown as SupabaseClient;
    expect(await processImport(deps, importId, userId)).toMatchObject({ sessionId: "phone", attached: true });
    expect(rejected).toBe(true);
    expect(rows.sessions[0]).toMatchObject({ arrival_time: inWaterStart, duration_minutes: 89 });
  });
});
