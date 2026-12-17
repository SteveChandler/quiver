import { render, screen } from "@testing-library/react";
import type { ImgHTMLAttributes } from "react";

import { DownloadView } from "@/components/download/download-view";

jest.mock("next/image", () => ({
  __esModule: true,
  default: ({
    fill: _fill,
    priority: _priority,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & {
    fill?: boolean;
    priority?: boolean;
  }) => {
    // eslint-disable-next-line jsx-a11y/alt-text -- mirrors the project-level next/image test mock
    return <img {...props} />;
  },
}));

jest.mock("@/components/app-store/native-app-funnel-cta", () => ({
  NativeAppFunnelCta: ({ surface }: { surface: string }) => (
    <a
      data-testid="funnel-cta"
      data-surface={surface}
      href="https://www.quiversurf.app/app"
    >
      app cta
    </a>
  ),
}));

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: null, isLoading: false }),
}));

jest.mock("@/lib/analytics/android-waitlist-tracking", () => ({
  trackAndroidWaitlistCtaClick: jest.fn(),
  trackAndroidWaitlistCtaView: jest.fn(),
}));

const PLAY_FLAG = "NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED";

describe("DownloadView", () => {
  const originalPlayFlag = process.env[PLAY_FLAG];

  afterEach(() => {
    if (originalPlayFlag === undefined) delete process.env[PLAY_FLAG];
    else process.env[PLAY_FLAG] = originalPlayFlag;
  });

  it("renders the download hero heading", () => {
    render(<DownloadView platform="ios" />);

    expect(
      screen.getByRole("heading", { name: /get quiver for your phone/i }),
    ).toBeInTheDocument();
  });

  it("renders download-surface CTAs", () => {
    render(<DownloadView platform="ios" />);

    expect(screen.getAllByTestId("funnel-cta")[0]).toHaveAttribute(
      "data-surface",
      "download",
    );
  });

  it("links to the Surfline comparison page", () => {
    render(<DownloadView platform="ios" />);

    expect(screen.getAllByTestId("store-download-compare-link")[0]).toHaveAttribute(
      "href",
      "/vs/surfline",
    );
  });

  it("shows the app chapters", () => {
    render(<DownloadView platform="ios" />);

    expect(
      screen.getByRole("heading", { name: /honest surf forecasts/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /find the right window/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /build your field notes/i }),
    ).toBeInTheDocument();
  });

  it("describes the public Android app without beta or tester copy", () => {
    process.env[PLAY_FLAG] = "true";
    const { container } = render(<DownloadView platform="android" />);

    expect(
      screen.getByText(/on google play with forecasts, favorites, and session logging/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/free to start\. on the app store and google play\./i),
    ).toBeInTheDocument();
    expect(container.textContent ?? "").not.toMatch(
      /beta|closed test|free year|year of (?:quiver )?pro|queue priority/i,
    );
  });

  it("sends the Android card through the public /app handoff when the Play flag is on", () => {
    process.env[PLAY_FLAG] = "true";
    render(<DownloadView platform="desktop" />);

    const link = screen.getByRole("link", { name: "Get Quiver for Android" });
    expect(link.getAttribute("href")).toMatch(/^\/app\/handoff\?/);
    expect(link.getAttribute("href")).toContain("surface=download");
  });

  it("keeps the Android card on the beta page when the Play flag is off", () => {
    delete process.env[PLAY_FLAG];
    render(<DownloadView platform="desktop" />);

    const link = screen.getByRole("link", { name: /get the android beta/i });
    expect(link.getAttribute("href")).toMatch(/^\/android-beta\?/);
  });

  it("does not render repeated zine masthead rows", () => {
    const { container } = render(<DownloadView platform="ios" />);

    expect(container.querySelector(".zine-masthead")).toBeNull();
  });
});
