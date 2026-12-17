import { NextResponse, type NextRequest } from "next/server";
import {
  withAuth,
  withNoStore,
  createSuccessResponse,
  createValidationError,
  createErrorResponse,
  DEFAULT_SECURITY_HEADERS,
  type AuthenticatedContext,
} from "@/lib/middleware/api-wrappers";
import {
  CAPS,
  canCreateRule,
  getUserEntitlement,
  type Tier,
} from "@/lib/alerts/entitlements";
import { validateConditionAlertInput } from "@/lib/alerts/condition-validation";
import type { PresetType } from "@/lib/alerts/types";
import {
  PERSONALIZATION_LOCKED,
  getPersonalizationEligibility,
  type PersonalizationEligibilityResult,
  type PersonalizationResultCode,
} from "@/lib/personalization/eligibility";
import {
  resolveRequestPlatform,
  scheduleAlertCreatedEvents,
} from "@/lib/analytics/alert-created-server";
import { retryAfterSeconds } from "@/lib/utils/retry-after";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import { isRecord } from "@/lib/utils/guards";

interface AlertRulesEntitlementSignal {
  tier: Tier;
  /** Always false; kept because installed native builds read it. */
  freeGrowthPhase: false;
  freeWatchLimit: number;
  freeRuleLimit: number;
  premiumRuleLimit: number;
}

function buildAlertRulesEntitlementSignal(
  tier: Tier,
): AlertRulesEntitlementSignal {
  return {
    tier,
    freeGrowthPhase: false,
    freeWatchLimit: CAPS.free.beaches,
    freeRuleLimit: CAPS.free.totalRules,
    premiumRuleLimit: CAPS.premium.totalRules,
  };
}

function createAlertRulesListResponse<T>(
  data: T,
  tier: Tier | "unknown",
) {
  // Installed native builds read `entitlement?.tier`; an unknown plan omits the
  // signal so no free-tier copy shows, and says why in `planStatus`.
  const plan = tier === "unknown"
    ? { planStatus: "unknown" as const }
    : { entitlement: buildAlertRulesEntitlementSignal(tier) };
  return NextResponse.json(
    {
      success: true,
      data,
      ...plan,
      // Installed native clients still use this field.
      alertDeliveryPaused: false,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: DEFAULT_SECURITY_HEADERS,
    },
  );
}

function isPersonalAlertPreset(presetType: unknown): boolean {
  return presetType === "similarity_match";
}

/**
 * Installed native builds still create `watched_call` rules from the Watch button. A watched call no longer
 * pushes, so a new one is saved as a plain spot alert: no preset, no `watched_call` identity, plain-rule limits.
 */
function asPlainSpotAlert(
  presetType: unknown,
  conditions: unknown,
): { presetType: string | null; conditions: unknown; fromWatchedCall: boolean } {
  if (presetType !== "watched_call") {
    return { presetType: typeof presetType === "string" ? presetType : null, conditions, fromWatchedCall: false };
  }
  if (!isRecord(conditions)) return { presetType: null, conditions, fromWatchedCall: true };
  const { watched_call: _identity, ...plain } = conditions;
  return { presetType: null, conditions: plain, fromWatchedCall: true };
}

function needsBeginnerWindowConfirmation(
  experienceLevel: unknown,
  conditions: Record<string, unknown>,
): boolean {
  if (conditions.beginner_sandy_window !== true) return false;
  if (conditions.beginner_window_confirmed === true) return false;
  return experienceLevel === "advanced" || experienceLevel === "expert";
}

function createEligibilityErrorResponse(
  code: PersonalizationResultCode,
  message: string,
  details: Record<string, unknown> = {},
) {
  return createErrorResponse(
    code,
    {
      code,
      message,
      ...details,
    },
    403,
  );
}

