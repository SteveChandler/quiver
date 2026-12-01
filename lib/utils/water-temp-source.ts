import { formatWaterTemp } from "@/lib/utils/wetsuit-utils";
import type { WaterTempSource } from "@/types/forecast";

export function parseWaterTempSource(value: unknown): WaterTempSource | null {
  return value === "ioos" || value === "coops" || value === "ndbc" || value === "latitude"
    ? value
    : null;
}

export interface WaterTempSourceContext {
  source?: WaterTempSource | null;
  beachName: string;
  cityName: string;
}

function sensorLocation({ source, beachName, cityName }: WaterTempSourceContext): string | null {
  if (source === "ioos") return `a water sensor near ${beachName}`;
  if (source === "coops") return `a NOAA station near ${cityName}`;
  if (source === "ndbc") return `a NOAA buoy near ${cityName}`;
  return null;
}

export function getWaterTempSourceLabel(context: WaterTempSourceContext): { eyebrow: string; line: string } {
  const sensor = sensorLocation(context);
  if (sensor) {
    return {
      eyebrow: context.source === "ioos" ? "Measured" : "Nearby station",
      line: `From ${sensor}`,
    };
  }
  if (context.source === "latitude") {
    return { eyebrow: "Estimate", line: "Seasonal estimate, no sensor nearby" };
  }
  return { eyebrow: "Source unknown", line: "Source not on record" };
}

export function formatWaterTempWetsuitAdvice(
  tempF: number,
  context: WaterTempSourceContext,
  description: string,
): string {
  const temp = formatWaterTemp(tempF);
  if (context.source === "latitude") {
    return `About ${temp} is a seasonal estimate here; no sensor nearby to confirm. ${description}.`;
  }
  const sensor = sensorLocation(context);
  return sensor ? `${temp} from ${sensor}. ${description}.` : description;
}
