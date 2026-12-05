export const DAILY_CALL_ENABLED_FLAG = "DAILY_CALL_ENABLED";
export const DAILY_CALL_USER_ALLOWLIST_FLAG = "DAILY_CALL_USER_ALLOWLIST";

export function isDailyCallEnabled(): boolean {
  return process.env[DAILY_CALL_ENABLED_FLAG] === "true";
}

export function getDailyCallAllowlist(): Set<string> {
  return new Set(
    (process.env[DAILY_CALL_USER_ALLOWLIST_FLAG] ?? "")
      .split(",")
      .map((userId) => userId.trim())
      .filter(Boolean),
  );
}

export function isDailyCallUserAllowed(userId: string): boolean {
  const allowlist = getDailyCallAllowlist();
  return allowlist.size === 0 || allowlist.has(userId);
}

/**
 * Server env, off unless exactly "true": the Daily Call body uses the v2 writer
 * (lib/notifications/copy/daily-call-body.ts) and tags the payload `body_version: "v2"`.
 * Off sends today's template text, byte for byte.
 */
export const DAILY_CALL_BODY_V2_ENABLED_FLAG = "DAILY_CALL_BODY_V2_ENABLED";

export function isDailyCallBodyV2Enabled(): boolean {
  return process.env[DAILY_CALL_BODY_V2_ENABLED_FLAG] === "true";
}
