import { z } from "zod";
import * as Sentry from "@sentry/nextjs";
import { lifecycleEnabled, lifecycleRpc } from "@/lib/email/lifecycle";
import { ANDROID_LAUNCH_CAMPAIGN, ANDROID_LAUNCH_CONTENT_HASH, renderAndroidLaunchEmail } from "@/lib/mailer/android-launch-email";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { emailSendsSuppressed, getBaseUrl, MAIL_FROM, sendReservedAndroidLaunchEmail } from "@/lib/mailer/client";
import { createResendRateLimiter } from "@/lib/utils/email-rate-limiter";
import { generateEmailUnsubscribeToken } from "@/lib/alerts/email-token";

// Skips are cheap, but one run must still end well inside the route's time limit.
const MAX_CLAIMS_PER_RUN = 200;

export function androidLaunchEnabled(): boolean {
  return process.env.ANDROID_LAUNCH_EMAIL_ENABLED === "true";
}

export function androidLaunchMaxAcceptedPerRun(): number {
  const value = Number.parseInt(process.env.ANDROID_LAUNCH_EMAIL_MAX_PER_RUN ?? "", 10);
  return Number.isInteger(value) && String(value) === process.env.ANDROID_LAUNCH_EMAIL_MAX_PER_RUN?.trim() && value >= 1 && value <= 200 ? value : 5;
}

const claimSchema = z.object({
  allowed: z.boolean(), reason: z.string().optional(), final: z.boolean().optional(),
  attempt_id: z.uuid().optional(), user_id: z.uuid().optional(),
  email: z.string().optional(), variant: z.enum(["web", "app"]).optional(),
});
const previewSchema = z.object({
  gate: z.string(), listed: z.number().int().nonnegative(),
  variants: z.record(z.string(), z.number()), skipped: z.record(z.string(), z.number()), reasons: z.record(z.string(), z.number()),
  page_size: z.number().int().nonnegative(), next_after: z.uuid().nullable(),
});
// One check reads profiles without an index (about 20 ms per user on 20k synthetic profiles), so keep pages small.
const PREVIEW_PAGE = 25;
// Stop well inside the route's 300 s limit; a longer list reports complete: false.
const PREVIEW_BUDGET_MS = 240_000;

// Read only: one page of per-user checks per call keeps each statement short.
async function previewAndroidLaunch(): Promise<Record<string, unknown>> {
  const reasons: Record<string, number> = {};
  let after: string | null = null;
  let first: z.infer<typeof previewSchema> | undefined;
  let complete = false;
  const started = Date.now();
  while (Date.now() - started < PREVIEW_BUDGET_MS) {
    const result: z.infer<typeof previewSchema> = previewSchema.parse(await lifecycleRpc("android_launch_email_preview", { p_content_hash: ANDROID_LAUNCH_CONTENT_HASH, p_after: after, p_limit: PREVIEW_PAGE }));
    first ??= result;
    for (const [reason, count] of Object.entries(result.reasons)) reasons[reason] = (reasons[reason] ?? 0) + count;
    if (result.page_size < PREVIEW_PAGE || !result.next_after) { complete = true; break; }
    after = result.next_after;
  }
  if (!first) throw new Error("Android launch preview returned nothing");
  return { gate: first.gate, listed: first.listed, variants: first.variants, skipped: first.skipped, reasons, complete };
}

