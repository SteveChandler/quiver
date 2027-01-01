/**
 * Intel Generation Service
 * Reusable service for generating beach surf intelligence
 * Used by both scheduled workflow and on-demand generation
 */

import { getDirectionDegrees } from '@/lib/utils/number-parsing';
import { lightOffshoreShare, onshoreWindPenaltyPoints } from '@/lib/scoring/wind-direction-points';
import { isStrongWind } from "@/lib/domains/scoring/strong-wind";
import { createClient } from "@supabase/supabase-js";
import { currentWaterQuality } from "@/lib/services/water-quality/current-status";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type { Beach, Database, Json } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import { DEFAULT_TIMEZONE } from "@/lib/utils/timezone-utils";
import type {
  BeachPreferences,
  ForecastSlice,
  MorningIntelData,
  MorningIntelRecommendationSummary,
} from "@/types/morning-intel";
import {
  deriveSurfRange,
  recommendTideWindow,
  primarySecondarySwell,
  windAt,
  confidenceHeuristic,
  analyzeConditions,
  getConservativeRecommendation,
} from "@/lib/utils/morning-intel-utils";
import { isWindUnknown } from "@/lib/analyzers/wind-analyzer";
import {
  resolveOffshoreToleranceDeg,
  type WindOrientation,
} from "@/lib/domains/shared/wind-orientation";
import { preferredTideRangeFt } from "@/lib/domains/shared/learned-conditions";
import { learnedSwellPointsForRow } from "@/lib/scoring/learned-swell-points";
import { displayTideBand, scoreNativeConditionInputs } from "@/lib/scoring/native-condition-score";
import { beachTideBand } from "@/lib/services/discovery/window-selector/condition-limit";
import { loadTideSeriesByBeach, type TideSeriesClient, type TideSeriesSample } from "@/lib/services/tide-series-loader";
import {
  getBatchSunTimes,
  selectBeachDayWindows,
  type AuthoritativeWindow,
} from "@/lib/services/discovery";

interface DailyForecastContext {
  rows: EnhancedForecastEntity[];
  tideSeries?: TideSeriesSample[];
  fullDayForecasts: ForecastSlice["forecasts"];
  morningSlice: ForecastSlice;
  localDate: string;
}

export class IntelGenerationService {
  private supabase;

  constructor(supabaseUrl: string, supabaseKey: string) {
    this.supabase = createClient<Database>(supabaseUrl, supabaseKey);
  }

  /**
   * Check if beach can have intel generated
   */
  async canGenerateIntel(beachId: string): Promise<boolean> {
    const { data: beach, error } = await this.supabase
      .from("beaches")
      .select("preferred_tide_ft_min, preferred_tide_ft_max")
      .eq("id", beachId)
      .single();

    if (error || !beach) return false;

    return !!(
      beach.preferred_tide_ft_min !== null &&
      beach.preferred_tide_ft_max !== null
    );
  }

