import { act, renderHook, waitFor } from "@testing-library/react";
import { useBeachSearchOutcome } from "@/hooks/use-beach-search-outcome";
import { canSearchPlaces, searchPlaces, type PlaceResult } from "@/lib/beach-search/place-search";
import type { BeachSpellingSuggestion } from "@/lib/beach-search/beach-search-match";

const mockTrack = jest.fn();
jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: mockTrack }),
}));
jest.mock("@/lib/beach-search/place-search", () => ({
  ...jest.requireActual("@/lib/beach-search/place-search"),
  canSearchPlaces: jest.fn(),
  searchPlaces: jest.fn(),
}));

const mockSearchPlaces = searchPlaces as jest.Mock;
const place = (name: string): PlaceResult => ({ id: name, name, context: null, lat: 33.8, lon: -117.9 });
const suggestion: BeachSpellingSuggestion = { text: "Anaheim Bay", kind: "beach" };

interface Props {
  query: string;
  resultCount?: number;
  isLoading?: boolean;
  isError?: boolean;
  suggestion?: BeachSpellingSuggestion | null;
  lookUpCoverage?: boolean;
  coverageDebounceMs?: number;
}

function renderOutcome(initial: Props) {
  return renderHook((props: Props) => useBeachSearchOutcome({
    source: "test",
    query: props.query,
    isLoading: props.isLoading ?? false,
    isError: props.isError ?? false,
    resultCount: props.resultCount ?? 0,
    suggestion: props.suggestion ?? null,
    setQuery: jest.fn(),
    lookUpCoverage: props.lookUpCoverage,
    coverageDebounceMs: props.coverageDebounceMs,
  }), { initialProps: initial });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe("useBeachSearchOutcome no-coverage lookup (#889 web)", () => {
  beforeEach(() => {
    mockTrack.mockReset();
    mockSearchPlaces.mockReset();
    (canSearchPlaces as jest.Mock).mockReturnValue(true);
  });

  it("names the place when a search finds no break, and sends one settled no_coverage event", async () => {
    mockSearchPlaces.mockResolvedValue([place("Anaheim")]);
    const { result, unmount } = renderOutcome({ query: "Anaheim" });

    await waitFor(() => expect(result.current.viewState).toBe("no_coverage"));
    expect(result.current.coveragePlaceName).toBe("Anaheim");
    expect(mockSearchPlaces).toHaveBeenCalledTimes(1);
    expect(mockSearchPlaces.mock.calls[0][0]).toBe("Anaheim");

    unmount();
    expect(mockTrack).toHaveBeenCalledTimes(1);
    const [event, options] = mockTrack.mock.calls[0];
    expect(event).toBe("beach_search");
    expect(options.metadata).toMatchObject({ result_state: "no_coverage", zero_results: true, result_count: 0 });
    expect(JSON.stringify(options)).not.toContain("Anaheim");
  });

  it("does not count a failed search as zero results, as on native", () => {
    const { result, unmount } = renderOutcome({ query: "Anaheim", isError: true, lookUpCoverage: false });
    expect(result.current.viewState).toBe("error");

    unmount();
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack.mock.calls[0][1].metadata).toMatchObject({ result_state: "error", zero_results: false });
  });

  it("lets a real place win over a Did you mean suggestion", async () => {
    mockSearchPlaces.mockResolvedValue([place("Anaheim")]);
    const { result } = renderOutcome({ query: "Anaheim", suggestion });

    await waitFor(() => expect(result.current.viewState).toBe("no_coverage"));
    expect(result.current.suggestion).toBeNull();
  });

  it("stays loading while the lookup runs", () => {
    mockSearchPlaces.mockReturnValue(new Promise(() => {}));
    const { result } = renderOutcome({ query: "Anaheim", suggestion });
    expect(result.current.viewState).toBe("loading");
    expect(result.current.coveragePlaceName).toBeNull();
  });

  it("falls back to the suggestion, never the error state, when the lookup fails", async () => {
    mockSearchPlaces.mockRejectedValue(new Error("Place search failed (500)"));
    const { result } = renderOutcome({ query: "Stensin", suggestion });

    await waitFor(() => expect(result.current.viewState).toBe("suggestion"));
    expect(result.current.suggestion).toEqual(suggestion);
    expect(result.current.coveragePlaceName).toBeNull();
  });

  it("falls back to no match when the lookup fails and there is no suggestion", async () => {
    mockSearchPlaces.mockRejectedValue(new Error("offline"));
    const { result } = renderOutcome({ query: "Zzzzz" });
    await waitFor(() => expect(result.current.viewState).toBe("no_match"));
  });

  it("ignores a place that does not hold the whole query", async () => {
    mockSearchPlaces.mockResolvedValue([place("Trestle Glen")]);
    const { result } = renderOutcome({ query: "Trestles" });
    await waitFor(() => expect(result.current.viewState).toBe("no_match"));
  });

  it("asks nothing for a search with results, a 2-letter search, a running search or an opted-out host", () => {
    const { result, rerender } = renderOutcome({ query: "Anaheim", resultCount: 3 });
    expect(result.current.viewState).toBe("results");

    rerender({ query: "An" });
    expect(result.current.viewState).toBe("no_match");

    rerender({ query: "Anaheim", isLoading: true });
    expect(result.current.viewState).toBe("loading");

    rerender({ query: "Anaheim", lookUpCoverage: false });
    expect(result.current.viewState).toBe("no_match");

    (canSearchPlaces as jest.Mock).mockReturnValue(false);
    rerender({ query: "Anaheimm" });
    expect(result.current.viewState).toBe("no_match");

    expect(mockSearchPlaces).not.toHaveBeenCalled();
  });

  it("never lets an answer for an older query set the state of a newer one", async () => {
    const first = deferred<PlaceResult[]>();
    const second = deferred<PlaceResult[]>();
    mockSearchPlaces.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderOutcome({ query: "Anaheim" });

    rerender({ query: "Fresno" });
    const firstSignal = mockSearchPlaces.mock.calls[0][1] as AbortSignal;
    expect(firstSignal.aborted).toBe(true);

    await act(async () => {
      first.resolve([place("Anaheim")]);
    });
    expect(result.current.viewState).toBe("loading");
    expect(result.current.coveragePlaceName).toBeNull();

    await act(async () => {
      second.resolve([place("Fresno")]);
    });
    expect(result.current.viewState).toBe("no_coverage");
    expect(result.current.coveragePlaceName).toBe("Fresno");
  });
});

