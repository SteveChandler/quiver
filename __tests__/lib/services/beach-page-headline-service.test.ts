/**
 * The shared beach page headline reader: the /forecast top spots and the
 * beach page's nearby cards read a beach's headline through it.
 */

import { notFound } from "next/navigation";
import { readBeachPageHeadline } from "@/lib/services/beach-page-headline-service";
import { getBeachByIdFromDb } from "@/lib/services/beach-query-service";
import { getSpotSurfReportPublicForSharedCache } from "@/lib/services/spot-surf-report-service";
import { selectBeachPageHeadline } from "@/lib/utils/beach-page-headline";
import { expectConsoleErrors } from "@/__tests__/setup/test-utils";

jest.mock("next/cache", () => ({
  unstable_cache: jest.fn((loader: unknown) => loader),
}));
jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachByIdFromDb: jest.fn(),
}));
jest.mock("@/lib/services/spot-surf-report-service", () => ({
  getSpotSurfReportPublicForSharedCache: jest.fn(),
}));
jest.mock("@/lib/utils/beach-page-headline", () => ({
  selectBeachPageHeadline: jest.fn(),
}));

const fullRow = { id: "beach-1", name: "Pipeline", timezone: "Pacific/Honolulu", swell_access_factors: { n: 1 } };
const report = { report: null, forecastContext: null, isTomorrow: true };
const headline = {
  waveHeight: "14-15 ft",
  timeLabel: "Tomorrow 8:30 AM–11:00 AM",
  callLabel: "MEH",
  pageScore: 22,
  isTomorrow: true,
  selectedRowTime: "2026-12-09T18:00:00Z",
  isCurrentConditionsRow: false,
};

describe("readBeachPageHeadline", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getBeachByIdFromDb as jest.Mock).mockResolvedValue({ success: true, data: fullRow });
    (getSpotSurfReportPublicForSharedCache as jest.Mock).mockResolvedValue(report);
    (selectBeachPageHeadline as jest.Mock).mockReturnValue(headline);
  });

  it("reads the full beach row and returns the page's own headline", async () => {
    await expect(readBeachPageHeadline("beach-1")).resolves.toEqual(headline);

    expect(getBeachByIdFromDb).toHaveBeenCalledWith("beach-1");
    expect(getSpotSurfReportPublicForSharedCache).toHaveBeenCalledWith(fullRow);
    expect(selectBeachPageHeadline).toHaveBeenCalledWith(report, fullRow);
  });

  it("gives null for a failed beach read, and logs it", async () => {
    const error = jest.spyOn(console, "error");
    (getBeachByIdFromDb as jest.Mock).mockResolvedValue({ success: false, error: "timeout" });

    await expect(readBeachPageHeadline("beach-1")).resolves.toBeNull();
    expect(getSpotSurfReportPublicForSharedCache).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith("[readBeachPageHeadline] Beach page read failed:", {
      beachId: "beach-1",
      message: "Beach beach-1 read failed: timeout",
    });
    expectConsoleErrors([/Beach page read failed/]);
  });

  it("gives null for a failed report read, and logs it", async () => {
    const error = jest.spyOn(console, "error");
    (getSpotSurfReportPublicForSharedCache as jest.Mock).mockRejectedValue(new Error("forecast read failed"));

    await expect(readBeachPageHeadline("beach-1")).resolves.toBeNull();
    expect(error).toHaveBeenCalledWith("[readBeachPageHeadline] Beach page read failed:", {
      beachId: "beach-1",
      message: "forecast read failed",
    });
    expectConsoleErrors([/Beach page read failed/]);
  });

  it("passes a Next.js control error through instead of hiding it as a missing beach", async () => {
    let controlError: unknown;
    try {
      notFound();
    } catch (error) {
      controlError = error;
    }
    (getSpotSurfReportPublicForSharedCache as jest.Mock).mockRejectedValue(controlError);

    await expect(readBeachPageHeadline("beach-1")).rejects.toBe(controlError);
  });
});
