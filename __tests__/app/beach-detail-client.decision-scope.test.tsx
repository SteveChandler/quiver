import React from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useAuth } from "@/context/auth-context";
import { BeachDetailClient } from "@/app/beach/[slug]/beach-detail-client";
import { BeachDetail } from "@/components/beach-detail";
import {
  AuthenticatedForecastDecisionProvider,
  useAuthenticatedForecastDecision,
} from "@/components/beach-detail/authenticated-forecast-decision";
import { selectPublicDecisionWindow } from "@/lib/utils/public-forecast-facts";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import type { Beach } from "@/types/database";

type Decision = ReturnType<typeof useAuthenticatedForecastDecision>;

interface ProbeSnapshot {
  surfCallReport: SurfCallResult | null | undefined;
  decision: Decision;
}

let mockProbe: ProbeSnapshot | null = null;

jest.mock("@/components/beach-detail", () => {
  const { useAuthenticatedForecastDecision: useDecision } = jest.requireActual(
    "@/components/beach-detail/authenticated-forecast-decision",
  );

  return {
    BeachDetail: jest.fn(
      ({ surfCallReport }: { surfCallReport?: SurfCallResult | null }) => {
        mockProbe = { surfCallReport, decision: useDecision() };
        return <div data-testid="beach-detail-probe" />;
      },
    ),
  };
});

jest.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock("@/actions/onboarding-actions", () => ({
  inferHomeBreakFromView: jest.fn(async () => undefined),
}));

jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: jest.fn() }),
}));

jest.mock("@/lib/analytics", () => ({
  trackPublicPageView: jest.fn(),
  track: jest.fn(),
}));

interface IdleGate {
  runIdleCallback: () => void;
}

function installIdleGate(): IdleGate {
  let idleCallback: IdleRequestCallback | null = null;
  Object.defineProperty(window, "requestIdleCallback", {
    configurable: true,
    writable: true,
    value: jest.fn((callback: IdleRequestCallback): number => {
      idleCallback = callback;
      return 17;
    }),
  });
  Object.defineProperty(window, "cancelIdleCallback", {
    configurable: true,
    writable: true,
    value: jest.fn(),
  });

  return {
    runIdleCallback: () => {
      idleCallback?.({ didTimeout: false, timeRemaining: () => 50 });
    },
  };
}

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    json: async () => body,
  } as Response;
}

function probe(): ProbeSnapshot {
  if (!mockProbe) throw new Error("BeachDetail probe did not render");
  return mockProbe;
}

function surfCallRequests(fetchMock: jest.Mock): number {
  return fetchMock.mock.calls.filter(([input]: [RequestInfo | URL]) =>
    String(input).startsWith("/api/surf/call"),
  ).length;
}

const beach = {
  id: "beach-1",
  name: "Test Beach",
  slug: "test-beach",
  lat: 32.7,
  lon: -117.2,
  city: "San Diego",
  state: "CA",
  country: "USA",
  break_type: "Beach Break",
  created_at: "2026-01-01T00:00:00Z",
  timezone: "America/Los_Angeles",
} as Beach;

const RAW_START = "2026-12-10T14:00:00.000Z";
const RAW_END = "2026-12-10T22:00:00.000Z";
const DISPLAY_START = "2026-12-10T16:00:00.000Z";
const DISPLAY_END = "2026-12-10T18:30:00.000Z";

function makeReport(rating: string): SurfCallResult {
  return {
    rating,
    bestWindowStart: RAW_START,
    bestWindowEnd: RAW_END,
  } as unknown as SurfCallResult;
}

const signedIn = {
  user: { id: "user-1", created_at: "2026-07-01T00:00:00Z" },
  session: null,
  isLoading: false,
  isAuthenticated: true,
};

