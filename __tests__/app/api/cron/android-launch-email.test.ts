/** @jest-environment node */
const mockRun = jest.fn();
jest.mock("@/lib/email/android-launch-dispatcher", () => ({ runAndroidLaunchEmail: (...args: unknown[]) => mockRun(...args) }));
jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn(), captureMessage: jest.fn() }));
import { GET } from "@/app/api/cron/android-launch-email/route";

const originalSecret = process.env.CRON_SECRET;
const request = (mode: string | null, secret = "test-cron-secret"): Request =>
  new Request(`http://localhost/api/cron/android-launch-email${mode ? `?mode=${mode}` : ""}`, { headers: { authorization: `Bearer ${secret}` } });

beforeEach(() => { jest.resetAllMocks(); process.env.CRON_SECRET = "test-cron-secret"; });
afterAll(() => { process.env.CRON_SECRET = originalSecret; });

it("rejects a request without the cron secret", async () => {
  const response = await GET(request("live", "wrong"));
  expect(response.status).toBe(401);
  expect(mockRun).not.toHaveBeenCalled();
});

it.each([null, "send", "LIVE"])("requires an explicit mode (%s)", async mode => {
  expect((await GET(request(mode))).status).toBe(400);
  expect(mockRun).not.toHaveBeenCalled();
});

it("dry-run and live map to the dispatcher mode", async () => {
  mockRun.mockResolvedValue({ status: "disabled", accepted: 0 });
  const live = await GET(request("live"));
  expect(live.status).toBe(200);
  expect(await live.json()).toEqual({ status: "disabled", accepted: 0 });
  mockRun.mockResolvedValue({ mode: "dry_run", accepted: 0 });
  expect((await GET(request("dry-run"))).status).toBe(200);
  expect(mockRun.mock.calls).toEqual([[false], [true]]);
});

it("an unknown handoff returns 503", async () => {
  mockRun.mockResolvedValue({ status: "attention", accepted: 0 });
  expect((await GET(request("live"))).status).toBe(503);
});

it("a run error returns 503 with its message, never a success body", async () => {
  mockRun.mockRejectedValue(new Error("Lifecycle storage failed: claim_android_launch_email"));
  const response = await GET(request("live"));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Android launch run failed", error_message: "Lifecycle storage failed: claim_android_launch_email" });
});
