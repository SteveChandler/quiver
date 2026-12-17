import React from "react";
import { render, waitFor } from "@testing-library/react";
import { PageTracker } from "@/components/page-tracker";
import { leaveAuthPage } from "@/lib/auth/leave-auth-page";

// Mock next/navigation
const mockUsePathname = jest.fn();
const mockUseSearchParams = jest.fn(() => new URLSearchParams());
jest.mock("next/navigation", () => ({
  usePathname: () => mockUsePathname(),
  useSearchParams: () => mockUseSearchParams(),
}));

// Mock useTrackEvent hook
const mockTrack = jest.fn();
jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: mockTrack }),
}));

// Mock sessionStorage
const mockSessionStorage: Record<string, string> = {};
const originalSessionStorage = global.sessionStorage;

beforeAll(() => {
  Object.defineProperty(global, "sessionStorage", {
    value: {
      getItem: (key: string) => mockSessionStorage[key] || null,
      setItem: (key: string, value: string) => {
        mockSessionStorage[key] = value;
      },
      removeItem: (key: string) => {
        delete mockSessionStorage[key];
      },
      clear: () => {
        Object.keys(mockSessionStorage).forEach((key) => {
          delete mockSessionStorage[key];
        });
      },
    },
    writable: true,
  });
});

afterAll(() => {
  Object.defineProperty(global, "sessionStorage", {
    value: originalSessionStorage,
    writable: true,
  });
});

// Mock crypto.randomUUID
const mockRandomUUID = jest.fn(() => "test-uuid-1234-5678-abcd-efgh");
Object.defineProperty(global, "crypto", {
  value: {
    randomUUID: mockRandomUUID,
  },
});