export async function runAndroidLaunchEmail(dryRun: boolean): Promise<Record<string, unknown>> {
  const base = { campaign: ANDROID_LAUNCH_CAMPAIGN, content_hash: ANDROID_LAUNCH_CONTENT_HASH };
  // Dry run calls one read-only function: no reservation, no provider call, no run record.
  if (dryRun) return { mode: "dry_run", ...base, ...(await previewAndroidLaunch()), accepted: 0 };
  if (!androidLaunchEnabled() || !lifecycleEnabled() || emailSendsSuppressed()) return { status: "disabled", accepted: 0 };
  const replyTo = z.email().parse(process.env.EMAIL_REPLY_MAILBOX);
  const origin = getBaseUrl();
  if (new URL(origin).protocol !== "https:") throw new Error("Android launch links require HTTPS");
  const db = await createSupabaseServiceRoleClient();
  const { data: run, error } = await db.from("cron_runs").insert({ route: "/api/cron/android-launch-email", job: "android-launch-email", status: "started", summary: base }).select("id").single();
  if (error || !run) throw new Error("Cannot persist android launch run");
  const counts: Record<string, number> = {};
  let stop: string | undefined;
  let errorMessage: string | undefined;
  try {
    stop = await sendPending(counts, replyTo, origin);
    if (stop === "unknown") {
      errorMessage = "Email provider acceptance unknown; handoff requires reconciliation";
      Sentry.captureMessage("Android launch email handoff unknown", { level: "error", tags: { component: "android-launch-email" }, fingerprint: ["android-launch-email-unknown"] });
      return { status: "attention", error_message: errorMessage, ...base, accepted: counts.accepted ?? 0, reasons: counts };
    }
    if (stop === "disabled") {
      errorMessage = "Sending was switched off during the run";
      return { status: "disabled", error_message: errorMessage, ...base, accepted: counts.accepted ?? 0, reasons: counts };
    }
    return { status: "ok", ...base, accepted: counts.accepted ?? 0, reasons: counts, ...(stop ? { stopped: stop } : {}) };
  } catch (runError) {
    errorMessage = (runError instanceof Error ? runError.message : String(runError)) || "Android launch run failed without an error message";
    throw runError;
  } finally {
    const { error: finishError } = await db.from("cron_runs").update({
      status: errorMessage ? "error" : "ok", error_message: errorMessage ?? null, finished_at: new Date().toISOString(),
      produced: counts.accepted ?? 0, summary: { reasons: counts, ...(stop ? { stopped: stop } : {}) },
    }).eq("id", run.id);
    if (finishError) throw new Error("Cannot finish android launch run");
  }
}

// Claims and sends until the cap or a final reason. Returns the reason the loop stopped, if any.
async function sendPending(counts: Record<string, number>, replyTo: string, origin: string): Promise<string | undefined> {
  const cap = androidLaunchMaxAcceptedPerRun();
  const rateLimiter = createResendRateLimiter();
  for (let claims = 0; claims < MAX_CLAIMS_PER_RUN && (counts.accepted ?? 0) < cap; claims++) {
    const claim = claimSchema.parse(await lifecycleRpc("claim_android_launch_email", { p_content_hash: ANDROID_LAUNCH_CONTENT_HASH }));
    if (!claim.allowed) {
      const reason = claim.reason ?? "held";
      counts[reason] = (counts[reason] ?? 0) + 1;
      if (claim.final) return reason;
      continue;
    }
    if (!claim.attempt_id || !claim.user_id || !claim.email || !claim.variant) throw new Error("Invalid android launch reservation");
    // A stored address the provider cannot take is a property of the user, not a run failure.
    if (!z.email().safeParse(claim.email).success) {
      await lifecycleRpc("skip_android_launch_email", { p_attempt_id: claim.attempt_id, p_reason: "invalid_email" });
      counts.invalid_email = (counts.invalid_email ?? 0) + 1;
      continue;
    }
    const unsubscribeUrl = `${origin}/api/email/lifecycle/unsubscribe?user_id=${claim.user_id}&token=${generateEmailUnsubscribeToken(claim.user_id)}`;
    const content = await renderAndroidLaunchEmail(claim.variant, unsubscribeUrl);
    await rateLimiter.throttle();
    const result = await sendReservedAndroidLaunchEmail(claim.attempt_id, {
      from: MAIL_FROM, replyTo, to: claim.email, ...content,
      headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      tags: [{ name: "campaign_id", value: ANDROID_LAUNCH_CAMPAIGN }, { name: "message_instance_id", value: claim.attempt_id }],
    });
    counts[result] = (counts[result] ?? 0) + 1;
    // The reservation never reached begin; give it back so the user stays pending.
    if (result === "disabled") await lifecycleRpc("release_android_launch_email", { p_attempt_id: claim.attempt_id });
    if (result === "unknown" || result === "disabled") return result;
  }
  return undefined;
}
