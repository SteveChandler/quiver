export type Intent = 'forecast_check' | 'tide_check' | 'beach_view' | 'session_log_submit' | 'alert_rule_created';
type Perk = 'local_surf_plan' | 'surf_log_template' | 'one_break_alert' | 'tide_book' | 'earned_session_badge';
type Input = {
  authenticated: boolean;
  optedIn: boolean;
  suppressed: boolean;
  priorPerk: 'none' | 'exists' | 'unknown';
  paused: boolean;
  recentDays?: number;
  priorDays?: number;
  daysSince?: number;
  intent?: Intent;
  verifiedIntent?: boolean;
  matchedPublicBreak?: boolean;
  bestSlot?: string;
  verifiedTideBookAvailable?: boolean;
  earnedSessionBadge?: boolean;
};
type Result = {
  mode: 'offer_in_app_now' | 'review_winback' | 'hold';
  perk?: Perk;
  slot?: string;
};
const perks: Record<Intent, Perk> = {
  forecast_check: 'one_break_alert',
  tide_check: 'tide_book',
  beach_view: 'one_break_alert',
  session_log_submit: 'surf_log_template',
  alert_rule_created: 'local_surf_plan',
};
const hold: Result = Object.freeze({ mode: 'hold' });

export function chooseFirstValueOrWinback(x: Input): Result {
  if (x.paused || !x.authenticated || !x.optedIn || x.suppressed ||
      x.priorPerk === 'unknown' || !x.verifiedIntent || !x.intent ||
      !Object.hasOwn(perks, x.intent)) return hold;
  let perk = perks[x.intent];
  if (x.intent === 'session_log_submit' && x.earnedSessionBadge) perk = 'earned_session_badge';
  if (perk === 'tide_book' && (!x.matchedPublicBreak || !x.verifiedTideBookAvailable)) perk = 'local_surf_plan';
  if (perk === 'one_break_alert' && !x.matchedPublicBreak) perk = 'local_surf_plan';
  // The caller must atomically reserve the account's first perk before showing it.
  // This function has no sender and performs no side effects.
  if (x.priorPerk === 'none') return { mode: 'offer_in_app_now', perk };
  if (typeof x.priorDays === 'number' && x.priorDays >= 4 &&
      typeof x.recentDays === 'number' && x.recentDays >= 0 && x.recentDays * 2 <= x.priorDays &&
      typeof x.daysSince === 'number' && x.daysSince >= 4 && x.bestSlot) {
    return { mode: 'review_winback', perk, slot: x.bestSlot };
  }
  return hold;
}
