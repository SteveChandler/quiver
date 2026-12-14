import { renderHook, act, waitFor } from "@testing-library/react";
import { useBeachSearch } from "@/hooks/use-beach-search";
import { getBeaches, getNearbyBeaches } from "@/lib/map-beach-client";
import { makeBeach } from "@/__tests__/fixtures/beach-search-fixtures";

jest.mock("@/lib/map-beach-client", () => ({
  getBeaches: jest.fn(),
  getNearbyBeaches: jest.fn(),
  getMapRegionSetBeaches: jest.fn(),
}));

const mockGetBeaches = getBeaches as jest.Mock;

const catalog = [
  makeBeach({ id: "crystal", name: "Crystal Pier", city: "San Diego", state: "CA", lat: 32.79, lon: -117.25 }),
  makeBeach({ id: "ob", name: "Ocean Beach Pier", city: "San Diego", state: "CA", lat: 32.75, lon: -117.25 }),
  makeBeach({ id: "stinson", name: "Stinson Beach", city: "Stinson Beach", state: "CA", lat: 37.9, lon: -122.64 }),
];

describe("useBeachSearch search states (#889 map search)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("stays loading until the catalogue answers, then names the town, and a pick sends no request", async () => {
    mockGetBeaches.mockResolvedValue({ success: true, data: catalog });
    const { result } = renderHook(() => useBeachSearch());

    act(() => result.current.setSearchQuery("San Diego"));
    expect(result.current.searchPending).toBe(true);
    expect(result.current.searchError).toBe(false);

    await waitFor(() => expect(result.current.searchPending).toBe(false));
    expect(result.current.filteredBeaches.map((beach) => beach.id)).toEqual(["crystal", "ob"]);
    expect(result.current.searchPlace).toEqual({ label: "San Diego, CA", kind: "town", count: 2 });
    expect(result.current.searchSuggestion).toBeNull();

    act(() => result.current.setSelectedBeach(result.current.filteredBeaches[1]));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(mockGetBeaches).toHaveBeenCalledTimes(1);
  });

  it("never renders a settled search before the catalogue results are in state", async () => {
    mockGetBeaches.mockResolvedValue({ success: true, data: catalog });
    const settledRenders: Array<{ ids: string[]; suggestion: unknown }> = [];
    const { result } = renderHook(() => {
      const search = useBeachSearch();
      if (search.searchQuery && !search.searchPending && !search.searchError) {
        settledRenders.push({
          ids: search.filteredBeaches.map((beach) => beach.id),
          suggestion: search.searchSuggestion,
        });
      }
      return search;
    });

    act(() => result.current.setSearchQuery("San Diego"));
    await waitFor(() => expect(result.current.searchPending).toBe(false));

    expect(settledRenders.length).toBeGreaterThan(0);
    for (const render of settledRenders) {
      expect(render).toEqual({ ids: ["crystal", "ob"], suggestion: null });
    }
  });

  it("offers Did you mean only when nothing matched", async () => {
    mockGetBeaches.mockResolvedValue({ success: true, data: catalog });
    const { result } = renderHook(() => useBeachSearch());

    act(() => result.current.setSearchQuery("Stensin beach"));
    await waitFor(() => expect(result.current.searchPending).toBe(false));
    expect(result.current.filteredBeaches).toEqual([]);
    expect(result.current.searchSuggestion).toEqual({ text: "Stinson Beach", kind: "beach" });
    expect(result.current.searchPlace).toBeNull();
  });

  it("reports a failed catalogue load as an error, not as no match, and retries on request", async () => {
    mockGetBeaches.mockResolvedValueOnce({ success: false, error: "boom" });
    const { result } = renderHook(() => useBeachSearch());

    act(() => result.current.setSearchQuery("San Diego"));
    await waitFor(() => expect(result.current.searchError).toBe(true));
    expect(result.current.searchPending).toBe(false);
    expect(result.current.searchSuggestion).toBeNull();

    mockGetBeaches.mockResolvedValueOnce({ success: true, data: catalog });
    await act(async () => {
      await result.current.retrySearch();
    });
    expect(result.current.searchError).toBe(false);
    expect(result.current.filteredBeaches.map((beach) => beach.id)).toEqual(["crystal", "ob"]);
    expect(mockGetBeaches).toHaveBeenCalledTimes(2);
  });

  it("does not treat a failed nearby load as a search error", async () => {
    mockGetBeaches.mockResolvedValue({ success: true, data: catalog });
    (getNearbyBeaches as jest.Mock).mockResolvedValue({ success: false, error: "nearby down" });
    const { result } = renderHook(() => useBeachSearch());
    await act(async () => {
      await result.current.loadNearbyBeaches(32.7, -117.2);
    });
    expect(result.current.error).toBe("nearby down");
    act(() => result.current.setSearchQuery("Crystal"));
    await waitFor(() => expect(result.current.searchPending).toBe(false));
    expect(result.current.searchError).toBe(false);
  });

  describe("a search that only the filters hide", () => {
    const filterCatalog = [
      makeBeach({ id: "blacks", name: "Blacks Beach", city: "San Diego", state: "CA", skill_level: "advanced", break_type: "beach" }),
      makeBeach({ id: "blocks", name: "Blocks Beach", city: "San Diego", state: "CA", skill_level: "beginner", break_type: "beach" }),
    ];

    it("says the filters hide the match, with no Did you mean", async () => {
      mockGetBeaches.mockResolvedValue({ success: true, data: filterCatalog });
      const { result } = renderHook(() => useBeachSearch());
      act(() => result.current.toggleBeginnerFriendly());
      act(() => result.current.setSearchQuery("Blacks Beach"));
      await waitFor(() => expect(result.current.searchPending).toBe(false));
      expect(result.current.filteredBeaches).toEqual([]);
      expect(result.current.searchHiddenByFilters).toBe(true);
      expect(result.current.searchSuggestion).toBeNull();
    });

    it("is false with no filter on", async () => {
      mockGetBeaches.mockResolvedValue({ success: true, data: filterCatalog });
      const { result } = renderHook(() => useBeachSearch());
      act(() => result.current.setSearchQuery("Blacks Beach"));
      await waitFor(() => expect(result.current.searchPending).toBe(false));
      expect(result.current.filteredBeaches.map((beach) => beach.id)).toEqual(["blacks"]);
      expect(result.current.searchHiddenByFilters).toBe(false);
    });

    it("is false when the catalogue has no match either", async () => {
      mockGetBeaches.mockResolvedValue({ success: true, data: filterCatalog });
      const { result } = renderHook(() => useBeachSearch());
      act(() => result.current.toggleBreakType("reef"));
      act(() => result.current.setSearchQuery("qzvx"));
      await waitFor(() => expect(result.current.searchPending).toBe(false));
      expect(result.current.filteredBeaches).toEqual([]);
      expect(result.current.searchHiddenByFilters).toBe(false);
    });
  });
});
