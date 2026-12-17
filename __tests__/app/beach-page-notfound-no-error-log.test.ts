/**
 * @jest-environment node
 */

import MexicoBeachDetailPage from "@/app/mexico/[region]/[city]/[beachSlug]/page";
import InternationalBeachDetailPage, {
  generateMetadata as generateInternationalMetadata,
} from "@/app/[intent]/[city]/[beachSlug]/[intlBeachSlug]/page";
import { getBeachBySlugOrId } from "@/lib/utils/beach-lookup-utils";
import { getBeachesBySlug } from "@/actions/beach/beach-query-actions";
import { notFound } from "next/navigation";

// The digest Next 16 puts on notFound(); the old NEXT_NOT_FOUND check missed it.
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";

jest.mock("@/lib/utils/beach-lookup-utils", () => ({
  getBeachBySlugOrId: jest.fn(),
}));
jest.mock("@/actions/beach/beach-query-actions", () => ({
  getBeachesBySlug: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    const error = new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    (error as { digest?: string }).digest = "NEXT_HTTP_ERROR_FALLBACK;404";
    throw error;
  }),
  redirect: jest.fn(),
}));

describe("beach pages treat notFound() as a 404, not a runtime error", () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => errorSpy.mockRestore());

  it.each([
    ["page", InternationalBeachDetailPage],
    ["metadata", generateInternationalMetadata],
  ] as const)("propagates a failed slug lookup in the international %s", async (_name, render) => {
    const message = "canceling statement due to statement timeout";
    jest.mocked(getBeachesBySlug).mockResolvedValueOnce({ success: false, error: message });

    await expect(render({
      params: Promise.resolve({
        intent: "australia", city: "new-south-wales", beachSlug: "sydney", intlBeachSlug: "bondi",
      }),
    })).rejects.toThrow(message);
    expect(notFound).not.toHaveBeenCalled();
  });

  it("propagates a rejected lookup in the Mexico page", async () => {
    const error = new Error("Beach lookup failed");
    jest.mocked(getBeachBySlugOrId).mockRejectedValueOnce(error);

    await expect(MexicoBeachDetailPage({
      params: Promise.resolve({ region: "baja-california", city: "rosarito", beachSlug: "k-38" }),
    })).rejects.toBe(error);
    expect(notFound).not.toHaveBeenCalled();
  });

  it("Mexico page rethrows notFound() without logging", async () => {
    (getBeachBySlugOrId as jest.Mock).mockResolvedValue(null);

    await expect(
      MexicoBeachDetailPage({
        params: Promise.resolve({ region: "baja-california", city: "rosarito", beachSlug: "null" }),
      }),
    ).rejects.toMatchObject({ digest: NOT_FOUND_DIGEST });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("International page rethrows notFound() without logging", async () => {
    (getBeachesBySlug as jest.Mock).mockResolvedValue({ success: true, data: [] });

    await expect(
      InternationalBeachDetailPage({
        params: Promise.resolve({
          intent: "mexico",
          city: "baja-california",
          beachSlug: "rosarito",
          intlBeachSlug: "nope",
        }),
      }),
    ).rejects.toMatchObject({ digest: NOT_FOUND_DIGEST });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("International page 404s a stray /api/v1/watch/spots without touching the database", async () => {
    const props = {
      params: Promise.resolve({ intent: "api", city: "v1", beachSlug: "watch", intlBeachSlug: "spots" }),
    };

    await expect(InternationalBeachDetailPage(props)).rejects.toMatchObject({ digest: NOT_FOUND_DIGEST });
    await expect(generateInternationalMetadata(props)).resolves.toMatchObject({ title: "Page Not Found" });
    expect(getBeachesBySlug).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
