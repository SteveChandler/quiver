import {
  evaluateWatchedCall,
  type WatchedCallEvaluationInput,
} from "@/lib/alerts/watched-call-evaluator";

const NOW = new Date("2026-08-25T12:00:00.000Z");

const base: WatchedCallEvaluationInput = {
  watched: { windowEnd: "2026-08-25T16:00:00.000Z" },
  now: NOW,
};

describe("evaluateWatchedCall", () => {
  it("keeps the watch, with no push, before the watched window ends", () => {
    expect(evaluateWatchedCall({ watched: { windowEnd: base.watched.windowEnd }, now: NOW })).toEqual({
      delivery: "suppressed",
      reason: "watching",
      keepWatchActive: true,
    });
  });

  it("retires the watch without a push once the watched window has passed", () => {
    expect(evaluateWatchedCall({
      ...base,
      now: new Date("2026-08-25T16:01:00.000Z"),
    })).toMatchObject({
      delivery: "suppressed",
      reason: "window_passed",
      keepWatchActive: false,
    });
  });
});
