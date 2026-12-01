import { render, screen } from "@testing-library/react";

import { PostSignupHandoffPanel } from "@/components/onboarding/post-signup-handoff-panel";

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

describe("PostSignupHandoffPanel Android CTA", () => {
  const original = process.env[FLAG];

  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("keeps the beta handoff and label with the flag off", () => {
    delete process.env[FLAG];
    const cta = renderAndroidPanel();
    expect(cta).toHaveAttribute(
      "href",
      "/android-beta?source=web_onboarding&surface=post_signup_handoff&placement=onboarding_payoff&campaign=app_first_v1",
    );
    expect(cta).toHaveTextContent("Get the Android beta");
  });

  it("routes through the smart /app link with its attribution when on", () => {
    process.env[FLAG] = "true";
    const cta = renderAndroidPanel();
    expect(cta).toHaveAttribute(
      "href",
      "/app/handoff?source=web_onboarding&surface=post_signup_handoff&placement=onboarding_payoff",
    );
    expect(cta).toHaveTextContent("Get Quiver for Android");
  });
});
