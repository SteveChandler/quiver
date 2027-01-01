import { getCronDeadlineMs, getSupabaseProjectRef } from "@/lib/cron/forecast-cron-budget";

const MAX_DURATION_SECONDS = 300;
const DEFAULT_SAFETY_MARGIN_MS = 60_000;

function oldSyncDeadlineMs(): { deadlineMs: number; timeBudgetMs: number; safetyMarginMs: number } {
  const hardLimitMs = MAX_DURATION_SECONDS * 1000;
  const safetyMarginMs = Number(process.env.FORECAST_CRON_SAFETY_MARGIN_MS ?? DEFAULT_SAFETY_MARGIN_MS);
  const overrideBudgetMsRaw = process.env.FORECAST_CRON_TIME_BUDGET_MS;
  const overrideBudgetMs =
    overrideBudgetMsRaw != null && overrideBudgetMsRaw.trim() !== ""
      ? Number(overrideBudgetMsRaw)
      : null;

  const computedBudgetMs = hardLimitMs - safetyMarginMs;
  const requestedBudgetMs =
    overrideBudgetMs != null && Number.isFinite(overrideBudgetMs) ? overrideBudgetMs : computedBudgetMs;

  // Never exceed the hard limit; also never go negative.
  const timeBudgetMs = Math.max(0, Math.min(hardLimitMs, requestedBudgetMs));
  return { deadlineMs: Date.now() + timeBudgetMs, timeBudgetMs, safetyMarginMs };
}

function oldCdipDeadlineMs(): {
  deadlineMs: number;
  timeBudgetMs: number;
  safetyMarginMs: number;
} {
  const hardLimitMs = MAX_DURATION_SECONDS * 1000;
  const safetyMarginMs = Number(
    process.env.FORECAST_CRON_SAFETY_MARGIN_MS ?? DEFAULT_SAFETY_MARGIN_MS
  );
  const overrideBudgetMsRaw = process.env.FORECAST_CRON_TIME_BUDGET_MS;
  const overrideBudgetMs =
    overrideBudgetMsRaw != null && overrideBudgetMsRaw.trim() !== ""
      ? Number(overrideBudgetMsRaw)
      : null;

  const computedBudgetMs = hardLimitMs - safetyMarginMs;
  const requestedBudgetMs =
    overrideBudgetMs != null && Number.isFinite(overrideBudgetMs)
      ? overrideBudgetMs
      : computedBudgetMs;

  const timeBudgetMs = Math.max(0, Math.min(hardLimitMs, requestedBudgetMs));
  return { deadlineMs: Date.now() + timeBudgetMs, timeBudgetMs, safetyMarginMs };
}

function oldProjectRef(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return null;
  try {
    const hostname = new URL(url).hostname;
    return hostname.split(".")[0] ?? null;
  } catch {
    return null;
  }
}

beforeEach(() => {
  const env = { ...process.env };
  delete env.FORECAST_CRON_SAFETY_MARGIN_MS;
  delete env.FORECAST_CRON_TIME_BUDGET_MS;
  delete env.NEXT_PUBLIC_SUPABASE_URL;
  jest.replaceProperty(process, "env", env);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("getCronDeadlineMs", () => {
  it.each([
    ["unset", {}],
    ["blank", { FORECAST_CRON_SAFETY_MARGIN_MS: "", FORECAST_CRON_TIME_BUDGET_MS: " " }],
    ["blank override with default margin", { FORECAST_CRON_TIME_BUDGET_MS: "" }],
    ["invalid margin", { FORECAST_CRON_SAFETY_MARGIN_MS: "bad" }],
    ["invalid override", { FORECAST_CRON_TIME_BUDGET_MS: "bad" }],
    ["infinite override", { FORECAST_CRON_TIME_BUDGET_MS: "Infinity" }],
    ["valid overrides", { FORECAST_CRON_SAFETY_MARGIN_MS: "25000", FORECAST_CRON_TIME_BUDGET_MS: " 127500.125 " }],
    ["above the limit", { FORECAST_CRON_TIME_BUDGET_MS: "301000" }],
    ["negative budget", { FORECAST_CRON_TIME_BUDGET_MS: "-2500" }],
    ["margin above the limit", { FORECAST_CRON_SAFETY_MARGIN_MS: "301000" }],
  ] as const)("matches the old budgets when env is %s", (_label, env) => {
    Object.assign(process.env, env);
    jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-29T12:00:00Z"));

    const actual = getCronDeadlineMs(300);
    for (const old of [oldSyncDeadlineMs(), oldCdipDeadlineMs()]) {
      expect(actual.deadlineMs).toBe(old.deadlineMs);
      expect(actual.timeBudgetMs).toBe(old.timeBudgetMs);
      expect(actual.safetyMarginMs).toBe(old.safetyMarginMs);
    }
  });

  it("uses the supplied duration in seconds", () => {
    expect(getCronDeadlineMs(90).timeBudgetMs).toBe(30_000);
  });
});

describe("getSupabaseProjectRef", () => {
  it.each([
    undefined, "", " ", "bad URL", "https://sample-project.supabase.co",
    "http://localhost:54321", "http://127.0.0.1:54321", "file:///tmp/supabase",
  ])("matches the old project ref for %s", (url) => {
    if (url !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = url;
    expect(getSupabaseProjectRef()).toBe(oldProjectRef());
  });
});
