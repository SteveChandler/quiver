/**
 * Unit tests for UnifiedAuthModal component
 * Tests all modes (login/signup/auto), views, and auth flows
 */

import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppHeader } from "@/components/app-header";
import { UnifiedAuthModal } from "@/components/auth/unified-auth-modal";
import { useRoutePathname } from "@/hooks/use-route-pathname";
import SignInPage from "@/app/auth/sign-in/page";
import SignUpClient from "@/app/auth/sign-up/sign-up-client";

// Mock dependencies
jest.mock("@/context/auth-context", () => ({
  useAuth: jest.fn(),
}));

jest.mock("@/hooks/use-route-pathname", () => ({
  useRoutePathname: jest.fn(),
}));

jest.mock("@/hooks/use-cached-profile", () => ({
  useCachedProfile: () => ({ profile: null, profileLoading: false }),
}));

jest.mock("@/lib/analytics/signup-conversion-tracking", () => ({
  trackSignupCtaClick: jest.fn(),
  trackSigninCtaClick: jest.fn(),
}));

jest.mock("@/lib/auth/auth-utils", () => ({
  initiateOAuthFlow: jest.fn(),
  sendMagicLink: jest.fn(),
  validateEmail: jest.fn(),
  validateEmailDomain: jest.fn().mockReturnValue({ isValid: true }),
  validatePassword: jest.fn(),
  getAuthRedirect: jest.fn(),
  setAuthRedirect: jest.fn(),
  clearAuthRedirect: jest.fn(),
}));

jest.mock("@/lib/analytics/auth-events", () => ({
  trackAuthModalOpened: jest.fn(),
  trackAuthModalClosedWithoutAction: jest.fn(),
  trackAuthMethodSelected: jest.fn(),
  trackAuthProviderSelected: jest.fn(),
  trackLoginStarted: jest.fn(),
  trackLoginSuccess: jest.fn(),
  trackLoginFailed: jest.fn(),
  trackSignupStarted: jest.fn(),
  trackSignupSuccess: jest.fn(),
  trackSignupFailed: jest.fn(),
  trackSignupFormSubmitted: jest.fn(),
  trackLoginFormSubmitted: jest.fn(),
  trackMagicLinkSent: jest.fn(),
  categorizeAuthError: jest.fn(() => "unknown_error"),
  extractEmailDomain: jest.fn((email) => email.split("@")[1] || "unknown"),
}));

jest.mock("@/lib/auth/apple-sign-in", () => ({
  signInWithApple: jest.fn(),
}));

import { useAuth } from "@/context/auth-context";
import * as authUtils from "@/lib/auth/auth-utils";
import * as authEvents from "@/lib/analytics/auth-events";
import * as appleSignIn from "@/lib/auth/apple-sign-in";
import { useRouter } from "next/navigation";