function createPersonalizationDenialResponse(
  eligibility: PersonalizationEligibilityResult,
) {
  return createEligibilityErrorResponse(
    eligibility.code,
    eligibility.code === "ENTITLEMENT_SYNCING"
      ? "Your purchase is active. We are waiting for the server to catch up."
      : eligibility.code === "BETA_ACCESS_NOT_ENABLED"
        ? "Beta access is not enabled for this account."
        : eligibility.code === "BILLING_ISSUE_LOCKED"
          ? "Update payment to use personal match."
          : eligibility.code === "PERSONALIZATION_DISABLED"
            ? "Personalization is temporarily disabled."
            : "Personalization unlocks with Pro.",
    {
      canUsePersonalMatch: eligibility.canUsePersonalMatch,
      canCreatePersonalAlert: eligibility.canCreatePersonalAlert,
      canDeliverPersonalAlert: eligibility.canDeliverPersonalAlert,
    },
  );
}

/**
 * GET /api/alerts/rules — List the authenticated user's alert rules
 */
const handleGet = withNoStore(withAuth(
  async (_request: NextRequest, { user, supabase }: AuthenticatedContext) => {
    const tier = await getUserEntitlement(user.id, supabase);
    const { data, error } = await (supabase as any)
      .from("alert_rules")
      .select("*, beaches(name, slug, timezone)")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true });

    if (error) throw error;

    return createAlertRulesListResponse(data ?? [], tier);
  },
  { errorMessage: "Failed to fetch alert rules" }
));

/**
 * POST /api/alerts/rules — Create a new alert rule
 */
