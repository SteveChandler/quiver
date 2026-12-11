import {
  ANDROID_BETA_LANDING_PATH,
  APP_FIRST_CAMPAIGN,
} from "@/lib/constants/app-store";

export const INSTALL_ATTRIBUTION_SOURCES = [
  "android_beta_page",
  "landing-navbar",
  "landing_hero",
  "landing_platform_strip",
  "landing_final_cta",
  "landing_final",
  "download_hero",
  "download_final",
  "features-hero-android-waitlist",
  "features-final-android-waitlist",
  "plans-android-waitlist",
  "partner_landing",
  "invite_landing",
  "post_session_log",
  "session_share",
  "app_handoff_route",
  "app_link_email",
  "pbsc-flyer",
  "share_card",
  "map_literacy_panel",
] as const;

export const INSTALL_ATTRIBUTION_SURFACES = [
  "android_beta",
  "landing-page",
  "landing",
  "download",
  "features-page",
  "plans-page",
  "partner_landing",
  "invite_landing",
  "session_log_success",
  "session_detail_fallback",
  "app_handoff",
  "pbsc-page",
  "og_session_card",
  "og_surf_call_card",
  "map",
] as const;

export const INSTALL_ATTRIBUTION_PLACEMENTS = [
  "direct",
  "navbar_primary",
  "navbar_mobile_primary",
  "hero_primary",
  "hero_secondary",
  "platform_strip",
  "final_cta",
  "final_secondary",
  "final",
  "hero",
  "plans_primary",
  "plans_compact",
  "plans_signed_in",
  "plans_compact_signed_in",
  "primary_android",
  "native_app_nudge",
  "primary_app_store",
  "handoff_page",
  "email",
  "bottom_primary",
  "desktop_partner_qr",
  "desktop_invite_qr",
  "instructions_qr",
  "field_guide_qr",
  "session_share_qr",
  "surf_call_share_qr",
] as const;

export const INSTALL_ATTRIBUTION_CAMPAIGNS = [
  APP_FIRST_CAMPAIGN,
  "pbsc_2026",
  "partner_access",
  "invite_access",
] as const;

/*
 * Web-only values (post-signup payoff panel, #1601). The token table CHECK
 * constraints and the native allowlist do not accept them yet, so they live on
 * web links and click events but map to the defaults before a token is stored.
 */
export const WEB_ONLY_INSTALL_ATTRIBUTION_SOURCES = [
  "web_onboarding",
  "download_platforms",
  "swell_share",
  "app_links",
  // Guest home page v2 (landing_refresh_v2): the feature tour's store badges.
  "landing_tour",
] as const;
export const WEB_ONLY_INSTALL_ATTRIBUTION_SURFACES = [
  "post_signup_handoff",
  "swell_share",
  "metadata",
] as const;
export const WEB_ONLY_INSTALL_ATTRIBUTION_PLACEMENTS = [
  "onboarding_payoff",
  "android_card",
  "desktop_android",
  "android_app_link",
  "tour",
] as const;

const WEB_INSTALL_ATTRIBUTION_SOURCES = [
  ...INSTALL_ATTRIBUTION_SOURCES,
  ...WEB_ONLY_INSTALL_ATTRIBUTION_SOURCES,
] as const;
const WEB_INSTALL_ATTRIBUTION_SURFACES = [
  ...INSTALL_ATTRIBUTION_SURFACES,
  ...WEB_ONLY_INSTALL_ATTRIBUTION_SURFACES,
] as const;
const WEB_INSTALL_ATTRIBUTION_PLACEMENTS = [
  ...INSTALL_ATTRIBUTION_PLACEMENTS,
  ...WEB_ONLY_INSTALL_ATTRIBUTION_PLACEMENTS,
] as const;

type StorableInstallAttributionSource =
  (typeof INSTALL_ATTRIBUTION_SOURCES)[number];
type StorableInstallAttributionSurface =
  (typeof INSTALL_ATTRIBUTION_SURFACES)[number];
type StorableInstallAttributionPlacement =
  (typeof INSTALL_ATTRIBUTION_PLACEMENTS)[number];
export type InstallAttributionSource =
  (typeof WEB_INSTALL_ATTRIBUTION_SOURCES)[number];
export type InstallAttributionSurface =
  (typeof WEB_INSTALL_ATTRIBUTION_SURFACES)[number];
export type InstallAttributionPlacement =
  (typeof WEB_INSTALL_ATTRIBUTION_PLACEMENTS)[number];
export type InstallAttributionCampaign =
  (typeof INSTALL_ATTRIBUTION_CAMPAIGNS)[number];

export interface InstallAttribution {
  source: InstallAttributionSource;
  surface: InstallAttributionSurface;
  placement: InstallAttributionPlacement;
  campaign: InstallAttributionCampaign;
}

/** Values the token table and the native app accept. */
interface StorableInstallAttribution extends InstallAttribution {
  source: StorableInstallAttributionSource;
  surface: StorableInstallAttributionSurface;
  placement: StorableInstallAttributionPlacement;
}

const DEFAULT_ATTRIBUTION: StorableInstallAttribution = {
  source: "android_beta_page",
  surface: "android_beta",
  placement: "direct",
  campaign: APP_FIRST_CAMPAIGN,
};

function allowedValue<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
  fallback: T[number],
): T[number] {
  return typeof value === "string" && allowed.includes(value)
    ? (value as T[number])
    : fallback;
}

export function normalizeInstallAttribution(
  input: Record<string, unknown>,
): InstallAttribution {
  return {
    source: allowedValue(
      input.source,
      WEB_INSTALL_ATTRIBUTION_SOURCES,
      DEFAULT_ATTRIBUTION.source,
    ),
    surface: allowedValue(
      input.surface,
      WEB_INSTALL_ATTRIBUTION_SURFACES,
      DEFAULT_ATTRIBUTION.surface,
    ),
    placement: allowedValue(
      input.placement,
      WEB_INSTALL_ATTRIBUTION_PLACEMENTS,
      DEFAULT_ATTRIBUTION.placement,
    ),
    campaign: allowedValue(
      input.campaign,
      INSTALL_ATTRIBUTION_CAMPAIGNS,
      DEFAULT_ATTRIBUTION.campaign,
    ),
  };
}

/** Narrows to the token table and native allowlists; web-only values fall back per field. */
export function normalizeStorableInstallAttribution(
  input: Record<string, unknown>,
): StorableInstallAttribution {
  return {
    source: allowedValue(
      input.source,
      INSTALL_ATTRIBUTION_SOURCES,
      DEFAULT_ATTRIBUTION.source,
    ),
    surface: allowedValue(
      input.surface,
      INSTALL_ATTRIBUTION_SURFACES,
      DEFAULT_ATTRIBUTION.surface,
    ),
    placement: allowedValue(
      input.placement,
      INSTALL_ATTRIBUTION_PLACEMENTS,
      DEFAULT_ATTRIBUTION.placement,
    ),
    campaign: allowedValue(
      input.campaign,
      INSTALL_ATTRIBUTION_CAMPAIGNS,
      DEFAULT_ATTRIBUTION.campaign,
    ),
  };
}

export function buildAndroidBetaHandoffPath(
  input: Record<string, unknown>,
): string {
  const attribution = normalizeInstallAttribution(input);
  const search = new URLSearchParams(Object.entries(attribution));
  return `${ANDROID_BETA_LANDING_PATH}?${search.toString()}`;
}

export function toCoarseDate(timestamp: string): string {
  return timestamp.slice(0, 10);
}
