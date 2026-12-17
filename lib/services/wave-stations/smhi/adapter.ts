/**
 * Sweden: SMHI oceanographic observations. One station-set "all" file per
 * wave parameter for the last day; values are hourly, so the
 * latest phase runs once an hour. Licence and field notes are in ./parsers.ts.
 */

import { setTimeout as sleep } from "node:timers/promises";
import { WaveStationHttpError } from "../http-error";
import type { SourceObservation, SourceStation, WaveStationSourceAdapter } from "../types";
import { mergeSmhiData, parseSmhiStations, SMHI_PARAMETERS, type SmhiParameter } from "./parsers";

const BASE = "https://opendata-download-ocobs.smhi.se/api/version/latest/parameter";
const REQUEST_TIMEOUT_MS = 20_000;
const LATEST_RETRY_DELAY_MS = 1_000;

async function fetchJson(url: string, retry?: { allowMissing: boolean }): Promise<unknown> {
  const request = (): Promise<Response> =>
    fetch(url, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  let res = await request();
  const firstStatus = res.status;
  if (retry && (res.status === 404 || res.status >= 500)) {
    await sleep(LATEST_RETRY_DELAY_MS);
    res = await request();
  }
  if (res.ok) return res.json();

  // Report a server error from the first attempt even when the retry returns 404.
  const status = firstStatus >= 500 ? firstStatus : res.status;
  const error = new WaveStationHttpError(`SMHI ${url.slice(BASE.length)} failed`, status);
  if (retry?.allowMissing && status === 404) {
    console.warn(`[WaveStations] ${error.message} after retry; skipping optional parameter`);
    return undefined;
  }
  throw error;
}

export function smhiLatestUrl(parameter: SmhiParameter): string {
  return `${BASE}/${parameter}/station-set/all/period/latest-day/data.json`;
}

async function fetchStations(): Promise<SourceStation[]> {
  return parseSmhiStations(await fetchJson(`${BASE}/1.json`), Date.now());
}

async function fetchLatestObservations(): Promise<SourceObservation[]> {
  const parameters = Object.keys(SMHI_PARAMETERS) as SmhiParameter[];
  const answers = await Promise.all(
    parameters.map((parameter) => fetchJson(smhiLatestUrl(parameter), { allowMissing: parameter !== "1" })),
  );
  return mergeSmhiData(Object.fromEntries(parameters.map((parameter, index) => [parameter, answers[index]])));
}

export const smhiAdapter: WaveStationSourceAdapter = {
  source: "smhi",
  latestEveryMinutes: 60,
  fetchStations,
  fetchLatestObservations,
};
