import { render, screen } from "@testing-library/react";

import { AuthAwareLandingWrapper } from "@/components/landing-page/auth-aware-landing-wrapper";
import { useAuth } from "@/context/auth-context";
import { useRouter, useSearchParams } from "next/navigation";

jest.mock("next/navigation", () => ({
  useRouter: jest.fn(),
  useSearchParams: jest.fn(),
  usePathname: jest.fn(() => "/"),
}));
jest.mock("@/context/auth-context", () => ({ useAuth: jest.fn() }));
jest.mock("@/components/oracle/oracle-home-screen", () => ({
  OracleHomeScreen: () => <div data-testid="home-screen" />,
}));
jest.mock("@/components/landing-page/field-guide/quiver-field-guide-landing", () => ({
  QuiverFieldGuideLanding: () => <div data-testid="quiver-field-guide-landing" />,
}));
jest.mock("@/components/landing-page/navbar", () => ({
  Navbar: () => <nav data-testid="landing-navbar" />,
}));
jest.mock("@/components/landing-page/v2/landing-nav", () => ({
  LandingNav: ({ platform }: { platform: string }) => <nav data-testid="landing-v2-nav" data-platform={platform} />,
}));
jest.mock("@/components/landing-page/v2/landing-v2", () => ({
  LandingV2: ({ platform }: { platform: string }) => <div data-testid="landing-v2" data-platform={platform} />,
}));

const FLAG = "NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED";

describe("AuthAwareLandingWrapper landing_refresh_v2 flag", () => {
  const original = process.env[FLAG];

  beforeEach(() => {
    jest.clearAllMocks();
    (useRouter as jest.Mock).mockReturnValue({ replace: jest.fn() });
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
    (useAuth as jest.Mock).mockReturnValue({ user: null, isLoading: false });
  });

  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("keeps today's guest page when the flag is off", () => {
    delete process.env[FLAG];
    render(<AuthAwareLandingWrapper />);

    expect(screen.getByTestId("landing-navbar")).toBeInTheDocument();
    expect(screen.getByTestId("quiver-field-guide-landing").closest("main")).toHaveAttribute("role", "main");
    expect(screen.queryByTestId("landing-v2")).toBeNull();
    expect(screen.queryByTestId("landing-v2-nav")).toBeNull();
  });

  it("shows the v2 guest page, with no extra <main>, when the flag is on", () => {
    process.env[FLAG] = "true";
    render(<AuthAwareLandingWrapper />);

    expect(screen.getByTestId("landing-v2-nav")).toHaveAttribute("data-platform", "desktop");
    expect(screen.getByTestId("landing-v2")).toHaveAttribute("data-platform", "desktop");
    expect(screen.queryByTestId("landing-navbar")).toBeNull();
    expect(screen.queryByTestId("quiver-field-guide-landing")).toBeNull();
    expect(document.querySelector("main")).toBeNull();
  });

  it("keeps the signed-in home for a signed-in user with the flag on", () => {
    process.env[FLAG] = "true";
    (useAuth as jest.Mock).mockReturnValue({ user: { id: "u1" }, isLoading: false });
    render(<AuthAwareLandingWrapper />);

    expect(screen.queryByTestId("landing-v2")).toBeNull();
  });
});
