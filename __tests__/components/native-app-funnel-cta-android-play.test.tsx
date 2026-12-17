import { render, screen } from "@testing-library/react";

import { NativeAppFunnelCta } from "@/components/app-store/native-app-funnel-cta";

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: null, isLoading: false }),
}));
jest.mock("@/lib/analytics/android-waitlist-tracking", () => ({
  trackAndroidWaitlistCtaClick: jest.fn(),
  trackAndroidWaitlistCtaView: jest.fn(),
}));

const FLAG = "NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED";
const BEACH = {
  source: "beach_detail",
  surface: "beach_detail",
  placement: "after_tabs",
} as const;

describe("NativeAppFunnelCta Android (beach and public CTAs)", () => {
  const original = process.env[FLAG];

  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("keeps the beta handoff with the flag off", () => {
    delete process.env[FLAG];
    render(<NativeAppFunnelCta platform="android" {...BEACH} />);
    const cta = screen.getByTestId("android-waitlist-cta");
    expect(cta.getAttribute("href")).toMatch(/^\/android-beta\?/);
    expect(cta).toHaveTextContent("Get the Android beta");
  });

  it("routes through the smart /app link with the flag on", () => {
    process.env[FLAG] = "true";
    render(<NativeAppFunnelCta platform="android" {...BEACH} />);
    const cta = screen.getByTestId("android-waitlist-cta");
    expect(cta).toHaveAttribute(
      "href",
      "/app/handoff?source=beach_detail&surface=beach_detail&placement=after_tabs",
    );
    expect(cta).toHaveTextContent("Get Quiver for Android");
  });
});
