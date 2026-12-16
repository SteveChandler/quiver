import { jsonPlainNoStore } from "@/lib/middleware/api-wrappers/cache-wrappers";
import { withObservedCron } from "@/lib/cron/observability";
import { withCronOutcome } from "@/lib/cron/outcome";
import { pruneCameraCache, sharedCameraEnabled } from "@/lib/media/shared-camera-cache";
import { validateCronRequest } from "@/lib/middleware/api-wrappers";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const path = "/api/cron/cleanup-camera-relay";

async function cleanup(request: Request): Promise<Response> {
  if (!validateCronRequest(request)) {
    return jsonPlainNoStore({ error: "Unauthorized" }, 401);
  }
  if (!sharedCameraEnabled()) return jsonPlainNoStore({ ok: true, disabled: true });

  const result = await withCronOutcome({
    job: path,
    unit: "objects_deleted",
    expectedMin: 1,
    getProduced: (value) => value.objects,
    legitimatelyZero: (value) => value.objects === 0 ? { reason: "No expired camera media" } : undefined,
  }, pruneCameraCache);
  return jsonPlainNoStore({ ok: true, ...result });
}

const handleGet = withObservedCron(path, cleanup, undefined, { skipIdleRuns: true });
export const GET = withErrorNoStore(handleGet, "/api/cron/cleanup-camera-relay");
