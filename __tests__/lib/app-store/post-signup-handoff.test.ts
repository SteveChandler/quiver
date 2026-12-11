import {
  buildPostSignupHandoffHeadline,
  getPostSignupHandoffPlatform,
  usableConditionChips,
} from "@/lib/app-store/post-signup-handoff";

describe("getPostSignupHandoffPlatform", () => {
  it("detects iPhone, Android and desktop", () => {
    expect(getPostSignupHandoffPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iphone");
    expect(getPostSignupHandoffPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 8)")).toBe("android");
    expect(getPostSignupHandoffPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("desktop");
    expect(getPostSignupHandoffPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe("desktop");
  });

  it("shows nothing on iPad, old or new user agent", () => {
    expect(getPostSignupHandoffPlatform("Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X)")).toBe("none");
    expect(getPostSignupHandoffPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("none");
  });
});

describe("buildPostSignupHandoffHeadline", () => {
  it("names the home beach", () => {
    expect(buildPostSignupHandoffHeadline("Huntington Beach Pier")).toBe(
      "Free alerts for Huntington Beach Pier",
    );
  });

  it("falls back to the approved headline when there is no name", () => {
    expect(buildPostSignupHandoffHeadline(null)).toBe("Free alerts for your home break");
    expect(buildPostSignupHandoffHeadline("  ")).toBe("Free alerts for your home break");
  });
});

describe("usableConditionChips", () => {
  it("keeps only labels with a number", () => {
    expect(usableConditionChips(["3-4ft", "7mph W ", "Flat", "—", null, undefined, " "])).toEqual([
      "3-4ft",
      "7mph W",
    ]);
  });
});
