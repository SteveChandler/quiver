import {
  getConditionMarkerCall,
  getWaterQualityHold,
} from "@/components/map/map-marker-builder";
import type {
  DisplaySwell,
  RecommendationLabel,
} from "@/components/map/map-beach-loader";
import { partitionAtTimelinePosition } from "@/components/map/map-timeline-partitions";
import { degreesToCompass } from "@/components/map/swell-map-theme";
import { formatDisplaySwellPeriod } from "@/lib/domains/conditions/display-swell";
import {
  mapSwellPartition,
  type SwellPartition,
} from "@/lib/domains/conditions/map-forecast";
import {
  formatSwellPeriod,
  formatWaveHeightRange,
  formatWindSpeed,
} from "@/lib/formatters/surf-data";
import type { ForecastDisplay } from "@/lib/services/forecast/today-headline";
import type { WaterQualityHoldKind } from "@/lib/services/nearby-beach-service";
import { isFiniteNumber } from "@/lib/utils/guards";
import type { Beach } from "@/types/database";

export interface MapSpotConditions {
  conditionSummary: string | null;
  waterQualityHold: WaterQualityHoldKind | null;
  waveHeight: string | null;
  swellPeriod: string | null;
  swellDirection: string | null;
  swellLabel: "Swell" | "Offshore swell" | null;
  isCalibrated: boolean | null;
  windSpeed: string | null;
  windDirection: string | null;
  tideState: string | null;
  tideHeight: string | null;
}

export interface MapSpotConditionsContext {
  beaches: Beach[];
  partitionsMap: Map<string, SwellPartition>;
  partitionsTimelineMap: Map<string, SwellPartition[]>;
  timelineIndex: number;
  waveHeightMap: Map<string, number | undefined>;
  displayForecastMap: Map<string, ForecastDisplay | undefined>;
  recommendationLabelMap: Map<string, RecommendationLabel>;
  displaySwellMap: Map<string, DisplaySwell>;
  isCalibratedMap: Map<string, boolean>;
}

export function mapSpotConditions(
  beachId: string,
  context: MapSpotConditionsContext,
): MapSpotConditions {
  const partition = partitionAtTimelinePosition(
    beachId,
    context.timelineIndex,
    context.partitionsTimelineMap,
    context.partitionsMap,
  );
  const waveLabel = context.displayForecastMap.get(beachId)?.label?.trim();
  const rawWaveHeight = context.waveHeightMap.get(beachId);
  const fallbackSwell = partition ? mapSwellPartition(partition) : undefined;
  const displaySwell = context.displaySwellMap.get(beachId);
  const swellPeriod = displaySwell
    ? displaySwell.periodSeconds
    : fallbackSwell?.s1PeriodS;
  const swellDirection = displaySwell
    ? displaySwell.directionDeg
    : fallbackSwell?.s1Dir;
  const swellHeight = displaySwell
    ? displaySwell.heightFt
    : fallbackSwell?.s1HeightFt;
  const swellSource = displaySwell
    ? displaySwell.source
    : fallbackSwell?.s1Source;
  const waterQualityHold = getWaterQualityHold(
    context.beaches.find((beach) => beach.id === beachId),
  );

  return {
    conditionSummary: waterQualityHold
      ? getConditionMarkerCall({ waterQualityHold }).label.toUpperCase()
      : getConditionMarkerCall({
          recommendationLabel: context.recommendationLabelMap.get(beachId),
        }).label,
    waterQualityHold,
    waveHeight: waveLabel || (isFiniteNumber(rawWaveHeight)
      ? formatWaveHeightRange(rawWaveHeight)
      : null),
    swellPeriod: displaySwell
      ? formatDisplaySwellPeriod(displaySwell.periodSeconds)
      : isFiniteNumber(swellPeriod) && swellPeriod > 0
        ? formatSwellPeriod(swellPeriod)
        : null,
    swellDirection: isFiniteNumber(swellDirection)
      ? degreesToCompass(swellDirection)
      : null,
    swellLabel: isFiniteNumber(swellPeriod) || isFiniteNumber(swellDirection) || isFiniteNumber(swellHeight)
      ? swellSource === "offshore" ? "Offshore swell" : "Swell"
      : null,
    isCalibrated: context.isCalibratedMap.get(beachId) ?? null,
    windSpeed: isFiniteNumber(partition?.windMph) && partition.windMph >= 0
      ? formatWindSpeed(partition.windMph)
      : null,
    windDirection: isFiniteNumber(partition?.windDir)
      ? degreesToCompass(partition.windDir)
      : null,
    tideState: null,
    tideHeight: null,
  };
}
