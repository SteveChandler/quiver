import { expectConsoleWarnings } from "@/__tests__/setup/test-utils";

type ReadResult = { data: unknown; error: { message: string } | null };

// Settings row read (app_runtime_flags) and per-user account read (profiles).
const mockSettingsRead = jest.fn<Promise<ReadResult>, []>();
const mockProfileRead = jest.fn<Promise<ReadResult>, [string]>();
const mockFrom = jest.fn((table: string) => {
  let eqValue = "";
  const chain = {
    select: (_columns: string) => chain,
    eq: (_column: string, value: string) => {
      eqValue = value;
      return chain;
    },
    maybeSingle: () => (table === "app_runtime_flags" ? mockSettingsRead() : mockProfileRead(eqValue)),
  };
  return chain;
});

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: () => ({ from: mockFrom }),
}));

type FoundingAccessModule = typeof import("../founding-access");

function loadModule(): FoundingAccessModule {
  let mod: FoundingAccessModule | undefined;
  jest.isolateModules(() => {
    mod = require("../founding-access") as FoundingAccessModule;
  });
  return mod!;
}

function settingsRow(enabled: unknown, accountsCreatedBefore?: string | null): ReadResult {
  const row: Record<string, unknown> = { key: "founding_access", enabled };
  if (accountsCreatedBefore !== undefined) row.accounts_created_before = accountsCreatedBefore;
  return { data: row, error: null };
}

const CUTOFF = "2026-12-09T02:00:00+00:00";

const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

beforeEach(() => {
  mockSettingsRead.mockReset();
  mockProfileRead.mockReset();
  mockFrom.mockClear();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
});

afterEach(() => {
  jest.useRealTimers();
  if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
  if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
});

