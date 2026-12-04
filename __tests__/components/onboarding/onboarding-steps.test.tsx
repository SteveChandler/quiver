import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HomeBeachStep } from "@/components/onboarding/steps/home-beach-step";
import { ExperienceLevelStep } from "@/components/onboarding/steps/experience-level-step";
import { PayoffStep } from "@/components/onboarding/steps/payoff-step";
import { useOnboardingStore } from "@/store/onboarding-store";
import { useProfileContext } from "@/context/profile-context";
import { useForecastPreview } from "@/hooks/use-forecast-preview";
import { saveOnboardingData } from "@/actions/onboarding-actions";
import { data as dataClient } from "@/lib/data/client";
import { getLocalDateString } from "@/lib/utils/timezone-utils";
import { toast } from "sonner";

// Mock the store
jest.mock("@/store/onboarding-store");
const mockUseOnboardingStore = useOnboardingStore as unknown as jest.Mock;

// Mock global fetch for HomeBeachStep
global.fetch = jest.fn(() =>
  Promise.resolve({ ok: true, json: async () => ({ data: [] }) } as Response),
);

// Mock useTrackEvent — HomeBeachStep emits onboarding_step events with
// geolocation_state metadata on mount (Workstream W5).
const mockTrack = jest.fn();
jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: mockTrack }),
}));

// Mock dependencies for PayoffStep
jest.mock("@/context/profile-context", () => ({
  useProfileContext: () => ({ updateProfile: jest.fn() }),
}));

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: { id: "test-user" } }),
}));

jest.mock("@/hooks/use-forecast-preview");
const mockUseForecastPreview = useForecastPreview as jest.Mock;

jest.mock("@/actions/onboarding-actions");
const mockSaveOnboardingData = saveOnboardingData as jest.Mock;

jest.mock("@/lib/data/client", () => ({
  data: {
    intel: {
      getDaily: jest.fn(),
    },
  },
}));
const mockGetDaily = dataClient.intel.getDaily as jest.Mock;

jest.mock("@/lib/utils/timezone-utils");
const mockGetLocalDateString = getLocalDateString as jest.Mock;

jest.mock("sonner", () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
  },
}));

jest.mock("@/hooks/use-reduced-motion", () => ({
  useReducedMotion: () => true, // Disable animations in tests
}));

jest.mock("canvas-confetti", () => jest.fn());

jest.mock("next/navigation", () => ({
  useRouter: () => ({
    push: jest.fn(),
    refresh: jest.fn(),
  }),
  useSearchParams: () => ({
    get: jest.fn(() => null),
  }),
}));

