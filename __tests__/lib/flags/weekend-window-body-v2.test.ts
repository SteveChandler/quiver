/** @jest-environment node */

import { WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG, isWeekendWindowBodyV2Enabled } from "@/lib/flags/weekend-window";

describe("isWeekendWindowBodyV2Enabled", () => {
  const saved = process.env[WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG];
  afterEach(() => {
    if (saved === undefined) delete process.env[WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG];
    else process.env[WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG] = saved;
  });

  it("is on only for exactly \"true\"", () => {
    process.env[WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG] = "true";
    expect(isWeekendWindowBodyV2Enabled()).toBe(true);
  });

  it.each([undefined, "", "false", "1", "TRUE", " true"])("is off for %p", (value) => {
    if (value === undefined) delete process.env[WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG];
    else process.env[WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG] = value;
    expect(isWeekendWindowBodyV2Enabled()).toBe(false);
  });
});
