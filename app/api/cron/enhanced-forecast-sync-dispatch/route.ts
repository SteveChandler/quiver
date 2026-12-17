/**
 * Enhanced Forecast Sync — cron entrypoint.
 *
 * vercel.json has one entry per shard, each with `?shard=N&shardCount=4`
 * and the schedule in ENHANCED_SHARD_SCHEDULES (lib/monitoring/sentry-cron.ts):
 *   shard 0: even UTC hours at :00
 *   shard 1: even UTC hours at :30
 *   shard 2: odd UTC hours at :00
 *   shard 3: odd UTC hours at :30
 *
 * The shard comes from the URL, so a late run still does its own shard.
 * A call with no shard params (manual) falls back to the shard that the
 * current UTC hour and minute give (resolveShardFromTime).
 */

import { NextRequest } from "next/server";
import {
  runEnhancedForecastSync,
  runEnhancedForecastSyncHead,
} from "../enhanced-forecast-sync/_shared";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const maxDuration = 300;

async function _GET(request: Request): Promise<Response> {
  return runEnhancedForecastSync(request as NextRequest, { resolveShardFromTime: true });
}

async function _POST(request: Request): Promise<Response> {
  return runEnhancedForecastSync(request as NextRequest, { resolveShardFromTime: true });
}

async function _HEAD(request: Request): Promise<Response> {
  return runEnhancedForecastSyncHead(request as NextRequest);
}

const handleGet = _GET;
export const POST = _POST;
export const HEAD = _HEAD;

export const GET = withErrorNoStore(handleGet, "/api/cron/enhanced-forecast-sync-dispatch");
