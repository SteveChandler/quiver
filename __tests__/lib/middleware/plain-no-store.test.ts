/**
 * @jest-environment node
 */
import { NextRequest, NextResponse } from "next/server";

import {
  jsonPlainNoStore,
  withPlainNoStore,
} from "@/lib/middleware/api-wrappers/cache-wrappers";

// Real next/server (node environment), so this pins the wire shape that the
// Apple recovery and recommendation-hold routes send in production.
describe("plain no-store helpers", () => {
  it("withPlainNoStore overrides only Cache-Control, to exactly no-store", async () => {
    const wrapped = withPlainNoStore(async () =>
      NextResponse.json(
        { ok: true },
        {
          status: 418,
          headers: { "Cache-Control": "public, max-age=60", "X-Extra": "kept" },
        },
      ),
    );

    const response = await wrapped(
      new NextRequest("http://localhost:3000/api/x", { method: "POST" }),
    );

    expect(response.status).toBe(418);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Extra")).toBe("kept");
    expect([...response.headers.keys()].sort()).toEqual([
      "cache-control",
      "content-type",
      "x-extra",
    ]);
    expect(await response.text()).toBe('{"ok":true}');
  });

  it("jsonPlainNoStore sends status, JSON body and exactly no-store", async () => {
    const created = jsonPlainNoStore({ status: "unavailable" }, 503);
    expect(created.status).toBe(503);
    expect([...created.headers.entries()].sort()).toEqual([
      ["cache-control", "no-store"],
      ["content-type", "application/json"],
    ]);
    expect(await created.text()).toBe('{"status":"unavailable"}');

    const defaulted = jsonPlainNoStore({ success: true });
    expect(defaulted.status).toBe(200);
    expect(defaulted.headers.get("Cache-Control")).toBe("no-store");
  });
});
