import { act, renderHook } from "@testing-library/react";
import { usePersistedDismissal } from "@/hooks/use-persisted-dismissal";

jest.mock("@/lib/analytics", () => ({ track: jest.fn() }));

describe.each([
  ["session", "sessionStorage"],
  ["local", "localStorage"],
] as const)("usePersistedDismissal with %s storage", (storage, property) => {
  afterEach(() => {
    jest.restoreAllMocks();
    window[property].clear();
  });

  it("remembers a dismissal", () => {
    const first = renderHook(() => usePersistedDismissal("bar", { storage }));
    expect(first.result.current.isDismissed).toBe(false);
    act(() => first.result.current.handleDismiss());
    const second = renderHook(() => usePersistedDismissal("bar", { storage }));
    expect(second.result.current.isDismissed).toBe(true);
  });

  it("shows the item and can dismiss it when the browser refuses storage", () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(window, property, "get").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    const { result } = renderHook(() => usePersistedDismissal("bar", { storage }));
    expect(result.current.isDismissed).toBe(false);
    act(() => result.current.handleDismiss());
    expect(result.current.isDismissed).toBe(true);
  });
});