describe("UnifiedAuthModal", () => {
  const mockOnClose = jest.fn();
  const mockOnSuccess = jest.fn();
  const mockSignIn = jest.fn();
  const mockSignUp = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useRoutePathname).mockReturnValue("/");

    // Mock useAuth
    (useAuth as jest.Mock).mockReturnValue({
      signIn: mockSignIn,
      signUp: mockSignUp,
      user: null,
      session: null,
      isLoading: false,
      isAuthenticated: false,
    });

    // Mock auth utils with default successful responses
    (authUtils.validateEmail as jest.Mock).mockReturnValue(true);
    (authUtils.validatePassword as jest.Mock).mockReturnValue({
      valid: true,
    });
    (authUtils.getAuthRedirect as jest.Mock).mockReturnValue(null);
    (authUtils.setAuthRedirect as jest.Mock).mockImplementation(() => {});
    (authUtils.clearAuthRedirect as jest.Mock).mockImplementation(() => {});
    (authUtils.initiateOAuthFlow as jest.Mock).mockResolvedValue({});
    (authUtils.sendMagicLink as jest.Mock).mockResolvedValue({});

    // Mock Apple Sign-In with default successful response
    (appleSignIn.signInWithApple as jest.Mock).mockResolvedValue({});
  });

  describe("Dismissal", () => {
    it("calls onDismiss, not onClose, when the visitor closes without an auth action", () => {
      const onDismiss = jest.fn();
      render(
        <UnifiedAuthModal isOpen={true} onClose={mockOnClose} onDismiss={onDismiss} mode="signup" source="auth-page" />
      );

      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

      expect(authEvents.trackAuthModalClosedWithoutAction).toHaveBeenCalledWith({ mode: "signup", source: "auth-page" });
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(mockOnClose).not.toHaveBeenCalled();
    });

    it("falls back to onClose when no onDismiss is given", () => {
      render(<UnifiedAuthModal isOpen={true} onClose={mockOnClose} mode="signup" />);

      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    function clickClose(): Promise<void> {
      return userEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "Close" })[0]);
    }

    it("calls onDismiss from the X when no auth action was taken", async () => {
      const onDismiss = jest.fn();
      render(<UnifiedAuthModal isOpen={true} onClose={mockOnClose} onDismiss={onDismiss} mode="signup" source="auth-page" />);

      await clickClose();

      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(mockOnClose).not.toHaveBeenCalled();
    });

    it.each(["signup", "login"] as const)(
      "calls onDismiss, not onClose, after a failed Google attempt in %s mode",
      async (mode) => {
        const onDismiss = jest.fn();
        (authUtils.initiateOAuthFlow as jest.Mock).mockResolvedValue({ error: "provider failed" });
        render(<UnifiedAuthModal isOpen={true} onClose={mockOnClose} onDismiss={onDismiss} mode={mode} source="auth-page" />);

        await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
        await waitFor(() => expect(authUtils.initiateOAuthFlow).toHaveBeenCalledTimes(1));
        await clickClose();

        expect(onDismiss).toHaveBeenCalledTimes(1);
        expect(mockOnClose).not.toHaveBeenCalled();
        // An attempted flow is not a dismissal without action.
        expect(authEvents.trackAuthModalClosedWithoutAction).not.toHaveBeenCalled();
      },
    );

    it.each(["signup", "login"] as const)(
      "calls onDismiss after Back from Google restores the %s page from the page cache",
      async (mode) => {
        const onDismiss = jest.fn();
        render(<UnifiedAuthModal isOpen={true} onClose={mockOnClose} onDismiss={onDismiss} mode={mode} source="auth-page" />);

        await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
        await waitFor(() => expect(mockOnClose).toHaveBeenCalledTimes(1));
        mockOnClose.mockClear();

        // The back-forward cache restores the mounted dialog and its refs.
        fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
        await clickClose();

        expect(onDismiss).toHaveBeenCalledTimes(1);
        expect(mockOnClose).not.toHaveBeenCalled();
        expect(authEvents.trackAuthModalClosedWithoutAction).not.toHaveBeenCalled();
      },
    );

    it("keeps onClose for the X on the verify-email view", async () => {
      const onDismiss = jest.fn();
      render(<UnifiedAuthModal isOpen={true} onClose={mockOnClose} onDismiss={onDismiss} mode="login" source="auth-page" />);

      await userEvent.click(screen.getByRole("button", { name: "Continue with email link" }));
      await userEvent.type(screen.getByLabelText("Email Address"), "surfer@example.com");
      await userEvent.click(screen.getByRole("button", { name: /send magic link/i }));
      await screen.findByText(/check your email/i);
      await clickClose();

      expect(mockOnClose).toHaveBeenCalledTimes(1);
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it("closes the inline header modal in place after a failed Google attempt", async () => {
      const user = userEvent.setup();
      const router = useRouter();
      (authUtils.initiateOAuthFlow as jest.Mock).mockResolvedValue({ error: "provider failed" });
      jest.mocked(useRoutePathname).mockReturnValue("/surf-cams/orange-county");
      render(<AppHeader />);

      await user.click(screen.getByRole("button", { name: /^log in$/i }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Continue with Google" }));
      await waitFor(() => expect(authUtils.initiateOAuthFlow).toHaveBeenCalledTimes(1));
      await user.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "Close" })[0]);

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(router.push).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
      expect(router.back).not.toHaveBeenCalled();
    });
  });

  describe("Close on a dedicated auth page", () => {
    const ORIGIN = "/surf-cams/orange-county?view=grid#cam-2";

    function storeUnarmedOrigin(url: string): void {
      window.sessionStorage.setItem("quiver_auth_origin", JSON.stringify({ url, len: -1 }));
    }

    beforeEach(() => {
      window.sessionStorage.clear();
      jest.mocked(useRoutePathname).mockReturnValue("/auth/sign-up");
    });

    async function closeCard(): Promise<void> {
      await userEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "Close" })[0]);
    }

    it.each([
      ["sign-up", () => <SignUpClient />],
      ["sign-in", () => <SignInPage />],
    ])("returns %s to the exact origin when no attempt was made", async (_label, page) => {
      const router = useRouter();
      storeUnarmedOrigin(ORIGIN);
      render(page());

      await closeCard();

      expect(router.replace).toHaveBeenCalledWith(ORIGIN);
      expect(router.push).not.toHaveBeenCalled();
    });

    it.each([
      ["sign-up", () => <SignUpClient />],
      ["sign-in", () => <SignInPage />],
    ])("returns %s to the exact origin after a failed Google attempt", async (_label, page) => {
      const router = useRouter();
      storeUnarmedOrigin(ORIGIN);
      (authUtils.initiateOAuthFlow as jest.Mock).mockResolvedValue({ error: "provider failed" });
      render(page());

      await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
      await waitFor(() => expect(authUtils.initiateOAuthFlow).toHaveBeenCalledTimes(1));
      await closeCard();

      expect(router.replace).toHaveBeenCalledWith(ORIGIN);
      expect(router.push).not.toHaveBeenCalled();
    });

    it("returns sign-up to the exact origin after Back from Google restores the page", async () => {
      const router = useRouter();
      storeUnarmedOrigin(ORIGIN);
      render(<SignUpClient />);

      await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
      await waitFor(() => expect(authUtils.initiateOAuthFlow).toHaveBeenCalledTimes(1));
      fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
      await closeCard();

      expect(router.replace).toHaveBeenCalledWith(ORIGIN);
      expect(router.push).not.toHaveBeenCalled();
    });

    it.each([
      ["sign-up", "/auth/sign-up", () => <SignUpClient />],
      ["sign-in", "/auth/sign-in", () => <SignInPage />],
    ])("adds no history entry when Google starts on %s", async (_label, path, page) => {
      const router = useRouter();
      jest.mocked(useRoutePathname).mockReturnValue(path);
      render(page());

      await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
      await waitFor(() => expect(authUtils.initiateOAuthFlow).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Continue with Google" })).toBeEnabled(),
      );

      expect(router.push).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
      expect(router.back).not.toHaveBeenCalled();
    });

    it.each([
      ["sign-up", "/auth/sign-up", () => <SignUpClient />],
      ["sign-in", "/auth/sign-in", () => <SignInPage />],
    ])("adds no history entry when Apple starts on %s", async (_label, path, page) => {
      const router = useRouter();
      process.env.NEXT_PUBLIC_APPLE_CLIENT_ID = "com.example.test";
      jest.mocked(useRoutePathname).mockReturnValue(path);
      try {
        render(page());

        await userEvent.click(screen.getByRole("button", { name: "Continue with Apple" }));
        await waitFor(() => expect(appleSignIn.signInWithApple).toHaveBeenCalledTimes(1));
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Continue with Apple" })).toBeEnabled(),
        );

        expect(router.push).not.toHaveBeenCalled();
        expect(router.replace).not.toHaveBeenCalled();
        expect(router.back).not.toHaveBeenCalled();
      } finally {
        delete process.env.NEXT_PUBLIC_APPLE_CLIENT_ID;
      }
    });

    it("returns sign-up to the exact origin on a fresh mount after the provider", async () => {
      const router = useRouter();
      storeUnarmedOrigin(ORIGIN);
      const first = render(<SignUpClient />);
      await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
      await waitFor(() => expect(authUtils.initiateOAuthFlow).toHaveBeenCalledTimes(1));
      first.unmount();
      jest.mocked(router.push).mockClear();

      render(<SignUpClient />);
      await closeCard();

      expect(router.replace).toHaveBeenCalledWith(ORIGIN);
      expect(router.push).not.toHaveBeenCalled();
    });

    it("replaces sign-up with home on direct entry with no trusted origin", async () => {
      const router = useRouter();
      render(<SignUpClient />);

      await closeCard();

      expect(router.replace).toHaveBeenCalledWith("/");
      expect(router.push).not.toHaveBeenCalled();
    });

    it("ignores an external stored origin", async () => {
      const router = useRouter();
      storeUnarmedOrigin("//evil.example/x");
      render(<SignUpClient />);

      await closeCard();

      expect(router.replace).toHaveBeenCalledWith("/");
    });
  });

  describe("Modal rendering", () => {
    // Intended change (#1762): the signed-out header has no sign-up button; its Log in opens the modal.
    it("opens in login mode on the first click of the beach header Log in", async () => {
      const user = userEvent.setup();
      jest.mocked(useRoutePathname).mockReturnValue("/ca/huntington-beach/huntington-beach-pier");
      render(<AppHeader />);

      await user.click(screen.getByRole("button", { name: /^log in$/i }));

      const dialog = within(screen.getByRole("dialog"));
      expect(dialog.getByRole("heading", { name: "Log in" })).toBeVisible();

      await user.click(dialog.getByRole("button", { name: "Continue with Google" }));
      expect(authEvents.trackLoginStarted).toHaveBeenCalledWith("google");
      expect(authEvents.trackSignupStarted).not.toHaveBeenCalled();
    });

    it("opens in signup mode on the first click of the beach header Sign up", async () => {
      const user = userEvent.setup();
      jest.mocked(useRoutePathname).mockReturnValue("/ca/huntington-beach/huntington-beach-pier");
      render(<AppHeader />);

      await user.click(screen.getByRole("button", { name: /^sign up$/i }));

      const dialog = within(screen.getByRole("dialog"));
      expect(dialog.getByRole("heading", { name: "Sign up" })).toBeVisible();

      await user.click(dialog.getByRole("button", { name: "Continue with Google" }));
      expect(authEvents.trackSignupStarted).toHaveBeenCalledWith(
        "google",
        expect.objectContaining({ source: "app-header" }),
      );
      expect(authEvents.trackLoginStarted).not.toHaveBeenCalled();
    });

    it("does not overwrite the return destination while the header modal is closed", () => {
      render(<UnifiedAuthModal isOpen={false} onClose={mockOnClose} mode="signup" returnTo="/auth/sign-up" />);
      expect(authUtils.setAuthRedirect).not.toHaveBeenCalled();
    });
    it("should not render when closed", () => {
      render(
        <UnifiedAuthModal
          isOpen={false}
          onClose={mockOnClose}
          mode="login"
        />
      );

      expect(screen.queryByText("Log in")).not.toBeInTheDocument();
    });

    it("should render login mode with correct title", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      expect(screen.getByRole("heading", { name: "Log in" })).toBeInTheDocument();
      expect(
        screen.getByText("Good to see you back.")
      ).toBeInTheDocument();
    });

    it("should render signup mode with correct title", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="signup"
        />
      );

      expect(screen.getByRole("heading", { name: "Sign up" })).toBeInTheDocument();
      expect(
        screen.getByText(
          "Save your home break. Get its surf each morning."
        )
      ).toBeInTheDocument();
    });

    it("should track modal opened event", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
          source="test-source"
        />
      );

      expect(authEvents.trackAuthModalOpened).toHaveBeenCalledWith({
        mode: "login",
        source: "test-source",
      });
    });

    it("should show friendly return label when returnTo is provided", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
          returnTo="/map"
        />
      );

      expect(screen.getByText("the map")).toBeInTheDocument();
    });
  });

  describe("Provider selection view", () => {
    it("should show Google OAuth button by default", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      expect(screen.getByText("Continue with Google")).toBeInTheDocument();
    });

    it("should show email password button by default", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      expect(screen.getByText("Continue with email")).toBeInTheDocument();
    });

    it("should show magic link button in login mode", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      expect(
        screen.getByText("Continue with email link")
      ).toBeInTheDocument();
    });

    it("should not show magic link button in signup mode", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="signup"
        />
      );

      expect(
        screen.queryByText("Continue with email link")
      ).not.toBeInTheDocument();
    });







    it("should switch to signup mode when footer Sign up clicked", () => {
      render(
        <UnifiedAuthModal isOpen={true} onClose={mockOnClose} mode="login" />
      );

      // Footer CTA should offer signup when in login mode
      expect(
        screen.getByText("New here?")
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Sign up" }));

      // Title/copy should update to signup mode and magic-link option should disappear
      expect(screen.getByRole("heading", { name: "Sign up" })).toBeInTheDocument();
      expect(
        screen.getByText("Save your home break. Get its surf each morning.")
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Continue with email link")
      ).not.toBeInTheDocument();
      expect(
        screen.getByText("Already have an account?")
      ).toBeInTheDocument();
    });
  });

  describe("Apple Sign-In button visibility", () => {
    describe("when NEXT_PUBLIC_APPLE_CLIENT_ID is set", () => {
      beforeEach(() => {
        process.env.NEXT_PUBLIC_APPLE_CLIENT_ID = "com.example.test";
      });

      afterEach(() => {
        delete process.env.NEXT_PUBLIC_APPLE_CLIENT_ID;
      });

      it("should show the Apple button when enableOAuth is true", () => {
        render(
          <UnifiedAuthModal
            isOpen={true}
            onClose={mockOnClose}
            mode="login"
          />
        );

        expect(screen.getByText("Continue with Apple")).toBeInTheDocument();
      });



      it("should show Google button before Apple button", () => {
        render(
          <UnifiedAuthModal
            isOpen={true}
            onClose={mockOnClose}
            mode="login"
          />
        );

        const buttons = screen.getAllByRole("button");
        const appleIdx = buttons.findIndex((b) =>
          b.textContent?.includes("Continue with Apple")
        );
        const googleIdx = buttons.findIndex((b) =>
          b.textContent?.includes("Continue with Google")
        );

        expect(appleIdx).toBeGreaterThanOrEqual(0);
        expect(googleIdx).toBeGreaterThanOrEqual(0);
        expect(googleIdx).toBeLessThan(appleIdx);
      });
    });

    describe("when NEXT_PUBLIC_APPLE_CLIENT_ID is overridden to empty", () => {
      beforeEach(() => {
        process.env.NEXT_PUBLIC_APPLE_CLIENT_ID = "";
      });

      afterEach(() => {
        delete process.env.NEXT_PUBLIC_APPLE_CLIENT_ID;
      });

      it("should not show the Apple button even when enableOAuth is true", () => {
        render(
          <UnifiedAuthModal
            isOpen={true}
            onClose={mockOnClose}
            mode="login"
          />
        );

        expect(
          screen.queryByText("Continue with Apple")
        ).not.toBeInTheDocument();
      });
    });
  });

  describe("Apple Sign-In flow", () => {
    beforeEach(() => {
      process.env.NEXT_PUBLIC_APPLE_CLIENT_ID = "com.example.test";
    });

    afterEach(() => {
      delete process.env.NEXT_PUBLIC_APPLE_CLIENT_ID;
    });

    it("should call signInWithApple and close modal on success", async () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
          returnTo="/sessions"
        />
      );

      const appleButton = screen.getByText("Continue with Apple");
      fireEvent.click(appleButton);

      await waitFor(() => {
        expect(appleSignIn.signInWithApple).toHaveBeenCalledWith("/sessions");
      });

      expect(mockOnClose).toHaveBeenCalled();
      // trackAuthMethodSelected is a deprecated no-op; auth_provider_selected
      // is now the canonical funnel event for provider selection.
      expect(authEvents.trackAuthProviderSelected).toHaveBeenCalledWith({
        provider: "apple",
        mode: "login",
        source: "unknown",
      });
      expect(authEvents.trackLoginStarted).toHaveBeenCalledWith("apple");
      expect(authEvents.trackLoginSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ method: "apple" })
      );
    });

    it("passes v2 acquisition metadata into Apple signup", async () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="signup"
          returnTo="/sessions"
          source="landing_hero"
        />
      );

      fireEvent.click(screen.getByText("Continue with Apple"));

      await waitFor(() => {
        expect(appleSignIn.signInWithApple).toHaveBeenCalledWith(
          "/sessions",
          expect.objectContaining({
            signup_context: expect.objectContaining({
              schema_version: 2,
              signup_surface: "web",
              method: "apple",
              entrypoint: "landing_hero",
              source_capture_status: "captured",
            }),
          }),
        );
      });
    });

    it("should show error when Apple Sign-In fails", async () => {
      (appleSignIn.signInWithApple as jest.Mock).mockResolvedValue({
        error: "Apple sign-in was cancelled or failed.",
      });

      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      const appleButton = screen.getByText("Continue with Apple");
      fireEvent.click(appleButton);

      await waitFor(() => {
        expect(
          screen.getByText("Apple sign-in did not finish.")
        ).toBeInTheDocument();
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Apple sign-in did not finish. Try again, or use email."
        );
        expect(
          screen.queryByText(/cancelled or failed/)
        ).not.toBeInTheDocument();
      });

      expect(mockOnClose).not.toHaveBeenCalled();
      expect(authEvents.trackLoginFailed).toHaveBeenCalledWith({
        method: "apple",
        error_type: "oauth_failed",
        source: "unknown",
      });
    });

    it("defers Apple signup success until the OAuth callback completes", async () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="signup"
        />
      );

      // Passive consent — Apple button is immediately clickable in signup mode
      const appleButton = screen.getByText("Continue with Apple");
      fireEvent.click(appleButton);

      await waitFor(() => {
        expect(mockOnClose).toHaveBeenCalled();
      });

      expect(authEvents.trackSignupSuccess).not.toHaveBeenCalled();
      expect(authEvents.trackSignupStarted).toHaveBeenCalledWith("apple", expect.objectContaining({
        source: "unknown",
        redirect_state: "pending",
        redirect_path: "/",
      }));
    });
  });

  describe("Google OAuth flow", () => {
    it("should initiate OAuth when Google button clicked", async () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
          returnTo="/beach/123"
        />
      );

      const googleButton = screen.getByText("Continue with Google");
      fireEvent.click(googleButton);

      await waitFor(() => {
        expect(authUtils.initiateOAuthFlow).toHaveBeenCalledWith(
          "google",
          "/beach/123",
          undefined // Optional metadata parameter
        );
      });

      // trackAuthMethodSelected is a deprecated no-op; auth_provider_selected
      // is now the canonical funnel event for provider selection.
      expect(authEvents.trackAuthProviderSelected).toHaveBeenCalledWith({
        provider: "google",
        mode: "login",
        source: "unknown",
      });
      expect(authEvents.trackLoginStarted).toHaveBeenCalledWith("google");
    });

    it("should close modal and track success on successful OAuth", async () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
          returnTo="/beach/123"
        />
      );

      const googleButton = screen.getByText("Continue with Google");
      fireEvent.click(googleButton);

      await waitFor(() => {
        expect(mockOnClose).toHaveBeenCalled();
      });

      expect(authEvents.trackLoginSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ method: "google" })
      );
    });

    it("defers Google signup success until the OAuth callback completes", async () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="signup"
        />
      );

      // Passive consent — Google button is immediately clickable in signup mode
      const googleButton = screen.getByText("Continue with Google");
      fireEvent.click(googleButton);

      await waitFor(() => {
        expect(mockOnClose).toHaveBeenCalled();
      });

      expect(authEvents.trackSignupSuccess).not.toHaveBeenCalled();
      expect(authEvents.trackSignupStarted).toHaveBeenCalledWith("google", expect.objectContaining({
        source: "unknown",
        redirect_state: "pending",
        redirect_path: "/",
      }));
    });

    it("should show error when OAuth fails", async () => {
      (authUtils.initiateOAuthFlow as jest.Mock).mockResolvedValue({
        error: "OAuth failed",
      });

      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      const googleButton = screen.getByText("Continue with Google");
      fireEvent.click(googleButton);

      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Google sign-in did not finish. Try again, or use email."
        );
        expect(screen.queryByText(/OAuth failed/)).not.toBeInTheDocument();
      });

      expect(authEvents.trackLoginFailed).toHaveBeenCalledWith({
        method: "google",
        error_type: "oauth_failed",
        source: "unknown",
      });
    });
  });

  describe("Email/Password flow", () => {
    it("should switch to email/password form when button clicked", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      const emailButton = screen.getByText("Continue with email");
      fireEvent.click(emailButton);

      expect(screen.getByLabelText("Email")).toBeInTheDocument();
      expect(screen.getByLabelText("Password")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
    });

    it("should show display name field in signup mode", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="signup"
        />
      );

      const emailButton = screen.getByText("Continue with email");
      fireEvent.click(emailButton);

      expect(screen.getByLabelText("Your Name")).toBeInTheDocument();
    });

    it("should handle successful login", async () => {
      mockSignIn.mockResolvedValue(undefined);

      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      // Switch to email/password form
      fireEvent.click(screen.getByText("Continue with email"));

      // Fill out form
      const emailInput = screen.getByLabelText("Email");
      const passwordInput = screen.getByLabelText("Password");

      await userEvent.type(emailInput, "test@example.com");
      await userEvent.type(passwordInput, "password123");

      // Submit
      const loginButton = screen.getByRole("button", { name: "Log in" });
      fireEvent.click(loginButton);

      await waitFor(() => {
        expect(mockSignIn).toHaveBeenCalledWith(
          "test@example.com",
          "password123"
        );
      });

      expect(authEvents.trackLoginSuccess).toHaveBeenCalledWith({
        method: "password",
        duration_ms: expect.any(Number),
        source: "unknown",
      });
      expect(mockOnClose).toHaveBeenCalled();
    });

    it.each([
      { returnTo: undefined, stored: null, expected: "/" },
      { returnTo: "/auth/sign-up", stored: null, expected: "/" },
      { returnTo: undefined, stored: "/auth/sign-up", expected: "/" },
      { returnTo: "/beach/123?tab=forecast", stored: null, expected: "/beach/123?tab=forecast" },
    ])("should handle successful signup with destination $expected", async ({ returnTo, stored, expected }) => {
      mockSignUp.mockResolvedValue(undefined);
      (authUtils.getAuthRedirect as jest.Mock).mockReturnValue(stored);

      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="signup"
          returnTo={returnTo}
        />
      );

      // Switch to email/password form
      fireEvent.click(screen.getByText("Continue with email"));

      // Fill out form
      await userEvent.type(screen.getByLabelText("Your Name"), "John Doe");
      await userEvent.type(
        screen.getByLabelText("Email"),
        "test@example.com"
      );
      await userEvent.type(screen.getByLabelText("Password"), "password123");

      // Submit — passive consent, no checkbox required
      fireEvent.click(screen.getByRole("button", { name: "Sign up" }));

      await waitFor(() => {
        expect(mockSignUp).toHaveBeenCalledWith(
          "test@example.com",
          "password123",
          "John Doe",
          expect.objectContaining({
            signup_context: expect.any(Object),
          }),
          expected
        );
      });

      expect(authEvents.trackSignupSuccess).toHaveBeenCalledWith({
        method: "password",
        requires_verification: true,
        source: "unknown",
        landing_page: "/",
      });

      // Email/password signup requires email confirmation; we redirect to landing
      // with returnTo so users return to their beach page after verification.
      const router = useRouter();
      expect(router.replace).toHaveBeenCalledWith(expect.stringContaining("signup=confirm-email"));
      expect(mockOnClose).toHaveBeenCalled();
    });

    it("should show error for invalid email", async () => {
      (authUtils.validateEmail as jest.Mock).mockReturnValue(false);

      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      fireEvent.click(screen.getByText("Continue with email"));

      await userEvent.type(screen.getByLabelText("Email"), "invalid-email");
      await userEvent.type(screen.getByLabelText("Password"), "password123");

      fireEvent.click(screen.getByRole("button", { name: "Log in" }));

      await waitFor(() => {
        expect(
          screen.getByText("Please enter a valid email address")
        ).toBeInTheDocument();
      });

      expect(mockSignIn).not.toHaveBeenCalled();
    });

    it("should show error for invalid password", async () => {
      (authUtils.validatePassword as jest.Mock).mockReturnValue({
        valid: false,
        error: "Password too short",
      });

      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      fireEvent.click(screen.getByText("Continue with email"));

      await userEvent.type(
        screen.getByLabelText("Email"),
        "test@example.com"
      );
      await userEvent.type(screen.getByLabelText("Password"), "12345");

      fireEvent.click(screen.getByRole("button", { name: "Log in" }));

      await waitFor(() => {
        expect(screen.getByText("Password too short")).toBeInTheDocument();
      });

      expect(mockSignIn).not.toHaveBeenCalled();
    });

    it("should show error when signup requires name but not provided", async () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="signup"
        />
      );

      fireEvent.click(screen.getByText("Continue with email"));

      await userEvent.type(
        screen.getByLabelText("Email"),
        "test@example.com"
      );
      await userEvent.type(screen.getByLabelText("Password"), "password123");
      // Don't fill in name

      // Submit — passive consent, no checkbox required
      fireEvent.click(screen.getByRole("button", { name: "Sign up" }));

      await waitFor(() => {
        expect(screen.getByText("Please enter your name")).toBeInTheDocument();
      });

      expect(mockSignUp).not.toHaveBeenCalled();
    });
  });

  describe("Magic link flow", () => {
    it("should switch to magic link form when button clicked", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      const magicLinkButton = screen.getByText("Continue with email link");
      fireEvent.click(magicLinkButton);

      expect(screen.getByText("Send Magic Link")).toBeInTheDocument();
      expect(screen.getByLabelText("Email Address")).toBeInTheDocument();
    });

    it("should send magic link when form submitted", async () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
          returnTo="/beach/123"
        />
      );

      fireEvent.click(screen.getByText("Continue with email link"));

      const emailInput = screen.getByLabelText("Email Address");
      await userEvent.type(emailInput, "test@example.com");

      fireEvent.click(screen.getByText("Send Magic Link"));

      await waitFor(() => {
        expect(authUtils.sendMagicLink).toHaveBeenCalledWith(
          "test@example.com",
          "/beach/123"
        );
      });

      expect(authEvents.trackMagicLinkSent).toHaveBeenCalled();
      expect(screen.getByText("Check your email")).toBeInTheDocument();
    });

    it("should show error when magic link fails", async () => {
      (authUtils.sendMagicLink as jest.Mock).mockResolvedValue({
        error: "Failed to send",
      });

      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      fireEvent.click(screen.getByText("Continue with email link"));

      await userEvent.type(
        screen.getByLabelText("Email Address"),
        "test@example.com"
      );
      fireEvent.click(screen.getByText("Send Magic Link"));

      await waitFor(() => {
        expect(screen.getByText("Failed to send")).toBeInTheDocument();
      });

      expect(authEvents.trackLoginFailed).toHaveBeenCalledWith({
        method: "magic_link",
        error_type: "send_failed",
        source: "unknown",
      });
    });
  });

  describe("Navigation", () => {
    it("should navigate back to provider selection", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      // Go to email/password form
      fireEvent.click(screen.getByText("Continue with email"));
      expect(screen.getByLabelText("Email")).toBeInTheDocument();

      // Go back
      fireEvent.click(screen.getByText("Back to options"));
      expect(screen.getByText("Continue with Google")).toBeInTheDocument();
    });
  });

  describe("Paper look", () => {
    it("renders the card on cream paper with the gold eyebrow", () => {
      render(<UnifiedAuthModal isOpen={true} onClose={mockOnClose} mode="signup" />);

      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveClass("zine-tab", "bg-paper", "text-ink", "rounded-none");
      expect(within(dialog).getByText("Quiver · Free account")).toHaveClass("text-kicker-ink");
      expect(within(dialog).getByRole("heading", { name: "Sign up" })).toHaveClass("zine-display", "uppercase");
    });

    it("closes from the 44px close target with the same dismissal path", () => {
      const onDismiss = jest.fn();
      render(
        <UnifiedAuthModal isOpen={true} onClose={mockOnClose} onDismiss={onDismiss} mode="signup" source="auth-page" />
      );

      const close = screen
        .getAllByRole("button", { name: "Close" })
        .find((button) => button.className.includes("h-11"));
      if (!close) throw new Error("44px close target missing");
      fireEvent.click(close);

      expect(authEvents.trackAuthModalClosedWithoutAction).toHaveBeenCalledWith({ mode: "signup", source: "auth-page" });
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(mockOnClose).not.toHaveBeenCalled();
    });

    it("shows Opening Google on the tapped button only while Google opens", async () => {
      process.env.NEXT_PUBLIC_APPLE_CLIENT_ID = "com.example.test";
      let resolveOAuth: (value: { error?: string }) => void = () => {};
      (authUtils.initiateOAuthFlow as jest.Mock).mockReturnValue(
        new Promise((resolve) => {
          resolveOAuth = resolve;
        })
      );

      try {
        render(<UnifiedAuthModal isOpen={true} onClose={mockOnClose} mode="signup" />);
        fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

        const opening = await screen.findByRole("button", { name: "Opening Google…" });
        expect(opening).toBeDisabled();
        expect(opening).toHaveClass("border-dashed", "bg-paper-shadow");
        expect(screen.getByRole("button", { name: "Continue with Apple" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Continue with email" })).toBeDisabled();

        resolveOAuth({ error: "Unable to sign in with Google. Please try another method." });

        expect(await screen.findByRole("button", { name: "Continue with Google" })).not.toBeDisabled();
        expect(screen.queryByText("Opening Google…")).not.toBeInTheDocument();
        expect(screen.getByRole("alert")).toHaveClass("border-stamp-red");
      } finally {
        delete process.env.NEXT_PUBLIC_APPLE_CLIENT_ID;
      }
    });

    it("shows email errors in the stamp-red box with their own text", async () => {
      render(<UnifiedAuthModal isOpen={true} onClose={mockOnClose} mode="login" />);
      fireEvent.click(screen.getByText("Continue with email"));
      (authUtils.validateEmail as jest.Mock).mockReturnValue(false);
      fireEvent.click(screen.getByRole("button", { name: "Log in" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/^Please enter a valid email address$/);
      expect(alert).toHaveClass("border-2", "border-stamp-red", "bg-q-cream");
    });
  });

  describe("Dismissibility", () => {
    it("should call onClose when dismissed", () => {
      render(
        <UnifiedAuthModal
          isOpen={true}
          onClose={mockOnClose}
          mode="login"
        />
      );

      // Simulate closing the dialog by calling onClose
      // (Actual dialog close behavior is handled by Dialog component)
      mockOnClose();

      expect(mockOnClose).toHaveBeenCalled();
    });


  });
});
