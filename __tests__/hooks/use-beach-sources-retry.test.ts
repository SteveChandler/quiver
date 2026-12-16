import { act, renderHook } from "@testing-library/react";
import { useBeachDetailData } from "@/hooks/use-beach-detail-data";
import { forecastCache } from "@/lib/utils/request-cache";
import { createMockBeach } from "../setup/typed-mocks";

jest.mock("@/context/auth-context", () => ({ useOptionalAuth: () => null }));
jest.mock("@/lib/monitoring/fallback-tracker", () => ({ trackFallback: jest.fn() }));

const requests = jest.fn();
const camera = { camera_url: "https://example.com/stream.m3u8" };

function response(status: number, retryAfter?: string): Response {
  return {
    ok: status === 200, status,
    headers: new Headers(retryAfter === undefined ? {} : { "Retry-After": retryAfter }),
    json: async () => ({ data: { sources: camera } }),
  } as Response;
}

function mount() {
  return renderHook(
    (id: string) => useBeachDetailData({ beachId: id, initialBeach: createMockBeach({ id }) }),
    { initialProps: "first" },
  );
}

async function advance(ms: number): Promise<void> {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}

beforeEach(() => {
  jest.useFakeTimers();
  forecastCache.clear();
  requests.mockReset();
  jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input).endsWith("/sources")) return requests(input, init);
    return { ok: true, headers: new Headers(), json: async () => ({ data: { forecasts: [] } }) } as Response;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  forecastCache.clear();
});

describe("beach detail source recovery", () => {
  it("waits for Retry-After without blocking the beach and recovers on the same visit", async () => {
    requests.mockResolvedValueOnce(response(503, "2")).mockResolvedValueOnce(response(200));
    const { result } = mount();
    await advance(0);
    expect(result.current.loading).toBe(false);
    expect(result.current.sources).toBeNull();
    await advance(1_999);
    expect(requests).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(requests).toHaveBeenCalledTimes(2);
    expect(requests).toHaveBeenLastCalledWith("/api/beaches/first/sources", expect.objectContaining({ cache: "no-store" }));
    expect(result.current.sources).toEqual(camera);
    expect(result.current.errors.sources).toBeNull();
  });

  it("stops after the second 503", async () => {
    requests.mockResolvedValue(response(503, "1"));
    const { result } = mount();
    await advance(0);
    await advance(1_000);
    await advance(30_000);
    expect(requests).toHaveBeenCalledTimes(2);
    expect(result.current.errors.sources).toBe("HTTP 503");
    expect(result.current.sources).toBeNull();
  });

  it.each([[404, "2"], [429, "2"], [503, undefined], [503, "bad"], [503, "300"]] as const)(
    "does not schedule a retry for status %s and delay %s",
    async (status, value) => {
      requests.mockResolvedValue(response(status, value));
      const { result } = mount();
      await advance(0);
      await advance(310_000);
      expect(requests).toHaveBeenCalledTimes(1);
      expect(result.current.errors.sources).toBe("HTTP " + status);
    },
  );

  it("cancels an old retry on a beach change and cleans up on unmount", async () => {
    requests.mockResolvedValue(response(503, "2"));
    const { rerender, unmount } = mount();
    await advance(0);
    rerender("second");
    await advance(0);
    await advance(2_000);
    expect(requests.mock.calls.map(([url]) => url)).toEqual([
      "/api/beaches/first/sources", "/api/beaches/second/sources", "/api/beaches/second/sources",
    ]);
    rerender("third");
    await advance(0);
    unmount();
    await advance(2_000);
    expect(requests).toHaveBeenCalledTimes(4);
  });
});
