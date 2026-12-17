/** @jest-environment node */
import { fetchBulkForecast } from "@/components/map/map-beach-loader";
import { forecastCache } from "@/lib/utils/request-cache";

describe("map forecast recovery", () => {
  const originalFetch = global.fetch;
  beforeEach(() => { forecastCache.clear(); jest.useFakeTimers(); });
  afterEach(() => { global.fetch = originalFetch; jest.useRealTimers(); forecastCache.clear(); });

  it("reuses a successful response without consuming its body or crossing auth scopes", async () => {
    global.fetch = jest.fn(async () => new Response('{"value":1}'));
    expect(await (await fetchBulkForecast("/test", undefined)).json()).toEqual({ value: 1 });
    expect(await (await fetchBulkForecast("/test", undefined)).json()).toEqual({ value: 1 });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await fetchBulkForecast("/test", undefined, () => "user-token");
    expect(global.fetch).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(60_001);
    await fetchBulkForecast("/test", undefined);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it("honors Retry-After, retries once and does not cache throttling", async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "2" } }))
      .mockResolvedValue(new Response('{}'));
    const pending = fetchBulkForecast("/test", undefined);
    await jest.advanceTimersByTimeAsync(1999);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect((await pending).status).toBe(200);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("tries once more after a 503, within 3 s, whatever Retry-After says", async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(new Response("", { status: 503, headers: { "Retry-After": "30" } }))
      .mockResolvedValue(new Response('{"value":2}'));
    const pending = fetchBulkForecast("/test", undefined);
    await jest.advanceTimersByTimeAsync(2999);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(await (await pending).json()).toEqual({ value: 2 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("gives the second 503 back and does not cache it or try a third time", async () => {
    global.fetch = jest.fn().mockImplementation(async () => new Response("", { status: 503 }));
    const pending = fetchBulkForecast("/test", undefined);
    await jest.advanceTimersByTimeAsync(3000);
    expect((await pending).status).toBe(503);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("does not try again after another server error", async () => {
    global.fetch = jest.fn().mockImplementation(async () => new Response("", { status: 500 }));
    expect((await fetchBulkForecast("/test", undefined)).status).toBe(500);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("cancels a cooldown on region change without another request", async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response("", { status: 429, headers: { "Retry-After": "60" } }));
    const controller = new AbortController();
    const pending = fetchBulkForecast("/test", controller.signal);
    await jest.advanceTimersByTimeAsync(1);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
