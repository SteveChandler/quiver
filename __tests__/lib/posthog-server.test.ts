/**
 * @jest-environment node
 */

import type { PostHogOptions } from "posthog-node";

var mockCapture = jest.fn(async (_event: unknown) => undefined);
var mockPostHogConstructor = jest.fn();

function mockPostHogClass(...args: unknown[]) {
  return mockPostHogConstructor(...args) ?? {
    captureImmediate: mockCapture,
    on: jest.fn(),
  };
}

jest.mock("posthog-node", () => ({
  __esModule: true,
  PostHog: mockPostHogClass,
}));

import { capturePostHogEvent, _resetPostHogServerClientForTesting } from "@/lib/posthog-server";

describe("posthog-server", () => {
  const originalToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  const originalHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;
  const originalVercelEnv = process.env.VERCEL_ENV;

  beforeEach(() => {
    jest.clearAllMocks();
    _resetPostHogServerClientForTesting();
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    process.env.NEXT_PUBLIC_POSTHOG_HOST = "https://us.i.posthog.com";
    process.env.VERCEL_ENV = "production";
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = originalToken;
    process.env.NEXT_PUBLIC_POSTHOG_HOST = originalHost;
    process.env.VERCEL_ENV = originalVercelEnv;
  });

  it("does nothing without a token", async () => {
    delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;

    await capturePostHogEvent({
      distinctId: "user-123",
      event: "invite_generated",
    });

    expect(mockPostHogConstructor).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it("sends a single alert_created event before capture resolves", async () => {
    const { PostHog } = jest.requireActual<typeof import("posthog-node")>("posthog-node");
    const fetch = jest.fn<Promise<Response>, [string, { body?: unknown }]>(async () =>
      new Response(null, { status: 200 }),
    );
    mockPostHogConstructor.mockImplementationOnce((token: string, options: PostHogOptions) =>
      new PostHog(token, { ...options, fetch, disableCompression: true }),
    );

    await capturePostHogEvent({
      distinctId: "user-123",
      event: "alert_created",
      uuid: "30000000-0000-4000-8000-000000000001",
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetch.mock.calls[0][1].body)).batch).toEqual([
      expect.objectContaining({
        distinct_id: "user-123",
        event: "alert_created",
        uuid: "30000000-0000-4000-8000-000000000001",
      }),
    ]);
  });

  it("uses a shared client and standard properties", async () => {
    await capturePostHogEvent({
      distinctId: "user-123",
      event: "invite_generated",
      properties: { source: "profile" },
    });
    await capturePostHogEvent({
      distinctId: "user-123",
      event: "invite_consumed",
    });

    expect(mockPostHogConstructor).toHaveBeenCalledTimes(1);
    expect(mockPostHogConstructor).toHaveBeenCalledWith("phc_test", {
      host: "https://us.i.posthog.com",
    });
    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: "user-123",
      event: "invite_generated",
      properties: {
        app: "quiver-web",
        platform: "server",
        environment: "production",
        source: "profile",
      },
    });
    expect(mockCapture).toHaveBeenCalledTimes(2);
  });

  it("passes through an explicit timestamp and uuid for idempotent events", async () => {
    const timestamp = new Date("2026-10-08T12:00:00.000Z");

    await capturePostHogEvent({
      distinctId: "user-123",
      event: "trial_started",
      timestamp,
      uuid: "30000000-0000-4000-8000-000000000001",
    });

    expect(mockCapture).toHaveBeenCalledWith(
      expect.objectContaining({
        timestamp,
        uuid: "30000000-0000-4000-8000-000000000001",
      }),
    );
  });

  it("omits timestamp and uuid when they are not provided", async () => {
    await capturePostHogEvent({ distinctId: "user-123", event: "invite_consumed" });

    const payload = mockCapture.mock.calls[0][0];
    expect(payload).not.toHaveProperty("timestamp");
    expect(payload).not.toHaveProperty("uuid");
  });

  it("swallows capture failures", async () => {
    mockCapture.mockRejectedValueOnce(new Error("posthog unavailable"));

    await expect(
      capturePostHogEvent({
        distinctId: "user-123",
        event: "notification_delivery_attempt",
      })
    ).resolves.toBeUndefined();
  });

  it("reports a failed send through the client error listener", async () => {
    const { PostHog } = jest.requireActual<typeof import("posthog-node")>("posthog-node");
    const fetch = jest.fn(async () => {
      throw new Error("network down");
    });
    mockPostHogConstructor.mockImplementationOnce((token: string, options: PostHogOptions) =>
      new PostHog(token, { ...options, fetch, fetchRetryCount: 0, disableCompression: true }),
    );
    const env = process.env as Record<string, string | undefined>;
    const originalNodeEnv = env.NODE_ENV;
    env.NODE_ENV = "development";
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      await expect(
        capturePostHogEvent({ distinctId: "user-123", event: "alert_created" }),
      ).resolves.toBeUndefined();

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith("[PostHog] Server capture failed:", expect.anything());
    } finally {
      env.NODE_ENV = originalNodeEnv;
      warn.mockRestore();
    }
  });
});
