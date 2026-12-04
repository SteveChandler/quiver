/*
 * Clean, photo-led guest home page at / (feature landing_refresh_v2).
 * Off by default. Off: / keeps the field-guide landing, the zine Navbar and no
 * site footer.
 */
export function isLandingRefreshV2Enabled(): boolean {
  // Literal access: Next inlines NEXT_PUBLIC_* only when read by name.
  return process.env.NEXT_PUBLIC_LANDING_REFRESH_V2_ENABLED === "true";
}
