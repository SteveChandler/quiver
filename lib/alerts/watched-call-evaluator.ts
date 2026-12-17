/**
 * A watched call sends no push: the button only watches the spot. The evaluate cron uses this
 * decision only to retire the watch (alert_rules.enabled = false) once its window has passed.
 */
export interface WatchedCallEvaluationInput {
  watched: { windowEnd: string };
  now: Date;
}

type WatchedCallEvaluation =
  | { delivery: "suppressed"; reason: "window_passed"; keepWatchActive: false }
  | { delivery: "suppressed"; reason: "watching"; keepWatchActive: true };

export function evaluateWatchedCall(input: WatchedCallEvaluationInput): WatchedCallEvaluation {
  // A finished window retires the watch without a push: "it ended" gives the surfer nothing to act on.
  if (input.now.getTime() >= Date.parse(input.watched.windowEnd)) {
    return { delivery: "suppressed", reason: "window_passed", keepWatchActive: false };
  }
  return { delivery: "suppressed", reason: "watching", keepWatchActive: true };
}
