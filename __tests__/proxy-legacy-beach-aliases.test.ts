/** @jest-environment node */
/**
 * Legacy beach alias redirects, exercised through the real proxy entry point
 * with the real SEO redirect handler (no handler mock).
 */

import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { handleSeoRedirect } from "@/lib/middleware/seo-redirect-handler";

jest.mock("@/lib/middleware/auth-validator");
jest.mock("@/lib/middleware/admin-checker");
jest.mock("@supabase/ssr", () => ({
  createServerClient: jest.fn(() => ({
    auth: {
      getUser: jest.fn().mockResolvedValue({ data: { user: null }, error: null }),
    },
  })),
}));
jest.mock("@/lib/attribution", () => ({
  parseUTMParams: jest.fn(() => ({})),
  parseAttributionFromRequestCookies: jest.fn(() => null),
  generateAttributionCookieHeaders: jest.fn(() => []),
}));
jest.mock("@/lib/location/ip-location", () => ({
  extractIPLocation: jest.fn(() => null),
  serializeIPLocation: jest.fn(() => ""),
  getIPLocationCookieName: jest.fn(() => "ip_location"),
}));

const ORIGIN = "https://www.quiversurf.app";

const ALIASES: Array<[string, string]> = [
  ["/ca/venice/venice-breakwater-venice-ca", "/ca/venice/venice-breakwater-los-angeles-ca"],
  ["/ca/manhattan-beach/el-porto-manhattan-beach-ca", "/ca/manhattan-beach/el-porto-manhattan"],
  ["/ca/manhattan-beach/el-porto", "/ca/manhattan-beach/el-porto-manhattan"],
  ["/beach/el-porto", "/ca/manhattan-beach/el-porto-manhattan"],
  ["/ca/hermosa-beach/hermosa-beach-pier", "/ca/hermosa-beach/hermosa-beach-pier-hermosa-beach-ca"],
  [
    "/ca/manhattan-beach/manhattan-beach-pier",
    "/ca/manhattan-beach/manhattan-beach-pier-manhattan-beach-ca",
  ],
  [
    "/beach/playa-san-pedro",
    "/mexico/baja-california-sur/el-pescadero/playa-las-palmas-palm-beach",
  ],
  [
    "/mexico/baja-california-sur/todos-santos/playa-san-pedro",
    "/mexico/baja-california-sur/el-pescadero/playa-las-palmas-palm-beach",
  ],
  [
    "/mexico/baja-california-sur/todos-santos/playa-san-pedro/tides",
    "/mexico/baja-california-sur/el-pescadero/playa-las-palmas-palm-beach/tides",
  ],
  [
    "/mexico/baja-california-sur/todos-santos/playa-san-pedro/water-temp",
    "/mexico/baja-california-sur/el-pescadero/playa-las-palmas-palm-beach/water-temp",
  ],
];

const DESTINATIONS = Array.from(new Set(ALIASES.map(([, to]) => to)));

function request(pathWithQuery: string): NextRequest {
  return new NextRequest(`${ORIGIN}${pathWithQuery}`, {
    headers: { host: "www.quiversurf.app" },
  });
}

describe("legacy beach alias redirects via proxy", () => {
  it.each(ALIASES)("301 redirects %s to %s", async (from, to) => {
    const response = await proxy(request(from));

    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`${ORIGIN}${to}`);
  });

  it.each(ALIASES)("preserves the query string and UTMs for %s", async (from, to) => {
    const query = "?utm_source=newsletter&utm_medium=email&utm_campaign=dec&ref=a%20b";
    const response = await proxy(request(`${from}${query}`));

    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`${ORIGIN}${to}${query}`);
  });

  it.each(DESTINATIONS)("does not redirect the canonical destination %s", async (to) => {
    const response = await proxy(request(`${to}?utm_source=x`));

    expect(response.status).not.toBe(301);
    expect(response.status).not.toBe(308);
    expect(response.headers.get("location")).toBeNull();
    expect(handleSeoRedirect(to)).toEqual({ redirect: false });
  });

  it.each(ALIASES)("reaches %s in one hop with no chain or loop", (from) => {
    const first = handleSeoRedirect(from);
    expect(first.redirect).toBe(true);
    expect(first.url).not.toBe(from);
    expect(handleSeoRedirect(first.url as string)).toEqual({ redirect: false });
  });

  it.each([
    "/beach/el-porto-typo",
    "/ca/manhattan-beach/el-portoo",
    "/ca/venice/el-porto",
    "/ca/hermosa-beach/hermosa-beach-pier/extra-not-a-subpage",
    "/beach/venice-breakwater-venice-ca",
    "/ca/manhattan-beach/el-porto/tides",
  ])("does not alias the unlisted path %s", async (path) => {
    expect(handleSeoRedirect(path)).toEqual({ redirect: false });
  });

  it("leaves /beach/{slug} for real slugs to the page route (tourmaline 308 path)", async () => {
    const response = await proxy(request("/beach/tourmaline?utm_source=x"));

    expect(response.status).not.toBe(301);
    expect(response.headers.get("location")).toBeNull();
  });
});
