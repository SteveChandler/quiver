import { getSwellAlertAllowlist } from "./swell-alert";

export const SWELL_FOLLOWUP_ENABLED_FLAG = "SWELL_FOLLOWUP_ENABLED";

export function isSwellFollowupEnabled(): boolean {
  return process.env[SWELL_FOLLOWUP_ENABLED_FLAG] === "true";
}

/**
 * Shares SWELL_ALERT_USER_ALLOWLIST and its rule: an empty list means everyone, as for first alerts.
 * SWELL_FOLLOWUP_ENABLED stays the switch that turns follow-ups on or off.
 */
export function isSwellFollowupUserAllowed(userId: string): boolean {
  const allowlist = getSwellAlertAllowlist();
  return allowlist.size === 0 || allowlist.has(userId);
}
