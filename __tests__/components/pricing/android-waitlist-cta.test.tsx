import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AndroidWaitlistCta } from "@/components/pricing/android-waitlist-cta";
import { useAuth } from "@/context/auth-context";
import {
  trackAndroidWaitlistCtaClick,
  trackAndroidWaitlistCtaView,
} from "@/lib/analytics/android-waitlist-tracking";

jest.mock("@/context/auth-context", () => ({
  useAuth: jest.fn(),
}));

jest.mock("@/lib/analytics/android-waitlist-tracking", () => ({
  trackAndroidWaitlistCtaClick: jest.fn(),
  trackAndroidWaitlistCtaView: jest.fn(),
}));

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockTrackAndroidWaitlistCtaClick =
  trackAndroidWaitlistCtaClick as jest.Mock;
const mockTrackAndroidWaitlistCtaView =
  trackAndroidWaitlistCtaView as jest.Mock;

function mockAuth(user: { id: string } | null): void {
  mockUseAuth.mockReturnValue({
    user,
    session: null,
    isLoading: false,
    isAuthenticated: Boolean(user),
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    refreshSession: jest.fn(),
  } as any);
}

function renderCta(onClickTrack = jest.fn()) {
  return {
    onClickTrack,
    ...render(
      <AndroidWaitlistCta
        source="features-hero-android-waitlist"
        surface="features-page"
        placement="hero_secondary"
        onClickTrack={onClickTrack}
      >
        Get the Android beta
      </AndroidWaitlistCta>,
    ),
  };
}

