/**
 * Runs one sync job for several sources, so a failing source never stops the
 * others. The cron route reports each source's outcome.
 */

import { WaveStationHttpError } from "./http-error";
import type { WaveStationSource, WaveStationSourceAdapter } from "./types";

export type SourceRun<T> =
  | { source: WaveStationSource; ok: true; result: T }
  | {
      source: WaveStationSource;
      ok: false;
      error: string;
      timedOut?: true;
      upstreamServerError?: true;
      upstreamNetworkError?: true;
    };

const NETWORK_ERROR_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
]);

function isFetchNetworkError(error: unknown): boolean {
  if (!(error instanceof TypeError) || error.message !== "fetch failed") return false;

  const cause: unknown = error.cause;
  return typeof cause === "object" && cause !== null && "code" in cause
    && typeof cause.code === "string" && NETWORK_ERROR_CODES.has(cause.code);
}

export async function runPerSource<T>(
  adapters: readonly WaveStationSourceAdapter[],
  job: (adapter: WaveStationSourceAdapter) => Promise<T>,
): Promise<Array<SourceRun<T>>> {
  return Promise.all(
    adapters.map(async (adapter): Promise<SourceRun<T>> => {
      try {
        return { source: adapter.source, ok: true, result: await job(adapter) };
      } catch (error) {
        const message = error instanceof Error || error instanceof DOMException ? error.message : String(error);
        if ((error instanceof Error || error instanceof DOMException)
          && (error.name === "TimeoutError" || error.name === "AbortError")) {
          console.warn(`[WaveStations] ${adapter.source} timed out:`, message);
          return { source: adapter.source, ok: false, error: message, timedOut: true };
        }
        if (error instanceof WaveStationHttpError && error.status >= 500 && error.status < 600) {
          console.warn(`[WaveStations] ${adapter.source} upstream error:`, message);
          return { source: adapter.source, ok: false, error: message, upstreamServerError: true };
        }
        if (isFetchNetworkError(error)) {
          console.warn(`[WaveStations] ${adapter.source} upstream network error:`, message);
          return { source: adapter.source, ok: false, error: message, upstreamNetworkError: true };
        }
        console.error(`[WaveStations] ${adapter.source} failed:`, message);
        return { source: adapter.source, ok: false, error: message };
      }
    }),
  );
}

/** Sum a number over the sources that succeeded. */
export function sumOk<T>(runs: Array<SourceRun<T>>, pick: (result: T) => number): number {
  return runs.reduce((total, run) => total + (run.ok ? pick(run.result) : 0), 0);
}

/** Source failures excluding timeout, upstream HTTP 5xx, and network warnings. */
export function failedSources<T>(runs: Array<SourceRun<T>>): string | null {
  const failed = runs.filter((run): run is Extract<SourceRun<T>, { ok: false }> =>
    !run.ok && !run.timedOut && !run.upstreamServerError && !run.upstreamNetworkError,
  );
  return failed.length > 0 ? failed.map((run) => `${run.source}: ${run.error}`).join("; ") : null;
}

/**
 * The latest phase runs every 15 minutes. A 30-minute source runs in the
 * :00 and :30 quarters, a 60-minute source in the :00 quarter only.
 */
export function isLatestDue(adapter: Pick<WaveStationSourceAdapter, "latestEveryMinutes">, nowMs: number): boolean {
  const quarterStart = Math.floor(new Date(nowMs).getUTCMinutes() / 15) * 15;
  return quarterStart % adapter.latestEveryMinutes === 0;
}
