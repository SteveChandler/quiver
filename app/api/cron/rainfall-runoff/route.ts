import { NextResponse } from "next/server";

import { validateCronRequest } from "@/lib/middleware/api-wrappers";
import { withObservedCron } from "@/lib/cron/observability";
import { withCronOutcome } from "@/lib/cron/outcome";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { fetchAwcMetars, runRainfallRunoffIngest } from "@/lib/services/water-quality/rainfall-runoff-ingest";
import { RAINFALL_READINGS_TABLE } from "@/lib/services/water-quality/rainfall-runoff-read";
import { syncMetarRainAdvisories } from "@/lib/services/water-quality/rain-advisory-events-sync";
import { processRainAdvisoryPushes } from "@/lib/services/water-quality/rain-advisory-push";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const revalidate = 0;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // 11 sequential AWC requests, 10 s timeout, one retry each

const ROUTE = "/api/cron/rainfall-runoff";
// Must match vercel.json. Minute 14: after the hourly group, and after the stations report (about :53).
const SCHEDULE = "14 */3 * * *";
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

async function _GET(request: Request): Promise<Response> {
  if (!validateCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const supabase = createSupabaseServiceRoleClient();
    const result = await withCronOutcome(
      {
        job: ROUTE,
        unit: "rainfall_readings_written",
        expectedMin: 1,
        getProduced: (value) => value.written,
      },
      () => runRainfallRunoffIngest({
        fetchMetars: fetchAwcMetars,
        writeReadings: async (readings) => {
          const { error } = await supabase.from(RAINFALL_READINGS_TABLE as never)
            .upsert(readings as never, { onConflict: "cluster_id,window_end" });
          if (error) throw new Error(`rainfall_runoff_readings upsert failed: ${error.message}`);
          // Only the latest few hours are ever read; keep a week for spot checks.
          const { error: pruneError } = await supabase.from(RAINFALL_READINGS_TABLE as never).delete()
            .lt("window_end", new Date(Date.now() - RETENTION_MS).toISOString());
          if (pruneError) console.warn("[rainfall-runoff] retention prune failed", pruneError.message);
        },
      }),
    );
    const rainAdvisory = await syncMetarRainAdvisories(supabase, result.signals, new Date());
    if (rainAdvisory.status === "table_missing") console.warn("[rainfall-runoff] rain advisory events table missing");
    const rainAdvisoryPush = await processRainAdvisoryPushes(supabase);
    if (rainAdvisory.status === "error") {
      // Readers trust the stored events once the table exists, so a failed sync must page, not hide.
      console.error("[rainfall-runoff] rain advisory sync failed", rainAdvisory.error);
      return NextResponse.json({ success: false, error: "Rain advisory sync failed",
        data: { ...result, rainAdvisory, rainAdvisoryPush } }, { status: 500 });
    }
    return NextResponse.json({ success: true, data: { ...result, rainAdvisory, rainAdvisoryPush } });
  } catch (error) {
    console.error("[rainfall-runoff] cron failed", error);
    return NextResponse.json(
      { success: false, error: "Rainfall runoff ingest failed", details: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}

const handleGet = withObservedCron(ROUTE, _GET, {
  slug: "rainfall-runoff",
  schedule: SCHEDULE,
  maxRuntimeMinutes: 5,
});

export const GET = withErrorNoStore(handleGet, "/api/cron/rainfall-runoff");
