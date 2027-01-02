import { renderHook } from "@testing-library/react";
import { useSearchReferrer } from "@/hooks/use-search-referrer";

describe("useSearchReferrer", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    sessionStorage.clear();
    document.cookie = "qvr_referrer=; max-age=0; path=/";
  });

  it("reads the search engine from the referrer cookie", () => {
    document.cookie = `qvr_referrer=${encodeURIComponent("https://www.google.com/")}; path=/`;
    const { result } = renderHook(() => useSearchReferrer());
    expect(result.current).toEqual({ isSearchReferral: true, searchEngine: "google" });
  });

  it("reports no search referral when the browser refuses cookies and session storage", () => {
    const deny = (): never => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    jest.spyOn(document, "cookie", "get").mockImplementation(deny);
    jest.spyOn(window, "sessionStorage", "get").mockImplementation(deny);
    const { result } = renderHook(() => useSearchReferrer());
    expect(result.current).toEqual({ isSearchReferral: false, searchEngine: null });
  });
});