describe("PageTracker", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSearchParams.mockReturnValue(new URLSearchParams());
    mockSessionStorage.__quiver_session_id = "";
    delete mockSessionStorage.__quiver_session_id;
    mockRandomUUID.mockClear();
    window.history.pushState({}, "", "/");
  });

  describe("tracking behavior", () => {
    it("tracks page_view event on mount", async () => {
      mockUsePathname.mockReturnValue("/home");

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledWith("page_view", {
          metadata: expect.objectContaining({
            page: "home",
            pathname: "/home",
            previous_pathname: "",
            browser_session_id: expect.any(String),
            platform: "web",
            surface: "home",
            source_group: "home",
          }),
          debounceMs: 500,
        });
      });
    });

    it("uses page_view as the canonical PostHog traffic event with dashboard path properties", async () => {
      mockUsePathname.mockReturnValue("/map");

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledTimes(1);
      });

      expect(mockTrack).toHaveBeenCalledWith("page_view", {
        metadata: expect.objectContaining({
          page: "map",
          pathname: "/map",
          previous_pathname: "",
          browser_session_id: expect.any(String),
          platform: "web",
          surface: "map",
          source_group: "map",
        }),
        debounceMs: 500,
      });
      expect(mockTrack).not.toHaveBeenCalledWith(
        "$pageview",
        expect.any(Object),
      );
      expect(mockTrack).not.toHaveBeenCalledWith(
        "public_page_view",
        expect.any(Object),
      );
    });
  });

  describe("page navigation", () => {
    it("tracks page_view event on pathname change", async () => {
      mockUsePathname.mockReturnValue("/home");

      const { rerender } = render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledTimes(1);
      });

      // Change pathname
      mockUsePathname.mockReturnValue("/discover");
      rerender(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledTimes(2);
        expect(mockTrack).toHaveBeenLastCalledWith("page_view", {
          metadata: expect.objectContaining({
            page: "discover",
            pathname: "/discover",
            previous_pathname: "/home",
            browser_session_id: expect.any(String),
            platform: "web",
          }),
          debounceMs: 500,
        });
      });
    });

    it("does not track duplicate navigations to same path", async () => {
      mockUsePathname.mockReturnValue("/home");

      const { rerender } = render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledTimes(1);
      });

      // Re-render with same pathname
      rerender(<PageTracker />);

      // Should still only be called once
      expect(mockTrack).toHaveBeenCalledTimes(1);
    });

    it("tracks landing page views", async () => {
      mockUsePathname.mockReturnValue("/");

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledWith("page_view", {
          metadata: expect.objectContaining({
            page: "landing",
            pathname: "/",
            previous_pathname: "",
            browser_session_id: expect.any(String),
            surface: "landing-page",
            source_group: "landing",
            launch_campaign: "go_live_2026_05",
            launch_surface: "landing",
          }),
          debounceMs: 500,
        });
      });
    });

    it("adds launch metadata to plans page views", async () => {
      mockUsePathname.mockReturnValue("/plans");

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledWith("page_view", {
          metadata: expect.objectContaining({
            page: "plans",
            pathname: "/plans",
            previous_pathname: "",
            browser_session_id: expect.any(String),
            launch_campaign: "go_live_2026_05",
            launch_surface: "plans",
            monetization_status: "native_app_store_live_web_checkout_unavailable",
            purchase_path_status: "ios_app_store_android_waitlist",
          }),
          debounceMs: 500,
        });
      });
    });

    it("adds launch metadata to features page views", async () => {
      mockUsePathname.mockReturnValue("/features");

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledWith("page_view", {
          metadata: expect.objectContaining({
            page: "features",
            pathname: "/features",
            previous_pathname: "",
            browser_session_id: expect.any(String),
            launch_campaign: "go_live_2026_05",
            launch_surface: "features",
            monetization_status:
              "native_app_store_live_web_checkout_unavailable",
            purchase_path_status: "ios_app_store_android_waitlist",
          }),
          debounceMs: 500,
        });
      });
    });

    it("adds launch metadata to blog post page views", async () => {
      mockUsePathname.mockReturnValue(
        "/blog/why-quiver-is-built-around-one-surf-call"
      );

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledWith("page_view", {
          metadata: expect.objectContaining({
            page: "blog_post",
            pathname: "/blog/why-quiver-is-built-around-one-surf-call",
            previous_pathname: "",
            browser_session_id: expect.any(String),
            launch_campaign: "go_live_2026_05",
            launch_surface: "blog_post",
            launch_content_group: "launch_blog",
            blog_slug: "why-quiver-is-built-around-one-surf-call",
          }),
          debounceMs: 500,
        });
      });
    });

    it("adds share attribution metadata and tracks shared session opens", async () => {
      window.history.pushState(
        {},
        "",
        "/sessions/session-1?share_id=share-123&utm_source=quiver_native&utm_medium=share&utm_campaign=session_share"
      );
      mockUsePathname.mockReturnValue("/sessions/session-1");
      mockUseSearchParams.mockReturnValue(
        new URLSearchParams(
          "share_id=share-123&utm_source=quiver_native&utm_medium=share&utm_campaign=session_share"
        )
      );

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledTimes(2);
      });

      expect(mockTrack).toHaveBeenNthCalledWith(1, "page_view", {
        metadata: expect.objectContaining({
          page: "session",
          pathname: "/sessions/session-1",
          previous_pathname: "",
          browser_session_id: expect.any(String),
          share_id: "share-123",
          utm_source: "quiver_native",
          utm_medium: "share",
          utm_campaign: "session_share",
        }),
        debounceMs: 500,
      });
      expect(mockTrack).toHaveBeenNthCalledWith(2, "share_link_opened", {
        metadata: expect.objectContaining({
          share_id: "share-123",
          session_id: "session-1",
          pathname: "/sessions/session-1",
          previous_pathname: "",
          browser_session_id: expect.any(String),
          source: "web_page_tracker",
          utm_source: "quiver_native",
          utm_medium: "share",
          utm_campaign: "session_share",
        }),
        debounceMs: 0,
      });
    });
  });

  describe("session ID generation", () => {
    it("generates consistent session IDs within same session", async () => {
      mockUsePathname.mockReturnValue("/home");

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalled();
      });

      const firstCall = mockTrack.mock.calls[0];
      const firstSessionId = firstCall[1].metadata.browser_session_id;

      // Navigate to new page
      mockUsePathname.mockReturnValue("/discover");
      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledTimes(2);
      });

      const secondCall = mockTrack.mock.calls[1];
      const secondSessionId = secondCall[1].metadata.browser_session_id;

      expect(firstSessionId).toBe(secondSessionId);
    });

    it("uses crypto.randomUUID() for session ID", async () => {
      // Clear session storage to force new ID generation
      delete mockSessionStorage.__quiver_session_id;

      mockUsePathname.mockReturnValue("/home");

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalled();
      });

      // Check that the session ID stored matches UUID format
      const storedId = mockSessionStorage.__quiver_session_id;
      expect(storedId).toBe("test-uuid-1234-5678-abcd-efgh");
    });
  });

  describe("page name mapping", () => {
    const pageMappings = [
      { pathname: "/home", expected: "home" },
      { pathname: "/dashboard", expected: "home" },
      { pathname: "/discover", expected: "discover" },
      { pathname: "/explore", expected: "discover" },
      { pathname: "/beach/some-beach-slug", expected: "beach_detail" },
      { pathname: "/ca/san-diego/blacks", expected: "beach_detail" },
      { pathname: "/beaches/california", expected: "beaches" },
      { pathname: "/beaches/usa/ca", expected: "state_hub" },
      { pathname: "/map", expected: "map" },
      { pathname: "/map/search", expected: "map" },
      { pathname: "/cams", expected: "cams" },
      { pathname: "/cams/pacific-northwest", expected: "cams" },
      { pathname: "/surf-cams/san-diego", expected: "surf_cams" },
      { pathname: "/profile", expected: "profile" },
      { pathname: "/profile/settings", expected: "profile" },
      { pathname: "/settings", expected: "settings" },
      { pathname: "/session/new", expected: "session" },
      { pathname: "/forecast/daily", expected: "forecast" },
      { pathname: "/plans", expected: "plans" },
      { pathname: "/pricing", expected: "plans" },
      { pathname: "/blog", expected: "blog_index" },
      { pathname: "/blog/fun-observation-session-logs", expected: "blog_post" },
      { pathname: "/onboarding/step1", expected: "onboarding" },
      { pathname: "/login", expected: "auth" },
      { pathname: "/signup", expected: "auth" },
      { pathname: "/auth", expected: "auth" },
      { pathname: "/", expected: "landing" },
    ];

    it.each(pageMappings)(
      "maps $pathname to $expected",
      async ({ pathname, expected }) => {
        mockUsePathname.mockReturnValue(pathname);
        mockTrack.mockClear();

        render(<PageTracker />);

        await waitFor(() => {
          expect(mockTrack).toHaveBeenCalledWith("page_view", {
            metadata: expect.objectContaining({
              page: expected,
              pathname,
              previous_pathname: expect.any(String),
              browser_session_id: expect.any(String),
            }),
            debounceMs: 500,
          });
        });
      }
    );
  });

  describe("canonical route metadata", () => {
    it.each([
      {
        pathname: "/beaches/usa/ca",
        surface: "state-hub",
        sourceGroup: "state-hub",
      },
      {
        pathname: "/ca/san-diego/blacks",
        surface: "beach-detail",
        sourceGroup: "beach-detail",
      },
      {
        pathname: "/map",
        surface: "map",
        sourceGroup: "map",
      },
      {
        pathname: "/cams",
        surface: "cams-directory",
        sourceGroup: "cams-directory",
        camFamily: "cams-directory",
      },
      {
        pathname: "/surf-cams/san-diego",
        surface: "surf-cams-seo",
        sourceGroup: "surf-cams-seo",
        camFamily: "surf-cams-seo",
      },
    ])(
      "adds canonical metadata for $pathname",
      async ({ pathname, surface, sourceGroup, camFamily }) => {
        mockUsePathname.mockReturnValue(pathname);
        mockTrack.mockClear();

        render(<PageTracker />);

        await waitFor(() => {
          expect(mockTrack).toHaveBeenCalledWith("page_view", {
            metadata: expect.objectContaining({
              pathname,
              surface,
              source_group: sourceGroup,
              platform: "web",
              first_touch_platform: "desktop",
              ...(camFamily ? { cam_family: camFamily } : {}),
            }),
            debounceMs: 500,
          });
        });
      }
    );
  });

  describe("previous pathname tracking", () => {
    it("tracks previous pathname separately from PostHog referrer", async () => {
      mockUsePathname.mockReturnValue("/home");

      const { rerender } = render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledTimes(1);
      });

      // First call should have empty previous path
      expect(mockTrack.mock.calls[0][1].metadata.previous_pathname).toBe("");

      // Navigate to discover
      mockUsePathname.mockReturnValue("/discover");
      rerender(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledTimes(2);
      });

      // Second call should have /home as previous path
      expect(mockTrack.mock.calls[1][1].metadata.previous_pathname).toBe("/home");
    });
  });

  describe("component rendering", () => {
    it("renders null (no visible UI)", () => {
      mockUsePathname.mockReturnValue("/home");

      const { container } = render(<PageTracker />);

      expect(container.firstChild).toBeNull();
    });
  });
  describe("auth return origin", () => {
    const router = { back: jest.fn(), replace: jest.fn() };

    function visit(rerender: (ui: React.ReactElement) => void, url: string): void {
      window.history.pushState({}, "", url);
      mockUsePathname.mockReturnValue(url.split(/[?#]/)[0]);
      rerender(<PageTracker />);
    }

    async function goBack(rerender: (ui: React.ReactElement) => void): Promise<void> {
      await new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        window.history.back();
      });
      mockUsePathname.mockReturnValue(window.location.pathname); // eslint-disable-line no-restricted-properties
      rerender(<PageTracker />);
    }

    function close(): void {
      router.back.mockClear();
      router.replace.mockClear();
      leaveAuthPage(router);
    }

    beforeEach(() => {
      Object.defineProperty(window, "navigation", { configurable: true, value: undefined });
      delete mockSessionStorage.quiver_auth_origin;
    });

    it("records the page for Close on auth pages and keeps its query and hash out of analytics", async () => {
      window.history.pushState({}, "", "/surf-cams/san-diego?cam=secret-q#frag-h");
      mockUsePathname.mockReturnValue("/surf-cams/san-diego");
      mockUseSearchParams.mockReturnValue(new URLSearchParams("cam=secret-q"));

      render(<PageTracker />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalled();
      });
      expect(JSON.parse(mockSessionStorage.quiver_auth_origin ?? "null")).toEqual({
        url: "/surf-cams/san-diego?cam=secret-q#frag-h",
        len: -1,
      });
      const sent = JSON.stringify(mockTrack.mock.calls);
      expect(sent).not.toContain("secret-q");
      expect(sent).not.toContain("frag-h");
    });

    it("goes back on every Close after repeated sign-up visits from the same page", async () => {
      mockUsePathname.mockReturnValue("/surf-cams/san-diego");
      window.history.pushState({}, "", "/surf-cams/san-diego");
      const { rerender } = render(<PageTracker />);

      visit(rerender, "/auth/sign-up");
      close();
      expect(router.back).toHaveBeenCalledTimes(1);
      await goBack(rerender);

      visit(rerender, "/auth/sign-up");
      close();
      expect(router.back).toHaveBeenCalledTimes(1);
      expect(router.replace).not.toHaveBeenCalled();
    });

    it("goes back after Back from another page returns to the origin", async () => {
      mockUsePathname.mockReturnValue("/surf-cams/san-diego");
      window.history.pushState({}, "", "/surf-cams/san-diego");
      const { rerender } = render(<PageTracker />);

      visit(rerender, "/beach/la-jolla-shores");
      await goBack(rerender);
      visit(rerender, "/auth/sign-up");
      close();
      expect(router.back).toHaveBeenCalledTimes(1);
      expect(router.replace).not.toHaveBeenCalled();
    });

    it("replaces instead of going back after Back into an old auth entry", async () => {
      mockUsePathname.mockReturnValue("/surf-cams/san-diego");
      window.history.pushState({}, "", "/surf-cams/san-diego");
      const { rerender } = render(<PageTracker />);

      visit(rerender, "/auth/sign-up");
      visit(rerender, "/beach/la-jolla-shores");
      await goBack(rerender);
      close();
      expect(router.back).not.toHaveBeenCalled();
      expect(router.replace).toHaveBeenCalledWith("/beach/la-jolla-shores");
    });
  });
});
