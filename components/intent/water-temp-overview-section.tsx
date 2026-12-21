import { Thermometer } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WaterTempEmptyState, WaterTempSourceBlock } from "@/components/shared/water-temp-source";
import { getWaterTempDisplay } from "@/lib/utils/water-temp-source";
import { resolveBeachTimezone } from "@/lib/utils/timezone-utils";
import { Badge } from "@/components/ui/badge";
import { getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";
import type { CityWaterTempData } from "@/actions/forecast/intent-forecast-actions";

import { WaterTempLineTrend } from "./water-temp-line-trend-lazy";

interface WaterTempOverviewSectionProps {
  data: CityWaterTempData | null;
  cityName: string;
  now: Date;
  sharedStationId?: string;
}

export function WaterTempOverviewSection({
  data,
  cityName,
  now,
  sharedStationId,
}: WaterTempOverviewSectionProps): React.JSX.Element {
  if (!data) {
    return (
      <section className="mt-8">
        <Card className="rounded-2xl border-ink/15 bg-paper">
          <CardContent className="p-6">
            <WaterTempEmptyState cityName={cityName} />
          </CardContent>
        </Card>
      </section>
    );
  }

  const { currentTemp, points, beachName, source, station, timeZone } = data;
  const wetsuitRec = getWetsuitRecommendation(Math.round(currentTemp));

  const display = getWaterTempDisplay({
    source, station, beachName, cityName, sharedStationId,
    tempF: currentTemp, description: wetsuitRec.description, surface: "city",
  }, now, resolveBeachTimezone(timeZone));

  return (
    <section className="space-y-4 mt-8">
      <Card className="overflow-hidden rounded-2xl border-ink/15 bg-paper shadow-[0_18px_38px_rgba(17,16,13,0.14)]">
        <CardHeader className="border-b border-ink/15 pb-3">
          <CardTitle className="flex items-center gap-2 text-lg font-heading text-ink">
            <Thermometer className="h-5 w-5 text-kicker-ink" />
            Water Temperature
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          {/* Temperature Display */}
          <div className="flex flex-col items-start gap-6 sm:flex-row">
            {/* Large temp display */}
            <div className="space-y-3">
              <div className="flex items-baseline">
                <span className={`text-5xl font-bold ${display.dimNumber ? "text-[#6B6252]" : "text-kicker-ink"}`}>
                  {display.approximate && "~"}{Math.round(currentTemp)}
                </span>
                <span className={`ml-1 text-2xl font-semibold ${display.dimNumber ? "text-[#6B6252]" : "text-kicker-ink"}`}>
                  °F
                </span>
              </div>
              <WaterTempSourceBlock display={display} />
            </div>

            {/* Wetsuit recommendation */}
            <div className="flex-1 space-y-2">
              <Badge
                variant="secondary"
                className="border border-ink/20 bg-[#F6E9CE] text-sm font-semibold text-kicker-ink"
              >
                {wetsuitRec.thickness}
              </Badge>
              <p className="text-sm text-ink">{display.wetsuitSentence}</p>
              {wetsuitRec.extras.length > 0 && (
                <p className="text-xs text-ink">
                  Extras: {wetsuitRec.extras.join(", ")}
                </p>
              )}
            </div>
          </div>

          <WaterTempLineTrend points={points} />
        </CardContent>
      </Card>
    </section>
  );
}
