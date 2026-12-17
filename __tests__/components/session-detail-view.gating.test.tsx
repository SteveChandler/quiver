import React from "react";
import { render, screen } from "@testing-library/react";
import { SessionDetailView } from "@/components/session-detail-view";
import { useAuth } from "@/context/auth-context";
import type { SessionWithDetails } from "@/types/database";

jest.mock("@/context/auth-context", () => ({
  useAuth: jest.fn(() => ({
    user: null,
    isLoading: false,
    session: null,
    isAuthenticated: false,
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    refreshSession: jest.fn(),
  })),
}));

jest.mock("@/components/app-store/native-app-funnel-cta", () => ({
  NativeAppFunnelCta: ({
    androidLabel,
    platform,
    source,
    surface,
  }: {
    androidLabel?: React.ReactNode;
    platform: string;
    source: string;
    surface: string;
  }) => (
    <a
      data-platform={platform}
      data-source={source}
      data-surface={surface}
      href={platform === "android" ? "/android-beta" : "/download"}
    >
      {platform === "android" ? androidLabel : "Get Quiver"}
    </a>
  ),
}));

jest.mock("@/lib/analytics/web-context", () => ({
  getFirstTouchPlatform: jest.fn(() => "android"),
}));

jest.mock("next/dynamic", () => {
  const React = jest.requireActual("react");
  return jest.fn((loader) => {
    const Lazy = React.lazy(loader);
    return function DynamicComponent(props: Record<string, unknown>) {
      return React.createElement(React.Suspense, { fallback: null }, React.createElement(Lazy, props));
    };
  });
});

jest.mock("@/actions/session-media-actions", () => ({
  deleteSessionPhotoAction: jest.fn(),
  updatePhotoCaptionAction: jest.fn(),
  getSessionPhotosAction: jest.fn(),
  uploadSessionPhotosAction: jest.fn(),
}));

jest.mock("@/components/map-image", () => ({
  MapImage: () => null,
}));

jest.mock("@/components/session-comments", () => ({
  SessionComments: () => null,
}));

jest.mock("@/components/sessions/waves/session-waves-section", () => ({
  SessionWavesSection: () => <div data-testid="session-waves">Waves</div>,
}));

jest.mock("@/components/session/forecast-comparison", () => ({
  ForecastComparison: () => null,
}));

jest.mock("@/lib/utils/session-utils", () => ({
  getSessionMapImageUrl: jest.fn(() => "/session-map.jpg"),
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock("next/link", () => {
  return ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>;
});

describe("SessionDetailView (gating)", () => {
  it("shows a shared-session app fallback when logged out", async () => {
    render(
      <SessionDetailView
        id="session-1"
        sharedPreview={{
          rating: 4,
          title: "Sam's session at Ocean Beach",
          subtitle: "4/5 stars · Jul 3, 2026 · Logged session",
          imageUrl: "https://cdn.quiversurf.app/session.jpg",
        }}
      />,
    );

    expect(screen.getByText("Shared session")).toBeInTheDocument();
    expect(screen.getByText("Sam's session at Ocean Beach")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in to view on web" })).toHaveAttribute(
      "href",
      "/auth/sign-in?redirectTo=%2Fsessions%2Fsession-1",
    );
    const appCta = await screen.findByRole("link", { name: "Get the Android beta" });
    expect(appCta).toHaveAttribute("href", "/android-beta");
    expect(appCta).toHaveAttribute("data-platform", "android");
    expect(appCta).toHaveAttribute("data-source", "session_share");
    expect(appCta).toHaveAttribute("data-surface", "session_detail_fallback");
    expect(screen.getByRole("link", { name: "Download options" })).toHaveAttribute(
      "href",
      "/download",
    );
  });

  it.each([undefined, false, true])("mounts waves only for an owner with has_track=%s", async (has_track) => {
    (useAuth as jest.Mock).mockReturnValue({ user: { id: "user-1" }, isLoading: false });
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: { session: {
      id: "session-1", user_id: "user-1", beach_name: "Test Beach", arrival_time: "2026-08-13T08:00:00Z", has_track,
    } } }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ data: { photos: [] } }) });
    render(<SessionDetailView id="session-1" />);
    await screen.findByRole("button", { name: "Delete session" });
    expect(screen.queryByTestId("session-waves") !== null).toBe(has_track === true);
  });

  it.each([
    { photos: [], button: "Add Photos" },
    { photos: null, button: "Add Photos" },
    {
      photos: [{ id: "photo-1", public_url: "/surf.jpg", caption: "Outside peak" }],
      button: "View photo: Outside peak",
    },
  ])("reopens a saved session with photos=$photos", async ({ photos, button }) => {
    (useAuth as jest.Mock).mockReturnValue({ user: { id: "user-1" }, isLoading: false });
    const session = {
      id: "session-1",
      user_id: "user-1",
      beach: { name: "Ward Avenue Beach" },
      arrival_time: "2026-12-11T16:00:00Z",
    };
    const originalFetch = global.fetch;
    try {
      global.fetch = jest.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { session } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { photos } }) });
      render(<SessionDetailView id="session-1" />);
      expect(await screen.findByRole("button", { name: button })).toBeVisible();
      expect(screen.getByText(/Ward Avenue Beach/)).toBeVisible();
      expect(global.fetch).toHaveBeenCalledWith("/api/sessions/session-1/photos", expect.anything());
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("gives the destructive session action an accessible name", async () => {
    (useAuth as jest.Mock).mockReturnValue({
      user: { id: "user-1" },
      isLoading: false,
    });

    const session = {
      id: "session-1",
      user_id: "user-1",
      beach: null,
      beach_name: "Test Beach",
      arrival_time: "2026-08-13T08:00:00.000Z",
      rating: 4,
      tide_height_ft: null,
      tide_status: null,
      description: null,
      board: null,
      duration_minutes: null,
      wave_height_ft: null,
      water_temp: null,
      crowd_level: null,
      forecast_snapshot: null,
    } as unknown as SessionWithDetails;

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { session } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { photos: [] } }),
      });

    render(<SessionDetailView id="session-1" />);

    const deleteButton = await screen.findByRole("button", {
      name: "Delete session",
    });

    expect(deleteButton).toBeInTheDocument();
    expect(deleteButton.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });
});

describe("shared session preview image", () => {
  it("describes the preview instead of marking it decorative", () => {
    // The shared-session preview IS the primary content of this view, so an
    // empty alt hides it entirely from screen readers.
    const src = require("fs").readFileSync(
      require("path").join(process.cwd(), "components/session-detail-view.tsx"),
      "utf8"
    );
    const previewImg = src.slice(src.indexOf("sharedPreview.imageUrl"));
    const altMatch = previewImg.slice(0, 400).match(/alt=\{?([^\n]*)/);
    expect(altMatch).not.toBeNull();
    expect(altMatch![1]).not.toMatch(/^""/);
    expect(previewImg.slice(0, 400)).toMatch(/Shared session|Shared surf session/);
  });
});
