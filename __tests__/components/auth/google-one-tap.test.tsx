import { act, render } from "@testing-library/react";

import { expectConsoleErrors } from "@/__tests__/setup/test-utils";
import { GoogleOneTap } from "@/components/auth/google-one-tap";
import { useAuth } from "@/context/auth-context";
import {
  trackSignupStarted,
  trackSignupSuccess,
  trackSignupFailed,
  trackLoginSuccess,
  clearSignupFlow,
} from "@/lib/analytics/auth-events";
import { useRoutePathname } from "@/hooks/use-route-pathname";
import { reloadAfterOneTap } from "@/lib/auth/one-tap-reload";
import { createClient } from "@/lib/supabase/client";
import { safeGetItem, safeSetItem } from "@/lib/utils/safe-storage";

jest.mock("@/context/auth-context", () => ({
  useAuth: jest.fn(),
}));

jest.mock("@/hooks/use-route-pathname", () => ({
  useRoutePathname: jest.fn(),
}));

jest.mock("@/lib/supabase/client", () => ({
  createClient: jest.fn(),
}));

jest.mock("@/lib/analytics/auth-events", () => ({
  trackAuthMethodSelected: jest.fn(),
  trackAuthProviderSelected: jest.fn(),
  trackSignupStarted: jest.fn(),
  trackSignupSuccess: jest.fn(),
  trackSignupFailed: jest.fn(),
  trackLoginSuccess: jest.fn(),
  clearSignupFlow: jest.fn(),
}));

jest.mock("@/lib/auth/one-tap-reload", () => ({
  reloadAfterOneTap: jest.fn(),
}));

jest.mock("@/lib/utils/safe-storage", () => ({
  safeGetItem: jest.fn(),
  safeSetItem: jest.fn(),
}));

type GoogleCredentialResponse = {
  credential: string;
  select_by: string;
};

type GoogleCredentialCallback = (
  response: GoogleCredentialResponse,
) => void | Promise<void>;

type GoogleOneTapConfig = {
  callback: GoogleCredentialCallback;
};

