/** @jest-environment node */

import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";

const networkFailure = (code: string): TypeError =>
  new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });

describe("createSupabaseServiceRoleClient fetch", () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
  const failure = networkFailure("ECONNRESET");

  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.useRealTimers();
  });

  it.each(["ECONNRESET", "ETIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"])(
    "retries a GET once after %s and preserves the request options",
    async (code) => {
      jest.useFakeTimers();
      const rows = [{ name: "Test Beach" }];
      fetchMock.mockRejectedValueOnce(networkFailure(code))
        .mockResolvedValueOnce(new Response(JSON.stringify(rows)));
      const result = Promise.resolve(createSupabaseServiceRoleClient().from("beaches").select("name"));

      await jest.advanceTimersByTimeAsync(199);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      await expect(result).resolves.toMatchObject({ data: rows, error: null });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [url, init] = fetchMock.mock.calls[0];
      expect(init).toMatchObject({ method: "GET", cache: "no-store" });
      expect(fetchMock).toHaveBeenNthCalledWith(2, url, { ...init, signal: expect.any(AbortSignal) });
    },
  );

  it("retries a HEAD once", async () => {
    fetchMock.mockRejectedValueOnce(failure).mockResolvedValueOnce(new Response(null));

    await expect(createSupabaseServiceRoleClient().from("beaches").select("name", { head: true }))
      .resolves.toMatchObject({ status: 200, error: null });
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(["HEAD", "HEAD"]);
  });

  it("does not retry a POST", async () => {
    fetchMock.mockRejectedValue(failure);

    await expect(createSupabaseServiceRoleClient().from("beaches")
      .insert({ name: "Test Beach", lat: 0, lon: 0, timezone: "UTC" }).throwOnError()).rejects.toBe(failure);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
  });

  it("does not retry an RPC sent as GET", async () => {
    fetchMock.mockRejectedValue(failure);

    await expect(createSupabaseServiceRoleClient().rpc("refresh_mv_beach_amenities", undefined, { get: true })
      .throwOnError()).rejects.toBe(failure);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("GET");
  });

  it("does not retry an HTTP 500", async () => {
    const error = { code: "57014", message: "canceling statement due to statement timeout" };
    fetchMock.mockResolvedValue(new Response(JSON.stringify(error), { status: 500 }));

    await expect(createSupabaseServiceRoleClient().from("beaches").select("name"))
      .resolves.toMatchObject({ status: 500, error });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry with an already-aborted signal", async () => {
    fetchMock.mockRejectedValue(failure);

    await expect(createSupabaseServiceRoleClient().from("beaches").select("name")
      .abortSignal(AbortSignal.abort()).throwOnError()).rejects.toBe(failure);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry when the request aborts during the delay", async () => {
    jest.useFakeTimers();
    const controller = new AbortController();
    fetchMock.mockRejectedValue(failure);
    const result = createSupabaseServiceRoleClient().from("beaches").select("name")
      .abortSignal(controller.signal).throwOnError().then(() => null, (error: unknown) => error);

    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    await jest.advanceTimersByTimeAsync(100);

    await expect(result).resolves.toBe(controller.signal.reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([new TypeError("fetch failed"), networkFailure("CERT_HAS_EXPIRED")])(
    "does not retry a fetch failure without an allowed network cause (%#)",
    async (error) => {
      fetchMock.mockRejectedValue(error);

      await expect(createSupabaseServiceRoleClient().from("beaches").select("name").throwOnError())
        .rejects.toBe(error);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("rethrows the second network failure", async () => {
    const secondFailure = networkFailure("ETIMEDOUT");
    fetchMock.mockRejectedValueOnce(failure).mockRejectedValue(secondFailure);

    await expect(createSupabaseServiceRoleClient().from("beaches").select("name").throwOnError())
      .rejects.toBe(secondFailure);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