  /**
   * Generate intel for a specific beach
   */
  async generateIntel(
    beachId: string,
    targetTime: string = "06:00",
    timezone?: string | null
  ): Promise<MorningIntelData> {
    const generatedAt = new Date();

    // 1. Fetch beach metadata and preferences
    const beach = await this.fetchBeach(beachId);
    const beachPrefs = beach ? this.toBeachPreferences(beach) : null;
    const effectiveTimezone = timezone || beach?.timezone || DEFAULT_TIMEZONE;

    // 2. Fetch forecast data
    const forecasts = await this.fetchForecasts(
      beachId,
      effectiveTimezone,
      generatedAt,
      Boolean(beach && beachTideBand(beach))
    );

    // 3. Fetch water quality (optional — missing rows are handled gracefully)
    // Cast through `any` because the typed client was constructed before beach_water_quality
    // was added to the generated Database type and is regenerated separately.
    const { data: wqData, error: wqError } = await (this.supabase as any)
      .from("beach_water_quality")
      .select("status, latest_sample_date")
      .eq("beach_id", beachId)
      .maybeSingle() as {
        data: { status: string; latest_sample_date: string | null } | null;
        error: { message: string } | null;
      };

    // A missing row means no advisory; a failed read must not publish intel without one.
    if (wqError) {
      throw new Error(`Failed to fetch water quality for beach ${beachId}: ${wqError.message}`);
    }

    const sunTimesCache = await getBatchSunTimes([beachId], [forecasts.localDate]);
    const bestDayWindow = beach
      ? selectBeachDayWindows({
          forecasts: forecasts.rows,
          tideSeries: forecasts.tideSeries,
          beach: { ...beach, timezone: effectiveTimezone },
          userPrefs: null,
          now: generatedAt,
          sunTimesCache,
          prioritizeActiveWindow: true,
          localDate: forecasts.localDate,
        }).bestDayWindow
      : null;

    // 4. Analyze conditions
    const morningTimes = new Set(forecasts.morningSlice.forecasts.map((forecast) => forecast.forecast_at));
    const morningRows = forecasts.rows.filter((row) => morningTimes.has(row.forecast_at));
    const effectiveWq = wqData
      ? (await currentWaterQuality([{ ...wqData, beach_id: beachId }]))[0] : null;
    const intel = this.analyzeForecasts(
      forecasts.morningSlice,
      forecasts.fullDayForecasts,
      beachPrefs,
      targetTime,
      effectiveTimezone,
      generatedAt,
      bestDayWindow?.currentConditionsEndStatus === 'unknown' ? null : bestDayWindow,
      effectiveWq
        ? {
            ...effectiveWq,
            latest_sample_date: effectiveWq.county_advisory_status
              ? null
              : effectiveWq.latest_sample_date,
          }
        : null
    );
    // The same morning hour the stored primary swell comes from.
    const swellRow = morningRows.find((row) =>
      this.parseNumericValue(row.swell_1_height) !== null
      && this.parseNumericValue(row.swell_1_period) !== null
      && this.parseDirection(row.swell_1_direction) !== null) ?? morningRows[0];

    return { ...intel, learnedSwellPoints: swellRow ? learnedSwellPointsForRow(swellRow, beach) : 0 };
  }

  /**
   * Fetch beach preferences
   */
  private async fetchBeach(beachId: string): Promise<Beach | null> {
    const { data: beach, error } = await this.supabase
      .from("beaches")
      .select("*")
      .eq("id", beachId)
      .single();

    // PGRST116 = no row: keep the beach-missing path; other errors must not drop the prefs.
    if (error && error.code !== "PGRST116") {
      throw new Error(`Failed to fetch beach ${beachId}: ${error.message}`);
    }
    if (!beach) return null;

    return beach as unknown as Beach;
  }

  private toBeachPreferences(beach: Beach): BeachPreferences {
    const tideRange = preferredTideRangeFt(beach);
    const aspectDeg: number | null = beach.aspect_deg ?? null;
    const expectedOffshoreDeg =
      aspectDeg == null ? null : (Number(aspectDeg) + 180) % 360;

    const dbWindOffshoreDeg: number | null = beach.wind_offshore_deg ?? null;
    const shortestAngleDiff = (a: number, b: number) => {
      return Math.abs((((a - b) % 360) + 540) % 360 - 180);
    };

    let windOffshoreDegUsed: number | null = dbWindOffshoreDeg;
    let windOffshoreDegSource: "db" | "computed_from_aspect" | "db_overridden_with_aspect" =
      "db";

    if (dbWindOffshoreDeg == null && expectedOffshoreDeg != null) {
      windOffshoreDegUsed = expectedOffshoreDeg;
      windOffshoreDegSource = "computed_from_aspect";
    } else if (dbWindOffshoreDeg != null && expectedOffshoreDeg != null) {
      const diff = shortestAngleDiff(dbWindOffshoreDeg, expectedOffshoreDeg);
      if (diff > 90) {
        windOffshoreDegUsed = expectedOffshoreDeg;
        windOffshoreDegSource = "db_overridden_with_aspect";
      }
    }

    return {
      name: beach.name,
      swellWindowMin: beach.swell_window_min_deg,
      swellWindowMax: beach.swell_window_max_deg,
      windOffshoreDeg: windOffshoreDegUsed,
      windOffshoreTol: beach.wind_offshore_tol_deg,
      learnedConditions: beach.learned_conditions,
      tideMinFt: tideRange.minFt,
      tideMaxFt: tideRange.maxFt,
      hazards: beach.hazards,
      skillLevel: beach.skill_level,
      breakType: beach.break_type,
      // Extra fields for payload/debugging
      aspectDeg,
      windOffshoreDegSource,
    };
  }