describe("GoogleOneTap", () => {
  let originalGoogle: Window["google"];
  let originalClientId: string | undefined;
  let originalLocalhostOverride: string | undefined;
  let credentialCallback: GoogleCredentialCallback | undefined;
  let initialize: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();

    originalGoogle = window.google;
    originalClientId = process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    originalLocalhostOverride =
      process.env.NEXT_PUBLIC_ENABLE_GOOGLE_ONE_TAP_LOCALHOST;
    process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID = "test-google-client-id";
    process.env.NEXT_PUBLIC_ENABLE_GOOGLE_ONE_TAP_LOCALHOST = "true";

    (useAuth as jest.Mock).mockReturnValue({ user: null, isLoading: false });
    (useRoutePathname as jest.Mock).mockReturnValue("/");
    (safeGetItem as jest.Mock).mockReturnValue(null);
    (trackSignupStarted as jest.Mock).mockReturnValue({
      flow_id: "test-flow-id",
      provider: "google",
      source: "google_one_tap",
      redirect_state: "inline",
      started_at: Date.now(),
    });

    initialize = jest.fn((config: GoogleOneTapConfig) => {
      credentialCallback = config.callback;
    });
    window.google = {
      accounts: {
        id: {
          initialize,
          prompt: jest.fn(),
          cancel: jest.fn(),
          disableAutoSelect: jest.fn(),
        },
      },
    };

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    document.head.appendChild(script);
  });

  afterEach(() => {
    document.head.innerHTML = "";
    window.google = originalGoogle;

    if (originalClientId === undefined) {
      delete process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    } else {
      process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID = originalClientId;
    }
    if (originalLocalhostOverride === undefined) {
      delete process.env.NEXT_PUBLIC_ENABLE_GOOGLE_ONE_TAP_LOCALHOST;
    } else {
      process.env.NEXT_PUBLIC_ENABLE_GOOGLE_ONE_TAP_LOCALHOST =
        originalLocalhostOverride;
    }

    jest.useRealTimers();
  });

  it("does not request a Google credential on localhost by default", async () => {
    delete process.env.NEXT_PUBLIC_ENABLE_GOOGLE_ONE_TAP_LOCALHOST;

    render(<GoogleOneTap />);

    await act(async () => {
      jest.advanceTimersByTime(3000);
    });

    expect(initialize).not.toHaveBeenCalled();
    expect(window.google?.accounts.id.prompt).not.toHaveBeenCalled();
  });

  it("uses a stable error code for persisted One Tap token exchange failures", async () => {
    const signInWithIdToken = jest.fn().mockResolvedValue({
      data: {},
      error: new Error("raw provider failure details"),
    });
    (createClient as jest.Mock).mockReturnValue({
      auth: { signInWithIdToken },
    });

    render(<GoogleOneTap />);

    await act(async () => {
      jest.advanceTimersByTime(3000);
    });

    const callback = credentialCallback;
    if (!callback) {
      throw new Error("Google One Tap credential callback was not initialized");
    }

    await act(async () => {
      await callback({
        credential: "mock-google-jwt",
        select_by: "user",
      });
    });
    expectConsoleErrors([/\[google-one-tap\] signInWithIdToken error/]);

    expect(signInWithIdToken).toHaveBeenCalledWith({
      provider: "google",
      token: "mock-google-jwt",
    });
    expect(trackSignupFailed).toHaveBeenCalledWith({
      method: "google",
      error_type: "token_exchange_failed",
      source: "google_one_tap",
      flow_id: "test-flow-id",
      started_at: expect.any(Number),
    });
    expect(JSON.stringify((trackSignupFailed as jest.Mock).mock.calls)).not.toContain(
      "raw provider failure",
    );
  });

  it("emits the canonical signup outcome for a new One Tap user", async () => {
    const signInWithIdToken = jest.fn().mockResolvedValue({
      data: { user: { created_at: new Date().toISOString() } },
      error: null,
    });
    (createClient as jest.Mock).mockReturnValue({
      auth: { signInWithIdToken },
    });

    render(<GoogleOneTap />);
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    if (!credentialCallback) {
      throw new Error("Google One Tap credential callback was not initialized");
    }

    await act(async () => {
      await credentialCallback?.({ credential: "mock-google-jwt", select_by: "user" });
    });

    expect(trackSignupSuccess).toHaveBeenCalledWith({
      method: "google",
      requires_verification: false,
      source: "google_one_tap",
      flow_id: "test-flow-id",
      started_at: expect.any(Number),
    });
    // A new account gets the onboarding dialog, as /auth/callback gives it.
    expect(reloadAfterOneTap).toHaveBeenCalledTimes(1);
    expect(reloadAfterOneTap).toHaveBeenCalledWith(true);
  });

  it("records unexpected One Tap failures as signup failures", async () => {
    const signInWithIdToken = jest.fn().mockRejectedValue(new Error("network down"));
    (createClient as jest.Mock).mockReturnValue({
      auth: { signInWithIdToken },
    });

    render(<GoogleOneTap />);
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    if (!credentialCallback) {
      throw new Error("Google One Tap credential callback was not initialized");
    }

    await act(async () => {
      await credentialCallback?.({ credential: "mock-google-jwt", select_by: "user" });
    });
    expectConsoleErrors([/\[google-one-tap\] Unexpected error/]);

    expect(trackSignupFailed).toHaveBeenCalledWith({
      method: "google",
      error_type: "unexpected_error",
      source: "google_one_tap",
      flow_id: "test-flow-id",
      started_at: expect.any(Number),
    });
  });

  it("reconciles a returning One Tap user as login with the correlated flow", async () => {
    const signInWithIdToken = jest.fn().mockResolvedValue({
      data: { user: { created_at: "2020-01-01T00:00:00.000Z" } },
      error: null,
    });
    (createClient as jest.Mock).mockReturnValue({
      auth: { signInWithIdToken },
    });

    render(<GoogleOneTap />);
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    if (!credentialCallback) {
      throw new Error("Google One Tap credential callback was not initialized");
    }

    await act(async () => {
      await credentialCallback?.({ credential: "mock-google-jwt", select_by: "user" });
    });

    expect(trackSignupStarted).toHaveBeenCalledWith("google", expect.objectContaining({
      source: "google_one_tap",
      redirect_state: "inline",
    }));
    expect(reloadAfterOneTap).toHaveBeenCalledWith(false);
    expect(trackLoginSuccess).toHaveBeenCalledWith({
      method: "google",
      duration_ms: expect.any(Number),
      source: "google_one_tap",
      flow_id: "test-flow-id",
      redirect_state: "completed",
      started_at: expect.any(Number),
    });
    expect(clearSignupFlow).toHaveBeenCalledTimes(1);
    expect(clearSignupFlow).toHaveBeenCalledWith("test-flow-id");
  });

  describe("phone guest home page", () => {
    const IPHONE_UA =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    const ANDROID_UA =
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    const DESKTOP_UA =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    let userAgent: jest.SpyInstance<string, []>;

    beforeEach(() => {
      userAgent = jest.spyOn(window.navigator, "userAgent", "get");
    });

    afterEach(() => {
      userAgent.mockRestore();
    });

    function visit(path: string): void {
      (useRoutePathname as jest.Mock).mockReturnValue(path);
    }

    function prompt(): jest.Mock {
      return window.google?.accounts.id.prompt as jest.Mock;
    }

    function cancel(): jest.Mock {
      return window.google?.accounts.id.cancel as jest.Mock;
    }

    async function passDelay(): Promise<void> {
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
    }

    it.each([
      ["iPhone", IPHONE_UA],
      ["Android", ANDROID_UA],
    ])("does not prompt on / (%s)", async (_name, ua) => {
      userAgent.mockReturnValue(ua);
      visit("/");

      render(<GoogleOneTap />);
      await passDelay();

      expect(initialize).not.toHaveBeenCalled();
      expect(prompt()).not.toHaveBeenCalled();
    });

    it.each([
      ["a phone on another page", IPHONE_UA, "/map"],
      ["desktop on /", DESKTOP_UA, "/"],
    ])("prompts for %s", async (_name, ua, path) => {
      userAgent.mockReturnValue(ua);
      visit(path);

      render(<GoogleOneTap />);
      await passDelay();

      expect(prompt()).toHaveBeenCalledTimes(1);
    });

    it("prompts after a phone visitor goes from / to another page", async () => {
      userAgent.mockReturnValue(IPHONE_UA);
      visit("/");
      const { rerender } = render(<GoogleOneTap />);
      await passDelay();
      expect(prompt()).not.toHaveBeenCalled();

      visit("/map");
      rerender(<GoogleOneTap />);
      await passDelay();

      expect(prompt()).toHaveBeenCalledTimes(1);
    });

    it("closes an open sheet on arrival at / without a 24-hour cooldown", async () => {
      userAgent.mockReturnValue(IPHONE_UA);
      visit("/map");
      const { rerender } = render(<GoogleOneTap />);
      await passDelay();
      const notify = prompt().mock.calls[0][0];
      // Google reports cancel() as a dismissed moment.
      cancel().mockImplementation(() => notify({ isDismissedMoment: () => true }));

      visit("/");
      rerender(<GoogleOneTap />);

      expect(cancel()).toHaveBeenCalledTimes(1);
      expect(safeSetItem).not.toHaveBeenCalled();
    });

    it("does not prompt on / when the Google script from the last page loads late", async () => {
      document.head.innerHTML = "";
      userAgent.mockReturnValue(IPHONE_UA);
      visit("/map");
      const { rerender } = render(<GoogleOneTap />);
      await passDelay();

      visit("/");
      rerender(<GoogleOneTap />);
      document.head.querySelector("script")?.dispatchEvent(new Event("load"));

      expect(prompt()).not.toHaveBeenCalled();
    });

    it("keeps an open desktop prompt during navigation", async () => {
      userAgent.mockReturnValue(DESKTOP_UA);
      visit("/");
      const { rerender } = render(<GoogleOneTap />);
      await passDelay();

      visit("/map");
      rerender(<GoogleOneTap />);
      await passDelay();

      expect(cancel()).not.toHaveBeenCalled();
      expect(prompt()).toHaveBeenCalledTimes(1);
    });
  });
});