export const POST = withAuth(
  async (request: NextRequest, { user, supabase }: AuthenticatedContext) => {
    const body = await request.json();
    const { beach_id, name, notify_email, notify_push } = body;
    const { presetType, conditions, fromWatchedCall } = asPlainSpotAlert(body.preset_type, body.conditions);

    if (!beach_id || !name) {
      return createValidationError("beach_id and name are required");
    }

    const validation = validateConditionAlertInput({
      presetType,
      conditions: conditions ?? {},
      notifyEmail: notify_email ?? true,
      notifyPush: notify_push ?? false,
    });
    if (!validation.ok) {
      return createValidationError(validation.message ?? "Invalid alert conditions");
    }

    // Get user's home beach for entitlement check
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("home_beach_id, experience_level")
      .eq("id", user.id)
      .single();
    if (profileError) throw profileError;

    const homeBeachId = profile?.home_beach_id ?? null;

    if (
      needsBeginnerWindowConfirmation(
        profile?.experience_level,
        (validation.conditions ?? {}) as Record<string, unknown>,
      )
    ) {
      return createValidationError(
        "Confirm that you want beginner-friendly windows before creating this alert.",
      );
    }

    // Count existing rules and distinct beaches for this user
    const { data: existingRules, error: existingRulesError } = await (supabase as any)
      .from("alert_rules")
      .select("id, user_id, beach_id, name, preset_type, conditions, notify_email, notify_push, enabled, created_at, updated_at")
      .eq("user_id", user.id);
    // Zero rows on a failed read would skip the caps and the dedupe guards.
    if (existingRulesError) {
      throw new Error(`alert_rules read failed: ${existingRulesError.message}`, { cause: existingRulesError });
    }

    // The Watch button watches a spot once: a repeat tap gets the spot's plain alert back, not a second row
    // toward the cap. A legacy watched_call row never pushes, so it does not count as watching the spot.
    if (fromWatchedCall) {
      const existingWatch = (existingRules ?? []).find((rule: any) =>
        rule.enabled !== false
        && rule.beach_id === beach_id
        && rule.preset_type === null,
      );
      if (existingWatch) {
        return createSuccessResponse({ ...existingWatch, already_exists: true });
      }
    }

    // Plan V4 Agent 4: server-side dedupe for similarity_match. Auto-enable
    // (RC webhook) and a manual POST race; without this guard a Pro user
    // could end up with two rows. Scoped to preset_type only — auto vs
    // manual creation doesn't matter, one similarity_match rule per user
    // is the contract.
    if (presetType === "similarity_match") {
      const hasSimilarity = (
        (existingRules ?? []) as Array<{ preset_type: string | null }>
      ).some((r) => r.preset_type === "similarity_match");
      if (hasSimilarity) {
        return NextResponse.json(
          {
            success: false,
            error: "similarity_match_already_exists",
            message: "A similarity match rule already exists for this user.",
            timestamp: new Date().toISOString(),
          },
          { status: 409, headers: DEFAULT_SECURITY_HEADERS }
        );
      }
    }

    const existingRuleCount = (existingRules as unknown[])?.length ?? 0;
    const existingBeachIds = new Set(
      ((existingRules ?? []) as Array<{ beach_id: string }>).map((r) => r.beach_id)
    );
    // Only count new beach toward cap if it's not already represented
    const existingBeachCount = existingBeachIds.size;

    const personalizationEligibility = await getPersonalizationEligibility(
      user.id,
      supabase,
      {
        alertDeliveryPaused: false,
        betaAccessRequired:
          process.env.PERSONALIZATION_BETA_REQUIRED === "true" ||
          request.headers.get("x-quiver-beta-access") === "required",
        personalizationDisabled:
          process.env.PERSONALIZATION_DISABLED === "true" ||
          process.env.PERSONALIZATION_ENABLED === "false",
      },
    );
    if (
      isPersonalAlertPreset(presetType) &&
      !personalizationEligibility.canCreatePersonalAlert
    ) {
      return createPersonalizationDenialResponse(personalizationEligibility);
    }

    const tier = await getUserEntitlement(user.id, supabase);
    const isExistingBeach = existingBeachIds.has(beach_id);
    // An unknown plan gets the free caps: a failed read never grants paid limits.
    const entitlementResult = canCreateRule({
      tier: tier === "unknown" ? "free" : tier,
      homeBeachId,
      targetBeachId: beach_id,
      existingRuleCount,
      existingBeachCount,
      isExistingBeach,
      presetType: presetType as PresetType | null,
    });

    // Beyond the free caps the answer depends on the plan, so ask the client to retry.
    if (!entitlementResult.allowed && tier === "unknown") {
      // Same text the route already shows on a failed create; no new copy.
      const response = createErrorResponse(
        "Failed to create alert rule",
        { code: "entitlement_unavailable", retryable: true },
        503,
      );
      response.headers.set("Retry-After", String(retryAfterSeconds()));
      return response;
    }

    if (!entitlementResult.allowed) {
      return createEligibilityErrorResponse(
        entitlementResult.code ?? PERSONALIZATION_LOCKED,
        entitlementResult.reason ?? "Not allowed",
      );
    }

    // Auto-favorite the beach if not already favorited
    await supabase
      .from("favorite_beaches")
      .upsert({ user_id: user.id, beach_id }, { onConflict: "user_id,beach_id", ignoreDuplicates: true });

    // Insert the rule
    const { data: rule, error: insertError } = await (supabase as any)
      .from("alert_rules")
      .insert({
        user_id: user.id,
        beach_id,
        name,
        preset_type: presetType,
        conditions: validation.conditions ?? {},
        notify_email: notify_email ?? true,
        notify_push: notify_push ?? false,
      })
      .select("*, beaches(name, slug, timezone)")
      .single();
    if (insertError) throw insertError;

    scheduleAlertCreatedEvents({
      supabase,
      userId: user.id,
      events: [
        {
          ruleId: rule.id,
          beachId: beach_id,
          presetType: rule.preset_type ?? null,
          source: "rules_api",
          platform: resolveRequestPlatform(request),
          isFirstAlert: existingRuleCount === 0,
          notifyEmail: rule.notify_email,
          notifyPush: rule.notify_push,
        },
      ],
    });

    return createSuccessResponse(rule, 201);
  },
  { errorMessage: "Failed to create alert rule" }
);

export const GET = withErrorNoStore(handleGet, "/api/alerts/rules");
