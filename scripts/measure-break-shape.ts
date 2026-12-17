#!/usr/bin/env tsx
/**
 * Read-only measurement of the break-shape rule (lib/domains/scoring/break-shape.ts).
 *
 * 1. Forecast skill: at each MOP-mapped beach break, the label from the current MOP forecast against the label from
 *    the MOP nowcast for the same past hours (the forecast file starts ~3 days before its issue time). Both use the
 *    nowcast Hs as the face height, so only the angle and period differ.
 * 2. Distribution: labels for the next 7 days of enhanced_forecasts at every beach, by break family and basis.
 *
 * Reads prod with the anon/service key from the environment (SELECT only) and THREDDS. Writes one JSON report.
 *   tsx scripts/measure-break-shape.ts [out.json]
 */
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { angleDifference } from "@/lib/domains/shared";
import { breakShapeForForecast, resolveBreakShape } from "@/lib/domains/scoring/break-shape";
import { breakTypeFamilies } from "@/lib/scoring/break-family";
import { fetchMopForecast, type MopForecastStep } from "@/lib/services/cdip-mop/mop-client";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const MOP_BASE_URL = "https://thredds.cdip.ucsd.edu/thredds/dodsC/cdip/model/MOP_alongshore";
const M_TO_FT = 3.28084;
const CONCURRENCY = 6;

function parseArrays(text: string): Record<string, number[]> {
  const rule = text.search(/^-{10,}$/m);
  const body = text.slice(text.indexOf("\n", rule) + 1);
  const out: Record<string, number[]> = {};
  for (const block of body.split(/\n\s*\n/)) {
    const match = /^(\w+)\[\d+\]\n([\s\S]*)$/.exec(block.trim());
    if (match) out[match[1]] = match[2].split(/[,\s]+/).filter(Boolean).map(Number);
  }
  return out;
}

async function ascii(pointId: string, dataset: string, query: string): Promise<Record<string, number[]>> {
  const response = await fetch(`${MOP_BASE_URL}/${pointId}_${dataset}.nc.ascii?${encodeURI(query)}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${pointId} ${dataset}: HTTP ${response.status}`);
  return parseArrays(await response.text());
}

interface NowcastHour { atMs: number; hsM: number; tpS: number; dpDeg: number }

async function nowcastSince(pointId: string, sinceMs: number): Promise<NowcastHour[]> {
  const times = (await ascii(pointId, "nowcast", "waveTime")).waveTime ?? [];
  const first = times.findIndex((seconds) => seconds * 1000 >= sinceMs);
  if (first < 0) return [];
  const slice = `[${first}:1:${times.length - 1}]`;
  const data = await ascii(pointId, "nowcast", `waveHs${slice},waveTp${slice},waveDp${slice},waveFlagPrimary${slice}`);
  return times.slice(first).flatMap((seconds, i) => {
    const hsM = data.waveHs?.[i];
    const tpS = data.waveTp?.[i];
    const dpDeg = data.waveDp?.[i];
    const flag = data.waveFlagPrimary?.[i];
    if (![hsM, tpS, dpDeg].every((v) => v !== undefined && v > -999) || (flag !== 1 && flag !== 2)) return [];
    return [{ atMs: seconds * 1000, hsM: hsM as number, tpS: tpS as number, dpDeg: dpDeg as number }];
  });
}

async function pool<T, R>(items: readonly T[], worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  }));
  return results;
}

const isSand = (beach: Beach): boolean => {
  const families = breakTypeFamilies(beach.break_type) ?? [];
  return !families.includes("point") && !families.includes("reef");
};

