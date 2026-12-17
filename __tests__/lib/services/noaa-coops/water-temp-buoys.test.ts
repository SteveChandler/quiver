import { NDBC_WATER_TEMP_BUOYS } from "@/lib/services/noaa-coops/constants/water-temp-buoys";
import { getStationForLocation } from "@/lib/services/noaa-coops/station-resolver";

describe("NDBC_WATER_TEMP_BUOYS", () => {
  it("sends the Sandbridge tide station to Cape Henry buoy 44099 with the 40 km cap", () => {
    expect(NDBC_WATER_TEMP_BUOYS["8639428"]).toEqual({ stationId: "44099", maxKm: 40 });
  });

  it("gives Sandbridge Beach the Cape Henry buoy through its tide station", () => {
    const tideStationId = getStationForLocation("Sandbridge Beach", 36.74626, -75.94224);

    expect(tideStationId).toBe("8639428");
    expect(NDBC_WATER_TEMP_BUOYS[tideStationId]).toEqual({ stationId: "44099", maxKm: 40 });
  });
});
