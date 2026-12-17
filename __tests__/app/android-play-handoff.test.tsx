import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import posthog from "posthog-js";

import { AndroidPlayHandoff } from "@/app/app/android-play-handoff";
import {
  _resetPostHogClientForTesting,
  setClientPostHogTrackingAllowed,
} from "@/lib/posthog-client";

jest.mock("posthog-js", () => ({
  init: jest.fn(),
  capture: jest.fn(),
  opt_in_capturing: jest.fn(),
}));

jest.mock("@/lib/utils/visitor-id", () => ({
  getVisitorId: jest.fn(() => "00000000-0000-4000-8000-000000000001"),
}));

const TOKEN = "B".repeat(43);
const ATTRIBUTION = {
  source: "web_onboarding",
  surface: "post_signup_handoff",
  placement: "onboarding_payoff",
  campaign: "app_first_v1",
} as const;

function mockIssue(ok: boolean): void {
  (global as any).fetch = jest.fn((url: string) =>
    Promise.resolve(
      new Response(
        JSON.stringify(
          url === "/api/install-attribution/issue" && ok
            ? {
                success: true,
                storeUrl: `https://play.google.com/store/apps/details?id=app.quiversurf.surf&referrer=${TOKEN}`,
              }
            : { success: false },
        ),
        { status: url === "/api/install-attribution/issue" && !ok ? 503 : 200 },
      ),
    ),
  );
}

function fetchCalls(url: string): unknown[][] {
  return (global.fetch as jest.Mock).mock.calls.filter(([u]) => u === url);
}

describe("AndroidPlayHandoff", () => {
  const originalUrl = document.URL;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(process, "env", {
      ...process.env,
      NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: "phc_test",
    });
    _resetPostHogClientForTesting();
    window.history.replaceState(null, "", "/app?source=web_onboarding");
    setClientPostHogTrackingAllowed(true);
  });

  afterEach(() => {
    _resetPostHogClientForTesting();
    window.history.replaceState(null, "", originalUrl);
    jest.restoreAllMocks();
  });

  it("links to the attributed Play listing for app.quiversurf.surf", async () => {
    mockIssue(true);
    render(<AndroidPlayHandoff attribution={ATTRIBUTION} />);

    const link = screen.getByRole("link", { name: "Get it on Google Play" });
    await waitFor(() =>
      expect(link).toHaveAttribute("data-attributed", "true"),
    );
    const url = new URL(link.getAttribute("href") ?? "");
    expect(url.host).toBe("play.google.com");
    expect(url.pathname).toBe("/store/apps/details");
    expect(url.searchParams.get("id")).toBe("app.quiversurf.surf");
    expect(url.searchParams.get("referrer")).toBe(TOKEN);
    expect(screen.queryByText(/beta/i)).not.toBeInTheDocument();

    const issue = fetchCalls("/api/install-attribution/issue");
    expect(issue).toHaveLength(1);
    expect(JSON.parse((issue[0][1] as RequestInit).body as string)).toEqual(
      ATTRIBUTION,
    );
  });

  it("captures one PostHog store click that the factory can attribute to /app", async () => {
    mockIssue(true);
    const user = userEvent.setup();
    render(<AndroidPlayHandoff attribution={ATTRIBUTION} />);
    const link = screen.getByRole("link", { name: "Get it on Google Play" });
    await waitFor(() =>
      expect(link).toHaveAttribute("data-attributed", "true"),
    );
    (global.fetch as jest.Mock).mockClear();
    link.addEventListener("click", (event) => event.preventDefault());

    expect(posthog.capture).not.toHaveBeenCalled();
    await user.click(link);

    expect(posthog.capture).toHaveBeenCalledTimes(1);
    expect(posthog.capture).toHaveBeenCalledWith(
      "android_install_cta_click",
      expect.objectContaining({
        pathname: "/app",
        platform: "android",
        placement: "onboarding_payoff",
        destination_type: "google_play_store_listing",
        destination_status: "attributed_outbound",
      }),
    );
    const [, payload] = jest.mocked(posthog.capture).mock.calls[0];
    expect(JSON.stringify(payload)).not.toContain("play.google.com");
    expect(JSON.stringify(payload)).not.toContain(TOKEN);

    const events = fetchCalls("/api/events");
    expect(events).toHaveLength(1);
    const body = JSON.parse((events[0][1] as RequestInit).body as string);
    expect(body.eventType).toBe("cta_click");
    expect(body.metadata).toEqual(
      expect.objectContaining({
        cta_family: "android_install",
        platform: "android",
        placement: "onboarding_payoff",
      }),
    );
    expect((global.fetch as jest.Mock).mock.calls).toHaveLength(1);
  });

  it("falls back to the plain Play listing when token issuance fails", async () => {
    mockIssue(false);
    render(<AndroidPlayHandoff attribution={ATTRIBUTION} />);
    await waitFor(() =>
      expect(fetchCalls("/api/install-attribution/issue")).toHaveLength(1),
    );

    const link = screen.getByRole("link", { name: "Get it on Google Play" });
    expect(link).toHaveAttribute(
      "href",
      "https://play.google.com/store/apps/details?id=app.quiversurf.surf",
    );
    expect(link).toHaveAttribute("data-attributed", "false");
  });

  it("labels a tap on the plain listing as an unattributed outbound click", async () => {
    mockIssue(false);
    const user = userEvent.setup();
    render(<AndroidPlayHandoff attribution={ATTRIBUTION} />);
    await waitFor(() =>
      expect(fetchCalls("/api/install-attribution/issue")).toHaveLength(1),
    );
    const link = screen.getByRole("link", { name: "Get it on Google Play" });
    link.addEventListener("click", (event) => event.preventDefault());

    expect(posthog.capture).not.toHaveBeenCalled();
    await user.click(link);

    expect(posthog.capture).toHaveBeenCalledTimes(1);
    expect(posthog.capture).toHaveBeenCalledWith(
      "android_install_cta_click",
      expect.objectContaining({
        pathname: "/app",
        destination_type: "google_play_store_listing",
        destination_status: "unattributed_outbound",
      }),
    );
  });
});