  /**
   * Parse numeric value from text with units
   */
  private parseNumericValue(
    value: string | number | null | undefined
  ): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value === "number") return value;

    const match = String(value).match(/(\d+(?:\.\d+)?)/);
    return match ? parseFloat(match[1]) : null;
  }

  /**
   * Parse direction from text or number
   */
  private parseDirection(
    value: string | number | null | undefined
  ): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value === "number") return value;

    const cardinalMap: Record<string, number> = {
      "N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5,
      "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5,
      "S": 180, "SSW": 202.5, "SW": 225, "WSW": 247.5,
      "W": 270, "WNW": 292.5, "NW": 315, "NNW": 337.5,
    };

    const direction = String(value).trim().toUpperCase();
    return cardinalMap[direction] ?? this.parseNumericValue(value);
  }

  /**
   * Fetch forecast data
   */
  private async fetchForecasts(
    beachId: string,
    tz: string,
    now: Date,
    includeTideSeries: boolean
  ): Promise<DailyForecastContext> {
    const today = formatInTimeZone(now, tz, "yyyy-MM-dd");
    const nextDate = new Date(`${today}T00:00:00.000Z`);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    const dayStart = fromZonedTime(`${today}T00:00:00`, tz);
    const dayEnd = fromZonedTime(
      `${nextDate.toISOString().slice(0, 10)}T00:00:00`,
      tz
    );
    const morningStart = fromZonedTime(`${today}T04:00:00`, tz);
    const morningEnd = fromZonedTime(`${today}T13:00:00`, tz);

    const forecastQuery = this.supabase
      .from("enhanced_forecasts")
      .select("*")
      .eq("beach_id", beachId)
      .gte("forecast_at", dayStart.toISOString())
      .lt("forecast_at", dayEnd.toISOString())
      .order("forecast_at", { ascending: true });
    const tides = includeTideSeries
      ? loadTideSeriesByBeach(this.supabase as unknown as TideSeriesClient, [beachId], dayStart.toISOString(), dayEnd.toISOString())
        .catch((error: unknown) => {
          console.warn("[IntelGenerationService] Tide series unavailable", {
            beachId, message: error instanceof Error ? error.message : "Unknown error",
          });
          return null;
        })
      : null;
    const [{ data: forecasts, error }, tidesByBeach] = await Promise.all([forecastQuery, tides]);

    if (error) {
      throw new Error(`Failed to fetch forecasts: ${error.message}`);
    }

    const rows = (forecasts || []) as unknown as EnhancedForecastEntity[];

    // Parse text values to numbers and map to ForecastSlice property names
    const parsedForecasts = rows.map((f) => {
      const forecastAt = f.forecast_at ? new Date(f.forecast_at) : null;
      const hasValidForecastAt =
        forecastAt instanceof Date && !Number.isNaN(forecastAt.getTime());

      return {
        forecast_at: f.forecast_at ?? undefined,
        forecast_date: hasValidForecastAt
          ? formatInTimeZone(forecastAt, tz, "yyyy-MM-dd")
          : f.forecast_date,
        forecast_time: hasValidForecastAt
          ? formatInTimeZone(forecastAt, tz, "HH:mm:ss")
          : f.forecast_time,
        wave_height: this.parseNumericValue(f.wave_height),
        wave_period: this.parseNumericValue(f.wave_period),
        wave_direction: this.parseDirection(f.wave_direction),
        // Map swell_1_* to swell_* (ForecastSlice naming)
        swell_height: this.parseNumericValue(f.swell_1_height),
        swell_period: this.parseNumericValue(f.swell_1_period),
        swell_direction: this.parseDirection(f.swell_1_direction),
        // Map swell_2_* to secondary_swell_* (ForecastSlice naming)
        secondary_swell_height: this.parseNumericValue(f.swell_2_height),
        secondary_swell_period: this.parseNumericValue(f.swell_2_period),
        secondary_swell_direction: this.parseDirection(f.swell_2_direction),
        wind_speed: this.parseNumericValue(f.wind_speed),
        wind_direction: this.parseDirection(f.wind_direction),
        tide_height: this.parseNumericValue(f.tide_height),
        tide_status: f.tide_status,
        confidence_score: f.confidence_score,
      };
    });

    const morningForecasts = parsedForecasts.filter((forecast) => {
      const forecastAt = Date.parse(forecast.forecast_at || "");
      return (
        forecastAt >= morningStart.getTime() &&
        forecastAt < morningEnd.getTime()
      );
    });

    return {
      rows,
      tideSeries: tidesByBeach?.get(beachId),
      fullDayForecasts: parsedForecasts,
      morningSlice: {
        forecasts: morningForecasts,
        tides: [], // Tide data is embedded in forecasts
      },
      localDate: today,
    };
  }

  private windOrientation(beachPrefs: BeachPreferences | null): WindOrientation {
    return {
      offshoreDeg: beachPrefs?.windOffshoreDeg ?? null,
      toleranceDeg: resolveOffshoreToleranceDeg({
        wind_offshore_tol_deg: beachPrefs?.windOffshoreTol,
        learned_conditions: beachPrefs?.learnedConditions,
      }),
    };
  }

  private formatBestWindow(
    window: AuthoritativeWindow | null,
    fullDayForecasts: ForecastSlice["forecasts"],
    timezone: string,
    orientation: WindOrientation
  ): string {
    if (!window) return "Variable conditions; check throughout the morning";

    const startTime = formatInTimeZone(window.displayWindowStart, timezone, "HH:mm");
    const endTime = formatInTimeZone(window.displayWindowEnd, timezone, "HH:mm");
    const peakTime = formatInTimeZone(window.peakTime, timezone, "HH:mm");
    const wind = windAt(peakTime, fullDayForecasts, timezone, orientation);
    const windNote = wind.offshore ? "; cleaner before onshores" : "";

    return `${startTime}–${endTime}${windNote}`;
  }

  /**
   * Analyze forecasts and generate intel
   */
  private analyzeForecasts(
    slice: ForecastSlice,
    fullDayForecasts: ForecastSlice["forecasts"],
    beachPrefs: BeachPreferences | null,
    targetTime: string,
    timezone: string,
    generatedAt: Date,
    bestDayWindow: AuthoritativeWindow | null,
    wqData?: { status: string; latest_sample_date: string | null } | null
  ): MorningIntelData {
    const date = formatInTimeZone(generatedAt, timezone, "yyyy-MM-dd");

    // Calculate metrics
    const surf = deriveSurfRange(slice.forecasts);
    const tide = recommendTideWindow(slice.forecasts, beachPrefs);
    const swells = primarySecondarySwell(slice.forecasts);
    const orientation = this.windOrientation(beachPrefs);
    const wind = windAt(targetTime, slice.forecasts, timezone, orientation);
    const bestWindow = this.formatBestWindow(
      bestDayWindow,
      fullDayForecasts,
      timezone,
      orientation
    );
    const confidence = confidenceHeuristic(slice.forecasts, slice.tides);

    // Analyze conditions
    let conditions = undefined;
    let recommendation: MorningIntelRecommendationSummary = {
      decision: "maybe",
      label: "Maybe",
      reasons: ["check the detailed forecast"],
    };
    if (beachPrefs) {
      conditions = analyzeConditions(
        {
          swellDirection: swells.primary?.direction ?? null,
          wind,
          tide,
        },
        beachPrefs
      );
      recommendation = getConservativeRecommendation(
        conditions,
        wqData ? { status: wqData.status } : undefined
      );
    }

    let notes = "";
    if (conditions) {
      if (recommendation.decision === "worth_it") {
        notes = "Worth it — conditions line up. Check the cam before you go.";
      } else if (recommendation.decision === "skip") {
        notes =
          recommendation.reasons.length > 0
            ? `Skip it — ${recommendation.reasons.join(" and ")} not ideal.`
            : "Skip it — conditions are not ideal.";
      } else {
        notes =
          recommendation.reasons.length > 0
            ? `Maybe — keep an eye on the ${recommendation.reasons.join(" and ")}.`
            : "Maybe — could be worth a look if you're nearby.";
      }
    }

    // Data completeness (same model as scripts/morningIntel.ts)
    // Missing wind fields are left out, matching confidenceHeuristic.
    const missingWindFields = slice.forecasts.reduce(
      (n, f) => n + (f.wind_speed ? 0 : 1) + (f.wind_direction ? 0 : 1),
      0,
    );
    const totalPossibleFields =
      slice.forecasts.length * 7 - missingWindFields + (slice.tides.length > 0 ? 10 : 0);
    let presentFields = slice.tides.length > 0 ? 10 : 0;

    slice.forecasts.forEach((f) => {
      if (f.wave_height) presentFields++;
      if (f.wave_period) presentFields++;
      if (f.wind_speed) presentFields++;
      if (f.wind_direction) presentFields++;
      if (f.swell_height) presentFields++;
      if (f.swell_period) presentFields++;
      if (f.swell_direction) presentFields++;
    });

    const dataCompleteness =
      totalPossibleFields > 0 ? presentFields / totalPossibleFields : 0;

    return {
      spotName: beachPrefs?.name || "Beach",
      date,
      time: targetTime,
      surf,
      tide,
      swells,
      wind,
      bestWindow,
      confidence,
      notes,
      beachPreferences: beachPrefs || undefined,
      conditions,
      payload: {
        kind: "morning_intel_v2",
        generatedAt: generatedAt.toISOString(),
        date,
        time: targetTime,
        recommendation,
        conditions,
        bestWindow,
        ...(bestDayWindow
          ? {
              bestWindowStart: bestDayWindow.displayWindowStart.toISOString(),
              bestWindowEnd: bestDayWindow.displayWindowEnd.toISOString(),
            }
          : {}),
        confidence,
        surf,
        tide,
        wind,
        swells,
        dataCompleteness,
        sources: {
          wave: slice.forecasts.some((f) => f.wave_height !== null),
          tide: slice.forecasts.some((f) => f.tide_height !== null),
          wind: slice.forecasts.some((f) => f.wind_speed !== null),
          swell: slice.forecasts.some((f) => f.swell_height !== null),
        },
        beach: beachPrefs
          ? {
              name: beachPrefs.name,
              skillLevel: beachPrefs.skillLevel ?? null,
              hazards: beachPrefs.hazards ?? null,
              breakType: beachPrefs.breakType ?? null,
              aspectDeg: beachPrefs.aspectDeg ?? null,
              windOffshoreDegUsed: beachPrefs.windOffshoreDeg ?? null,
              windOffshoreDegSource: beachPrefs.windOffshoreDegSource ?? "db",
            }
          : undefined,
        waterQuality: wqData
          ? {
              status: wqData.status as "good" | "advisory" | "closure" | "unknown",
              latestSampleDate: wqData.latest_sample_date,
            }
          : undefined,
      },
    };
  }

  /**
   * Save intel to database
   */
  async saveIntel(
    beachId: string,
    intel: MorningIntelData,
    generationTime: string,
    timezone?: string | null
  ): Promise<void> {
    const tz = timezone || DEFAULT_TIMEZONE;
    const today = formatInTimeZone(new Date(), tz, "yyyy-MM-dd");

    // Log timezone usage for debugging (safe for production - helps diagnose issues)
    console.log(`[IntelGenerationService] Saving intel for beach ${beachId}:`, {
      providedTimezone: timezone,
      effectiveTimezone: tz,
      computedForecastDate: today,
      generationTime,
      utcNow: new Date().toISOString(),
    });

    // Parse best window string (e.g., "06:00–08:30 on the drop" or "06:00-08:30")
    // Handle both regular dash (-) and em-dash (–)
    const windowMatch = intel.bestWindow.match(/(\d{2}:\d{2})[\-–](\d{2}:\d{2})/);
    let windowStart = windowMatch ? windowMatch[1] : null;
    let windowEnd = windowMatch ? windowMatch[2] : null;

    // Validate that start and end times are different
    // If they're identical, this indicates a bug in window generation
    if (windowStart && windowEnd && windowStart === windowEnd) {
      console.error(
        `Invalid surf window detected for beach ${beachId}: ${windowStart}-${windowEnd}. ` +
        `This indicates identical start/end times. Storing as description instead.`
      );
      // Set times to null and store the original message as description
      windowStart = null;
      windowEnd = null;
    }

    // Store original message in description field when times can't be parsed
    // This provides fallback text like "N/A" or "Variable conditions..."
    const windowDescription = !windowMatch || (windowStart === null && windowEnd === null) ? intel.bestWindow : null;

    // Unknown wind stores no relation, speed or words (and scores as left out).
    const windUnknown = isWindUnknown(intel.wind);
    const hasWindSpeed = intel.wind.description !== "N/A";
    const hasWindDirection = intel.wind.cardinal !== "N/A";

    // Compute the same 0-100 condition score shown on web/native forecast views.
    let unifiedScore: number | null = null;
    if (intel.surf && intel.wind && intel.tide) {
      const waveHeight = (intel.surf.min + intel.surf.max) / 2;
      const wavePeriod = intel.swells.primary?.period ?? 0;
      // beachPreferences carries the beach row's preferred_tide_ft_min/max.
      const tideBand = displayTideBand({
        preferred_tide_ft_min: intel.beachPreferences?.tideMinFt,
        preferred_tide_ft_max: intel.beachPreferences?.tideMaxFt,
        learned_conditions: intel.beachPreferences?.learnedConditions,
      });
      const windInputs: Parameters<typeof onshoreWindPenaltyPoints> = [
        hasWindSpeed ? intel.wind.speed : null,
        hasWindDirection ? getDirectionDegrees(null, intel.wind.cardinal) : null,
        {
          wind_offshore_deg: intel.beachPreferences?.windOffshoreDeg,
          wind_offshore_tol_deg: intel.beachPreferences?.windOffshoreTol,
          learned_conditions: intel.beachPreferences?.learnedConditions,
        },
      ];
      unifiedScore = scoreNativeConditionInputs({
        waveHeightFt: waveHeight,
        windSpeedMph: hasWindSpeed ? intel.wind.speed : null,
        periodSec: wavePeriod,
        tideHeightFt: intel.tide.height,
        tideStatus: intel.tide.direction ?? null,
        ...(tideBand ? { tideBand } : {}),
        onshoreWindPenalty: onshoreWindPenaltyPoints(...windInputs),
        lightOffshoreShare: lightOffshoreShare(...windInputs),
        strongWind: isStrongWind(...windInputs),
        learnedSwellPoints: intel.learnedSwellPoints ?? 0,
      });
    }

    const { error } = await this.supabase
      .from("beach_daily_intel")
      .upsert(
        {
          beach_id: beachId,
          forecast_date: today,
          generation_time: generationTime,
          generated_at: new Date().toISOString(),

          // Best window (parsed from string)
          best_window_start: windowStart,
          best_window_end: windowEnd,
          best_window_description: windowDescription,

          // Surf
          surf_min_ft: intel.surf.min,
          surf_max_ft: intel.surf.max,
          surf_description: intel.surf.dominant,

          // Tide - access extended fields from payload.tide which has the full type
          tide_height_ft: intel.tide.height,
          tide_time: intel.payload.tide.recommendedTime || null,
          tide_status: intel.tide.direction,
          tide_optimal_range: intel.payload.tide.optimalRange || null,
          next_tide_type: intel.tide.nextEvent?.type || null,
          next_tide_time: intel.tide.nextEvent?.time || null,
          next_tide_height_ft: intel.tide.nextEvent?.height || null,

          // Wind
          wind_speed_mph: hasWindSpeed ? intel.wind.speed : null,
          wind_direction_deg: hasWindDirection ? intel.wind.direction : null,
          wind_direction_text: hasWindDirection ? intel.wind.cardinal : null,
          wind_quality: windUnknown ? null : intel.wind.relation ?? null,
          wind_description: hasWindSpeed ? intel.wind.description : null,

          // Swells
          primary_swell_height_ft: intel.swells.primary?.height || null,
          primary_swell_period_s: intel.swells.primary?.period || null,
          primary_swell_direction_deg: intel.swells.primary?.direction || null,
          primary_swell_direction_text: intel.swells.primary?.cardinal || null,

          secondary_swell_height_ft: intel.swells.secondary?.height || null,
          secondary_swell_period_s: intel.swells.secondary?.period || null,
          secondary_swell_direction_deg: intel.swells.secondary?.direction || null,
          secondary_swell_direction_text: intel.swells.secondary?.cardinal || null,

          // Analysis
          confidence: intel.confidence,
          recommendation: intel.notes,
          conditions_score: unifiedScore ?? intel.conditions?.score ?? null,

          // Full data - cast to Json type for JSONB column storage
          raw_intel_data: intel as unknown as Json,
        },
        {
          onConflict: "beach_id,forecast_date,generation_time",
          ignoreDuplicates: false,
        }
      );

    if (error) {
      throw new Error(`Failed to save intel: ${error.message}`);
    }
  }
}