describe("BeachDetailClient decision scope on the old route", () => {
  const originalRequestIdleCallback = window.requestIdleCallback;
  const originalCancelIdleCallback = window.cancelIdleCallback;
  let fetchedReport: SurfCallResult;
  let surfCallBody: { data: Record<string, unknown> };
  let fetchMock: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockProbe = null;
    (useAuth as jest.Mock).mockReturnValue(signedIn);
    fetchedReport = makeReport("fair");
    surfCallBody = {
      data: {
        report: fetchedReport,
        forecastContext: { displayWindowStart: DISPLAY_START, displayWindowEnd: DISPLAY_END },
        isTomorrow: false,
      },
    };
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith("/api/surf/call")) return jsonResponse(surfCallBody);
      return jsonResponse({ data: null });
    });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    for (const [key, original] of [
      ["requestIdleCallback", originalRequestIdleCallback],
      ["cancelIdleCallback", originalCancelIdleCallback],
    ] as const) {
      if (original) {
        Object.defineProperty(window, key, { configurable: true, writable: true, value: original });
      } else {
        Reflect.deleteProperty(window, key);
      }
    }
  });

  it("shares the fetched report and its display window with the cards", async () => {
    surfCallBody.data.isTomorrow = true;
    const idleGate = installIdleGate();
    render(<BeachDetailClient beach={beach} slug="test-beach" />);

    act(() => idleGate.runIdleCallback());
    await waitFor(() => expect(probe().surfCallReport).toBe(fetchedReport));

    const { decision, surfCallReport } = probe();
    expect(decision.report).toBe(surfCallReport);
    expect(decision.context).toEqual({
      displayWindowStart: DISPLAY_START,
      displayWindowEnd: DISPLAY_END,
    });
    expect(decision.isProvided).toBe(false);
    expect(decision.isLoading).toBe(false);
    expect(decision.isAuthenticated).toBe(true);
    expect(decision.isTomorrow).toBe(true);
    expect(selectPublicDecisionWindow(decision.context, surfCallReport)).toEqual({
      start: DISPLAY_START,
      end: DISPLAY_END,
    });
  });

  it("keeps an empty decision when the fetch fails", async () => {
    fetchMock.mockImplementation(async () => ({ ok: false, json: async () => ({}) }) as Response);
    const idleGate = installIdleGate();
    render(<BeachDetailClient beach={beach} slug="test-beach" />);

    act(() => idleGate.runIdleCallback());
    await waitFor(() => expect(surfCallRequests(fetchMock)).toBe(1));
    await act(async () => {});

    expect(probe().surfCallReport).toBeNull();
    expect(probe().decision.report).toBeNull();
    expect(probe().decision.context).toBeNull();
  });

  it("keeps the raw pair when the response has no forecast context", async () => {
    surfCallBody = { data: { report: fetchedReport, isTomorrow: false } };
    const idleGate = installIdleGate();
    render(<BeachDetailClient beach={beach} slug="test-beach" />);

    act(() => idleGate.runIdleCallback());
    await waitFor(() => expect(probe().surfCallReport).toBe(fetchedReport));

    const { decision, surfCallReport } = probe();
    expect(decision.context).toBeNull();
    expect(decision.report).toBe(surfCallReport);
    expect(selectPublicDecisionWindow(decision.context, surfCallReport)).toEqual({
      start: RAW_START,
      end: RAW_END,
    });
  });

  it("shows no decision before the fetch resolves", () => {
    installIdleGate();
    render(<BeachDetailClient beach={beach} slug="test-beach" />);

    expect(probe().decision.report).toBeNull();
    expect(probe().decision.context).toBeNull();
    expect(probe().decision.isProvided).toBe(false);
  });

  it("uses the server report without a context for a signed-out visitor", () => {
    (useAuth as jest.Mock).mockReturnValue({ ...signedIn, user: null, isAuthenticated: false });
    const idleGate = installIdleGate();
    const serverReport = makeReport("good");
    render(<BeachDetailClient beach={beach} slug="test-beach" surfCallReport={serverReport} />);

    act(() => idleGate.runIdleCallback());

    expect(surfCallRequests(fetchMock)).toBe(0);
    expect(probe().decision.report).toBe(serverReport);
    expect(probe().surfCallReport).toBe(serverReport);
    expect(probe().decision.context).toBeNull();
    expect(probe().decision.isAuthenticated).toBe(false);
  });

  it("does not render the page again when a sync changes nothing", () => {
    (useAuth as jest.Mock).mockReturnValue({ ...signedIn, user: null, isAuthenticated: false });
    installIdleGate();
    const serverReport = makeReport("good");
    const { rerender } = render(
      <BeachDetailClient beach={beach} slug="test-beach" surfCallReport={serverReport} surfCallIsTomorrow />,
    );

    expect(jest.mocked(BeachDetail)).toHaveBeenCalledTimes(1);
    expect(probe().decision.isTomorrow).toBe(true);

    rerender(<BeachDetailClient beach={beach} slug="test-beach" surfCallReport={serverReport} surfCallIsTomorrow />);

    expect(jest.mocked(BeachDetail)).toHaveBeenCalledTimes(2);
  });

  it("does not shadow the real provider", async () => {
    const idleGate = installIdleGate();
    render(
      <AuthenticatedForecastDecisionProvider beachId={beach.id}>
        <BeachDetailClient beach={beach} slug="test-beach" />
      </AuthenticatedForecastDecisionProvider>,
    );

    act(() => idleGate.runIdleCallback());
    await waitFor(() => expect(probe().decision.report).toBe(fetchedReport));
    await waitFor(() => expect(probe().surfCallReport).toBe(fetchedReport));

    const { decision } = probe();
    expect(decision.isProvided).toBe(true);
    expect(decision.isAuthenticated).toBe(true);
    expect(decision.context).toEqual({
      displayWindowStart: DISPLAY_START,
      displayWindowEnd: DISPLAY_END,
    });
    expect(surfCallRequests(fetchMock)).toBe(1);
  });

  it("drops the old display window when the report prop changes", async () => {
    const idleGate = installIdleGate();
    const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);

    act(() => idleGate.runIdleCallback());
    await waitFor(() => expect(probe().decision.context).not.toBeNull());

    const nextReport = makeReport("poor");
    rerender(<BeachDetailClient beach={beach} slug="test-beach" surfCallReport={nextReport} />);

    const { decision, surfCallReport } = probe();
    expect(surfCallReport).toBe(nextReport);
    expect(decision.report).toBe(nextReport);
    expect(decision.context).toBeNull();
  });
});
