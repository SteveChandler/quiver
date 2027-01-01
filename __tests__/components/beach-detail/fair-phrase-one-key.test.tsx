/**
 * @jest-environment jsdom
 */

import { within, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PublicForecastAnswer } from "@/components/beach-detail/public-forecast-answer";
import { LegacyForecastDecisionScope } from "@/components/beach-detail/authenticated-forecast-decision";
import { TodaySurfCall } from "@/components/beach-detail/zine/today-surf-call";
import { useAuth } from "@/context/auth-context";
import { fairActionPhrase } from "@/lib/utils/fair-action-phrase";
import type { Beach } from "@/types/database";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

jest.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/pr/rincon/rincon",
}));
jest.mock("@/components/beach-detail/rip-current-warning", () => ({
  RipCurrentWarning: () => null,
}));
jest.mock("@/context/auth-context", () => ({ useAuth: jest.fn() }));
jest.mock("@/lib/posthog-client", () => ({ captureClientPostHogEvent: jest.fn() }));

// The tier start (06:30 UTC) and the display start (11:15 UTC) fall on different
// surf dates with the 11:00 UTC line and with the 07:00 UTC line (quiver#1755).
// For this beach the two surf dates give different phrases.
const beach = { id: "beach-rincon", name: "Rincon", timezone: "America/Puerto_Rico" } as Beach;
const tierStart = "2026-09-10T06:30:00.000Z";
const displayStart = "2026-09-10T11:15:00.000Z";
const windowEnd = "2026-09-10T13:45:00.000Z";

const tier = { verdict: "MAYBE", bestWindowStart: tierStart };
const report = {
  verdict: "MAYBE",
  score: 58,
  userTier: "intermediate",
  bestWindowStart: tierStart,
  bestWindowEnd: windowEnd,
  peakTime: "2026-09-10T12:00:00.000Z",
  tiers: { beginner: tier, intermediate: tier, advanced: tier },
} as unknown as SurfCallResult;
const context = {
  beachId: beach.id,
  localDate: "2026-09-10",
  displayWindowStart: displayStart,
  displayWindowEnd: windowEnd,
  timezone: "America/Puerto_Rico",
} as ForecastRecommendationContext;

function phrase(instantIso: string): string {
  return fairActionPhrase({ beachId: beach.id, instantIso });
}

beforeEach(() => {
  jest.mocked(useAuth).mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
});

it("prints the FAIR label with no phrase on the answer deck and the surf call card, and the window once", () => {
  jest.useFakeTimers().setSystemTime(new Date("2026-09-10T10:00:00Z"));

  render(
    <LegacyForecastDecisionScope report={report} context={context} isTomorrow={false} presentReport={null} isAuthenticated>
      <PublicForecastAnswer
        beach={beach}
        report={report}
        context={context}
        generalCall={null}
        isTomorrow={false}
        publicDecisionWindow={{ start: displayStart, end: windowEnd }}
        nearbyBeaches={[]}
        headingLevel="h1"
        returnTo="/pr/rincon/rincon"
      />
      <TodaySurfCall beach={beach} surfCallReport={report} beachTimezone="America/Puerto_Rico" />
    </LegacyForecastDecisionScope>,
  );

  const deck = within(screen.getByTestId("public-forecast-answer"));
  const overview = within(screen.getByRole("region", { name: "Today's surf call" }));
  for (const view of [deck, overview]) {
    expect(view.getByText("FAIR")).toBeInTheDocument();
    expect(view.queryByText(phrase(displayStart))).not.toBeInTheDocument();
    expect(view.queryByText(phrase(tierStart))).not.toBeInTheDocument();
  }
  expect(screen.getAllByText(/9:45 AM/)).toEqual([overview.getByText("BEST 7:15 AM–9:45 AM")]);
  jest.useRealTimers();
});
