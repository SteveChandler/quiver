/**
 * Tests for Web Push Notifications
 */

import { describe, it, expect, beforeEach, jest } from "@jest/globals";

// Mock Firebase modules
const mockGetToken = jest.fn<any>();
const mockOnMessage = jest.fn<any>();
const mockGetMessaging = jest.fn<any>();
const mockIsSupported = jest.fn<() => Promise<boolean>>();
jest.mock("firebase/messaging", () => ({
  getToken: mockGetToken,
  onMessage: mockOnMessage,
  getMessaging: mockGetMessaging,
  isSupported: mockIsSupported,
}));

jest.mock("firebase/app", () => ({
  getApps: () => [{}],
}));

// Mock global Notification API
const mockNotification = {
  permission: "default" as NotificationPermission,
  requestPermission: jest.fn<any>(),
};

// Mock service worker
const mockServiceWorker = {
  ready: Promise.resolve({
    scope: "/",
    active: { scriptURL: "http://localhost/firebase-messaging-sw.js" },
  } as ServiceWorkerRegistration),
  register: jest.fn<any>(),
  getRegistrations: jest.fn<any>(),
};

// Mock fetch
global.fetch = jest.fn<any>() as jest.MockedFunction<typeof fetch>;

beforeEach(() => {
  jest.clearAllMocks();
  jest.resetModules(); // Clear module cache to pick up fresh mocks

  // Set up Firebase environment variables (required by implementation)
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "test-api-key";
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = "test-project-id";
  process.env.NEXT_PUBLIC_FIREBASE_APP_ID = "test-app-id";

  // Set up global Notification (browser global)
  Object.defineProperty(global, "Notification", {
    value: mockNotification,
    writable: true,
    configurable: true,
  });

  // Set up window object
  Object.defineProperty(global, "window", {
    value: {
      Notification: mockNotification,
      Capacitor: undefined, // Web platform
    },
    writable: true,
    configurable: true,
  });

  // Set up navigator
  Object.defineProperty(global, "navigator", {
    value: {
      serviceWorker: mockServiceWorker,
    },
    writable: true,
    configurable: true,
  });

  // Reset mocks
  mockNotification.permission = "default";
  mockNotification.requestPermission.mockResolvedValue("granted");
  mockIsSupported.mockResolvedValue(true);
  mockGetMessaging.mockReturnValue({});
  mockOnMessage.mockReturnValue(jest.fn());
  mockServiceWorker.getRegistrations.mockResolvedValue([]);
  mockServiceWorker.register.mockResolvedValue({
    scope: "/",
  } as ServiceWorkerRegistration);
  (global.fetch as jest.MockedFunction<typeof fetch>).mockResolvedValue({
    ok: true,
    json: async () => ({}),
  } as Response);
});

describe("Web Push Notifications", () => {

  describe("registerWebPushNotifications", () => {
    it("should request permission and register token", async () => {
      const mockToken = "mock-fcm-token-123";
      mockGetToken.mockResolvedValue(mockToken);

      const { registerWebPushNotifications } =
        await import("@/lib/web/push-notifications");
      await registerWebPushNotifications();

      expect(mockNotification.requestPermission).toHaveBeenCalled();
      expect(mockGetToken).toHaveBeenCalled();
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/devices/upsert",
        expect.objectContaining({
          method: "POST",
        })
      );
      const [, options] = (global.fetch as jest.Mock).mock.calls[0];
      expect(JSON.parse((options as RequestInit).body as string)).toEqual({
        platform: "web",
        device_token: mockToken,
        timezone: expect.any(String),
      });
    });

    it("should not register if permission is denied", async () => {
      mockNotification.permission = "denied";
      mockNotification.requestPermission.mockResolvedValue("denied");

      const { registerWebPushNotifications } =
        await import("@/lib/web/push-notifications");
      await registerWebPushNotifications();

      expect(mockGetToken).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("skips token registration when Firebase messaging is unsupported", async () => {
      mockNotification.permission = "granted";
      mockIsSupported.mockResolvedValue(false);

      const { registerWebPushNotifications } =
        await import("@/lib/web/push-notifications");
      await registerWebPushNotifications();

      expect(mockGetMessaging).not.toHaveBeenCalled();
      expect(mockGetToken).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("should handle token registration failure", async () => {
      const mockToken = "mock-fcm-token-123";
      mockGetToken.mockResolvedValue(mockToken);
      (global.fetch as jest.MockedFunction<typeof fetch>).mockResolvedValue({
        ok: false,
        json: async () => ({ error: "Failed to register" }),
      } as Response);

      const { registerWebPushNotifications } =
        await import("@/lib/web/push-notifications");
      await registerWebPushNotifications();

      // Should not throw, just log error
      expect(global.fetch).toHaveBeenCalled();
    });
  });

  describe("setupWebPushListeners", () => {
    it("registers only one listener when called twice", async () => {
      const { setupWebPushListeners } =
        await import("@/lib/web/push-notifications");

      await Promise.all([setupWebPushListeners(), setupWebPushListeners()]);

      expect(mockOnMessage).toHaveBeenCalledTimes(1);
      expect(mockOnMessage).toHaveBeenCalledWith(
        mockGetMessaging.mock.results[0].value,
        expect.any(Function)
      );
    });

    it("should set up foreground message listener", async () => {
      const { setupWebPushListeners } =
        await import("@/lib/web/push-notifications");
      await setupWebPushListeners();

      expect(mockOnMessage).toHaveBeenCalled();
    });

    it("shows a follow push with no body as its title alone, never 'New notification'", async () => {
      const shown: Array<{ title: string; options: NotificationOptions }> = [];
      const NotificationCtor = Object.assign(
        jest.fn((title: string, options: NotificationOptions) => {
          shown.push({ title, options });
        }),
        { permission: "granted" as NotificationPermission },
      );
      Object.defineProperty(global, "Notification", { value: NotificationCtor, writable: true, configurable: true });
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      const dispatchEvent = jest.fn();
      (global.window as unknown as { dispatchEvent: typeof dispatchEvent }).dispatchEvent = dispatchEvent;

      const { setupWebPushListeners } =
        await import("@/lib/web/push-notifications");
      await setupWebPushListeners();
      const handler = mockOnMessage.mock.calls[0][1] as (payload: unknown) => void;
      handler({ notification: { title: "Kai followed you", body: "" }, data: { type: "follow" } });

      expect(shown).toHaveLength(1);
      expect(shown[0].title).toBe("Kai followed you");
      expect(shown[0].options.body).toBe("");
      const event = dispatchEvent.mock.calls[0][0] as CustomEvent<{ body: string }>;
      expect(event.detail.body).toBe("");
    });

    it("skips foreground listeners when Firebase messaging is unsupported", async () => {
      mockIsSupported.mockResolvedValue(false);

      const { setupWebPushListeners } =
        await import("@/lib/web/push-notifications");
      await setupWebPushListeners();

      expect(mockGetMessaging).not.toHaveBeenCalled();
      expect(mockOnMessage).not.toHaveBeenCalled();
    });
  });


});

