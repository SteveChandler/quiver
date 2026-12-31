import {
  createErrorResponse,
  createSuccessResponse,
  handleApiError,
  validateCronRequest,
} from "@/lib/middleware/api-wrappers";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import { withObservedCron } from "@/lib/cron/observability";
import { withCronOutcome } from "@/lib/cron/outcome";
import { isBeachLearningDisabled, runBeachLearning } from "@/lib/services/beach-learning/run";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";

export const revalidate = 0;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function _GET(request: Request): Promise<Response> {
  try {
    if (!validateCronRequest(request)) {
      return createErrorResponse("Unauthorized", "Invalid cron authentication", 401);
    }
    const supabase = await createSupabaseServiceRoleClient();
    const result = await withCronOutcome(
      {
        job: "/api/cron/learn-beach-conditions",
        unit: "beaches_learned",
        expectedMin: 1,
        getProduced: (value) => value.learned,
        legitimatelyZero: (value) =>
          value.learned === 0
            ? { reason: isBeachLearningDisabled()
                ? "Beach learning is switched off"
                : "No beach had a recorded tide stage or enough session evidence" }
            : undefined,
      },
      () => runBeachLearning(supabase),
    );
    return createSuccessResponse(result);
  } catch (error) {
    return handleApiError(error, "Failed to learn beach conditions");
  }
}

const handleGet = withObservedCron("/api/cron/learn-beach-conditions", _GET);

export const GET = withErrorNoStore(handleGet, "/api/cron/learn-beach-conditions");
