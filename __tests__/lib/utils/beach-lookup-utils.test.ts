jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachesBySlugFromDb: jest.fn(),
  getBeachByIdFromDb: jest.fn(),
}));

import {
  getBeachByIdFromDb,
  getBeachesBySlugFromDb,
} from "@/lib/services/beach-query-service";
import { getBeachBySlugOrId } from "@/lib/utils/beach-lookup-utils";

const bySlug = getBeachesBySlugFromDb as jest.Mock;
const byId = getBeachByIdFromDb as jest.Mock;

describe("getBeachBySlugOrId", () => {
  beforeEach(() => {
    bySlug.mockReset();
    byId.mockReset();
  });

  it("groups HTML timeouts across slugs and keeps only the title status in the cause", async () => {
    bySlug.mockResolvedValue({
      success: false,
      error: "<!DOCTYPE html><html><head><title>supabase.co | 522: Connection timed out</title></head><body>Cloudflare Ray ID: 123</body></html>",
    });

    for (const slug of ["bandon", "old-orchard-beach"]) {
      await expect(getBeachBySlugOrId(slug)).rejects.toMatchObject({
        message: "Beach lookup failed: supabase 522",
        cause: { slug, detail: "522: Connection timed out" },
      });
    }
    expect(byId).not.toHaveBeenCalled();
  });

  it("throws on another query error without including its dynamic detail in the message", async () => {
    const detail = 'invalid input syntax near "bandon"';
    bySlug.mockResolvedValue({ success: false, error: detail });

    await expect(getBeachBySlugOrId("bandon")).rejects.toMatchObject({
      message: "Beach lookup failed: database query failed",
      cause: { slug: "bandon", detail },
    });
    expect(byId).not.toHaveBeenCalled();
  });

  it.each([
    ["<!DOCTYPE html><html><body>Proxy failure</body></html>", "unexpected HTML response"],
    ["Could not query the database for the schema cache", "PostgREST schema cache unavailable"],
  ])("groups the upstream failure %s", async (error, reason) => {
    bySlug.mockResolvedValue({ success: false, error });

    await expect(getBeachBySlugOrId("bandon")).rejects.toThrow(`Beach lookup failed: ${reason}`);
    expect(byId).not.toHaveBeenCalled();
  });

  it("returns null when the slug and id lookups find nothing", async () => {
    bySlug.mockResolvedValue({ success: true, data: [] });
    byId.mockResolvedValue({ success: false, error: "invalid input syntax for type uuid" });

    await expect(getBeachBySlugOrId("no-such-beach")).resolves.toBeNull();
  });

  it("returns the slug match", async () => {
    const beach = { id: "b1", slug: "bandon", lat: 43.1, lon: -124.4 };
    bySlug.mockResolvedValue({ success: true, data: [beach] });

    await expect(getBeachBySlugOrId("bandon")).resolves.toEqual(beach);
  });
});
