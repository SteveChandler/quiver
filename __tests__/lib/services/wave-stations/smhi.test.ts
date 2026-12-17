/**
 * @jest-environment node
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { planRegistryUpsert } from "@/lib/services/wave-stations/catalogue";
import { runPerSource } from "@/lib/services/wave-stations/run-sources";
import { smhiAdapter, smhiLatestUrl } from "@/lib/services/wave-stations/smhi/adapter";
import { mergeSmhiData, parseSmhiStations, type SmhiParameter } from "@/lib/services/wave-stations/smhi/parsers";

jest.mock("node:timers/promises", () => ({ setTimeout: jest.fn().mockResolvedValue(undefined) }));

const dir = path.join(__dirname, "../../../fixtures/smhi-wave-stations");
const json = (name: string): unknown => JSON.parse(readFileSync(path.join(dir, name), "utf8"));
const answers = () => ({
  "1": json("parameter-1-latest-day.json"),
  "8": json("parameter-8-latest-day.json"),
  "9": json("parameter-9-latest-day.json"),
  "10": json("parameter-10-latest-day.json"),
});
const NOW = Date.parse("2026-11-11T05:30:00Z");

describe("SMHI parsers", () => {
  it("lists active wave-height stations from the last 30 days, credited to SMHI and the owner", () => {
    const stations = parseSmhiStations(json("parameter-1-stations.json"), NOW);
    expect(stations.map((s) => [s.sourceStationId, s.name]).sort()).toEqual([
      ["33002", "Huvudskär Ost"],
      ["33003", "Finngrundet"],
      ["33008", "Knolls Grund"],
      ["33015", "Väderöarna 3"],
      ["33033", "Brofjorden"],
    ]);
    const plan = planRegistryUpsert("smhi", stations, [], NOW);
    expect(plan.rows.find((row) => row.id === "smhi:33033")).toMatchObject({
      slug: "brofjorden-33033",
      country_code: "SE",
      license: "CC-BY-4.0",
      attribution: "SMHI (Swedish Meteorological and Hydrological Institute); station owned by Sjöfartsverket",
      has_swell_split: false,
    });
  });

  it("merges the four parameters into one row per station and hour", () => {
    const rows = mergeSmhiData(answers());
    const newest = rows.filter((row) => row.sourceStationId === "33015").at(-1);
    expect(newest).toEqual({
      sourceStationId: "33015",
      observedAt: "2026-11-11T05:00:00.000Z",
      values: {
        wave_height_m: 0.41,
        dominant_period_s: 3.59,
        average_period_s: 3.38,
        // FROM the SW: the open Skagerrak side of the west-coast buoy.
        mean_wave_direction_deg: 233.44,
      },
    });
  });

  it("drops suspect (Y) values and out-of-range numbers", () => {
    const data = answers();
    const hs = data["1"] as { station: Array<{ key: string; value: Array<{ date: number; value: number; quality: string }> }> };
    const station = hs.station.find((s) => s.key === "33015");
    if (!station) throw new Error("fixture missing");
    station.value[station.value.length - 1].quality = "Y";
    station.value[station.value.length - 2].value = -999;
    const rows = mergeSmhiData(data).filter((row) => row.sourceStationId === "33015");
    expect(rows.at(-1)?.values.wave_height_m).toBeUndefined();
    expect(rows.at(-2)?.values.wave_height_m).toBeUndefined();
  });

  it("fails when a unit or parameter changes", () => {
    const wrongUnit = answers();
    (wrongUnit["1"] as { parameter: { unit: string } }).parameter.unit = "cm";
    expect(() => mergeSmhiData(wrongUnit)).toThrow(/unit is "cm"/);
    const swapped = answers();
    swapped["9"] = json("parameter-10-latest-day.json");
    expect(() => mergeSmhiData(swapped)).toThrow(/answer is for 10/);
  });

  it("asks one station-set request per parameter, hourly", () => {
    expect(smhiLatestUrl("1")).toBe(
      "https://opendata-download-ocobs.smhi.se/api/version/latest/parameter/1/station-set/all/period/latest-day/data.json",
    );
    expect(smhiAdapter.latestEveryMinutes).toBe(60);
  });
});

describe("SMHI latest observations", () => {
  const originalFetch = globalThis.fetch;
  const runLatest = () => runPerSource([smhiAdapter], () => smhiAdapter.fetchLatestObservations!());

  function mockParameter(parameter: SmhiParameter, ...responses: Response[]): jest.MockedFunction<typeof fetch> {
    const payloads = new Map(Object.entries(answers()).map(([key, data]) => [smhiLatestUrl(key as SmhiParameter), data]));
    const parameterUrl = smhiLatestUrl(parameter);
    const fetchMock: jest.MockedFunction<typeof fetch> = jest.fn(async (url) => {
      const address = String(url);
      const response = address === parameterUrl ? responses.shift() : undefined;
      if (response) return response;
      if (!payloads.has(address)) throw new Error(`Unexpected URL: ${address}`);
      return Response.json(payloads.get(address));
    });
    globalThis.fetch = fetchMock;
    return fetchMock;
  }

  beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it.each([["10", 404], ["1", 503]] as const)("recovers when parameter %s briefly returns HTTP %i", async (parameter, status) => {
    const fetchMock = mockParameter(parameter, new Response(null, { status }));

    const runs = await runLatest();
    expect(runs).toMatchObject([{ source: "smhi", ok: true }]);
    expect(runs[0]).toHaveProperty("result", mergeSmhiData(answers()));
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.lastCall?.[0]).toBe(smhiLatestUrl(parameter));
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("keeps the available parameters when the average period file still returns HTTP 404", async () => {
    const fetchMock = mockParameter("10", new Response(null, { status: 404 }), new Response(null, { status: 404 }));
    const data = answers();

    const runs = await runLatest();
    expect(runs).toMatchObject([{ source: "smhi", ok: true }]);
    expect(runs[0]).toHaveProperty("result", mergeSmhiData({ "1": data["1"], "8": data["8"], "9": data["9"] }));
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/SMHI \/10\/.*HTTP 404/));
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([["1", 404, 5], ["8", 403, 4]] as const)(
    "fails when parameter %s returns HTTP %i",
    async (parameter, status, calls) => {
      const fetchMock = mockParameter(parameter, new Response(null, { status }), new Response(null, { status }));

      await expect(runLatest()).resolves.toEqual([{
        source: "smhi",
        ok: false,
        error: expect.stringContaining(`HTTP ${status}`),
      }]);
      expect(fetchMock).toHaveBeenCalledTimes(calls);
      expect(console.warn).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledTimes(1);
    },
  );

  it("fails when parameter 8 returns HTTP 503", async () => {
    const fetchMock = mockParameter("8", new Response(null, { status: 503 }), new Response(null, { status: 503 }));

    await expect(runLatest()).resolves.toEqual([{
      source: "smhi",
      ok: false,
      error: expect.stringContaining("HTTP 503"),
      upstreamServerError: true,
    }]);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(console.warn).toHaveBeenCalledWith("[WaveStations] smhi upstream error:", expect.stringContaining("HTTP 503"));
    expect(console.error).not.toHaveBeenCalled();
  });

  it("fails when a secondary parameter returns HTTP 503 and then HTTP 404", async () => {
    const fetchMock = mockParameter("10", new Response(null, { status: 503 }), new Response(null, { status: 404 }));

    await expect(runLatest()).resolves.toEqual([{
      source: "smhi",
      ok: false,
      error: expect.stringContaining("HTTP 503"),
      upstreamServerError: true,
    }]);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(console.warn).toHaveBeenCalledWith("[WaveStations] smhi upstream error:", expect.stringContaining("HTTP 503"));
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed JSON", new Response("{"), /JSON/],
    ["an unexpected unit", Response.json({ parameter: { key: "10", unit: "ms" } }), /unit is "ms", expected "s"/],
  ] as const)("fails when a secondary parameter returns %s", async (_case, response, message) => {
    const fetchMock = mockParameter("10", response);

    await expect(runLatest()).resolves.toEqual([{
      source: "smhi",
      ok: false,
      error: expect.stringMatching(message),
    }]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1);
  });
});
