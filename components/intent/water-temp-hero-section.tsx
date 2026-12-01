import { Thermometer, TrendingUp, TrendingDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { WaterTempEmptyState, WaterTempSourceBlock } from "@/components/shared/water-temp-source";
import { getWaterTempDisplay } from "@/lib/utils/water-temp-source";
import { resolveBeachTimezone } from "@/lib/utils/timezone-utils";
import type { CityWaterTempExpanded } from "@/actions/forecast/intent-forecast-actions";

import { WaterTempAreaTrend } from "./water-temp-trend-charts";

interface WaterTempHeroSectionProps {
  data: CityWaterTempExpanded | null;
  cityName: string;
  now: Date;
  sharedStationId?: string;
}

export function WaterTempHeroSection({ data, cityName, now, sharedStationId }: WaterTempHeroSectionProps): React.JSX.Element {
  if (!data) {
    return (
      <Card className="rounded-2xl border-ink/15 bg-paper">
        <CardContent className="p-6">
          <WaterTempEmptyState cityName={cityName} />
        </CardContent>
      </Card>
    );
  }

  const { currentTemp, points, beachName, source, station, timeZone, wetsuitRecommendation } = data;

  const display = getWaterTempDisplay({
    source, station, beachName, cityName, sharedStationId,
    tempF: currentTemp, description: wetsuitRecommendation.description, surface: "city",
  }, now, resolveBeachTimezone(timeZone));

  // Trend indicator
  const trend =
    points.length >= 2
      ? points[points.length - 1].tempF - points[0].tempF
      : 0;
  const TrendIcon = trend > 0 ? TrendingUp : TrendingDown;

  return (
    <section data-testid="water-temp-hero" className="space-y-6">
      <Card className="overflow-hidden rounded-2xl border-[#11100D]/15 bg-paper bg-gradient-to-br from-[#FBF6E8]/95 to-[#EEE3C9]/70 shadow-[0_18px_38px_rgba(17,16,13,0.14)]">
        <CardContent className="pt-6 space-y-6">
          {/* Temperature Display */}
          <div className="flex flex-col sm:flex-row items-start gap-6">
            {/* Large temp display */}
            <div className="space-y-3">
              <div className="flex items-baseline">
                <Thermometer className="h-8 w-8 text-[#8A5E00] mr-3 self-center" />
                <span className={`text-5xl md:text-6xl font-bold ${display.dimNumber ? "text-[#6B6252]" : "text-[#8A5E00]"}`}>
                  {display.approximate && "~"}{Math.round(currentTemp)}
                </span>
                <span className={`ml-1 text-2xl font-semibold ${display.dimNumber ? "text-[#6B6252]" : "text-[#8A5E00]"}`}>
                  °F
                </span>
                {trend !== 0 && (
                  <span
                    className={`ml-3 flex items-center text-sm ${trend > 0 ? "text-[#B65F1A]" : "text-[#8A5E00]"}`}
                  >
                    <TrendIcon className="h-4 w-4 mr-1" />
                    {Math.abs(Math.round(trend * 10) / 10)}° this week
                  </span>
                )}
              </div>
              <WaterTempSourceBlock display={display} />
            </div>

            {/* Wetsuit recommendation */}
            <div className="flex-1 space-y-2">
              <Badge
                variant="secondary"
                className="border border-[#11100D]/20 bg-[#F6E9CE] text-sm font-semibold text-[#8A5E00]"
              >
                {wetsuitRecommendation.thickness}
              </Badge>
              <p className="text-sm text-[#655C4C]">
                {display.wetsuitSentence}
              </p>
              {wetsuitRecommendation.extras.length > 0 && (
                <p className="text-xs text-[#6B6252]">
                  Recommended extras:{" "}
                  {wetsuitRecommendation.extras.join(", ")}
                </p>
              )}
            </div>
          </div>

          <WaterTempAreaTrend points={points} />
        </CardContent>
      </Card>
    </section>
  );
}
