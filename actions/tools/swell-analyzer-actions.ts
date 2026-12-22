"use server";

import { getLocalDateFormatter } from "@/lib/services/discovery/window-selector/time-slot-utils";

import { createPublicReadClient } from "@/lib/supabase/server";
import { analyzeSwellMatch } from "@/lib/analyzers/swell-analyzer";
import { degreesToCardinal } from "@/lib/utils/geo-utils";
import { cardinalToDegrees } from "@/lib/services/forecast/forecast-transformer";
import type { ConditionEvaluation } from "@/types/morning-intel";

export interface SwellAnalyzerBeach {
  id: string;
  name: string;
  slug: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  swell_window_min_deg: number | null;
  swell_window_max_deg: number | null;
}

export interface CurrentSwellData {
  height: number | null;
  period: number | null;
  direction: number | null;
  cardinal: string | null;
  secondaryHeight: number | null;
  secondaryPeriod: number | null;
  secondaryDirection: number | null;
  secondaryCardinal: string | null;
  forecastAt: string;
}

export interface SwellAnalyzerData {
  beach: SwellAnalyzerBeach;
  currentSwell: CurrentSwellData | null;
  swellMatch: ConditionEvaluation | null;
}

async function getSwellAnalyzerBeach(slug: string): Promise<{
  success: boolean;
  data?: SwellAnalyzerBeach;
  error?: string;
}> {
  const supabase = createPublicReadClient();

  const { data, error } = await supabase
    .from("beaches")
    .select("id, name, slug, city, state, country, swell_window_min_deg, swell_window_max_deg")
    .eq("slug", slug)
    .eq("is_private", false)
    .single();

  if (error || !data) {
    return { success: false, error: "Beach not found" };
  }

  return {
    success: true,
    data: {
      id: data.id,
      name: data.name,
      slug: data.slug,
      city: data.city,
      state: data.state,
      country: data.country,
      swell_window_min_deg: data.swell_window_min_deg ?? null,
      swell_window_max_deg: data.swell_window_max_deg ?? null,
    },
  };
}

export async function getSwellAnalyzerData(slug: string): Promise<{
  success: boolean;
  data?: SwellAnalyzerData;
  error?: string;
}> {
  const beachResult = await getSwellAnalyzerBeach(slug);
  if (!beachResult.success || !beachResult.data) {
    return { success: false, error: beachResult.error };
  }

  const beach = beachResult.data;

  // Fetch latest daily intel — use Pacific time for "today" since forecasts
  // are date-keyed and our users are on the US coasts
  const supabase = createPublicReadClient();
  const today = getLocalDateFormatter("America/Los_Angeles").format(new Date());

  const { data: intel } = await supabase
    .from("beach_daily_intel")
    .select(
      "forecast_date, primary_swell_height_ft, primary_swell_period_s, primary_swell_direction_deg, primary_swell_direction_text, secondary_swell_height_ft, secondary_swell_period_s, secondary_swell_direction_deg, secondary_swell_direction_text"
    )
    .eq("beach_id", beach.id)
    .gte("forecast_date", today)
    .order("forecast_date", { ascending: true })
    .limit(1);

  let currentSwell: CurrentSwellData | null = null;
  if (intel && intel.length > 0) {
    const f = intel[0];
    currentSwell = {
      height: f.primary_swell_height_ft ?? null,
      period: f.primary_swell_period_s ?? null,
      direction: f.primary_swell_direction_deg ?? null,
      cardinal: f.primary_swell_direction_text ??
        (f.primary_swell_direction_deg != null
          ? degreesToCardinal(f.primary_swell_direction_deg)
          : null),
      secondaryHeight: f.secondary_swell_height_ft ?? null,
      secondaryPeriod: f.secondary_swell_period_s ?? null,
      secondaryDirection: f.secondary_swell_direction_deg ?? null,
      secondaryCardinal: f.secondary_swell_direction_text ??
        (f.secondary_swell_direction_deg != null
          ? degreesToCardinal(f.secondary_swell_direction_deg)
          : null),
      forecastAt: f.forecast_date,
    };
  }

  // Fallback to enhanced_forecasts when beach_daily_intel has no data
  if (!currentSwell) {
    const now = new Date().toISOString();
    const { data: forecast } = await supabase
      .from("enhanced_forecasts")
      .select(
        "forecast_at, swell_1_height, swell_1_period, swell_1_direction, swell_2_height, swell_2_period, swell_2_direction"
      )
      .eq("beach_id", beach.id)
      .gte("forecast_at", now)
      .order("forecast_at", { ascending: true })
      .limit(1);

    if (forecast && forecast.length > 0) {
      const f = forecast[0];
      const dir = cardinalToDegrees(f.swell_1_direction);
      const secDir = cardinalToDegrees(f.swell_2_direction);
      currentSwell = {
        height: f.swell_1_height ? parseFloat(f.swell_1_height) : null,
        period: f.swell_1_period ? parseFloat(f.swell_1_period) : null,
        direction: dir,
        cardinal: f.swell_1_direction ?? (dir != null ? degreesToCardinal(dir) : null),
        secondaryHeight: f.swell_2_height ? parseFloat(f.swell_2_height) : null,
        secondaryPeriod: f.swell_2_period ? parseFloat(f.swell_2_period) : null,
        secondaryDirection: secDir,
        secondaryCardinal: f.swell_2_direction ?? (secDir != null ? degreesToCardinal(secDir) : null),
        forecastAt: f.forecast_at,
      };
    }
  }

  // Evaluate swell match against beach's preferred window
  let swellMatch: ConditionEvaluation | null = null;
  if (currentSwell?.direction != null) {
    swellMatch = analyzeSwellMatch(currentSwell.direction, {
      name: beach.name,
      swellWindowMin: beach.swell_window_min_deg,
      swellWindowMax: beach.swell_window_max_deg,
    });
  }

  return {
    success: true,
    data: {
      beach,
      currentSwell,
      swellMatch,
    },
  };
}