async function main(): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and a key are required");
  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const { data: beachRows, error } = await supabase.from("beaches").select("*").is("deleted_at", null);
  if (error) throw error;
  const beaches = (beachRows ?? []) as Beach[];
  const mapped = beaches.filter((beach) => beach.mop_point_id && beach.mop_shore_normal_deg != null);

  const mopByBeach = new Map<string, MopForecastStep[] | null>();
  const skill = { hours: 0, agree: 0, confusion: {} as Record<string, number>, angleAbsDiffSum: 0, incidenceAbsDiffSum: 0, beaches: 0, failures: [] as string[] };
  const nowMs = Date.now();
  await pool(mapped, async (beach) => {
    const pointId = beach.mop_point_id as string;
    try {
      const steps = await fetchMopForecast(pointId);
      mopByBeach.set(beach.id, steps);
      if (!isSand(beach) || steps.length === 0) return;
      const past = await nowcastSince(pointId, Date.parse(steps[0].at));
      const byHour = new Map(past.map((hour) => [hour.atMs, hour]));
      let counted = 0;
      for (const step of steps) {
        const atMs = Date.parse(step.at);
        if (atMs > nowMs) break;
        const truth = byHour.get(atMs);
        if (!truth) continue;
        const face = truth.hsM * M_TO_FT;
        const normal = beach.mop_shore_normal_deg as number;
        const angle = (dpDeg: number, periodS: number) => ({ directionDeg: dpDeg, shoreNormalDeg: normal, periodS, referenceDepthM: 10 });
        const input = { breakType: beach.break_type, faceHeightFt: face, closeoutSize: false, lowTideHeavy: false, offshoreAngle: null };
        const forecast = resolveBreakShape({ ...input, mopAngle: angle(step.dpDeg, step.tpS) });
        const nowcast = resolveBreakShape({ ...input, mopAngle: angle(truth.dpDeg, truth.tpS) });
        if (!forecast || !nowcast) continue;
        skill.hours += 1;
        counted += 1;
        if (forecast.label === nowcast.label) skill.agree += 1;
        const cell = `${nowcast.label}->${forecast.label}`;
        skill.confusion[cell] = (skill.confusion[cell] ?? 0) + 1;
        skill.angleAbsDiffSum += Math.abs((forecast.breakAngleDeg ?? 0) - (nowcast.breakAngleDeg ?? 0));
        skill.incidenceAbsDiffSum += angleDifference(step.dpDeg, truth.dpDeg);
      }
      if (counted > 0) skill.beaches += 1;
    } catch (cause) {
      skill.failures.push(`${pointId}: ${(cause as Error).message}`);
      mopByBeach.set(beach.id, null);
    }
  });

  const distribution: Record<string, Record<string, number>> = {};
  const fallback = { hours: 0, agree: 0, confusion: {} as Record<string, number> };
  const pairs: unknown[] = [];
  const startIso = new Date(nowMs).toISOString();
  const endIso = new Date(nowMs + 7 * 24 * 3_600_000).toISOString();
  await pool(beaches, async (beach) => {
    const { data, error: rowError } = await supabase
      .from("enhanced_forecasts")
      .select("*")
      .eq("beach_id", beach.id)
      .gte("forecast_at", startIso)
      .lt("forecast_at", endIso)
      .neq("data_source", "FALLBACK")
      .order("forecast_at");
    if (rowError) throw rowError;
    const family = (breakTypeFamilies(beach.break_type) ?? ["unknown"]).join("/");
    for (const row of (data ?? []) as EnhancedForecastEntity[]) {
      const shape = breakShapeForForecast(row, beach, mopByBeach.get(beach.id) ?? null);
      if (shape?.basis === "mop_angle") {
        const offshore = breakShapeForForecast(row, beach, null, { offshoreFallback: true });
        if (offshore?.basis === "offshore_angle" && process.env.BREAK_SHAPE_PAIRS) {
          const mopStep = (mopByBeach.get(beach.id) ?? []).find((step) => Math.abs(Date.parse(step.at) - Date.parse(row.forecast_at)) <= 90 * 60_000);
          pairs.push({ beach: beach.name, at: row.forecast_at, face: row.wave_height, offDir: row.swell_1_direction ?? row.wave_direction, offPeriod: row.swell_1_period ?? row.wave_period, aspect: beach.aspect_deg, mopNormal: beach.mop_shore_normal_deg, mopDp: mopStep?.dpDeg, mopTp: mopStep?.tpS, mopLabel: shape.label, offLabel: offshore.label, mopBreak: shape.breakAngleDeg, offBreak: offshore.breakAngleDeg });
        }
        if (offshore?.basis === "offshore_angle") {
          fallback.hours += 1;
          if (offshore.label === shape.label) fallback.agree += 1;
          const cell = `${shape.label}->${offshore.label}`;
          fallback.confusion[cell] = (fallback.confusion[cell] ?? 0) + 1;
        }
      }
      const key = `${family} | ${shape ? `${shape.basis}:${shape.label}` : "null"}`;
      distribution[family] ??= {};
      distribution[family][key] = (distribution[family][key] ?? 0) + 1;
    }
  });

  const report = {
    measuredAt: startIso,
    mappedBeaches: mapped.length,
    forecastVsNowcast: {
      beachBreaks: skill.beaches,
      hours: skill.hours,
      labelAgreement: skill.hours ? Math.round((skill.agree / skill.hours) * 1000) / 10 : null,
      breakAngleMaeDeg: skill.hours ? Math.round((skill.angleAbsDiffSum / skill.hours) * 100) / 100 : null,
      mopDirectionMaeDeg: skill.hours ? Math.round((skill.incidenceAbsDiffSum / skill.hours) * 100) / 100 : null,
      confusionNowcastToForecast: skill.confusion,
      failures: skill.failures,
    },
    offshoreFallbackVsMop: {
      hours: fallback.hours,
      labelAgreement: fallback.hours ? Math.round((fallback.agree / fallback.hours) * 1000) / 10 : null,
      confusionMopToOffshore: fallback.confusion,
    },
    sevenDayDistribution: distribution,
  };
  if (process.env.BREAK_SHAPE_PAIRS) writeFileSync(process.env.BREAK_SHAPE_PAIRS, JSON.stringify(pairs));
  const out = process.argv[2] ?? "break-shape-measure.json";
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ forecastVsNowcast: report.forecastVsNowcast, offshoreFallbackVsMop: report.offshoreFallbackVsMop }, null, 2));
}

main().catch((cause) => {
  console.error(cause);
  process.exit(1);
});
