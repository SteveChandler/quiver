/**
 * Server env, off unless exactly "true": the Friday weekend push (weekend_window) writes its title and
 * body with the Daily Call v2 writer and joins the one-surf-push-a-day slot (`alert_date`, priority 1).
 * When the writer cannot write a body, the push sends today's title and body but keeps `alert_date`,
 * so it still joins the slot. Off sends today's payload, title and body, byte for byte.
 */
export const WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG = "WEEKEND_WINDOW_BODY_V2_ENABLED";

export function isWeekendWindowBodyV2Enabled(): boolean {
  return process.env[WEEKEND_WINDOW_BODY_V2_ENABLED_FLAG] === "true";
}
