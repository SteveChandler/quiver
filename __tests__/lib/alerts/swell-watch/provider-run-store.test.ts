import { acquireProviderRunReceipts, loadAttestedProviderRunScope, loadSwellWatchAcquisitionScope, readStoredProviderRunStates, storePrototypeSingleRunReceipts, type ProviderRunReceiptRpcClient } from "@/lib/alerts/swell-watch/provider-run-store";
import { fetchOpenMeteoSingleRunReceipt } from "@/lib/alerts/swell-watch/single-run-receipt";
import * as Sentry from "@sentry/nextjs";

jest.mock("@sentry/nextjs", () => ({ captureMessage: jest.fn() }));

const input = { latitude: 32.8, longitude: -117.3, runUtc: "2026-09-03T06:00Z", forecastDays: 1 };
const slots = Array.from({ length: 24 }, (_, index) => new Date(Date.parse(input.runUtc) + index * 3_600_000).toISOString().slice(0, 16));
const response = (height = 1.2) => JSON.stringify({ latitude: 32.8, longitude: -117.3, generationtime_ms: 1, utc_offset_seconds: 0, timezone: "GMT", timezone_abbreviation: "GMT", elevation: 0, hourly_units: { time: "iso8601", swell_wave_height: "m", swell_wave_period: "s", swell_wave_direction: "°", secondary_swell_wave_height: "m", secondary_swell_wave_period: "s", secondary_swell_wave_direction: "°" }, hourly: { time: slots, swell_wave_height: slots.map(() => height), swell_wave_period: slots.map(() => 12), swell_wave_direction: slots.map(() => 170), secondary_swell_wave_height: slots.map(() => 0.6), secondary_swell_wave_period: slots.map(() => 9), secondary_swell_wave_direction: slots.map(() => 225) } });
const responseFor = (runUtc: string, height = 1.2) => {
  const runSlots = Array.from({ length: 24 }, (_, index) => new Date(Date.parse(runUtc) + index * 3_600_000).toISOString().slice(0, 16));
  return JSON.stringify({ latitude: 32.8, longitude: -117.3, generationtime_ms: 1, utc_offset_seconds: 0, timezone: "GMT", timezone_abbreviation: "GMT", elevation: 0, hourly_units: { time: "iso8601", swell_wave_height: "m", swell_wave_period: "s", swell_wave_direction: "°", secondary_swell_wave_height: "m", secondary_swell_wave_period: "s", secondary_swell_wave_direction: "°" }, hourly: { time: runSlots, swell_wave_height: runSlots.map(() => height), swell_wave_period: runSlots.map(() => 12), swell_wave_direction: runSlots.map(() => 170), secondary_swell_wave_height: runSlots.map(() => 0.6), secondary_swell_wave_period: runSlots.map(() => 9), secondary_swell_wave_direction: runSlots.map(() => 225) } });
};
const receipt = async (height = 1.2) => fetchOpenMeteoSingleRunReceipt(input, jest.fn().mockResolvedValue({ status: 200, text: jest.fn().mockResolvedValue(response(height)) }));
const ids = { issuance_id: "11111111-1111-4111-8111-111111111111", run_batch_id: "22222222-2222-4222-8222-222222222222", revision_set_id: "33333333-3333-4333-8333-333333333333" };

