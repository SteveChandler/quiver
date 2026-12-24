import { z } from "zod";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";

// v4 builds on v3 (trial feedback on), so it needs both flags; LIFECYCLE_V4_ENABLED alone changes nothing.
// v5 is v3 with the "Good for who?" welcome. It leaves the v4 activation email out, so it wins when both flags are on.
export const LIFECYCLE_V5_ENABLED = process.env.LIFECYCLE_V5_ENABLED === "true" && process.env.TRIAL_FEEDBACK_ENABLED === "true";
export const LIFECYCLE_V4_ENABLED = !LIFECYCLE_V5_ENABLED && process.env.LIFECYCLE_V4_ENABLED === "true" && process.env.TRIAL_FEEDBACK_ENABLED === "true";
export const LIFECYCLE_CAMPAIGN = LIFECYCLE_V5_ENABLED ? "startup-lifecycle-v5" : LIFECYCLE_V4_ENABLED ? "startup-lifecycle-v4" : process.env.TRIAL_FEEDBACK_ENABLED === "true" ? "startup-lifecycle-v3" : "startup-lifecycle-v1";
export const LIFECYCLE_VERSION = LIFECYCLE_V5_ENABLED ? 5 : LIFECYCLE_V4_ENABLED ? 4 : process.env.TRIAL_FEEDBACK_ENABLED === "true" ? 3 : 1;
export const lifecycleJobSchema = z.enum(["welcome", "activation", "progress", "friction", "trial_support", "routine", "offer_ready", "trial_feedback"]);
export type LifecycleJob = z.infer<typeof lifecycleJobSchema>;
export const lifecycleDecisionSchema = z.object({
  user_id: z.uuid(), campaign_id: z.string().nullable(),
  status: z.enum(["due", "deferred", "held", "quiet", "expired"]), reason: z.string(),
  job: lifecycleJobSchema.optional(), episode: z.string().optional(),
  campaign_version: z.number().optional(), content_hash: z.string().optional(),
  due_at: z.string().optional(), next_eligible_at: z.string().optional(), expires_at: z.string().optional(),
  source: z.object({
    audience: z.enum(["free", "entitled", "trial"]).optional(),
    email: z.string().trim().pipe(z.email()), name: z.string().nullable(), home_beach_id: z.uuid().nullable(),
    offer_id: z.uuid().nullable().optional(), offer_months: z.union([z.literal(1), z.literal(3)]).nullable().optional(),
    sessions: z.number().int().nonnegative(), last_completion: z.string().nullable(), trial_end: z.string().nullable(),
  }).optional(),
});
export type LifecycleDecision = z.infer<typeof lifecycleDecisionSchema>;

// Narrow boundary until types can be generated from the locally applied migration.
export async function lifecycleRpc(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const db = await createSupabaseServiceRoleClient();
  const { data, error } = await (db as unknown as {
    rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
  }).rpc(name, args);
  if (error) throw lifecycleStorageError(name, error);
  return data;
}

// cron_runs keeps only the message, so it must carry the Postgres code and text (e.g. 57014 statement timeout).
function lifecycleStorageError(name: string, error: unknown): Error {
  const { code, message, details, hint } = (typeof error === "object" && error !== null ? error : { message: error }) as Record<string, unknown>;
  const cause = [code, message, details, hint].filter((part): part is string => typeof part === "string" && part.trim() !== "").join(" ");
  return new Error(cause ? `Lifecycle storage failed: ${name}: ${cause}` : `Lifecycle storage failed: ${name}`, { cause: error });
}

export function lifecycleEnabled(): boolean {
  return process.env.EMAIL_LIFECYCLE_ENABLED === "true";
}
