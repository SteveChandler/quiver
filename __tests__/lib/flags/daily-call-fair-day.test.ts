/** @jest-environment node */

import { DAILY_CALL_FAIR_DAY_ENABLED_FLAG, isDailyCallFairDayEnabled } from "@/lib/flags/daily-call";

describe("isDailyCallFairDayEnabled", () => {
  const saved = process.env[DAILY_CALL_FAIR_DAY_ENABLED_FLAG];
  afterEach(() => {
    if (saved === undefined) delete process.env[DAILY_CALL_FAIR_DAY_ENABLED_FLAG];
    else process.env[DAILY_CALL_FAIR_DAY_ENABLED_FLAG] = saved;
  });

  it("is on only for exactly \"true\"", () => {
    process.env[DAILY_CALL_FAIR_DAY_ENABLED_FLAG] = "true";
    expect(isDailyCallFairDayEnabled()).toBe(true);
  });

  it.each([undefined, "", "false", "1", "TRUE", " true"])("is off for %p", (value) => {
    if (value === undefined) delete process.env[DAILY_CALL_FAIR_DAY_ENABLED_FLAG];
    else process.env[DAILY_CALL_FAIR_DAY_ENABLED_FLAG] = value;
    expect(isDailyCallFairDayEnabled()).toBe(false);
  });
});