describe("founding access switch", () => {

  it("reads the founding_access row and is on only for a literal true", async () => {
    mockSettingsRead.mockResolvedValueOnce(settingsRow(true));
    expect((await loadModule().getFoundingAccessSettings()).enabled).toBe(true);
    expect(mockFrom).toHaveBeenCalledWith("app_runtime_flags");

    mockSettingsRead.mockResolvedValueOnce(settingsRow("true"));
    expect((await loadModule().getFoundingAccessSettings()).enabled).toBe(false);
  });

  it("returns off when the switch is off or the row is missing", async () => {
    mockSettingsRead.mockResolvedValueOnce(settingsRow(false));
    expect((await loadModule().getFoundingAccessSettings()).enabled).toBe(false);

    mockSettingsRead.mockResolvedValueOnce({ data: null, error: null });
    expect(await loadModule().getFoundingAccessSettings()).toEqual({
      enabled: false,
      accountsCreatedBefore: null,
    });
  });

  it("reads the signup cutoff, and a row without the column has no cutoff", async () => {
    mockSettingsRead.mockResolvedValueOnce(settingsRow(true, CUTOFF));
    expect(await loadModule().getFoundingAccessSettings()).toEqual({
      enabled: true,
      accountsCreatedBefore: new Date(CUTOFF),
    });

    // Before the cutoff migration the row has no accounts_created_before key.
    mockSettingsRead.mockResolvedValueOnce(settingsRow(true));
    expect(await loadModule().getFoundingAccessSettings()).toEqual({
      enabled: true,
      accountsCreatedBefore: null,
    });

    mockSettingsRead.mockResolvedValueOnce(settingsRow(true, null));
    expect((await loadModule().getFoundingAccessSettings()).accountsCreatedBefore).toBeNull();
  });

  it("fails closed when the cutoff is not a valid time", async () => {
    mockSettingsRead.mockResolvedValueOnce(settingsRow(true, "not-a-date"));
    expect(await loadModule().getFoundingAccessSettings()).toEqual({
      enabled: false,
      accountsCreatedBefore: null,
    });
    expectConsoleWarnings([/\[founding-access\] Signup cutoff is not a valid time; treating as off: not-a-date/]);
  });

  it("caches the value for 60 s and shares one in-flight read", async () => {
    jest.useFakeTimers();
    const { getFoundingAccessSettings } = loadModule();
    const isFoundingAccessEnabled = async (): Promise<boolean> => (await getFoundingAccessSettings()).enabled;
    mockSettingsRead.mockResolvedValue(settingsRow(true));

    const [a, b] = await Promise.all([isFoundingAccessEnabled(), isFoundingAccessEnabled()]);
    expect([a, b]).toEqual([true, true]);
    expect(mockSettingsRead).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(59_000);
    mockSettingsRead.mockResolvedValue(settingsRow(false));
    expect(await isFoundingAccessEnabled()).toBe(true);
    expect(mockSettingsRead).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1_001);
    expect(await isFoundingAccessEnabled()).toBe(false);
    expect(mockSettingsRead).toHaveBeenCalledTimes(2);
  });

  it("fails closed on a read error when nothing was read before, and caches the failure", async () => {
    const { getFoundingAccessSettings } = loadModule();
    const isFoundingAccessEnabled = async (): Promise<boolean> => (await getFoundingAccessSettings()).enabled;
    mockSettingsRead.mockResolvedValue({ data: null, error: { message: "boom" } });

    expect(await isFoundingAccessEnabled()).toBe(false);
    expect(await isFoundingAccessEnabled()).toBe(false);
    expect(mockSettingsRead).toHaveBeenCalledTimes(1);
    expectConsoleWarnings([
      /\[founding-access\] Switch read failed with no earlier read; treating as off: boom/,
    ]);
  });

  it("fails closed on a thrown client error when nothing was read before", async () => {
    mockSettingsRead.mockRejectedValue(new Error("network down"));
    expect((await loadModule().getFoundingAccessSettings()).enabled).toBe(false);
    expectConsoleWarnings([/no earlier read; treating as off: network down/]);
  });

  it("keeps the last read ON through a failed read and caches it for the full TTL", async () => {
    jest.useFakeTimers();
    const { getFoundingAccessSettings } = loadModule();
    const isFoundingAccessEnabled = async (): Promise<boolean> => (await getFoundingAccessSettings()).enabled;
    mockSettingsRead.mockResolvedValueOnce(settingsRow(true));
    expect(await isFoundingAccessEnabled()).toBe(true);

    jest.advanceTimersByTime(60_001);
    mockSettingsRead.mockResolvedValue({ data: null, error: { message: "blip" } });
    expect(await isFoundingAccessEnabled()).toBe(true);
    expect(mockSettingsRead).toHaveBeenCalledTimes(2);

    jest.advanceTimersByTime(59_000);
    expect(await isFoundingAccessEnabled()).toBe(true);
    expect(mockSettingsRead).toHaveBeenCalledTimes(2);

    // Still failing after the TTL: the last successful read still wins.
    jest.advanceTimersByTime(1_001);
    expect(await isFoundingAccessEnabled()).toBe(true);
    expect(mockSettingsRead).toHaveBeenCalledTimes(3);
    expectConsoleWarnings([
      /Switch read failed; keeping last read value \(on\): blip/,
      /Switch read failed; keeping last read value \(on\): blip/,
    ]);
  });

  it("turns off immediately when a successful read returns false after ON", async () => {
    jest.useFakeTimers();
    const { getFoundingAccessSettings } = loadModule();
    const isFoundingAccessEnabled = async (): Promise<boolean> => (await getFoundingAccessSettings()).enabled;
    mockSettingsRead.mockResolvedValueOnce(settingsRow(true));
    expect(await isFoundingAccessEnabled()).toBe(true);

    jest.advanceTimersByTime(60_001);
    mockSettingsRead.mockResolvedValueOnce(settingsRow(false));
    expect(await isFoundingAccessEnabled()).toBe(false);

    // A later failure keeps the newer OFF, not the older ON.
    jest.advanceTimersByTime(60_001);
    mockSettingsRead.mockResolvedValueOnce({ data: null, error: { message: "blip" } });
    expect(await isFoundingAccessEnabled()).toBe(false);
    expectConsoleWarnings([/keeping last read value \(off\): blip/]);
  });

  it("reads as off without querying when the service role is not configured", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect((await loadModule().getFoundingAccessSettings()).enabled).toBe(false);
    expect(mockSettingsRead).not.toHaveBeenCalled();
  });
});

