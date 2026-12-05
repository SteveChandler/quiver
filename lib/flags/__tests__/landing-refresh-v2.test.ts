import { isLandingRefreshV2Enabled } from "@/lib/flags/landing-refresh-v2";

const FLAG = "NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED";

describe("landing refresh v2 flag", () => {
  const original = process.env[FLAG];

  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("is off when unset or not exactly true", () => {
    delete process.env[FLAG];
    expect(isLandingRefreshV2Enabled()).toBe(false);
    for (const value of ["1", "TRUE", "yes", " true", ""]) {
      process.env[FLAG] = value;
      expect(isLandingRefreshV2Enabled()).toBe(false);
    }
  });

  it("is on only for the exact string true", () => {
    process.env[FLAG] = "true";
    expect(isLandingRefreshV2Enabled()).toBe(true);
  });
});
