import type { SupabaseClient } from "@supabase/supabase-js";

const mockIsFoundingAccessEnabled = jest.fn<Promise<boolean>, [string]>();
jest.mock("@/lib/flags/founding-access", () => ({
  isFoundingAccessEnabled: (userId: string) => mockIsFoundingAccessEnabled(userId),
}));

import {
  ALERT_DELIVERY_PAUSED,
  BETA_ACCESS_NOT_ENABLED,
  BILLING_ISSUE_LOCKED,
  ENTITLEMENT_SYNCING,
  PERSONALIZATION_DISABLED,
  PERSONALIZATION_LOCKED,
  PERSONALIZATION_UNLOCKED,
  getPersonalizationEligibility,
  resolvePersonalizationEligibility,
} from "@/lib/personalization/eligibility";

function makeSupabaseStub(rowByUserId: Record<string, unknown>): SupabaseClient {
  return {
    from: () => ({
      select: () => ({
        eq: (_col: string, userId: string) => ({
          maybeSingle: async () => ({
            data: rowByUserId[userId] ?? null,
            error: null,
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

function makeFailingSupabaseStub(): SupabaseClient {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: { message: "boom" } }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

describe("resolvePersonalizationEligibility", () => {
  const originalPreview = process.env.ALERT_PREVIEW_MODE;
  const originalPersonalizationBeta = process.env.PERSONALIZATION_BETA_USER_IDS;

  afterEach(() => {
    process.env.ALERT_PREVIEW_MODE = originalPreview;
    process.env.PERSONALIZATION_BETA_USER_IDS = originalPersonalizationBeta;
  });

  it("unlocks for Pro entitlement rows", () => {
    expect(
      resolvePersonalizationEligibility({
        userId: "user-pro",
        entitlementRow: { is_pro: true, is_trialing: false },
      }),
    ).toMatchObject({
      code: PERSONALIZATION_UNLOCKED,
      canUsePersonalMatch: true,
      canCreatePersonalAlert: true,
      source: "entitlement",
    });
  });

  it("unlocks for trialing entitlement rows", () => {
    expect(
      resolvePersonalizationEligibility({
        userId: "user-trial",
        entitlementRow: { is_pro: false, is_trialing: true },
      }).code,
    ).toBe(PERSONALIZATION_UNLOCKED);
  });

  it("unlocks explicit TestFlight allowlist without ALERT_PREVIEW_MODE=true", () => {
    process.env.ALERT_PREVIEW_MODE = "false";
    process.env.PERSONALIZATION_BETA_USER_IDS = "user-a, user-beta";

    expect(
      resolvePersonalizationEligibility({
        userId: "user-beta",
        entitlementRow: null,
      }),
    ).toMatchObject({
      code: PERSONALIZATION_UNLOCKED,
      canUsePersonalMatch: true,
      canCreatePersonalAlert: true,
      source: "testflight_bypass",
    });
  });

  it("does not use ALERT_PREVIEW_MODE as a personalization bypass", () => {
    process.env.ALERT_PREVIEW_MODE = "true";
    delete process.env.PERSONALIZATION_BETA_USER_IDS;

    expect(
      resolvePersonalizationEligibility({
        userId: "user-free",
        entitlementRow: null,
      }).code,
    ).toBe(PERSONALIZATION_LOCKED);
  });

  it("returns beta-not-enabled for non-allowlisted TestFlight-only access", () => {
    process.env.PERSONALIZATION_BETA_USER_IDS = "other-user";

    expect(
      resolvePersonalizationEligibility({
        userId: "user-free",
        entitlementRow: null,
        betaAccessRequired: true,
      }).code,
    ).toBe(BETA_ACCESS_NOT_ENABLED);
  });

  it("falls back to the public paid gate when beta access is not enabled", () => {
    process.env.PERSONALIZATION_BETA_USER_IDS = "other-user";

    expect(
      resolvePersonalizationEligibility({
        userId: "paid-user",
        entitlementRow: { is_pro: true, is_trialing: false },
        betaAccessRequired: true,
      }).code,
    ).toBe(PERSONALIZATION_UNLOCKED);
  });

  it("locks billing_issue rows for personalization", () => {
    expect(
      resolvePersonalizationEligibility({
        userId: "billing-user",
        entitlementRow: {
          is_pro: true,
          is_trialing: false,
          billing_issue: true,
          expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        },
      }),
    ).toMatchObject({
      code: BILLING_ISSUE_LOCKED,
      canUsePersonalMatch: false,
      canCreatePersonalAlert: false,
    });
  });

  it("returns entitlement-syncing for stale active mirror rows", () => {
    expect(
      resolvePersonalizationEligibility({
        userId: "stale-user",
        entitlementRow: {
          is_pro: true,
          billing_issue: false,
          expires_at: new Date(Date.now() - 60_000).toISOString(),
        },
      }).code,
    ).toBe(ENTITLEMENT_SYNCING);
  });

  it("disabled blocks personalization", () => {
    expect(
      resolvePersonalizationEligibility({
        userId: "user-pro",
        entitlementRow: { is_pro: true },
        personalizationDisabled: true,
      }),
    ).toMatchObject({
      code: PERSONALIZATION_DISABLED,
      canUsePersonalMatch: false,
      canCreatePersonalAlert: false,
    });
  });

  it("alert delivery pause does not hide personalization UI or rule editing eligibility", () => {
    expect(
      resolvePersonalizationEligibility({
        userId: "user-pro",
        entitlementRow: { is_pro: true },
        alertDeliveryPaused: true,
      }),
    ).toMatchObject({
      code: ALERT_DELIVERY_PAUSED,
      canUsePersonalMatch: true,
      canCreatePersonalAlert: true,
      canDeliverPersonalAlert: false,
    });
  });

  it("keeps backend result codes aligned with the native Phase 1 state matrix", () => {
    expect([
      PERSONALIZATION_UNLOCKED,
      PERSONALIZATION_LOCKED,
      BILLING_ISSUE_LOCKED,
      ENTITLEMENT_SYNCING,
      BETA_ACCESS_NOT_ENABLED,
      PERSONALIZATION_DISABLED,
      ALERT_DELIVERY_PAUSED,
    ]).toEqual([
      "PERSONALIZATION_UNLOCKED",
      "PERSONALIZATION_LOCKED",
      "BILLING_ISSUE_LOCKED",
      "ENTITLEMENT_SYNCING",
      "BETA_ACCESS_NOT_ENABLED",
      "PERSONALIZATION_DISABLED",
      "ALERT_DELIVERY_PAUSED",
    ]);
  });
});

describe("getPersonalizationEligibility", () => {
  it("reads user_entitlements and applies the shared resolver", async () => {
    const supabase = makeSupabaseStub({
      "user-pro": { is_pro: true, is_trialing: false },
    });

    await expect(
      getPersonalizationEligibility("user-pro", supabase),
    ).resolves.toMatchObject({
      code: PERSONALIZATION_UNLOCKED,
      canUsePersonalMatch: true,
    });
  });
});

describe("founding access", () => {
  beforeEach(() => {
    mockIsFoundingAccessEnabled.mockReset();
    delete process.env.PERSONALIZATION_BETA_USER_IDS;
  });

  it("ON: unlocks users with no entitlement row as entitlement-sourced", () => {
    expect(
      resolvePersonalizationEligibility({ userId: "user-free", entitlementRow: null, foundingAccess: true }),
    ).toEqual({
      code: PERSONALIZATION_UNLOCKED,
      canUsePersonalMatch: true,
      canUseRankedWindows: true,
      canCreatePersonalAlert: true,
      canDeliverPersonalAlert: true,
      source: "entitlement",
    });
  });

  it("ON: unlocks not-Pro rows, including beta-required requests, and honors delivery pause", () => {
    const row = { is_pro: false, is_trialing: false };
    expect(
      resolvePersonalizationEligibility({ userId: "u", entitlementRow: row, foundingAccess: true, betaAccessRequired: true }),
    ).toMatchObject({ code: PERSONALIZATION_UNLOCKED, canCreatePersonalAlert: true });
    expect(
      resolvePersonalizationEligibility({ userId: "u", entitlementRow: row, foundingAccess: true, alertDeliveryPaused: true }),
    ).toMatchObject({ code: ALERT_DELIVERY_PAUSED, canCreatePersonalAlert: true, canDeliverPersonalAlert: false });
  });

  it("ON: billing issue, sync and kill-switch locks still apply", () => {
    expect(resolvePersonalizationEligibility({
      userId: "u", entitlementRow: { is_pro: true, billing_issue: true }, foundingAccess: true,
    }).code).toBe(BILLING_ISSUE_LOCKED);
    expect(resolvePersonalizationEligibility({
      userId: "u", entitlementRow: null, entitlementSyncing: true, foundingAccess: true,
    }).code).toBe(ENTITLEMENT_SYNCING);
    expect(resolvePersonalizationEligibility({
      userId: "u",
      entitlementRow: { is_pro: true, billing_issue: true, expires_at: "2020-01-01T00:00:00Z" },
      foundingAccess: true,
    }).code).toBe(BILLING_ISSUE_LOCKED);
    expect(resolvePersonalizationEligibility({
      userId: "u", entitlementRow: null, personalizationDisabled: true, foundingAccess: true,
    }).code).toBe(PERSONALIZATION_DISABLED);
  });

  it("ON: a stale-expired Pro or trial mirror is treated as free and unlocked", () => {
    for (const row of [
      { is_pro: true, expires_at: "2020-01-01T00:00:00Z" },
      { is_trialing: true, expires_at: "2020-01-01T00:00:00Z" },
    ]) {
      expect(resolvePersonalizationEligibility({ userId: "u", entitlementRow: row, foundingAccess: true }))
        .toMatchObject({ code: PERSONALIZATION_UNLOCKED, canUsePersonalMatch: true, source: "entitlement" });
    }
    expect(resolvePersonalizationEligibility({
      userId: "u",
      entitlementRow: { is_pro: true, expires_at: "2020-01-01T00:00:00Z" },
      foundingAccess: true,
      alertDeliveryPaused: true,
    })).toMatchObject({ code: ALERT_DELIVERY_PAUSED, canCreatePersonalAlert: true, canDeliverPersonalAlert: false });
  });

  it("OFF: a stale-expired mirror still reads as syncing", () => {
    expect(resolvePersonalizationEligibility({
      userId: "u", entitlementRow: { is_pro: true, expires_at: "2020-01-01T00:00:00Z" }, foundingAccess: false,
    }).code).toBe(ENTITLEMENT_SYNCING);
  });

  it("OFF: free users stay locked", () => {
    expect(resolvePersonalizationEligibility({ userId: "u", entitlementRow: null, foundingAccess: false }).code)
      .toBe(PERSONALIZATION_LOCKED);
    expect(resolvePersonalizationEligibility({
      userId: "u", entitlementRow: null, foundingAccess: false, betaAccessRequired: true,
    }).code).toBe(BETA_ACCESS_NOT_ENABLED);
  });

  it("getPersonalizationEligibility ON: a free user is unlocked through the switch", async () => {
    mockIsFoundingAccessEnabled.mockResolvedValue(true);
    await expect(getPersonalizationEligibility("user-free", makeSupabaseStub({}))).resolves.toMatchObject({
      code: PERSONALIZATION_UNLOCKED,
      canUsePersonalMatch: true,
      source: "entitlement",
    });
    // The switch is read for this account, so a signup cutoff applies.
    expect(mockIsFoundingAccessEnabled).toHaveBeenCalledWith("user-free");
  });

  it("getPersonalizationEligibility OFF: a free user stays locked", async () => {
    mockIsFoundingAccessEnabled.mockResolvedValue(false);
    await expect(getPersonalizationEligibility("user-free", makeSupabaseStub({}))).resolves.toMatchObject({
      code: PERSONALIZATION_LOCKED,
      canUsePersonalMatch: false,
    });
  });

  it("getPersonalizationEligibility ON: a stale-expired mirror is unlocked through the switch", async () => {
    mockIsFoundingAccessEnabled.mockResolvedValue(true);
    await expect(getPersonalizationEligibility(
      "user-lapsed",
      makeSupabaseStub({ "user-lapsed": { is_pro: true, billing_issue: false, expires_at: "2020-01-01T00:00:00Z" } }),
    )).resolves.toMatchObject({ code: PERSONALIZATION_UNLOCKED, canUsePersonalMatch: true });
    expect(mockIsFoundingAccessEnabled).toHaveBeenCalledTimes(1);
  });

  it("getPersonalizationEligibility OFF: a stale-expired mirror stays syncing", async () => {
    mockIsFoundingAccessEnabled.mockResolvedValue(false);
    await expect(getPersonalizationEligibility(
      "user-lapsed",
      makeSupabaseStub({ "user-lapsed": { is_pro: true, billing_issue: false, expires_at: "2020-01-01T00:00:00Z" } }),
    )).resolves.toMatchObject({ code: ENTITLEMENT_SYNCING, canUsePersonalMatch: false });
  });

  it("getPersonalizationEligibility keeps a failed entitlement read syncing without reading the switch", async () => {
    mockIsFoundingAccessEnabled.mockResolvedValue(true);
    await expect(getPersonalizationEligibility("user-x", makeFailingSupabaseStub()))
      .resolves.toMatchObject({ code: ENTITLEMENT_SYNCING, canUsePersonalMatch: false });
    expect(mockIsFoundingAccessEnabled).not.toHaveBeenCalled();
  });

  it("getPersonalizationEligibility reads the switch only for a not-Pro lock", async () => {
    mockIsFoundingAccessEnabled.mockResolvedValue(true);
    await getPersonalizationEligibility("user-pro", makeSupabaseStub({ "user-pro": { is_pro: true } }));
    await getPersonalizationEligibility(
      "user-billing",
      makeSupabaseStub({ "user-billing": { is_pro: true, billing_issue: true } }),
    );
    expect(mockIsFoundingAccessEnabled).not.toHaveBeenCalled();
  });
});
