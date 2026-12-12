/** @jest-environment node */

import { createPublicReadClient } from "@/lib/supabase/server";

describe("createPublicReadClient fetch", () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();

  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    ["fetch failed", new TypeError("fetch failed")],
    ["closed socket", new TypeError("fetch failed", {
      cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
    })],
    ["connection reset", Object.assign(new Error("socket reset"), { code: "ECONNRESET" })],
    ["connection timeout", Object.assign(new Error("connect timed out"), { code: "ETIMEDOUT" })],
    ["Undici connect timeout", Object.assign(new Error("connect timed out"), { code: "UND_ERR_CONNECT_TIMEOUT" })],
  ])("retries a GET after %s", async (_label, failure) => {
    const rows = [{ name: "Test Beach" }];
    fetchMock.mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(new Response(JSON.stringify(rows)));

    const result = await createPublicReadClient().from("beaches").select("name");

    expect(result).toMatchObject({ data: rows, error: null });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("GET");
    const [url, init] = fetchMock.mock.calls[0];
    expect(fetchMock).toHaveBeenNthCalledWith(2, url, { ...init, signal: expect.any(AbortSignal) });
  });

  it("retries a HEAD after a rejected fetch", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const result = await createPublicReadClient().from("beaches").select("name", { head: true });

    expect(result).toMatchObject({ status: 200, error: null });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(["HEAD", "HEAD"]);
  });

  it("returns a POST failure after one attempt", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const result = await createPublicReadClient().from("beaches")
      .insert({ name: "Test Beach", lat: 0, lon: 0, timezone: "UTC" });

    expect(result.error?.message).toBe("TypeError: fetch failed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
  });

  it("returns a write RPC failure after one attempt", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const result = await createPublicReadClient().rpc("refresh_mv_beach_amenities");

    expect(result.error?.message).toBe("TypeError: fetch failed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
  });

  it("returns an HTTP 500 with a database statement timeout after one attempt", async () => {
    const timeout = { code: "57014", message: "canceling statement due to statement timeout" };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(timeout), { status: 500 }));

    const result = await createPublicReadClient().from("beaches").select("name");

    expect(result).toMatchObject({ status: 500, error: timeout });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns the second failure after two attempts", async () => {
    const failure = Object.assign(new Error("connect timed out"), { code: "ETIMEDOUT" });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed")).mockRejectedValue(failure);

    await expect(createPublicReadClient().from("beaches").select("name").throwOnError())
      .rejects.toBe(failure);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns a permanent transport failure after one attempt", async () => {
    const failure = new TypeError("fetch failed", {
      cause: Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" }),
    });
    fetchMock.mockRejectedValue(failure);

    await expect(createPublicReadClient().from("beaches").select("name").throwOnError())
      .rejects.toBe(failure);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
