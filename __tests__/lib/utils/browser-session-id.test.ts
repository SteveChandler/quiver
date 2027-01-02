import { getBrowserSessionId } from "@/lib/utils/browser-session-id";

describe("getBrowserSessionId", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    sessionStorage.clear();
  });

  it("keeps the identifier in session storage when access is allowed", () => {
    const id = getBrowserSessionId();
    expect(sessionStorage.getItem("__quiver_session_id")).toBe(id);
    expect(getBrowserSessionId()).toBe(id);
  });

  it("throws errors that are not a refused storage read", () => {
    const error = new TypeError("Unexpected storage failure");
    jest.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw error;
    });
    expect(() => getBrowserSessionId()).toThrow(error);
  });
});
