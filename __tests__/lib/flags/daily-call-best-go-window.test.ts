/** @jest-environment node */

import { DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG, isDailyCallBestGoWindowEnabled } from "@/lib/flags/daily-call";

describe("isDailyCallBestGoWindowEnabled", () => {
  const saved = process.env[DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG];
  afterEach(() => {
    if (saved === undefined) delete process.env[DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG];
    else process.env[DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG] = saved;
  });

  it("is on only for exactly \"true\"", () => {
    process.env[DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG] = "true";
    expect(isDailyCallBestGoWindowEnabled()).toBe(true);
  });

  it.each([undefined, "", "false", "1", "TRUE", " true"])("is off for %p", (value) => {
    if (value === undefined) delete process.env[DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG];
    else process.env[DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG] = value;
    expect(isDailyCallBestGoWindowEnabled()).toBe(false);
  });
});
