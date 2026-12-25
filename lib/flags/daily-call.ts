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

/**
 * Server env, off unless exactly "true": on a day with no go pick, the Daily Call may send a fair
 * push for the home break or a favorite: a Week Scout maybe with the FAIR label (score 55 or more),
 * and no go window open anywhere in the pool. It also needs DAILY_CALL_BODY_V2_ENABLED;
 * with either off the run sends what it sends today.
 */
export const DAILY_CALL_FAIR_DAY_ENABLED_FLAG = "DAILY_CALL_FAIR_DAY_ENABLED";

export function isDailyCallFairDayEnabled(): boolean {
  return process.env[DAILY_CALL_FAIR_DAY_ENABLED_FLAG] === "true";
}

/**
 * Server env, off unless exactly "true": when the day pick is not a go (the session-time preference
 * picked a fair morning, say), the Daily Call names the best open go window of the day in the pool,
 * by Week Scout's ranking, through the same go path. Off sends what the run sends today.
 */
export const DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG = "DAILY_CALL_BEST_GO_WINDOW_ENABLED";

export function isDailyCallBestGoWindowEnabled(): boolean {
  return process.env[DAILY_CALL_BEST_GO_WINDOW_ENABLED_FLAG] === "true";
}

/**
 * Server env, off unless exactly "true": on a day with a go pick, a go window at the home break leads
 * the push and the higher-rated beach goes second. When home has no go window and is small, the body
 * says so first. It also needs DAILY_CALL_BODY_V2_ENABLED; with either off the run sends what it sends today.
 */
export const DAILY_CALL_HOME_FIRST_ENABLED_FLAG = "DAILY_CALL_HOME_FIRST_ENABLED";

export function isDailyCallHomeFirstEnabled(): boolean {
  return process.env[DAILY_CALL_HOME_FIRST_ENABLED_FLAG] === "true";
}
