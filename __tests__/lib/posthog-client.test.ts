jest.mock("posthog-js", () => ({
  init: jest.fn(),
  capture: jest.fn(),
  identify: jest.fn(),
  opt_in_capturing: jest.fn(),
  opt_out_capturing: jest.fn(),
  reset: jest.fn(),
  __quiverInitialized: false,
}));

import posthog from "posthog-js";
import { applyClientPostHogTrackingStorageEvent, captureClientPostHogEvent, captureClientPostHogEventAfterConsent, captureQueuedClientPostHogSignup, flushQueuedClientPostHogEvents, identifyPostHogUser, initPostHog, isClientPostHogTrackingAllowed, queueClientPostHogSignup, setClientPostHogTrackingAllowed, _resetPostHogClientForTesting } from "@/lib/posthog-client";

describe("posthog-client", () => {
  const originalToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;

  beforeEach(() => {
    jest.clearAllMocks();
    _resetPostHogClientForTesting();
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    window.sessionStorage.removeItem("posthog_signup_pending_new-user");
    window.sessionStorage.removeItem("posthog_signup_captured_new-user");
  });

  afterAll(() => {
    if (originalToken === undefined) {
      delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
    } else {
      process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = originalToken;
    }
  });

  it("only allows live playback tracking with resolved consent and a configured project", () => {
    expect(isClientPostHogTrackingAllowed()).toBe(false);
    setClientPostHogTrackingAllowed(true);
    expect(isClientPostHogTrackingAllowed()).toBe(true);
    setClientPostHogTrackingAllowed(null);
    expect(isClientPostHogTrackingAllowed()).toBe(false);
    setClientPostHogTrackingAllowed(false);
    expect(isClientPostHogTrackingAllowed()).toBe(false);
    delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
    setClientPostHogTrackingAllowed(true);
    expect(isClientPostHogTrackingAllowed()).toBe(false);
  });

  it.each(["production", "preview"])("sends the camera usage properties in %s", (environment) => {
    const env = jest.replaceProperty(process, "env", {
      ...process.env,
      NEXT_PUBLIC_VERCEL_ENV: environment,
    });
    try {
      setClientPostHogTrackingAllowed(true);
      captureClientPostHogEvent("cam_playback", {
        phase: "start",
        playback_id: "playback-1",
        beach_id: "beach-1",
        surface: "beach_detail",
        sequence: 0,
        played_seconds: 1,
      });

      expect(posthog.capture).toHaveBeenCalledTimes(1);
      expect(posthog.capture).toHaveBeenCalledWith(
        "cam_playback",
        expect.objectContaining({ phase: "start", platform: "web", environment }),
      );
    } finally {
      env.restore();
    }
  });

  it("fails closed before analytics consent is known", () => {
    expect(initPostHog()).toBe(false);

    captureClientPostHogEvent("beach_view");
    identifyPostHogUser("user-123");

    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
    expect(posthog.identify).not.toHaveBeenCalled();
  });

  it("keeps capture and identity disabled after an explicit opt-out", () => {
    setClientPostHogTrackingAllowed(false);

    captureClientPostHogEvent("beach_view");
    identifyPostHogUser("user-123");

    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
    expect(posthog.identify).not.toHaveBeenCalled();
  });

  it("queues operational events until authenticated consent is allowed", () => {
    expect(
      captureClientPostHogEventAfterConsent("home_discovery_request", {
        request_number: 1,
      }),
    ).toBe(true);
    expect(posthog.capture).not.toHaveBeenCalled();

    setClientPostHogTrackingAllowed(true);
    expect(posthog.capture).not.toHaveBeenCalled();
    expect(flushQueuedClientPostHogEvents()).toBe(1);
    expect(posthog.capture).toHaveBeenCalledWith(
      "home_discovery_request",
      expect.objectContaining({ request_number: 1 }),
      { timestamp: expect.any(Date) },
    );
  });

  it("queues events fired before consent resolves with their original page and time", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-10-06T12:00:00.000Z"));
    window.history.pushState({}, "", "/beach/blacks?ref=hero");

    try {
      expect(captureClientPostHogEvent("beach_view", { beach_id: "beach-1" })).toBe(true);
      expect(posthog.capture).not.toHaveBeenCalled();

      window.history.pushState({}, "", "/plans");
      jest.setSystemTime(new Date("2026-10-06T12:00:02.000Z"));
      setClientPostHogTrackingAllowed(true);
      expect(flushQueuedClientPostHogEvents()).toBe(1);

      expect(posthog.capture).toHaveBeenCalledWith(
        "beach_view",
        expect.objectContaining({
          beach_id: "beach-1",
          pathname: "/beach/blacks",
          $pathname: "/beach/blacks",
          $current_url: expect.stringContaining("/beach/blacks?ref=hero"),
        }),
        { timestamp: new Date("2026-10-06T12:00:00.000Z") },
      );
    } finally {
      jest.useRealTimers();
      window.history.pushState({}, "", "/");
    }
  });

  it("drops events queued before consent when consent resolves false", () => {
    captureClientPostHogEvent("beach_view", { beach_id: "beach-1" });

    setClientPostHogTrackingAllowed(false);
    setClientPostHogTrackingAllowed(true);

    expect(flushQueuedClientPostHogEvents()).toBe(0);
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("identifies with stable person properties only", () => {
    setClientPostHogTrackingAllowed(true);
    identifyPostHogUser("user-123", {
      provider: "email",
      email_domain: "example.com",
    });

    expect(posthog.identify).toHaveBeenCalledWith("user-123", {
      provider: "email",
      email_domain: "example.com",
    });
  });

  it("discards queued operational events when consent is denied", () => {
    captureClientPostHogEventAfterConsent("home_discovery_request", {
      request_number: 1,
    });

    setClientPostHogTrackingAllowed(false);
    setClientPostHogTrackingAllowed(true);

    expect(flushQueuedClientPostHogEvents()).toBe(0);
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("captures SDK pageviews and pageleaves for PostHog web analytics", () => {
    setClientPostHogTrackingAllowed(true);

    expect(posthog.init).toHaveBeenCalledTimes(1);
    expect(posthog.init).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({
        capture_pageview: "history_change",
        capture_pageleave: true,
      }),
    );
  });

  it("enables capture only after explicit consent and disables autocapture", () => {
    setClientPostHogTrackingAllowed(true);
    expect(initPostHog()).toBe(true);
    captureClientPostHogEvent("beach_view", { beach_id: "beach-1" });
    identifyPostHogUser("user-123", { provider: "email" });

    expect(posthog.init).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({
        autocapture: false,
      }),
    );
    expect(posthog.opt_in_capturing).toHaveBeenCalled();
    expect(posthog.opt_in_capturing).toHaveBeenCalledTimes(1);
    expect(posthog.opt_in_capturing).toHaveBeenCalledWith({
      captureEventName: false,
    });
    expect(posthog.capture).toHaveBeenCalledWith(
      "beach_view",
      expect.objectContaining({ beach_id: "beach-1" }),
    );
    expect(posthog.identify).toHaveBeenCalledWith(
      "user-123",
      expect.objectContaining({ provider: "email" }),
    );
  });

  it("actively opts out while authenticated consent is unresolved", () => {
    setClientPostHogTrackingAllowed(true);
    jest.clearAllMocks();

    setClientPostHogTrackingAllowed(null);
    captureClientPostHogEvent("beach_view");

    expect(posthog.opt_out_capturing).toHaveBeenCalledTimes(1);
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("keeps the in-memory gate denied when the PostHog opt-out throws", () => {
    setClientPostHogTrackingAllowed(true);
    jest.clearAllMocks();
    (posthog.opt_out_capturing as jest.Mock).mockImplementationOnce(() => {
      throw new Error("SDK unavailable");
    });

    expect(() => setClientPostHogTrackingAllowed(false)).not.toThrow();
    captureClientPostHogEvent("beach_view");

    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("opts in once when initialization succeeds on a later retry", () => {
    (posthog.init as jest.Mock).mockImplementationOnce(() => {
      throw new Error("SDK unavailable");
    });

    expect(() => setClientPostHogTrackingAllowed(true)).not.toThrow();
    expect(posthog.opt_in_capturing).not.toHaveBeenCalled();

    captureClientPostHogEvent("beach_view");

    expect(posthog.opt_in_capturing).toHaveBeenCalledTimes(1);
    expect(posthog.capture).toHaveBeenCalledTimes(1);
  });

  it("applies an opt-out saved in another browser tab", () => {
    setClientPostHogTrackingAllowed(true);
    identifyPostHogUser("user-123");
    jest.clearAllMocks();

    applyClientPostHogTrackingStorageEvent({
      key: "quiver_posthog_tracking_denied_v1",
      newValue: "true",
    } as StorageEvent);
    captureClientPostHogEvent("beach_view");

    expect(posthog.reset).toHaveBeenCalledTimes(1);
    expect(posthog.opt_out_capturing).toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
  });

  it("delays and deduplicates the signup conversion until consent is allowed", () => {
    queueClientPostHogSignup("new-user", "google");

    captureQueuedClientPostHogSignup("new-user");
    expect(posthog.capture).not.toHaveBeenCalled();
    expect(
      window.sessionStorage.getItem("posthog_signup_captured_new-user"),
    ).toBeNull();

    setClientPostHogTrackingAllowed(true);
    captureQueuedClientPostHogSignup("new-user");
    captureQueuedClientPostHogSignup("new-user");

    expect(posthog.capture).toHaveBeenCalledTimes(1);
    expect(posthog.capture).toHaveBeenCalledWith(
      "user_signed_up",
      expect.objectContaining({ provider: "google" }),
    );
    expect(
      window.sessionStorage.getItem("posthog_signup_captured_new-user"),
    ).toBe("true");
    expect(
      window.sessionStorage.getItem("posthog_signup_pending_new-user"),
    ).toBeNull();
  });
});
