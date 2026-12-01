/*
 * Public Google Play handoff for US Android visitors (#1586). Off by default
 * until an install on a non-tester device is confirmed. Off: every Android
 * journey keeps the /android-beta path.
 */

const PUBLIC_PLAY_COUNTRY = "US";

// Explicit tester, invite and partner journeys always keep the beta path.
const BETA_ONLY_TARGETS = new Set(["android_beta", "invite", "partner", "redeem"]);
const BETA_ONLY_SURFACES = new Set(["android_beta", "invite_landing", "partner_landing"]);
const BETA_ONLY_CAMPAIGNS = new Set(["invite_access", "partner_access"]);

export function isAndroidPlayHandoffEnabled(): boolean {
  // Literal access: Next inlines NEXT_PUBLIC_* only when read by name.
  return process.env.NEXT_PUBLIC_ANDROID_PLAY_HANDOFF_ENABLED === "true";
}

interface AndroidPlayHandoffRequest {
  /** Value of the x-vercel-ip-country request header. */
  country: string | null | undefined;
  target?: string;
  surface?: string;
  campaign?: string;
}

export function isAndroidPlayHandoffEligible({
  country,
  target,
  surface,
  campaign,
}: AndroidPlayHandoffRequest): boolean {
  if (!isAndroidPlayHandoffEnabled()) return false;
  if (country?.trim().toUpperCase() !== PUBLIC_PLAY_COUNTRY) return false;
  if (target && BETA_ONLY_TARGETS.has(target)) return false;
  if (surface && BETA_ONLY_SURFACES.has(surface)) return false;
  if (campaign && BETA_ONLY_CAMPAIGNS.has(campaign)) return false;
  return true;
}