describe("featureAccessFor", () => {
  const base = { isPro: false, signedIn: true, billingIssue: false, switchOn: true };

  it("grants founding access only when not Pro, signed in, no billing issue and switch on", () => {
    const { featureAccessFor } = loadModule();
    expect(featureAccessFor(base)).toEqual({
      isPro: false,
      foundingAccess: true,
      hasFeatureAccess: true,
    });
    for (const override of [{ signedIn: false }, { billingIssue: true }, { switchOn: false }]) {
      expect(featureAccessFor({ ...base, ...override })).toEqual({
        isPro: false,
        foundingAccess: false,
        hasFeatureAccess: false,
      });
    }
  });

  it("Pro always has feature access and is never founding", () => {
    const { featureAccessFor } = loadModule();
    for (const override of [{}, { switchOn: false }, { billingIssue: true }, { signedIn: false }]) {
      expect(featureAccessFor({ ...base, ...override, isPro: true })).toEqual({
        isPro: true,
        foundingAccess: false,
        hasFeatureAccess: true,
      });
    }
  });
});

describe("resolveFeatureAccess", () => {
  it("switch ON: a signed-in free user gets founding feature access", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true));
    expect(await loadModule().resolveFeatureAccess("user-1", false)).toEqual({
      isPro: false,
      foundingAccess: true,
      hasFeatureAccess: true,
    });
  });

  it("switch OFF: a signed-in free user has no feature access", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(false));
    expect(await loadModule().resolveFeatureAccess("user-1", false)).toEqual({
      isPro: false,
      foundingAccess: false,
      hasFeatureAccess: false,
    });
  });

  it("Pro is never founding and never reads the switch", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true));
    expect(await loadModule().resolveFeatureAccess("user-1", true)).toEqual({
      isPro: true,
      foundingAccess: false,
      hasFeatureAccess: true,
    });
    expect(mockSettingsRead).not.toHaveBeenCalled();
  });

  it("switch ON: a billing-issue row is not founding and never reads the switch", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true));
    expect(
      await loadModule().resolveFeatureAccess("user-1", false, { billingIssue: true }),
    ).toEqual({ isPro: false, foundingAccess: false, hasFeatureAccess: false });
    expect(mockSettingsRead).not.toHaveBeenCalled();
  });

  it("guests are not covered even when the switch is on", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true));
    const { resolveFeatureAccess } = loadModule();
    expect(await resolveFeatureAccess(null, false)).toEqual({
      isPro: false,
      foundingAccess: false,
      hasFeatureAccess: false,
    });
    expect(await resolveFeatureAccess(undefined, false)).toMatchObject({ hasFeatureAccess: false });
    expect(mockSettingsRead).not.toHaveBeenCalled();
  });
});

describe("foundingAccessAppliesTo", () => {
  const before = "2026-12-01T00:00:00Z";
  const after = "2026-12-10T00:00:00Z";

  it("with no cutoff, applies to every account while the switch is on", () => {
    const { foundingAccessAppliesTo } = loadModule();
    const settings = { enabled: true, accountsCreatedBefore: null };
    expect(foundingAccessAppliesTo(settings, before)).toBe(true);
    expect(foundingAccessAppliesTo(settings, after)).toBe(true);
    expect(foundingAccessAppliesTo(settings, null)).toBe(true);
  });

  it("with a cutoff, applies only to accounts created strictly before it", () => {
    const { foundingAccessAppliesTo } = loadModule();
    const settings = { enabled: true, accountsCreatedBefore: new Date(CUTOFF) };
    expect(foundingAccessAppliesTo(settings, before)).toBe(true);
    expect(foundingAccessAppliesTo(settings, new Date(before))).toBe(true);
    expect(foundingAccessAppliesTo(settings, after)).toBe(false);
    expect(foundingAccessAppliesTo(settings, CUTOFF)).toBe(false);
  });

  it("with a cutoff, an unknown or invalid account time never applies", () => {
    const { foundingAccessAppliesTo } = loadModule();
    const settings = { enabled: true, accountsCreatedBefore: new Date(CUTOFF) };
    expect(foundingAccessAppliesTo(settings, null)).toBe(false);
    expect(foundingAccessAppliesTo(settings, undefined)).toBe(false);
    expect(foundingAccessAppliesTo(settings, "not-a-date")).toBe(false);
  });

  it("never applies while the switch is off", () => {
    const { foundingAccessAppliesTo } = loadModule();
    expect(foundingAccessAppliesTo({ enabled: false, accountsCreatedBefore: null }, before)).toBe(false);
    expect(
      foundingAccessAppliesTo({ enabled: false, accountsCreatedBefore: new Date(CUTOFF) }, before),
    ).toBe(false);
  });
});

