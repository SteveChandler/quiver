import {
  isAndroidPlayHandoffEligible,
  isAndroidPlayHandoffEnabled,
} from "@/lib/flags/android-play-handoff";

const FLAG = "NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED";

describe("Android Play handoff flag", () => {
  const original = process.env[FLAG];

  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("is off when unset or not exactly true", () => {
    delete process.env[FLAG];
    expect(isAndroidPlayHandoffEnabled()).toBe(false);
    expect(isAndroidPlayHandoffEligible({})).toBe(false);
    process.env[FLAG] = "1";
    expect(isAndroidPlayHandoffEligible({})).toBe(false);
  });

  it("is eligible for public journeys when on, whatever the visitor's country", () => {
    process.env[FLAG] = "true";
    expect(isAndroidPlayHandoffEligible({})).toBe(true);
    expect(
      isAndroidPlayHandoffEligible({ surface: "landing", campaign: "app_first" }),
    ).toBe(true);
  });

  it.each([
    [{ target: "android_beta" }],
    [{ target: "invite" }],
    [{ target: "partner" }],
    [{ target: "redeem" }],
    [{ surface: "android_beta" }],
    [{ surface: "invite_landing" }],
    [{ surface: "partner_landing" }],
    [{ campaign: "invite_access" }],
    [{ campaign: "partner_access" }],
  ])("keeps tester, invite and partner journeys on the beta path: %j", (journey) => {
    process.env[FLAG] = "true";
    expect(isAndroidPlayHandoffEligible(journey)).toBe(false);
  });
});