describe("Onboarding Step Components - New 3-Step Flow", () => {
  const mockUpdateData = jest.fn();
  const mockNextStep = jest.fn();
  const mockPrevStep = jest.fn();
  const mockCompleteOnboarding = jest.fn();

  const mockCloseDialog = jest.fn();

  // Default store state
  const defaultStore = {
    data: {},
    updateData: mockUpdateData,
    nextStep: mockNextStep,
    prevStep: mockPrevStep,
    completeOnboarding: mockCompleteOnboarding,
    closeDialog: mockCloseDialog,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseOnboardingStore.mockReturnValue(defaultStore);
    mockUseForecastPreview.mockReturnValue({
      forecastPreview: null,
      loading: false,
    });
    mockGetLocalDateString.mockReturnValue("2026-02-10");
  });

  describe("HomeBeachStep", () => {
    // Stub navigator.geolocation so the auto-prompt-on-mount path doesn't
    // throw in JSDOM. Default = unavailable; specific tests override.
    const originalGeolocation = (
      global.navigator as Navigator & { geolocation?: Geolocation }
    ).geolocation;

    beforeEach(() => {
      mockTrack.mockClear();
      // Default: geolocation unavailable in JSDOM. Tests that exercise the
      // granted/denied paths override navigator.geolocation directly.
      Object.defineProperty(global.navigator, "geolocation", {
        configurable: true,
        value: undefined,
      });
    });

    afterEach(() => {
      Object.defineProperty(global.navigator, "geolocation", {
        configurable: true,
        value: originalGeolocation,
      });
    });

    it("renders search input", () => {
      render(<HomeBeachStep />);
      expect(
        screen.getByPlaceholderText(/e.g., Malibu, Pipeline, Rincon/i),
      ).toBeInTheDocument();
    });

    it("renders continue button", () => {
      render(<HomeBeachStep />);
      expect(
        screen.getByRole("button", { name: /Continue/i }),
      ).toBeInTheDocument();
    });

    it("does NOT render a Maybe later skip button — HomeBeachStep is required", () => {
      // Plan abstract-exploring-phoenix (Commit B): HomeBeachStep is the
      // single required activation gate. Continue is disabled until a beach
      // is selected; there is no skip affordance on this step. The dialog
      // as a whole is still dismissable via the ESC key / browser back, but
      // not via an in-step Maybe later button.
      render(<HomeBeachStep />);
      expect(
        screen.queryByRole("button", { name: /Maybe later/i }),
      ).not.toBeInTheDocument();
    });

    it("Continue button is disabled until a beach is selected", () => {
      render(<HomeBeachStep />);
      const continueBtn = screen.getByRole("button", { name: /Continue/i });
      expect(continueBtn).toBeDisabled();
    });

    it("does NOT render a Find me / opt-in geolocation button — auto-prompts on mount", () => {
      // Workstream W5: geolocation prompt fires automatically on mount.
      // The previous opt-in "Find me" button was removed; manual search is
      // the always-available fallback (covered by the search-input test).
      render(<HomeBeachStep />);
      expect(
        screen.queryByRole("button", { name: /Find me/i }),
      ).not.toBeInTheDocument();
    });

    it("emits onboarding_step with geolocation_state='unavailable' when navigator.geolocation is missing", () => {
      render(<HomeBeachStep />);
      // First emit on mount = pending; second emit = unavailable (synchronous fallback).
      expect(mockTrack).toHaveBeenCalledWith(
        "onboarding_step",
        expect.objectContaining({
          metadata: expect.objectContaining({
            step: "home_beach_geolocation",
            step_name: "home_beach",
            geolocation_state: "pending",
          }),
        }),
      );
      expect(mockTrack).toHaveBeenCalledWith(
        "onboarding_step",
        expect.objectContaining({
          metadata: expect.objectContaining({
            step: "home_beach_geolocation",
            geolocation_state: "unavailable",
          }),
        }),
      );
    });

    it("emits geolocation_state='denied' when the user denies the permission prompt", async () => {
      Object.defineProperty(global.navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (
            _success: PositionCallback,
            error: PositionErrorCallback,
          ) => {
            error({
              code: 1,
              message: "User denied geolocation",
              PERMISSION_DENIED: 1,
              POSITION_UNAVAILABLE: 2,
              TIMEOUT: 3,
            } as GeolocationPositionError);
          },
        },
      });

      render(<HomeBeachStep />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledWith(
          "onboarding_step",
          expect.objectContaining({
            metadata: expect.objectContaining({
              geolocation_state: "denied",
            }),
          }),
        );
      });

      // Falls back to search-first UI silently — no error toast, search input
      // still rendered.
      expect(toast.error).not.toHaveBeenCalled();
      expect(
        screen.getByPlaceholderText(/e.g., Malibu, Pipeline, Rincon/i),
      ).toBeInTheDocument();
    });

    it("emits geolocation_state='granted' when permission is granted", async () => {
      Object.defineProperty(global.navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (success: PositionCallback) => {
            success({
              coords: {
                latitude: 33.7,
                longitude: -118.3,
                accuracy: 10,
                altitude: null,
                altitudeAccuracy: null,
                heading: null,
                speed: null,
                toJSON: () => ({}),
              },
              timestamp: Date.now(),
              toJSON: () => ({}),
            } as GeolocationPosition);
          },
        },
      });

      render(<HomeBeachStep />);

      await waitFor(() => {
        expect(mockTrack).toHaveBeenCalledWith(
          "onboarding_step",
          expect.objectContaining({
            metadata: expect.objectContaining({
              geolocation_state: "granted",
            }),
          }),
        );
      });
    });

    // Note: full search/selection flow tested in E2E (e2e/onboarding.spec.ts).
  });

  describe("ExperienceLevelStep", () => {
    // Plan E2: this step previously rendered two columns (experience +
    // time-bucket). The "When do you surf?" question + preferredTime
    // capture were dropped — nothing downstream reads pref_time_bucket
    // (the dead-table write), and profiles.preferred_session_time is
    // now set exclusively by Oracle's SessionTimeSelector. Tests below
    // cover only the remaining experience-level + navigation behavior.

    it("renders the experience-level question only (no time question)", () => {
      render(<ExperienceLevelStep />);

      expect(screen.getByText(/What kind of surfer\??/i)).toBeInTheDocument();
      // The former "When do you surf?" prompt must be gone.
      expect(screen.queryByText(/When do you surf\?/i)).not.toBeInTheDocument();
      expect(screen.queryByText("Dawn Patrol")).not.toBeInTheDocument();
      expect(screen.queryByText("After Work")).not.toBeInTheDocument();
    });

    it("renders all 4 experience level options", () => {
      render(<ExperienceLevelStep />);

      expect(screen.getByText("Beginner")).toBeInTheDocument();
      expect(screen.getByText("Intermediate")).toBeInTheDocument();
      expect(screen.getByText("Advanced")).toBeInTheDocument();
      expect(screen.getByText("Expert")).toBeInTheDocument();
    });

    it("renders Back, Maybe later, and Continue buttons", () => {
      render(<ExperienceLevelStep />);

      expect(screen.getByRole("button", { name: /Back/i })).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Maybe later/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Continue/i }),
      ).toBeInTheDocument();
    });

    it("clicking Maybe later dismisses the dialog (not just the step)", async () => {
      const user = userEvent.setup();
      render(<ExperienceLevelStep />);

      const maybeLaterBtn = screen.getByRole("button", {
        name: /Maybe later/i,
      });
      await user.click(maybeLaterBtn);

      expect(mockCloseDialog).toHaveBeenCalled();
      expect(mockNextStep).not.toHaveBeenCalled();
      expect(mockUpdateData).not.toHaveBeenCalled();
      expect(mockTrack).toHaveBeenCalledWith("onboarding_step", {
        metadata: {
          step: "dismissed",
          step_name: "dismissed",
          source_step: "experience_level",
        },
        debounceMs: 0,
      });
    });

    it("clicking Back calls prevStep", async () => {
      const user = userEvent.setup();
      render(<ExperienceLevelStep />);

      const backBtn = screen.getByRole("button", { name: /Back/i });
      await user.click(backBtn);

      expect(mockPrevStep).toHaveBeenCalled();
    });

    it("selecting a level and clicking Continue updates experienceLevel then nextStep", async () => {
      const user = userEvent.setup();
      render(<ExperienceLevelStep />);

      const intermediateBtn = screen
        .getByText("Intermediate")
        .closest("button");
      if (intermediateBtn) await user.click(intermediateBtn);

      const continueBtn = screen.getByRole("button", { name: /Continue/i });
      await user.click(continueBtn);

      // Only experienceLevel is captured — no preferredTime key.
      expect(mockUpdateData).toHaveBeenCalledWith({
        experienceLevel: "intermediate",
      });
      expect(mockNextStep).toHaveBeenCalled();
    });

    it("pre-fills experienceLevel from store data", () => {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: { experienceLevel: "intermediate" },
      });

      render(<ExperienceLevelStep />);

      const intermediateBtn = screen
        .getByText("Intermediate")
        .closest("button");
      expect(intermediateBtn?.className).toContain("border-[#F78E42]");
    });

    it("Continue without any selection still calls nextStep (acts like skip)", async () => {
      const user = userEvent.setup();
      render(<ExperienceLevelStep />);

      const continueBtn = screen.getByRole("button", { name: /Continue/i });
      await user.click(continueBtn);

      expect(mockNextStep).toHaveBeenCalled();
    });
  });

  describe("PayoffStep", () => {
    beforeEach(() => {
      // Default successful save response
      mockSaveOnboardingData.mockResolvedValue({
        success: true,
        data: { success: true, profile: { id: "user-123" } },
      });

      // Default no intel
      mockGetDaily.mockResolvedValue(null);
    });

    it("renders payoff-step test ID", () => {
      render(<PayoffStep />);
      expect(screen.getByTestId("payoff-step")).toBeInTheDocument();
    });

    it("shows loading skeleton while intel is loading", () => {
      // Never resolve the intel promise — keeps intelLoading true on first render
      mockGetDaily.mockReturnValue(new Promise(() => {}));

      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      render(<PayoffStep />);

      // Check for loading skeletons (animated pulse divs)
      const container = screen.getByTestId("payoff-step");
      const skeletons = container.querySelectorAll(".animate-pulse");
      expect(skeletons.length).toBeGreaterThan(0);
    });

    it("shows beach name from store data", async () => {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Pipeline",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(
          screen.getByText(/You're set up for Pipeline/i),
        ).toBeInTheDocument();
      });
    });

    it("shows Your Best Window card when intel resolves with data", async () => {
      const mockIntel = {
        best_window_start: "06:00:00",
        best_window_end: "09:00:00",
        best_window_description: "Perfect offshore winds",
        conditions_score: 8,
        surf_min_ft: 3,
        surf_max_ft: 5,
        current_wave_height_label: "2-3ft",
        best_window_wave_height_label: "3-4ft",
        wind_quality: "offshore",
        wind_speed_mph: 10,
      };

      mockGetDaily.mockResolvedValue(mockIntel);

      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Pipeline",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(screen.getByText(/Your Best Window/i)).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(screen.getByText(/Perfect offshore winds/i)).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(screen.getByText("3-4ft")).toBeInTheDocument();
      });

      // Score is rendered via AnimatedScore (spring animation) — in JSDOM it stays at 0
      // Just verify the score display structure exists
      await waitFor(() => {
        expect(screen.getByText(/\/10/i)).toBeInTheDocument();
      });
    });

    it("keeps physical conditions but hides cached positive intel during a hold", async () => {
      mockGetDaily.mockResolvedValue({
        best_window_start: "06:00:00",
        best_window_end: "09:00:00",
        best_window_description: "Perfect offshore winds",
        conditions_score: 8,
        surf_description: "Clean and firing",
        current_wave_height_label: "4-5ft",
        best_window_wave_height_label: "5-6ft",
        wind_quality: "offshore",
        wind_speed_mph: 10,
        wind_direction_text: "E",
        recommendationAvailability: {
          state: "none",
          reasonCode: "major_event_hold",
          holdEpoch: "held-epoch",
        },
      });
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Pipeline",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(
          screen.getByTestId("major-event-hold-payoff-neutral"),
        ).toHaveTextContent("4-5ft");
      });
      expect(
        screen.getByTestId("major-event-hold-payoff-neutral"),
      ).toHaveTextContent("10mph E");
      expect(screen.queryByText(/Your Best Window/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Perfect offshore winds/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/offshore/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/\/10/i)).not.toBeInTheDocument();
      expect(screen.queryByText("5-6ft")).not.toBeInTheDocument();
    });

    it("shows fallback forecast card when no intel but forecastPreview available", async () => {
      mockUseForecastPreview.mockReturnValue({
        forecastPreview: {
          wave_height: "3-5 ft",
          wind_speed: "10 mph",
          wind_direction: "offshore",
        },
        loading: false,
      });

      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(screen.getByText(/Today's Conditions/i)).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(screen.getByText(/3-5 ft/i)).toBeInTheDocument();
      });
    });

    it("shows no forecast card or home-page claim when the forecast preview is empty", async () => {
      mockUseForecastPreview.mockReturnValue({
        forecastPreview: { wave_height: null, wind_speed: null, wind_direction: null },
        loading: false,
      });

      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(screen.getByText(/You're set up for Malibu/i)).toBeInTheDocument();
      });
      expect(screen.queryByText(/Today's Conditions/i)).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Full forecast available on your home page/i),
      ).not.toBeInTheDocument();
    });

    it("shows no surf-call claim when neither intel nor forecast available", async () => {
      mockUseForecastPreview.mockReturnValue({
        forecastPreview: null,
        loading: false,
      });

      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(screen.getByText(/You're set up for Malibu/i)).toBeInTheDocument();
      });
      expect(
        screen.queryByText(/Your surf call is ready on the home page/i),
      ).not.toBeInTheDocument();
    });

    it("shows XP badge after loading", async () => {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(screen.getByText(/\+100 XP/i)).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(screen.getByText(/Kook/i)).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(
          screen.getByText(/Log sessions to train your beach/i),
        ).toBeInTheDocument();
      });
    });

    it("shows CTA button after loading", async () => {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: /Let's go/i }),
        ).toBeInTheDocument();
      });
    });

    it("does NOT call saveOnboardingData on mount — save is deferred to handleFinish", async () => {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      render(<PayoffStep />);

      // Wait for the component to finish all initial async work (intel fetch)
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: /Let's go/i }),
        ).toBeInTheDocument();
      });

      // Save must NOT have fired on mount — it would race the dialog stale-close
      // effect and dismiss the dialog before the user sees this button.
      // See project_onboarding_payoff_step_bug.md.
      expect(mockSaveOnboardingData).not.toHaveBeenCalled();
    });

    it("calls saveOnboardingData when the user clicks the finish button", async () => {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      const user = userEvent.setup();
      render(<PayoffStep />);

      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: /Let's go/i }),
        ).toBeInTheDocument();
      });

      const ctaButton = screen.getByRole("button", { name: /Let's go/i });
      await user.click(ctaButton);

      await waitFor(() => {
        expect(mockSaveOnboardingData).toHaveBeenCalledWith({
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
          referralCode: undefined,
          timezone: expect.any(String),
        });
      });
    });

    it("shows complete-onboarding-button test ID on CTA", async () => {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(
          screen.getByTestId("complete-onboarding-button"),
        ).toBeInTheDocument();
      });
    });

    it("shows error toast when save fails after clicking finish", async () => {
      mockSaveOnboardingData.mockResolvedValue({
        success: false,
        error: "Database error",
      });

      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
        },
      });

      const user = userEvent.setup();
      render(<PayoffStep />);

      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: /Let's go/i }),
        ).toBeInTheDocument();
      });

      const ctaButton = screen.getByRole("button", { name: /Let's go/i });
      await user.click(ctaButton);

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          expect.stringContaining("Database error"),
        );
      });

      // Onboarding should NOT be marked complete when save fails
      expect(mockCompleteOnboarding).not.toHaveBeenCalled();
    });

    it("fetches daily intel with correct parameters", async () => {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-456",
          homeBeachName: "Rincon",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        expect(mockGetDaily).toHaveBeenCalledWith("beach-456", "2026-02-10");
      });
    });

    it("displays formatted time from intel best window", async () => {
      const mockIntel = {
        best_window_start: "06:00:00",
        best_window_end: "09:00:00",
      };

      mockGetDaily.mockResolvedValue(mockIntel);

      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Pipeline",
        },
      });

      render(<PayoffStep />);

      await waitFor(() => {
        // Time formatting is locale-dependent, just check that times are displayed
        const timeElements = screen.getAllByText(/AM|PM/i);
        expect(timeElements.length).toBeGreaterThanOrEqual(1);
      });
    });

    it("completes onboarding and stays on the current page (no navigation)", async () => {
      // Flag off: the app handoff panel does not open, so "Let's go" closes the dialog.
      process.env.NEXT_PUBLIC_POST_SIGNUP_APP_HANDOFF = "false";
      const mockPush = jest.fn();
      const mockRefresh = jest.fn();

      jest.spyOn(require("next/navigation"), "useRouter").mockReturnValue({
        push: mockPush,
        refresh: mockRefresh,
      });

      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: {
          homeBeachId: "beach-123",
          homeBeachName: "Malibu",
          homeBeachSlug: "malibu-surfrider",
          homeBeachCity: "Malibu",
          homeBeachState: "CA",
        },
      });

      const user = userEvent.setup();
      render(<PayoffStep />);

      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: /Let's go/i }),
        ).toBeInTheDocument();
      });

      const ctaButton = screen.getByRole("button", { name: /Let's go/i });
      await user.click(ctaButton);

      await waitFor(() => {
        expect(mockCompleteOnboarding).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(mockRefresh).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith("Welcome to Quiver!");
      });

      // Product intent: keep the user on whatever page they signed up on.
      // handleFinish must NOT call router.push with any URL — not the home break,
      // not /?tab=forecast, not anything. See project_onboarding_payoff_step_bug.md
      // for why the previous navigation behavior was a bug.
      expect(mockPush).not.toHaveBeenCalled();
      delete process.env.NEXT_PUBLIC_POST_SIGNUP_APP_HANDOFF;
    });
  });

  describe("PayoffStep app handoff (post_signup_app_handoff)", () => {
    const IPHONE_UA =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    const ANDROID_UA =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
    const MAC_UA =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    let mockRefresh: jest.Mock;

    function setDevice(userAgent: string, maxTouchPoints = 0): void {
      jest.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
      // jsdom has no maxTouchPoints; define it for the iPad check.
      Object.defineProperty(window.navigator, "maxTouchPoints", {
        configurable: true,
        get: () => maxTouchPoints,
      });
    }

    async function finish(beachName: string | null = "Huntington Beach Pier") {
      mockUseOnboardingStore.mockReturnValue({
        ...defaultStore,
        data: { homeBeachId: "beach-123", homeBeachName: beachName },
      });
      const user = userEvent.setup();
      render(<PayoffStep />);
      const cta = await screen.findByRole("button", { name: /Let's go/i });
      await user.click(cta);
      return user;
    }

    beforeEach(() => {
      delete process.env.NEXT_PUBLIC_POST_SIGNUP_APP_HANDOFF;
      window.sessionStorage.clear();
      mockRefresh = jest.fn();
      jest.spyOn(require("next/navigation"), "useRouter").mockReturnValue({
        push: jest.fn(),
        refresh: mockRefresh,
      });
      mockSaveOnboardingData.mockResolvedValue({
        success: true,
        data: { success: true, profile: { id: "user-123" } },
      });
      mockGetDaily.mockResolvedValue(null);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it("iPhone: opens the panel after the save, and Not now finishes onboarding", async () => {
      setDevice(IPHONE_UA);
      const user = await finish();

      const panel = await screen.findByTestId("post-signup-handoff");
      expect(panel).toHaveAttribute("data-platform", "iphone");
      expect(mockSaveOnboardingData).toHaveBeenCalled();
      expect(
        screen.getByRole("heading", { name: "Free alerts for Huntington Beach Pier" }),
      ).toBeInTheDocument();
      const cta = screen.getByTestId("post-signup-handoff-cta");
      expect(cta).toHaveTextContent("Get the app");
      expect(cta.getAttribute("href")).toContain("go.quiversurf.app/app/handoff");
      expect(cta.getAttribute("href")).toContain("surface=post_signup_handoff");
      expect(screen.getByText("Free on the App Store")).toBeInTheDocument();
      // The dialog stays open until the user leaves the panel.
      expect(mockCompleteOnboarding).not.toHaveBeenCalled();
      // One ask per visit: the panel claims the visit.
      expect(window.sessionStorage.getItem("quiver_install_ask_claimed_v1")).not.toBeNull();

      await user.click(screen.getByTestId("post-signup-handoff-not-now"));
      expect(mockCompleteOnboarding).toHaveBeenCalledTimes(1);
      expect(mockRefresh).toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith("Welcome to Quiver!");
      expect(screen.queryByTestId("post-signup-handoff")).not.toBeInTheDocument();
    });

    it("chips repeat the values on the payoff card (best window and hold)", async () => {
      setDevice(IPHONE_UA);
      mockGetDaily.mockResolvedValue({
        best_window_start: "06:00:00",
        best_window_end: "09:00:00",
        current_wave_height_label: "2-3ft",
        best_window_wave_height_label: "3-4ft",
        wind_quality: "offshore",
        wind_speed_mph: 7,
        wind_direction_text: "W",
      });
      await finish();

      const chips = await screen.findByTestId("post-signup-handoff-chips");
      expect(chips).toHaveTextContent("3-4ft");
      expect(chips).toHaveTextContent("offshore 7mph");
      expect(chips).not.toHaveTextContent("2-3ft");
    });

    it("chips during a hold use the current height and wind, as the card does", async () => {
      setDevice(IPHONE_UA);
      mockGetDaily.mockResolvedValue({
        current_wave_height_label: "4-5ft",
        best_window_wave_height_label: "5-6ft",
        wind_quality: "offshore",
        wind_speed_mph: 10,
        wind_direction_text: "E",
        recommendationAvailability: { state: "none", reasonCode: "major_event_hold", holdEpoch: "e" },
      });
      await finish();

      const chips = await screen.findByTestId("post-signup-handoff-chips");
      expect(chips).toHaveTextContent("4-5ft");
      expect(chips).toHaveTextContent("10mph E");
      expect(chips).not.toHaveTextContent("5-6ft");
      expect(chips).not.toHaveTextContent("offshore");
    });

    it("does not open the panel when the save fails", async () => {
      setDevice(IPHONE_UA);
      mockSaveOnboardingData.mockResolvedValue({ success: false, error: "Database error" });
      await finish();

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(screen.queryByTestId("post-signup-handoff")).not.toBeInTheDocument();
      expect(mockCompleteOnboarding).not.toHaveBeenCalled();
    });

    it("Android: offers the beta handoff and does not refresh over its in-app link", async () => {
      // This case covers the flag-off fallback; a local .env with the Play
      // flag on must not change it.
      const playFlag = process.env.NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED;
      delete process.env.NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED;
      try {
        setDevice(ANDROID_UA);
        const user = await finish();

        const panel = await screen.findByTestId("post-signup-handoff");
        expect(panel).toHaveAttribute("data-platform", "android");
        const cta = screen.getByTestId("android-waitlist-cta");
        expect(cta).toHaveTextContent("Get the Android beta");
        expect(cta.getAttribute("href")).toContain("/android-beta");
        expect(screen.getByText("Google Play beta · free")).toBeInTheDocument();

        await user.click(cta);
        expect(mockCompleteOnboarding).toHaveBeenCalledTimes(1);
        expect(mockRefresh).not.toHaveBeenCalled();
      } finally {
        if (playFlag !== undefined) {
          process.env.NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED = playFlag;
        }
      }
    });

    it("desktop: shows the send-to-phone QR code", async () => {
      setDevice(MAC_UA);
      await finish();

      const panel = await screen.findByTestId("post-signup-handoff");
      expect(panel).toHaveAttribute("data-platform", "desktop");
      expect(await screen.findByTestId("app-handoff-qr")).toBeInTheDocument();
    });

    it("iPad: no panel, onboarding finishes as before", async () => {
      setDevice(MAC_UA, 5);
      await finish();

      await waitFor(() => expect(mockCompleteOnboarding).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId("post-signup-handoff")).not.toBeInTheDocument();
    });

    it("flag off: no panel, onboarding finishes as before", async () => {
      process.env.NEXT_PUBLIC_POST_SIGNUP_APP_HANDOFF = "false";
      setDevice(IPHONE_UA);
      await finish();

      await waitFor(() => expect(mockCompleteOnboarding).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId("post-signup-handoff")).not.toBeInTheDocument();
    });

    it("no beach name: falls back to the approved home-break headline", async () => {
      setDevice(IPHONE_UA);
      await finish(null);

      expect(
        await screen.findByRole("heading", { name: "Free alerts for your home break" }),
      ).toBeInTheDocument();
      expect(screen.queryByTestId("post-signup-handoff-chips")).not.toBeInTheDocument();
    });
  });
});
