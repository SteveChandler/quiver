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
  beachId: string;
  surfCallReport: SurfCallResult | null | undefined;
  surfCallIsTomorrow: boolean | undefined;
  decision: Decision;
}

let mockProbe: ProbeSnapshot | null = null;
let mockRenders: ProbeSnapshot[] = [];

jest.mock("@/components/beach-detail", () => {
  const { useAuthenticatedForecastDecision: useDecision } = jest.requireActual(
    "@/components/beach-detail/authenticated-forecast-decision",
  );

  return {
    BeachDetail: jest.fn(
      ({
        id,
        surfCallReport,
        surfCallIsTomorrow,
      }: {
        id: string;
        surfCallReport?: SurfCallResult | null;
        surfCallIsTomorrow?: boolean;
      }) => {
        mockProbe = { beachId: id, surfCallReport, surfCallIsTomorrow, decision: useDecision() };
        mockRenders.push(mockProbe);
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

function failedResponse(): Response {
  return { ok: false, status: 500, json: async () => ({}) } as Response;
}

interface Deferred {
  promise: Promise<Response>;
  resolve: (response: Response) => void;
}

function deferredResponse(): Deferred {
  let resolve: (response: Response) => void = () => undefined;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

interface DeferredJsonResponse {
  response: Response;
  resolveJson: (body: unknown) => void;
}

function deferredJsonResponse(): DeferredJsonResponse {
  let resolveJson: (body: unknown) => void = () => undefined;
  const json = new Promise<unknown>((done) => {
    resolveJson = done;
  });
  return { response: { ok: true, json: () => json } as Response, resolveJson };
}

function requestedBeachId(input: RequestInfo | URL): string | null {
  const url = String(input);
  if (!url.startsWith("/api/surf/call")) return null;
  return new URLSearchParams(url.split("?")[1] ?? "").get("beachId");
}

function rendersFor(beachId: string): ProbeSnapshot[] {
  return mockRenders.filter((snapshot) => snapshot.beachId === beachId);
}

function probe(): ProbeSnapshot {
  if (!mockProbe) throw new Error("BeachDetail probe did not render");
  return mockProbe;
}

/** Requests for the day's call; the read of the hour in progress carries forecastAt. */
function surfCallRequests(fetchMock: jest.Mock): number {
  return fetchMock.mock.calls.filter(([input]: [RequestInfo | URL]) =>
    String(input).startsWith("/api/surf/call") && !String(input).includes("forecastAt"),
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

const beachB = { ...beach, id: "beach-2", name: "Other Beach", slug: "other-beach" } as Beach;

const CONTEXT_B = { displayWindowStart: "2026-12-10T19:00:00.000Z", displayWindowEnd: "2026-12-10T20:00:00.000Z" };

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
    mockRenders = [];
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
    jest.useRealTimers();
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

  it("names no window when the response has no forecast context: the raw pair can run to last light", async () => {
    surfCallBody = { data: { report: fetchedReport, isTomorrow: false } };
    const idleGate = installIdleGate();
    render(<BeachDetailClient beach={beach} slug="test-beach" />);

    act(() => idleGate.runIdleCallback());
    await waitFor(() => expect(probe().surfCallReport).toBe(fetchedReport));

    const { decision, surfCallReport } = probe();
    expect(decision.context).toBeNull();
    expect(decision.report).toBe(surfCallReport);
    expect(selectPublicDecisionWindow(decision.context, surfCallReport)).toEqual({
      start: null,
      end: null,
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
    jest.useFakeTimers().setSystemTime(new Date(DISPLAY_START));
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

  describe("scope of the own fetch", () => {
    const reportB = makeReport("good");
    const bodyB = { data: { report: reportB, forecastContext: CONTEXT_B, isTomorrow: false } };

    async function loadCallForBeachA(idleGate: IdleGate): Promise<void> {
      act(() => idleGate.runIdleCallback());
      await waitFor(() => expect(probe().surfCallReport).toBe(fetchedReport));
      expect(probe().decision.context).not.toBeNull();
    }

    function expectNoCallOfBeachA(snapshots: ProbeSnapshot[]): void {
      expect(snapshots.length).toBeGreaterThan(0);
      for (const snapshot of snapshots) {
        expect(snapshot.surfCallReport).not.toBe(fetchedReport);
        expect(snapshot.decision.report).not.toBe(fetchedReport);
        expect(snapshot.decision.context).not.toEqual(surfCallBody.data.forecastContext);
      }
    }

    it("does not show the call of beach A on beach B when the fetch for B fails", async () => {
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        const beachId = requestedBeachId(input);
        if (beachId === beach.id) return jsonResponse(surfCallBody);
        if (beachId === beachB.id) return failedResponse();
        return jsonResponse({ data: null });
      });
      const idleGate = installIdleGate();
      const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);
      await loadCallForBeachA(idleGate);

      rerender(<BeachDetailClient beach={beachB} slug="other-beach" />);
      act(() => idleGate.runIdleCallback());
      await waitFor(() =>
        expect(fetchMock.mock.calls.some(([input]: [RequestInfo | URL]) => requestedBeachId(input) === beachB.id)).toBe(true),
      );
      await act(async () => {});

      expectNoCallOfBeachA(rendersFor(beachB.id));
      expect(probe().beachId).toBe(beachB.id);
      expect(probe().surfCallReport).toBeNull();
      expect(probe().decision.report).toBeNull();
      expect(probe().decision.context).toBeNull();
      expect(probe().decision.isTomorrow).toBe(false);
    });

    it("shows the baseline while the fetch for beach B is in flight, then the call of B", async () => {
      const pendingB: Deferred[] = [];
      fetchMock.mockImplementation((input: RequestInfo | URL) => {
        const beachId = requestedBeachId(input);
        if (beachId === beach.id) return Promise.resolve(jsonResponse(surfCallBody));
        if (beachId === beachB.id) {
          const deferred = deferredResponse();
          pendingB.push(deferred);
          return deferred.promise;
        }
        return Promise.resolve(jsonResponse({ data: null }));
      });
      const idleGate = installIdleGate();
      const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);
      await loadCallForBeachA(idleGate);

      rerender(<BeachDetailClient beach={beachB} slug="other-beach" />);

      expect(probe().beachId).toBe(beachB.id);
      expect(probe().surfCallReport).toBeNull();
      expect(probe().decision.report).toBeNull();
      expect(probe().decision.context).toBeNull();

      act(() => idleGate.runIdleCallback());
      await waitFor(() => expect(pendingB.length).toBeGreaterThan(0));
      expectNoCallOfBeachA(rendersFor(beachB.id));

      await act(async () => {
        for (const deferred of pendingB) deferred.resolve(jsonResponse(bodyB));
      });
      await waitFor(() => expect(probe().surfCallReport).toBe(reportB));
      expect(probe().decision.report).toBe(reportB);
      expect(probe().decision.context).toEqual(CONTEXT_B);
      expectNoCallOfBeachA(rendersFor(beachB.id));
    });

    it("drops the call when the user signs out", async () => {
      const idleGate = installIdleGate();
      const serverReport = makeReport("good");
      const { rerender } = render(
        <BeachDetailClient beach={beach} slug="test-beach" surfCallReport={serverReport} />,
      );
      act(() => idleGate.runIdleCallback());
      await waitFor(() => expect(probe().surfCallReport).toBe(fetchedReport));

      (useAuth as jest.Mock).mockReturnValue({ ...signedIn, user: null, isAuthenticated: false });
      rerender(<BeachDetailClient beach={beach} slug="test-beach" surfCallReport={serverReport} />);

      expect(probe().surfCallReport).toBe(serverReport);
      expect(probe().decision.report).toBe(serverReport);
      expect(probe().decision.context).toBeNull();
      expect(probe().decision.isAuthenticated).toBe(false);
    });

    it("drops the call to null on sign-out when no server report is given", async () => {
      const idleGate = installIdleGate();
      const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);
      await loadCallForBeachA(idleGate);

      (useAuth as jest.Mock).mockReturnValue({ ...signedIn, user: null, isAuthenticated: false });
      rerender(<BeachDetailClient beach={beach} slug="test-beach" />);

      expect(probe().surfCallReport).toBeNull();
      expect(probe().decision.report).toBeNull();
      expect(probe().decision.context).toBeNull();
      expect(probe().decision.isAuthenticated).toBe(false);
    });

    it("keeps the last good call when a refetch for the same user fails", async () => {
      const idleGate = installIdleGate();
      const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);
      await loadCallForBeachA(idleGate);

      fetchMock.mockImplementation(async () => failedResponse());
      (useAuth as jest.Mock).mockReturnValue({ ...signedIn, user: { ...signedIn.user } });
      rerender(<BeachDetailClient beach={beach} slug="test-beach" />);
      await waitFor(() => expect(surfCallRequests(fetchMock)).toBe(2));
      await act(async () => {});

      expect(probe().surfCallReport).toBe(fetchedReport);
      expect(probe().decision.report).toBe(fetchedReport);
      expect(probe().decision.context).toEqual(surfCallBody.data.forecastContext);
    });

    it("never shows a late answer for beach A on beach B", async () => {
      const pendingA = deferredResponse();
      fetchMock.mockImplementation((input: RequestInfo | URL) => {
        const beachId = requestedBeachId(input);
        // Ignores the abort signal, as a slow network answer can.
        if (beachId === beach.id) return pendingA.promise;
        if (beachId === beachB.id) return Promise.resolve(jsonResponse(bodyB));
        return Promise.resolve(jsonResponse({ data: null }));
      });
      const idleGate = installIdleGate();
      const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);
      act(() => idleGate.runIdleCallback());
      await waitFor(() => expect(surfCallRequests(fetchMock)).toBe(1));

      rerender(<BeachDetailClient beach={beachB} slug="other-beach" />);
      act(() => idleGate.runIdleCallback());
      await waitFor(() => expect(probe().surfCallReport).toBe(reportB));

      await act(async () => {
        pendingA.resolve(jsonResponse(surfCallBody));
      });

      expect(probe().beachId).toBe(beachB.id);
      expect(probe().surfCallReport).toBe(reportB);
      expect(probe().decision.report).toBe(reportB);
      expect(probe().decision.context).toEqual(CONTEXT_B);
      expectNoCallOfBeachA(rendersFor(beachB.id));
    });

    it("does not show the call of another user on the same beach", async () => {
      const idleGate = installIdleGate();
      const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);
      await loadCallForBeachA(idleGate);

      const rendersBefore = mockRenders.length;
      fetchMock.mockImplementation(async () => failedResponse());
      (useAuth as jest.Mock).mockReturnValue({ ...signedIn, user: { id: "user-2", created_at: "2026-08-01T00:00:00Z" } });
      rerender(<BeachDetailClient beach={beach} slug="test-beach" />);
      await waitFor(() => expect(surfCallRequests(fetchMock)).toBe(2));
      await act(async () => {});

      expectNoCallOfBeachA(mockRenders.slice(rendersBefore));
      expect(probe().surfCallReport).toBeNull();
      expect(probe().decision.report).toBeNull();
      expect(probe().decision.context).toBeNull();
    });

    it("shows the baseline isTomorrow after sign-out, not the hidden call's", async () => {
      surfCallBody.data.isTomorrow = true;
      const idleGate = installIdleGate();
      const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);
      await loadCallForBeachA(idleGate);
      expect(probe().decision.isTomorrow).toBe(true);
      expect(probe().surfCallIsTomorrow).toBe(true);

      (useAuth as jest.Mock).mockReturnValue({ ...signedIn, user: null, isAuthenticated: false });
      rerender(<BeachDetailClient beach={beach} slug="test-beach" />);

      expect(probe().decision.isTomorrow).toBe(false);
      expect(probe().surfCallIsTomorrow).toBe(false);
    });

    it("shows the isTomorrow prop after sign-out when the hidden call said today", async () => {
      const serverReport = makeReport("good");
      const idleGate = installIdleGate();
      const { rerender } = render(
        <BeachDetailClient beach={beach} slug="test-beach" surfCallReport={serverReport} surfCallIsTomorrow />,
      );
      await loadCallForBeachA(idleGate);
      expect(probe().decision.isTomorrow).toBe(false);
      expect(probe().surfCallIsTomorrow).toBe(false);

      (useAuth as jest.Mock).mockReturnValue({ ...signedIn, user: null, isAuthenticated: false });
      rerender(<BeachDetailClient beach={beach} slug="test-beach" surfCallReport={serverReport} surfCallIsTomorrow />);

      expect(probe().surfCallReport).toBe(serverReport);
      expect(probe().decision.isTomorrow).toBe(true);
      expect(probe().surfCallIsTomorrow).toBe(true);
    });

    it("never shows a late body for beach A on beach B when only json() was slow", async () => {
      const slowA = deferredJsonResponse();
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        const beachId = requestedBeachId(input);
        if (beachId === beach.id) return slowA.response;
        if (beachId === beachB.id) return jsonResponse(bodyB);
        return jsonResponse({ data: null });
      });
      const idleGate = installIdleGate();
      const { rerender } = render(<BeachDetailClient beach={beach} slug="test-beach" />);
      act(() => idleGate.runIdleCallback());
      await waitFor(() => expect(surfCallRequests(fetchMock)).toBe(1));
      await act(async () => {});

      rerender(<BeachDetailClient beach={beachB} slug="other-beach" />);
      act(() => idleGate.runIdleCallback());
      await waitFor(() => expect(probe().surfCallReport).toBe(reportB));

      await act(async () => {
        slowA.resolveJson(surfCallBody);
      });

      expect(probe().beachId).toBe(beachB.id);
      expect(probe().surfCallReport).toBe(reportB);
      expect(probe().decision.report).toBe(reportB);
      expect(probe().decision.context).toEqual(CONTEXT_B);
      expectNoCallOfBeachA(rendersFor(beachB.id));
    });
  });
});
