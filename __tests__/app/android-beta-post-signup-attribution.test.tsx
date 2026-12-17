import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AndroidBetaClient } from "@/app/android-beta/android-beta-client";

const mockTrack = jest.fn();
let mockSearch = "";

jest.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mockSearch),
}));

jest.mock("@/lib/analytics", () => ({
  track: (...args: unknown[]) => mockTrack(...args),
}));

jest.mock("qrcode.react", () => ({
  QRCodeSVG: () => <svg data-testid="android-beta-qr" />,
}));

jest.mock("@/lib/utils/visitor-id", () => ({
  getVisitorId: jest.fn(() => "00000000-0000-4000-8000-000000000001"),
}));

const STORE_URL = `https://play.google.com/store/apps/details?id=app.quiversurf.surf&referrer=${"A".repeat(43)}`;

async function clickInstall(): Promise<void> {
  const user = userEvent.setup();
  render(<AndroidBetaClient />);
  await user.click(
    screen.getByRole("button", { name: /prepare play install link/i }),
  );
  const link = await screen.findByRole("link", {
    name: /install from google play/i,
  });
  link.addEventListener("click", (event) => event.preventDefault());
  await user.click(link);
}

function issueBody(): Record<string, unknown> {
  const call = (global.fetch as jest.Mock).mock.calls.find(
    ([url]) => url === "/api/install-attribution/issue",
  );
  return JSON.parse(call[1].body);
}

describe("Android beta page attribution from the post-signup payoff", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (global as any).fetch = jest.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ success: true, storeUrl: STORE_URL }), {
          status: 200,
        }),
      ),
    );
  });

  it("keeps web_onboarding / post_signup_handoff / onboarding_payoff on the store click", async () => {
    mockSearch =
      "source=web_onboarding&surface=post_signup_handoff&placement=onboarding_payoff&campaign=app_first_v1";

    await clickInstall();

    expect(issueBody()).toEqual({
      source: "web_onboarding",
      surface: "post_signup_handoff",
      placement: "onboarding_payoff",
      campaign: "app_first_v1",
    });
    expect(mockTrack).toHaveBeenCalledWith(
      "android_install_cta_click",
      expect.objectContaining({
        platform: "android",
        source: "web_onboarding",
        surface: "post_signup_handoff",
        placement: "onboarding_payoff",
        destination_status: "attributed_outbound",
      }),
    );
  });

  it("still falls back to the beta defaults for unknown values", async () => {
    mockSearch = "source=evil&surface=https%3A%2F%2Fx.test&placement=nope";

    await clickInstall();

    expect(issueBody()).toEqual({
      source: "android_beta_page",
      surface: "android_beta",
      placement: "direct",
      campaign: "app_first_v1",
    });
  });
});
