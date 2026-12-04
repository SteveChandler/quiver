import { render, screen } from "@testing-library/react";

const mockHeadersGet = jest.fn();

jest.mock("next/headers", () => ({
  headers: jest.fn(async () => ({
    get: mockHeadersGet,
  })),
}));

jest.mock("@/components/landing-page/auth-aware-landing-wrapper", () => ({
  AuthAwareLandingWrapper: ({ initialPlatform }: { initialPlatform?: string }) => (
    <div data-testid="auth-aware-wrapper" data-platform={initialPlatform} />
  ),
}));

jest.mock("@/components/landing-page/landing-page-ssr-section", () => ({
  LandingPageSSRSection: () => <section data-testid="landing-ssr-section" />,
}));

import Home, { metadata } from "@/app/page";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

describe("home page landing shell", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("keeps the SSR beach section and never reads request headers", () => {
    // Reading the request's user-agent here opted the whole route out of
    // static generation, so `export const revalidate` never applied and every
    // visit re-rendered the page. Platform is now resolved client-side; if
    // this page starts reading headers again the route silently goes dynamic.
    mockHeadersGet.mockReturnValue(IPHONE_UA);

    render(Home());

    expect(screen.getByTestId("auth-aware-wrapper")).toBeInTheDocument();
    expect(screen.getByTestId("landing-ssr-section")).toBeInTheDocument();
    expect(mockHeadersGet).not.toHaveBeenCalled();
  });

  it("stays static with the landing_refresh_v2 flag on", () => {
    const original = process.env.NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED;
    process.env.NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED = "true";
    mockHeadersGet.mockReturnValue(IPHONE_UA);
    try {
      render(Home());
      expect(screen.getByTestId("auth-aware-wrapper")).toBeInTheDocument();
      expect(mockHeadersGet).not.toHaveBeenCalled();
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED;
      else process.env.NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED = original;
    }
  });

  it("names iPhone and Android in metadata and app links", () => {
    expect(metadata.title).toBe("Quiver | Surf Forecast App for iPhone and Android");
    expect(metadata.appLinks?.android).toEqual({
      package: "app.quiversurf.surf",
      url: expect.stringMatching(
        /^https:\/\/go\.quiversurf\.app\/app\/handoff\?source=app_links&surface=metadata&placement=android_app_link$/,
      ),
    });
  });
});
