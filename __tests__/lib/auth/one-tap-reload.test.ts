import { buildOnboardingRequiredUrl } from "@/lib/auth/one-tap-reload";

describe("buildOnboardingRequiredUrl", () => {
  it("adds the parameter that opens the onboarding dialog", () => {
    expect(buildOnboardingRequiredUrl("https://quiver.surf/surf-cams/orange-county")).toBe(
      "https://quiver.surf/surf-cams/orange-county?onboarding=required",
    );
  });

  it("keeps the other parameters and the hash", () => {
    expect(
      buildOnboardingRequiredUrl("https://quiver.surf/buoys/station/46086?utm_source=x#wind"),
    ).toBe("https://quiver.surf/buoys/station/46086?utm_source=x&onboarding=required#wind");
  });

  it("does not add the parameter twice", () => {
    expect(buildOnboardingRequiredUrl("https://quiver.surf/?onboarding=required")).toBe(
      "https://quiver.surf/?onboarding=required",
    );
  });
});