describe("provider run receipt store", () => {
  const source = { sourcePointId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", latitude: input.latitude, longitude: input.longitude };

  it("loads exact configured membership in order and preserves terrain without hiding missing beaches", async () => {
    const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const configured = [{ sourcePointId: source.sourcePointId, regionKey: "south" }, { sourcePointId: other, regionKey: "north" }];
    const beach = { swell_window_center_deg: 170, swell_window_halfwidth_deg: 30,
      swell_access_factors: Array(72).fill(0.4), terrain_enabled: true, deepwater_decay_factor: 0.6,
      shoaling_factors: { version: 1, type: "period_lookup", buckets: [{ tp_min_s: 0, tp_max_s: 20, factor: 1.2 }] } };
    const rows = [other, source.sourcePointId].map((id) => ({ id, lat: 32.8, lon: -117.3,
      slug: "test-beach", timezone: "Pacific/Honolulu", ...beach }));
    const query = { select: jest.fn().mockReturnThis(), in: jest.fn().mockReturnThis(),
      is: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue({ data: rows, count: 2, error: null }) };
    const from = jest.fn().mockReturnValue(query);
    expect(await loadSwellWatchAcquisitionScope(configured, { from } as never)).toEqual(configured.map((scope) =>
      ({ ...scope, latitude: 32.8, longitude: -117.3, slug: "test-beach", timezone: "Pacific/Honolulu", beach })));
    expect(query.select).toHaveBeenCalledWith(expect.stringContaining("slug,timezone"), { count: "exact" });
    expect(query.in).toHaveBeenCalledWith("id", configured.map((scope) => scope.sourcePointId));
    expect(query.is).toHaveBeenCalledWith("deleted_at", null);
    expect(query.eq).toHaveBeenCalledWith("is_private", false);
    expect(query.is).toHaveBeenCalledWith("owner_id", null);
    query.limit.mockResolvedValue({ data: rows.map((row) => ({ ...row, deepwater_decay_factor: 0 })), count: 2, error: null });
    expect((await loadSwellWatchAcquisitionScope(configured, { from } as never))[0].beach.deepwater_decay_factor).toBe(0);
    for (const data of [rows.slice(0, 1), [rows[0], rows[0]], [rows[0], { ...rows[1], id: ids.issuance_id }],
      [rows[0], { ...rows[1], swell_window_center_deg: null }]]) {
      query.limit.mockResolvedValue({ data, count: data.length, error: null });
      await expect(loadSwellWatchAcquisitionScope(configured, { from } as never)).rejects.toThrow();
    }
    query.limit.mockResolvedValue({ data: rows, count: 3, error: null });
    await expect(loadSwellWatchAcquisitionScope(configured, { from } as never)).rejects.toThrow("differs");
    from.mockClear();
    await expect(loadSwellWatchAcquisitionScope([configured[0], configured[0]], { from } as never)).rejects.toThrow("Duplicate");
    expect(from).not.toHaveBeenCalled();
  });

  it("matches the whole frozen scope without shrinking the expected cohort", async () => {
    const scopes = [source, { ...source, sourcePointId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }];
    const data = { providerBatchId: ids.run_batch_id, evaluationId: `genuine_completed:${ids.run_batch_id}`,
      // Postgres serializes run_time (timestamptz) with seconds and an offset.
      issuedAt: "2026-09-03T06:00:00+00:00", scopeHash: "a".repeat(64), expectedComponentCount: 96,
      scopes: scopes.map((scope) => ({ ...scope, forecastDays: 1 })) };
    const value = { providerBatchId: ids.run_batch_id, forecastDays: 1, scopes };
    const rpc = jest.fn().mockResolvedValue({ data, error: null });
    expect(await loadAttestedProviderRunScope(value, { rpc })).toEqual(data);
    expect(rpc).toHaveBeenCalledWith("read_swell_watch_run_scope", { p_provider_batch_id: ids.run_batch_id });
    for (const invalid of [{ ...data, scopes: data.scopes.slice(0, 1) },
      { ...data, scopes: [data.scopes[0], data.scopes[0]] },
      { ...data, scopes: [data.scopes[0], { ...data.scopes[1], latitude: 0 }] },
      { ...data, expectedComponentCount: 48 }, { ...data, issuedAt: "2026-09-03T07:00:00Z" },
      { ...data, providerBatchId: ids.issuance_id }, { ...data, evaluationId: "synthetic_fixture:fake" }]) {
      rpc.mockResolvedValue({ data: invalid, error: null });
      await expect(loadAttestedProviderRunScope(value, { rpc })).rejects.toThrow();
    }
    rpc.mockClear();
    await expect(loadAttestedProviderRunScope({ ...value, scopes: [source, source] }, { rpc }))
      .rejects.toThrow("Duplicate expected source scope");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("validates the whole acquisition scope before the first fetch", async () => {
    const fetcher = jest.fn();
    const rpc = jest.fn();
    await expect(acquireProviderRunReceipts({ ...input, scopes: [source, { ...source, sourcePointId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", latitude: NaN }] }, fetcher, { rpc })).rejects.toThrow("coordinates");
    await expect(acquireProviderRunReceipts({ ...input, scopes: [source, source] }, fetcher, { rpc })).rejects.toThrow("scope");
    expect(fetcher).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not persist or complete a partially acquired batch", async () => {
    const fetcher = jest.fn().mockResolvedValueOnce({ status: 200, text: async () => response() }).mockResolvedValueOnce({ status: 503, text: async () => "unavailable" });
    const rpc = jest.fn();
    await expect(acquireProviderRunReceipts({ ...input, scopes: [source, { ...source, sourcePointId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }] }, fetcher, { rpc })).rejects.toThrow("unsuccessful");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("freezes scope across awaits and only records unqualified receipts", async () => {
    const scopes = [{ ...source }, { ...source, sourcePointId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }];
    const fetcher = jest.fn().mockImplementation(async () => {
      scopes[1].latitude = 0;
      return { status: 200, text: async () => response() };
    });
    const rpc = jest.fn().mockImplementation(async (name: string, args: { p_run_utcs?: string[] }) => name === "read_swell_watch_provider_run_states"
      ? { data: args.p_run_utcs?.map((run_utc) => ({ run_utc, revision_set_id: null, completed_batch_id: null, evaluated: false })), error: null }
      : { data: [ids], error: null });
    await acquireProviderRunReceipts({ ...input, scopes }, fetcher, { rpc });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("latitude")).toBe("32.8");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("record_swell_watch_provider_run_receipt");
    expect(rpc.mock.calls[0][1].p_scopes).toHaveLength(2);
    expect(rpc.mock.calls[0][1].p_scopes[0].receipt.qualification.status).toBe("prototype_unqualified");
  });

  it("selects the advertised run only after replication and still stores unqualified receipts", async () => {
    const issued = Date.parse(input.runUtc) / 1000;
    const metadata = { last_run_initialisation_time: issued, last_run_modification_time: issued + 3600,
      last_run_availability_time: issued + 3700, temporal_resolution_seconds: 3600, update_interval_seconds: 21600 };
    const fetcher = jest.fn().mockResolvedValueOnce({ status: 200, text: async () => JSON.stringify(metadata) })
      .mockResolvedValueOnce({ status: 200, text: async () => responseFor(input.runUtc) });
    const rpc = jest.fn().mockImplementation(async (name: string, args: { p_run_utcs?: string[] }) => name === "read_swell_watch_provider_run_states"
      ? { data: args.p_run_utcs?.map((run_utc) => ({ run_utc, revision_set_id: null, completed_batch_id: null, evaluated: false })), error: null }
      : { data: [ids], error: null });
    await acquireProviderRunReceipts({ forecastDays: 1, scopes: [source],
      latestAvailableAt: new Date((issued + 4300) * 1000) }, fetcher, { rpc });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]).toEqual(["https://marine-api.open-meteo.com/data/ncep_gfswave016/static/meta.json", { method: "GET", redirect: "error" }]);
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("run")).toBe("2026-09-03T06:00");
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][0]).toBe("record_swell_watch_provider_run_receipt");
    expect(rpc.mock.calls[1][1].p_scopes[0].receipt.qualification.status).toBe("prototype_unqualified");
    fetcher.mockReset().mockResolvedValue({ status: 200, text: async () => JSON.stringify(metadata) });
    rpc.mockClear();
    await expect(acquireProviderRunReceipts({ forecastDays: 1, scopes: [source],
      latestAvailableAt: new Date((issued + 4299) * 1000) }, fetcher, { rpc }))
      .resolves.toEqual({ skipped: true, reason: "latest_issuance_replicating", enqueued: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
    for (const tooEarly of [issued + 3699, issued]) {
      fetcher.mockReset().mockResolvedValue({ status: 200, text: async () => JSON.stringify(metadata) });
      rpc.mockClear();
      await expect(acquireProviderRunReceipts({ forecastDays: 1, scopes: [source],
        latestAvailableAt: new Date(tooEarly * 1000) }, fetcher, { rpc })).rejects.toThrow("Provider run is not ready after replication delay");
      expect(rpc).not.toHaveBeenCalled();
    }
    for (const invalid of [{ ...metadata, last_run_initialisation_time: issued + 1 },
      { ...metadata, last_run_modification_time: issued - 1 }, { ...metadata, last_run_availability_time: issued },
      { ...metadata, update_interval_seconds: 1 }, { ...metadata, temporal_resolution_seconds: 0 },
      { ...metadata, last_run_initialisation_time: "invalid" }]) {
      fetcher.mockReset().mockResolvedValue({ status: 200, text: async () => JSON.stringify(invalid) });
      rpc.mockClear();
      await expect(acquireProviderRunReceipts({ forecastDays: 1, scopes: [source],
        latestAvailableAt: new Date((issued + 4300) * 1000) }, fetcher, { rpc })).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it("acquires the latest issuance first, then the two missing earlier fresh issuances newest first, and bounds the lookback", async () => {
    const latest = "2026-09-05T12:00Z";
    const metadata = { last_run_initialisation_time: Date.parse(latest) / 1000, last_run_modification_time: Date.parse(latest) / 1000,
      last_run_availability_time: Date.parse(latest) / 1000, temporal_resolution_seconds: 3600, update_interval_seconds: 21600 };
    const fetcher = jest.fn()
      .mockResolvedValueOnce({ status: 200, text: async () => JSON.stringify(metadata) })
      .mockImplementation(async (url: string) => ({ status: 200, text: async () => responseFor(`${new URL(url).searchParams.get("run")}Z`) }));
    const rpc = jest.fn().mockImplementation(async (name: string) => name === "read_swell_watch_provider_run_states"
      ? { data: [], error: null } : { data: [ids], error: null });
    await acquireProviderRunReceipts({ forecastDays: 1, scopes: [source], latestAvailableAt: new Date("2026-09-05T17:00Z") }, fetcher, { rpc });

    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls.slice(1).map(([url]) => new URL(url).searchParams.get("run")))
      .toEqual(["2026-09-05T12:00", "2026-09-05T06:00", "2026-09-05T00:00"]);
    expect(rpc).toHaveBeenCalledWith("read_swell_watch_provider_run_states", { p_run_utcs: ["2026-09-05T12:00Z", "2026-09-05T06:00Z", "2026-09-05T00:00Z"] });
  });

  describe("a deterministically invalid issuance", () => {
    const latest = "2026-09-05T12:00Z";
    const invalidRun = "2026-09-05T00:00";
    const badResponse = (runUtc: string) => responseFor(runUtc).replace(/"secondary_swell_wave_period":\[[^\]]*\]/, (m) => m.replace("9", "0"))
      .replace(/"secondary_swell_wave_height":\[[^\]]*\]/, (m) => m.replace("0.6", "0.02"));
    const setup = (invalidFor: (run: string) => boolean) => {
      const metadata = { last_run_initialisation_time: Date.parse(latest) / 1000, last_run_modification_time: Date.parse(latest) / 1000,
        last_run_availability_time: Date.parse(latest) / 1000, temporal_resolution_seconds: 3600, update_interval_seconds: 21600 };
      const fetcher = jest.fn().mockResolvedValueOnce({ status: 200, text: async () => JSON.stringify(metadata) })
        .mockImplementation(async (url: string) => {
          const run = new URL(url).searchParams.get("run")!;
          return { status: 200, text: async () => invalidFor(run) ? badResponse(`${run}Z`) : responseFor(`${run}Z`) };
        });
      const rpc = jest.fn().mockImplementation(async (name: string) => name === "read_swell_watch_provider_run_states"
        ? { data: [], error: null } : { data: [ids], error: null });
      return { fetcher, rpc };
    };
    const run = (fetcher: jest.Mock, rpc: jest.Mock) => acquireProviderRunReceipts({ forecastDays: 1, scopes: [source],
      latestAvailableAt: new Date("2026-09-05T17:00Z") }, fetcher, { rpc });
    const storedRuns = (rpc: jest.Mock) => rpc.mock.calls.filter(([name]) => name === "record_swell_watch_provider_run_receipt")
      .map(([, args]) => args.p_scopes[0].receipt.requested.runUtc);

    beforeEach(() => jest.mocked(Sentry.captureMessage).mockClear());

    it("does not block newer valid issuances and alerts", async () => {
      const { fetcher, rpc } = setup((r) => r === invalidRun);
      const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
      await expect(run(fetcher, rpc)).resolves.toEqual({ issuanceId: ids.issuance_id, runBatchId: ids.run_batch_id, revisionSetId: ids.revision_set_id });
      expect(storedRuns(rpc)).toEqual(["2026-09-05T12:00Z", "2026-09-05T06:00Z"]);
      expect(error).toHaveBeenCalledWith("[swell-watch-acquire] provider run skipped", expect.objectContaining({
        runUtc: "2026-09-05T00:00Z", reason: "invalid_provider_tuple", tuple: expect.objectContaining({ invalidFields: expect.any(Array) }) }));
      expect(Sentry.captureMessage).toHaveBeenCalledWith(expect.stringContaining("2026-09-05T00:00Z"), expect.objectContaining({ level: "warning" }));
      error.mockRestore();
    });

    it("still stores older valid issuances but fails when the latest itself is invalid", async () => {
      const { fetcher, rpc } = setup((r) => r === "2026-09-05T12:00");
      const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
      await expect(run(fetcher, rpc)).rejects.toThrow("Single Runs tuple is invalid");
      expect(storedRuns(rpc)).toEqual(["2026-09-05T06:00Z", "2026-09-05T00:00Z"]);
      error.mockRestore();
    });

    it("reports a transient error on an older issuance without failing the stored latest", async () => {
      const { fetcher, rpc } = setup(() => false);
      const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
      fetcher.mockImplementation(async (url: string) => {
        const runParam = new URL(url).searchParams.get("run")!;
        return runParam === "2026-09-05T06:00" ? { status: 503, text: async () => "down" } : { status: 200, text: async () => responseFor(`${runParam}Z`) };
      });
      await expect(run(fetcher, rpc)).resolves.toEqual({ issuanceId: ids.issuance_id, runBatchId: ids.run_batch_id, revisionSetId: ids.revision_set_id });
      expect(storedRuns(rpc)).toEqual(["2026-09-05T12:00Z", "2026-09-05T00:00Z"]);
      expect(Sentry.captureMessage).toHaveBeenCalledWith(expect.stringContaining("backfill_failed"), expect.objectContaining({ level: "warning" }));
      error.mockRestore();
    });

    it("still fails the run on a transient error for the latest issuance", async () => {
      const { fetcher, rpc } = setup(() => false);
      fetcher.mockImplementation(async (url: string) => {
        const runParam = new URL(url).searchParams.get("run")!;
        return runParam === "2026-09-05T12:00" ? { status: 503, text: async () => "down" } : { status: 200, text: async () => responseFor(`${runParam}Z`) };
      });
      await expect(run(fetcher, rpc)).rejects.toThrow();
      expect(storedRuns(rpc)).toEqual([]);
    });
  });

  it("skips provider fetches when the latest issuance is stale", async () => {
    const latest = "2026-09-05T00:00Z";
    const issued = Date.parse(latest) / 1000;
    const fetcher = jest.fn().mockResolvedValueOnce({ status: 200, text: async () => JSON.stringify({
      last_run_initialisation_time: issued, last_run_modification_time: issued, last_run_availability_time: issued,
      temporal_resolution_seconds: 3600, update_interval_seconds: 21600,
    }) });
    const result = await acquireProviderRunReceipts({ forecastDays: 1, scopes: [source], latestAvailableAt: new Date("2026-09-05T13:00Z") }, fetcher, { rpc: jest.fn() });

    expect(result).toEqual({ skipped: true, reason: "latest_issuance_stale", enqueued: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("skips provider fetches when the latest issuance is already evaluated", async () => {
    const latest = "2026-09-05T12:00Z";
    const issued = Date.parse(latest) / 1000;
    const fetcher = jest.fn().mockResolvedValueOnce({ status: 200, text: async () => JSON.stringify({
      last_run_initialisation_time: issued, last_run_modification_time: issued, last_run_availability_time: issued,
      temporal_resolution_seconds: 3600, update_interval_seconds: 21600,
    }) });
    const rpc = jest.fn().mockResolvedValue({ data: [{ run_utc: latest, revision_set_id: ids.revision_set_id,
      completed_batch_id: ids.run_batch_id, evaluated: true }], error: null });

    const result = await acquireProviderRunReceipts({ forecastDays: 1, scopes: [source], latestAvailableAt: new Date("2026-09-05T13:00Z") }, fetcher, { rpc });

    expect(result).toEqual({ skipped: true, reason: "latest_issuance_already_evaluated", enqueued: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("matches stored run states by instant and preserves requested keys", async () => {
    const requested = ["2026-09-18T12:00Z", "2026-09-18T06:00Z", "2026-09-18T00:00Z"];
    const row = (run_utc: string, evaluated = false) => ({ run_utc, revision_set_id: null, completed_batch_id: null, evaluated });
    const rpc = jest.fn().mockResolvedValue({ data: [
      row("2026-09-18T12:00:00+00:00", true), row("2026-09-18T06:00Z"), row("2026-09-18T00:00:00.000+00:00", true),
    ], error: null });

    await expect(readStoredProviderRunStates(requested, { rpc })).resolves.toEqual(new Map([
      ["2026-09-18T12:00Z", { evaluated: true }], ["2026-09-18T06:00Z", { evaluated: false }], ["2026-09-18T00:00Z", { evaluated: true }],
    ]));
  });

  it.each([
    ["unknown timestamp", [{ run_utc: "2026-09-18T18:00Z", revision_set_id: null, completed_batch_id: null, evaluated: false }]],
    ["duplicate timestamp", [
      { run_utc: "2026-09-18T12:00:00+00:00", revision_set_id: null, completed_batch_id: null, evaluated: false },
      { run_utc: "2026-09-18T12:00Z", revision_set_id: null, completed_batch_id: null, evaluated: true },
    ]],
  ])("returns null for %s provider run state rows", async (_label, data) => {
    const rpc = jest.fn().mockResolvedValue({ data, error: null });
    await expect(readStoredProviderRunStates(["2026-09-18T12:00Z"], { rpc })).resolves.toBeNull();
  });

  it.each([
    ["RPC error", { data: null, error: { message: "function does not exist" } }],
    ["malformed rows", { data: [{ run_utc: "2026-09-05T12:00Z", evaluated: "yes" }], error: null }],
    ["RPC missing", undefined],
  ])("fails closed on %s and fetches only the latest issuance", async (_label, result) => {
    const latest = "2026-09-05T12:00Z";
    const issued = Date.parse(latest) / 1000;
    const fetcher = jest.fn().mockResolvedValueOnce({ status: 200, text: async () => JSON.stringify({
      last_run_initialisation_time: issued, last_run_modification_time: issued, last_run_availability_time: issued,
      temporal_resolution_seconds: 3600, update_interval_seconds: 21600,
    }) }).mockImplementation(async (url: string) => ({ status: 200, text: async () => responseFor(`${new URL(url).searchParams.get("run")}Z`) }));
    const rpc = jest.fn().mockImplementation(async (name: string) => name === "read_swell_watch_provider_run_states"
      ? result : { data: [ids], error: null });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);

    await acquireProviderRunReceipts({ forecastDays: 1, scopes: [source], latestAvailableAt: new Date("2026-09-05T17:00Z") }, fetcher, { rpc });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("run")).toBe("2026-09-05T12:00");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[swell-watch-acquire] provider run state unavailable");
    warn.mockRestore();
  });

  it("does not acquire or persist after failed, malformed or oversized availability responses", async () => {
    const rpc = jest.fn();
    for (const response of [{ status: 503, text: async () => "unavailable" },
      { status: 200, text: async () => "not-json" }, { status: 200, text: async () => " ".repeat(16_385) }]) {
      const fetcher = jest.fn().mockResolvedValue(response);
      await expect(acquireProviderRunReceipts({ forecastDays: 1, scopes: [source],
        latestAvailableAt: new Date("2026-09-05T18:00Z") }, fetcher, { rpc })).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it("stores an atomic scope and accepts Supabase table-return rows", async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [ids], error: null });
    const result = await storePrototypeSingleRunReceipts([{ sourcePointId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", receipt: await receipt() }, { sourcePointId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", receipt: await receipt() }], { rpc } satisfies ProviderRunReceiptRpcClient);
    expect(result).toEqual({ issuanceId: ids.issuance_id, runBatchId: ids.run_batch_id, revisionSetId: ids.revision_set_id });
    expect(rpc).toHaveBeenCalledWith("record_swell_watch_provider_run_receipt", expect.objectContaining({ p_scopes: expect.arrayContaining([expect.objectContaining({ sourcePointId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", receipt: expect.objectContaining({ hourlyUnits: expect.objectContaining({ swell_wave_height: "m" }) }) })]) }));
  });

  it("fails before persistence for duplicate beaches, a partial slot set, or mixed runs", async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [ids], error: null });
    const first = await receipt();
    await expect(storePrototypeSingleRunReceipts([{ sourcePointId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", receipt: first }, { sourcePointId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", receipt: first }], { rpc })).rejects.toThrow("source scope");
    await expect(storePrototypeSingleRunReceipts([{ sourcePointId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", receipt: { ...first, observations: first.observations.slice(1) } as never }], { rpc })).rejects.toThrow("incomplete");
    await expect(storePrototypeSingleRunReceipts([{ sourcePointId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", receipt: first }, { sourcePointId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", receipt: { ...first, requested: { ...first.requested, runUtc: "2026-09-03T12:00Z" } } as never }], { rpc })).rejects.toThrow("one run");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects incomplete RPC results and missing selected-grid evidence", async () => {
    const first = await receipt();
    const scope = [{ sourcePointId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", receipt: first }];
    await expect(storePrototypeSingleRunReceipts(scope, { rpc: jest.fn().mockResolvedValue({ data: [], error: null }) })).rejects.toThrow("invalid result");
    await expect(storePrototypeSingleRunReceipts(scope, { rpc: jest.fn().mockResolvedValue({ data: [ids, ids], error: null }) })).rejects.toThrow("invalid result");
    await expect(storePrototypeSingleRunReceipts([{ ...scope[0], receipt: { ...first, selectedGrid: { ...first.selectedGrid, latitude: Number.NaN } } }], { rpc: jest.fn() })).rejects.toThrow("provenance");
    await expect(storePrototypeSingleRunReceipts([{ ...scope[0], receipt: { ...first, selectedGrid: { ...first.selectedGrid, latitude: 40, distanceFromRequestedKm: 0 } } }], { rpc: jest.fn() })).rejects.toThrow("provenance");
  });
});
