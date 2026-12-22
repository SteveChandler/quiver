/** @jest-environment node */
import { GET } from "@/app/api/cron/cleanup-camera-relay/route";
import { validateCronRequest } from "@/lib/middleware/api-wrappers";
import { pruneCameraCache, sharedCameraEnabled } from "@/lib/media/shared-camera-cache";

jest.mock("@/lib/middleware/api-wrappers", () => ({ validateCronRequest: jest.fn() }));
jest.mock("@/lib/cron/observability", () => ({ withObservedCron: (_path: string, fn: unknown) => fn }));
jest.mock("@/lib/cron/outcome", () => ({ withCronOutcome: (_config: unknown, fn: () => unknown) => fn() }));
jest.mock("@/lib/media/shared-camera-cache", () => ({
  sharedCameraEnabled: jest.fn(),
  pruneCameraCache: jest.fn(),
}));

describe("camera cleanup", () => {
  const request = new Request("http://localhost/api/cron/cleanup-camera-relay");

  it("requires cron authentication before touching Storage", async () => {
    jest.mocked(validateCronRequest).mockReturnValue(false);
    jest.mocked(sharedCameraEnabled).mockReturnValue(true);
    const response = await GET(request);
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")?.split(/,\s*/)).toContain("no-store");
    expect(pruneCameraCache).not.toHaveBeenCalled();
  });

  it("skips cleanup until the relay is enabled", async () => {
    jest.mocked(validateCronRequest).mockReturnValue(true);
    jest.mocked(sharedCameraEnabled).mockReturnValue(false);
    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, disabled: true });
    expect(pruneCameraCache).not.toHaveBeenCalled();
  });

  it("returns the deletion counts", async () => {
    jest.mocked(validateCronRequest).mockReturnValue(true);
    jest.mocked(sharedCameraEnabled).mockReturnValue(true);
    jest.mocked(pruneCameraCache).mockResolvedValue({ objects: 10, records: 12 });
    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, objects: 10, records: 12 });
    expect(pruneCameraCache).toHaveBeenCalledTimes(1);
  });
});
