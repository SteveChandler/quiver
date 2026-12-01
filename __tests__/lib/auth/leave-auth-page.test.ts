import { leaveAuthPage, recordAuthOrigin } from "@/lib/auth/leave-auth-page";

type Entry = { url: string };

function setNavigation(entries: Entry[] | null, index = entries ? entries.length - 1 : 0): void {
  Object.defineProperty(window, "navigation", {
    configurable: true,
    value: entries ? { currentEntry: { index }, entries: () => entries } : undefined,
  });
}

describe("leaveAuthPage", () => {
  const router = { back: jest.fn(), replace: jest.fn() };

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => setNavigation(null));

  it("goes back when the previous entry is a page on the site", () => {
    setNavigation([
      { url: "https://quiversurf.app/surf-cams/san-diego" },
      { url: "https://quiversurf.app/auth/sign-up" },
    ]);
    leaveAuthPage(router);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([
    ["the auth page is the first entry", [{ url: "https://quiversurf.app/auth/sign-up" }]],
    [
      "the previous entry is the other auth page",
      [{ url: "https://quiversurf.app/auth/sign-in?redirectTo=/alerts" }, { url: "https://quiversurf.app/auth/sign-up" }],
    ],
    ["the browser has no Navigation API", null],
  ])("replaces the auth page with home when %s", (_label, entries) => {
    setNavigation(entries as Entry[] | null);
    leaveAuthPage(router);
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(router.back).not.toHaveBeenCalled();
  });
});

describe("leaveAuthPage without the Navigation API", () => {
  const router = { back: jest.fn(), replace: jest.fn() };
  const KEY = "quiver_auth_origin";

  function storeOrigin(url: string, len: number): void {
    window.sessionStorage.setItem(KEY, JSON.stringify({ url, len }));
  }

  beforeEach(() => {
    jest.clearAllMocks();
    setNavigation(null);
    window.sessionStorage.clear();
  });

  it("goes back to the recorded page when the auth page is the next entry", () => {
    storeOrigin("/surf-cams/san-diego?view=grid#cam-3", window.history.length);
    window.history.pushState({}, "", "/auth/sign-up");
    leaveAuthPage(router);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("replaces the auth entry with the recorded page when other entries sit between them", () => {
    storeOrigin("/surf-cams/san-diego?view=grid#cam-3", window.history.length);
    window.history.pushState({}, "", "/auth/sign-in");
    window.history.pushState({}, "", "/auth/sign-up");
    leaveAuthPage(router);
    expect(router.replace).toHaveBeenCalledWith("/surf-cams/san-diego?view=grid#cam-3");
    expect(router.back).not.toHaveBeenCalled();
  });

  it("replaces the auth entry with the recorded page when the record is not armed", () => {
    storeOrigin("/surf-cams/san-diego", -1);
    window.history.pushState({}, "", "/auth/sign-up");
    leaveAuthPage(router);
    expect(router.replace).toHaveBeenCalledWith("/surf-cams/san-diego");
    expect(router.back).not.toHaveBeenCalled();
  });

  it.each([
    ["an absolute URL", "https://evil.example/cams"],
    ["a protocol-relative URL", "//evil.example/cams"],
    ["a backslash URL", "/\\evil.example"],
    ["an auth page", "/auth/sign-in?redirectTo=/alerts"],
    ["a protected page", "/alerts"],
    ["an admin page", "/admin/users"],
  ])("replaces with home when the recorded origin is %s", (_label, url) => {
    storeOrigin(url, window.history.length);
    window.history.pushState({}, "", "/auth/sign-up");
    leaveAuthPage(router);
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(router.back).not.toHaveBeenCalled();
  });

  it("replaces with home when the record is malformed", () => {
    window.sessionStorage.setItem(KEY, "{not json");
    leaveAuthPage(router);
    expect(router.replace).toHaveBeenCalledWith("/");
  });

  it("replaces with home when storage throws", () => {
    const spy = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(() => leaveAuthPage(router)).not.toThrow();
    expect(router.replace).toHaveBeenCalledWith("/");
    spy.mockRestore();
  });

  it("ignores a stored origin when the Navigation API is present", () => {
    storeOrigin("/surf-cams/san-diego", window.history.length);
    setNavigation([{ url: "https://quiversurf.app/auth/sign-up" }]);
    leaveAuthPage(router);
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(router.back).not.toHaveBeenCalled();
  });
});

describe("recordAuthOrigin", () => {
  const KEY = "quiver_auth_origin";
  let navigationType: string;

  function stored(): { url: string; len: number } | null {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  }

  function setReferrer(value: string): void {
    Object.defineProperty(document, "referrer", { configurable: true, value });
  }

  function armedOrigin(path: string): void {
    window.history.pushState({}, "", path);
    expect(recordAuthOrigin("other")).toBe(true);
    window.history.pushState({}, "", "/auth/sign-up");
    recordAuthOrigin("push-from-origin");
  }

  beforeEach(() => {
    window.sessionStorage.clear();
    navigationType = "navigate";
    setReferrer("");
    Object.defineProperty(performance, "getEntriesByType", {
      configurable: true,
      value: () => [{ type: navigationType }],
    });
  });

  afterAll(() => window.history.pushState({}, "", "/"));

  it("stores the page path, query and hash unarmed", () => {
    window.history.pushState({}, "", "/beach/la-jolla-shores?day=2#tides");
    expect(recordAuthOrigin("load")).toBe(true);
    expect(stored()).toEqual({ url: "/beach/la-jolla-shores?day=2#tides", len: -1 });
  });

  it.each(["/alerts", "/settings/notifications", "/admin"])("does not store the protected page %s", (path) => {
    window.history.pushState({}, "", "/beach/la-jolla-shores");
    recordAuthOrigin("other");
    window.history.pushState({}, "", path);
    expect(recordAuthOrigin("other")).toBe(false);
    expect(stored()).toBeNull();
  });

  it("arms the origin as the previous entry when an auth page is pushed from it", () => {
    armedOrigin("/surf-cams/san-diego");
    expect(stored()).toEqual({ url: "/surf-cams/san-diego", len: window.history.length - 1 });
  });

  it("does not move the armed position on a second auth page", () => {
    armedOrigin("/surf-cams/san-diego");
    const len = window.history.length - 1;
    window.history.pushState({}, "", "/auth/sign-in");
    recordAuthOrigin("other");
    expect(stored()).toEqual({ url: "/surf-cams/san-diego", len });
  });

  it("keeps the armed origin on a reload of the auth page", () => {
    armedOrigin("/surf-cams/san-diego");
    navigationType = "reload";
    recordAuthOrigin("load");
    expect(stored()).toEqual({ url: "/surf-cams/san-diego", len: window.history.length - 1 });
  });

  it.each([
    ["a back_forward load", "back_forward", ""],
    ["a full load from a site page", "navigate", "http://localhost/surf-cams/san-diego"],
  ])("keeps the origin unarmed on %s of the auth page", (_label, type, referrer) => {
    armedOrigin("/surf-cams/san-diego");
    navigationType = type;
    setReferrer(referrer);
    recordAuthOrigin("load");
    expect(stored()).toEqual({ url: "/surf-cams/san-diego", len: -1 });
  });

  it.each([
    ["an external site", "https://www.google.com/"],
    ["a direct entry", ""],
  ])("drops a stale origin when the auth page loads from %s", (_label, referrer) => {
    armedOrigin("/surf-cams/san-diego");
    setReferrer(referrer);
    recordAuthOrigin("load");
    expect(stored()).toBeNull();
  });

  it("does not throw when storage is blocked", () => {
    const spy = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    window.history.pushState({}, "", "/surf-cams/san-diego");
    expect(() => recordAuthOrigin("other")).not.toThrow();
    expect(recordAuthOrigin("other")).toBe(false);
    spy.mockRestore();
  });
});
