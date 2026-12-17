import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PostSignupHandoffPanel } from "@/components/onboarding/post-signup-handoff-panel";
import { trackAndroidWaitlistCtaClick } from "@/lib/analytics/android-waitlist-tracking";
import { trackAppHandoffView } from "@/lib/analytics/app-handoff-tracking";

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1" }, isLoading: false }),
}));
jest.mock("@/lib/analytics/android-waitlist-tracking", () => ({
  trackAndroidWaitlistCtaClick: jest.fn(),
  trackAndroidWaitlistCtaView: jest.fn(),
}));
jest.mock("@/lib/analytics/app-handoff-tracking", () => ({
  trackAppHandoffView: jest.fn(),
}));
jest.mock("@/lib/analytics/ios-app-cta-tracking", () => ({
  trackIosAppCtaClick: jest.fn(),
}));

const FLAG = "NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED";
const mockClick = trackAndroidWaitlistCtaClick as jest.Mock;
const mockView = trackAppHandoffView as jest.Mock;

function renderAndroidPanel(): HTMLElement {
  render(
    <PostSignupHandoffPanel
      platform="android"
      beachName="Ocean Beach"
      chips={[]}
      onClose={jest.fn()}
    />,
  );
  return screen.getByTestId("android-waitlist-cta");
}

async function clickCta(cta: HTMLElement): Promise<void> {
  cta.addEventListener("click", (event) => event.preventDefault());
  await userEvent.setup().click(cta);
}

describe("PostSignupHandoffPanel Android CTA", () => {
  const original = process.env[FLAG];

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("keeps the beta handoff, copy and events with the flag off", async () => {
    delete process.env[FLAG];
    const cta = renderAndroidPanel();
    expect(cta).toHaveAttribute(
      "href",
      "/android-beta?source=web_onboarding&surface=post_signup_handoff&placement=onboarding_payoff&campaign=app_first_v1",
    );
    expect(cta).toHaveTextContent("Get the Android beta");
    expect(screen.getByText("Quiver for Android · beta")).toBeInTheDocument();
    expect(screen.getByText("Google Play beta · free")).toBeInTheDocument();
    expect(mockView).toHaveBeenCalledWith(
      expect.objectContaining({ destination_type: "android_beta_handoff" }),
    );

    await clickCta(cta);
    expect(mockClick).toHaveBeenCalledTimes(1);
    expect(mockClick.mock.calls[0][0]).not.toHaveProperty("cta_text");
  });

  it("drops the beta wording and reports the shown label when on", async () => {
    process.env[FLAG] = "true";
    const cta = renderAndroidPanel();
    expect(cta).toHaveAttribute(
      "href",
      "/app/handoff?source=web_onboarding&surface=post_signup_handoff&placement=onboarding_payoff",
    );
    expect(cta).toHaveTextContent("Get Quiver for Android");
    expect(screen.getByText("Quiver for Android · free")).toBeInTheDocument();
    expect(screen.getByText("Google Play · free")).toBeInTheDocument();
    expect(screen.queryByText(/beta/i)).not.toBeInTheDocument();
    expect(mockView).toHaveBeenCalledWith(
      expect.objectContaining({ destination_type: "app_handoff" }),
    );

    await clickCta(cta);
    expect(mockClick).toHaveBeenCalledTimes(1);
    expect(mockClick).toHaveBeenCalledWith(
      expect.objectContaining({ cta_text: "Get Quiver for Android" }),
    );
  });
});