describe("useBeachSearchOutcome after a pick (#889 web)", () => {
  beforeEach(() => {
    mockTrack.mockReset();
    mockSearchPlaces.mockReset();
    (canSearchPlaces as jest.Mock).mockReturnValue(true);
  });

  const searchEvents = (): unknown[][] => mockTrack.mock.calls.filter(([name]) => name === "beach_search");

  it("does not record the filled-in beach name as a second search", () => {
    const { result, rerender, unmount } = renderOutcome({ query: "Ocean", resultCount: 3 });
    act(() => result.current.markPicked());
    expect(searchEvents()).toHaveLength(1);
    expect((searchEvents()[0][1] as { metadata: { picked: boolean } }).metadata.picked).toBe(true);

    rerender({ query: "Ocean Beach Pier", resultCount: 3 });
    unmount();
    expect(searchEvents()).toHaveLength(1);
  });

  it("records the next search once the surfer edits the text again", () => {
    const { result, rerender, unmount } = renderOutcome({ query: "Ocean", resultCount: 3 });
    act(() => result.current.markPicked());
    act(() => result.current.clearCorrection());

    rerender({ query: "Crystal", resultCount: 2 });
    unmount();
    const events = searchEvents();
    expect(events).toHaveLength(2);
    expect((events[1][1] as { metadata: Record<string, unknown> }).metadata).toMatchObject({
      picked: false,
      result_count: 2,
      query_length: 7,
    });
  });
});

describe("useBeachSearchOutcome coverage debounce (#889 map search)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockTrack.mockReset();
    mockSearchPlaces.mockReset();
    (canSearchPlaces as jest.Mock).mockReturnValue(true);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("asks the map once for three quick no-match key presses", () => {
    mockSearchPlaces.mockReturnValue(new Promise(() => {}));
    const { result, rerender } = renderOutcome({ query: "Tof", coverageDebounceMs: 300 });
    act(() => { jest.advanceTimersByTime(100); });
    rerender({ query: "Tofi", coverageDebounceMs: 300 });
    act(() => { jest.advanceTimersByTime(100); });
    rerender({ query: "Tofino", coverageDebounceMs: 300 });
    expect(result.current.viewState).toBe("loading");
    expect(mockSearchPlaces).not.toHaveBeenCalled();

    act(() => { jest.advanceTimersByTime(300); });
    expect(mockSearchPlaces).toHaveBeenCalledTimes(1);
    expect(mockSearchPlaces.mock.calls[0][0]).toBe("Tofino");
  });
});