describe("isFoundingAccessEnabled (per user)", () => {
  it("with no cutoff, never reads the account", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true, null));
    expect(await loadModule().isFoundingAccessEnabled("user-new")).toBe(true);
    expect(mockProfileRead).not.toHaveBeenCalled();
  });

  it("with the switch off, never reads the account", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(false, CUTOFF));
    expect(await loadModule().isFoundingAccessEnabled("user-old")).toBe(false);
    expect(mockProfileRead).not.toHaveBeenCalled();
  });

  it("with a cutoff, keeps accounts made before it and drops accounts made after it", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true, CUTOFF));
    mockProfileRead.mockImplementation(async (userId) => ({
      data: { created_at: userId === "user-old" ? "2026-11-20T10:00:00+00:00" : "2026-12-09T05:00:00+00:00" },
      error: null,
    }));
    const { isFoundingAccessEnabled } = loadModule();
    expect(await isFoundingAccessEnabled("user-old")).toBe(true);
    expect(await isFoundingAccessEnabled("user-new")).toBe(false);
    expect(mockFrom).toHaveBeenCalledWith("profiles");
    expect(mockProfileRead).toHaveBeenCalledWith("user-old");
    expect(mockProfileRead).toHaveBeenCalledWith("user-new");
  });

  it("reads each account's creation time once per instance", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true, CUTOFF));
    mockProfileRead.mockResolvedValue({ data: { created_at: "2026-11-20T10:00:00+00:00" }, error: null });
    const { isFoundingAccessEnabled } = loadModule();
    expect(await isFoundingAccessEnabled("user-old")).toBe(true);
    expect(await isFoundingAccessEnabled("user-old")).toBe(true);
    expect(mockProfileRead).toHaveBeenCalledTimes(1);
  });

  it("with a cutoff, a missing profile is not founding and is read again next time", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true, CUTOFF));
    mockProfileRead.mockResolvedValue({ data: null, error: null });
    const { isFoundingAccessEnabled } = loadModule();
    expect(await isFoundingAccessEnabled("user-x")).toBe(false);
    expect(await isFoundingAccessEnabled("user-x")).toBe(false);
    expect(mockProfileRead).toHaveBeenCalledTimes(2);
  });

  it("with a cutoff, a failed account read is not founding and is not cached", async () => {
    mockSettingsRead.mockResolvedValue(settingsRow(true, CUTOFF));
    mockProfileRead.mockResolvedValueOnce({ data: null, error: { message: "timeout" } });
    mockProfileRead.mockResolvedValueOnce({ data: { created_at: "2026-11-20T10:00:00+00:00" }, error: null });
    const { isFoundingAccessEnabled } = loadModule();
    expect(await isFoundingAccessEnabled("user-old")).toBe(false);
    expect(await isFoundingAccessEnabled("user-old")).toBe(true);
    expect(mockProfileRead).toHaveBeenCalledTimes(2);
    expectConsoleWarnings([/\[founding-access\] Account read failed; treating as not founding: timeout/]);
  });

  it("a failed settings read does not reach the account read", async () => {
    mockSettingsRead.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await loadModule().isFoundingAccessEnabled("user-old")).toBe(false);
    expect(mockProfileRead).not.toHaveBeenCalled();
    expectConsoleWarnings([/no earlier read; treating as off: boom/]);
  });
});

describe("resolveFeatureAccess with a signup cutoff", () => {
  beforeEach(() => {
    mockSettingsRead.mockResolvedValue(settingsRow(true, CUTOFF));
    mockProfileRead.mockImplementation(async (userId) => ({
      data: { created_at: userId === "user-old" ? "2026-11-20T10:00:00+00:00" : "2026-12-09T05:00:00+00:00" },
      error: null,
    }));
  });

  it("an account made before the cutoff keeps founding access", async () => {
    expect(await loadModule().resolveFeatureAccess("user-old", false)).toEqual({
      isPro: false,
      foundingAccess: true,
      hasFeatureAccess: true,
    });
  });

  it("an account made after the cutoff gets today's free gates", async () => {
    expect(await loadModule().resolveFeatureAccess("user-new", false)).toEqual({
      isPro: false,
      foundingAccess: false,
      hasFeatureAccess: false,
    });
  });

  it("Pro made after the cutoff keeps Pro and never reads the account", async () => {
    expect(await loadModule().resolveFeatureAccess("user-new", true)).toEqual({
      isPro: true,
      foundingAccess: false,
      hasFeatureAccess: true,
    });
    expect(mockProfileRead).not.toHaveBeenCalled();
  });
});