describe("AndroidWaitlistCta", () => {
  const attributedHandoffPath =
    "/android-beta?source=features-hero-android-waitlist&surface=features-page&placement=hero_secondary&campaign=app_first_v1";

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuth(null);
    (global as any).IntersectionObserver = class {
      private callback: IntersectionObserverCallback;

      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
      }

      observe(): void {
        this.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      }

      disconnect(): void {}

      unobserve(): void {}
    };
  });

  it("routes anonymous visitors to the canonical guided handoff", async () => {
    const user = userEvent.setup();
    const { onClickTrack } = renderCta();

    const link = screen.getByRole("link", { name: /get the android beta/i });
    expect(link).toHaveAttribute("href", attributedHandoffPath);
    expect(
      screen.queryByLabelText(/email for android beta access/i),
    ).not.toBeInTheDocument();

    link.addEventListener("click", (event) => event.preventDefault());
    await user.click(link);

    expect(onClickTrack).toHaveBeenCalledTimes(1);
    expect(mockTrackAndroidWaitlistCtaClick).toHaveBeenCalledWith({
      source: "features-hero-android-waitlist",
      surface: "features-page",
      placement: "hero_secondary",
      auth_state: "anonymous",
      destination_type: "android_beta_handoff",
      destination_status: "guided_closed_test",
      destination_url: attributedHandoffPath,
      profile_flag_requested: false,
    });
  });

  it("uses the same guided destination for authenticated visitors", async () => {
    const user = userEvent.setup();
    mockAuth({ id: "user-1" });
    renderCta();

    const link = screen.getByRole("link", { name: /get the android beta/i });
    expect(link).toHaveAttribute("href", attributedHandoffPath);

    link.addEventListener("click", (event) => event.preventDefault());
    await user.click(link);

    expect(mockTrackAndroidWaitlistCtaClick).toHaveBeenCalledWith(
      expect.objectContaining({
        auth_state: "authenticated",
        destination_type: "android_beta_handoff",
        destination_url: attributedHandoffPath,
        profile_flag_requested: false,
      }),
    );
  });

  it("tracks the guided handoff impression once", async () => {
    renderCta();

    await waitFor(() => {
      expect(mockTrackAndroidWaitlistCtaView).toHaveBeenCalledTimes(1);
    });
    expect(mockTrackAndroidWaitlistCtaView).toHaveBeenCalledWith({
      source: "features-hero-android-waitlist",
      surface: "features-page",
      placement: "hero_secondary",
      auth_state: "anonymous",
      destination_type: "android_beta_handoff",
      destination_status: "guided_closed_test",
      destination_url: attributedHandoffPath,
    });
  });

  describe("public Play handoff", () => {
    const FLAG = "NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED";
    const original = process.env[FLAG];
    const appHandoffPath =
      "/app/handoff?source=features-hero-android-waitlist&surface=features-page&placement=hero_secondary";

    afterEach(() => {
      if (original === undefined) delete process.env[FLAG];
      else process.env[FLAG] = original;
    });

    function renderPublic(children?: string) {
      return render(
        <AndroidWaitlistCta
          source="features-hero-android-waitlist"
          surface="features-page"
          placement="hero_secondary"
          publicPlayHandoff
        >
          {children}
        </AndroidWaitlistCta>,
      );
    }

    it("changes nothing with the flag off", async () => {
      delete process.env[FLAG];
      const user = userEvent.setup();
      renderPublic("Get the Android beta");

      const link = screen.getByRole("link", { name: "Get the Android beta" });
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute("href", attributedHandoffPath);
      link.addEventListener("click", (event) => event.preventDefault());
      await user.click(link);
      expect(mockTrackAndroidWaitlistCtaClick).toHaveBeenCalledWith(
        expect.objectContaining({
          destination_type: "android_beta_handoff",
          destination_status: "guided_closed_test",
          destination_url: attributedHandoffPath,
        }),
      );
      expect(mockTrackAndroidWaitlistCtaClick.mock.calls[0][0]).not.toHaveProperty(
        "cta_text",
      );
    });

    it("routes through the smart /app link without beta wording when on", async () => {
      process.env[FLAG] = "true";
      const user = userEvent.setup();
      renderPublic("Get the Android beta");

      const link = screen.getByRole("link", { name: "Get Quiver for Android" });
      expect(link).toHaveAttribute("href", appHandoffPath);
      link.addEventListener("click", (event) => event.preventDefault());
      await user.click(link);
      expect(mockTrackAndroidWaitlistCtaClick).toHaveBeenCalledTimes(1);
      expect(mockTrackAndroidWaitlistCtaClick).toHaveBeenCalledWith(
        expect.objectContaining({
          destination_type: "app_handoff",
          destination_url: appHandoffPath,
          cta_text: "Get Quiver for Android",
        }),
      );
    });

    it("reports the same words on the view event when on", async () => {
      process.env[FLAG] = "true";
      renderPublic("Get the Android beta");

      await waitFor(() => {
        expect(mockTrackAndroidWaitlistCtaView).toHaveBeenCalledTimes(1);
      });
      expect(mockTrackAndroidWaitlistCtaView).toHaveBeenCalledWith(
        expect.objectContaining({
          destination_type: "app_handoff",
          cta_text: "Get Quiver for Android",
        }),
      );
    });

    it("keeps a caller's own label when on and reports it as cta_text", async () => {
      process.env[FLAG] = "true";
      const user = userEvent.setup();
      renderPublic("Android app");
      const link = screen.getByRole("link", { name: "Android app" });
      expect(link).toHaveAttribute("href", appHandoffPath);
      link.addEventListener("click", (event) => event.preventDefault());
      await user.click(link);
      expect(mockTrackAndroidWaitlistCtaClick).toHaveBeenCalledWith(
        expect.objectContaining({ cta_text: "Android app" }),
      );
    });

    it("reports the shown words as cta_text when the label has an icon", async () => {
      process.env[FLAG] = "true";
      const user = userEvent.setup();
      render(
        <AndroidWaitlistCta
          source="plans-android-waitlist"
          surface="plans-page"
          placement="plans_compact"
          publicPlayHandoff
        >
          Get Quiver for Android
          <svg aria-hidden="true" />
        </AndroidWaitlistCta>,
      );
      const link = screen.getByRole("link", { name: "Get Quiver for Android" });
      link.addEventListener("click", (event) => event.preventDefault());
      await user.click(link);
      expect(mockTrackAndroidWaitlistCtaClick).toHaveBeenCalledWith(
        expect.objectContaining({ cta_text: "Get Quiver for Android" }),
      );
    });

    it("keeps invite, partner and tester CTAs on the beta path when on", () => {
      process.env[FLAG] = "true";
      renderCta();
      expect(
        screen.getByRole("link", { name: /get the android beta/i }),
      ).toHaveAttribute("href", attributedHandoffPath);
    });
  });
});

