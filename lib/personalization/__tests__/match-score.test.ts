import type { SupabaseClient } from "@supabase/supabase-js";
import type { RecommendedBoard } from "@/lib/scoring/personal-board";
import {
  NEW_BREAK_TYPE_BODY,
  STARTER_MATCH_BODY,
  getPersonalizationMatchScore,
  resolveMatchScoreState,
} from "@/lib/personalization/match-score";

const forecast = {
  beachId: "beach-1",
  waveHeight: "3",
  wavePeriod: "12",
  windSpeed: "4",
  windDirection: "210",
  tideHeight: "3",
};
const boardPick: RecommendedBoard = {
  id: "board-1", name: "CI Mid 7'0\"", type: "mid-length", boardClass: "mid-length",
  reason: "CI Mid fits these conditions; limited similar session history", alternates: [], runnerUp: null,
};

function makeSupabaseStub(
  entitlementRow: Record<string, unknown> | null,
  rpcResult: { data: unknown; error: Error | null },
): { supabase: SupabaseClient; rpc: jest.Mock } {
  const rpc = jest.fn(async () => rpcResult);
  const supabase = {
    rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: entitlementRow, error: null }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;

  return { supabase, rpc };
}

describe("resolveMatchScoreState", () => {
  it("returns starter state with 0 rated sessions and no numeric score", () => {
    expect(
      resolveMatchScoreState({
        eligibilitySource: "entitlement",
        forecast,
        rpcResult: {
          state: "onboarding",
          session_count: 0,
          sessions_needed: 5,
        },
      }),
    ).toMatchObject({
      state: "starter",
      score: null,
      session_count: 0,
      sessions_needed: 5,
      body: STARTER_MATCH_BODY,
      quality_band: "starter",
    });
  });

  it("keeps the starter body free of starter-read and spot-setup copy", () => {
    expect(STARTER_MATCH_BODY).toBe("Your forecast gets more personal as you rate sessions.");
    expect(STARTER_MATCH_BODY).toContain("more personal as you rate");
    expect(STARTER_MATCH_BODY).not.toMatch(/starter read|setup/i);
  });

  it("leaves out the starter Current window line when native sends null height and period", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast: { ...forecast, waveHeight: "null", wavePeriod: "null", tideHeight: "null" },
      rpcResult: { state: "onboarding", session_count: 0, sessions_needed: 5 },
    });

    expect(result.reason_bullets.join(" ")).not.toMatch(/null|NaN|undefined|Current window/);
    expect(result.reason_facts).toEqual(expect.arrayContaining([
      { kind: "wave_height", value: null },
      { kind: "wave_period", value: null },
      { kind: "tide_height", value: null },
    ]));
  });

  it("keeps a 0 ft height and a negative tide as real values in the starter line", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast: { ...forecast, waveHeight: "0", wavePeriod: "9", tideHeight: "-0.4" },
      rpcResult: { state: "onboarding", session_count: 0, sessions_needed: 5 },
    });

    expect(result.reason_bullets.join(" ")).toMatch(/Current window: 0 ft, 9s period/);
    expect(result.reason_facts).toEqual(expect.arrayContaining([{ kind: "tide_height", value: "-0.4" }]));
  });

  it("leaves out the Current window line for a 0 s period", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast: { ...forecast, wavePeriod: "0" },
      rpcResult: { state: "onboarding", session_count: 0, sessions_needed: 5 },
    });

    expect(result.reason_bullets.join(" ")).not.toMatch(/0s period/);
  });

  it("passes through starter prior score and backend copy", () => {
    const body =
      "Your forecast gets more personal as you rate sessions.";
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast,
      rpcResult: {
        state: "starter",
        score: 7.2,
        fit_label: "Based on your skill + this spot",
        body,
        session_count: 2,
        sessions_needed: 3,
        skill_used: "intermediate",
        skill_source: "profile",
        board_class: "fish",
        prior_dimensions: ["skill_wave", "spot_wind_direction", "spot_tide"],
      },
    });

    expect(result).toMatchObject({
      state: "starter",
      score: 7.2,
      fit_label: "Based on your skill + this spot",
      body,
      reason_bullets: expect.arrayContaining([body]),
      reason_facts: expect.arrayContaining([
        { kind: "skill_used", value: "intermediate" },
        { kind: "skill_source", value: "profile" },
        { kind: "board_class", value: "fish" },
        { kind: "prior_dimension", value: "skill_wave" },
        { kind: "prior_dimension", value: "spot_wind_direction" },
        { kind: "prior_dimension", value: "spot_tide" },
      ]),
    });
  });

  it("adds starter reason facts without a numeric score", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast,
      rpcResult: {
        state: "starter",
        session_count: 2,
        sessions_needed: 3,
      },
    });

    expect(result).toMatchObject({
      state: "starter",
      score: null,
      reason_type: "starter_preferences",
      reason_facts: expect.arrayContaining([
        { kind: "session_count", value: 2 },
        { kind: "snapshot_quality", value: "sparse" },
        { kind: "wave_height", value: "3" },
        { kind: "wave_period", value: "12" },
      ]),
    });
  });

  it("returns starter state with 4 rated sessions and no numeric score", () => {
    expect(
      resolveMatchScoreState({
        eligibilitySource: "entitlement",
        forecast,
        rpcResult: {
          state: "onboarding",
          session_count: 4,
          sessions_needed: 1,
        },
      }),
    ).toMatchObject({
      state: "starter",
      score: null,
      session_count: 4,
      sessions_needed: 1,
    });
  });

  it("returns learned state with score at 5 positive qualifying sessions", () => {
    expect(
      resolveMatchScoreState({
        eligibilitySource: "entitlement",
        forecast,
        rpcResult: {
          state: "ready",
          score: 8.4,
          label: "GOOD",
          reason_bullets: ["Wave height 3 ft — profile peak 3 ft"],
          sessions_in_profile: 5,
          profile_kind: "preference_only",
        },
      }),
    ).toMatchObject({
      state: "learned",
      score: 8.4,
      fit_label: "GOOD",
      session_count: 5,
      sessions_needed: 0,
      quality_band: "session_backed",
    });
  });

  it("adds session-backed reason facts for learned matches", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast,
      rpcResult: {
        state: "learned",
        score: 8.4,
        label: "GOOD",
        reason_bullets: ["Light wind lines up with your better sessions"],
        sessions_in_profile: 12,
        profile_kind: "preference_only",
        aversion_sample_count: 0,
      },
    });

    expect(result).toMatchObject({
      state: "learned",
      reason_type: "session_history",
      quality_band: "session_backed",
      reason_facts: expect.arrayContaining([
        { kind: "session_count", value: 12 },
        { kind: "snapshot_quality", value: "usable" },
        { kind: "signal_balance", value: "positive" },
        { kind: "wind_speed", value: "4" },
        { kind: "tide_height", value: "3" },
      ]),
    });
  });

  it("quality-weights mixed two-sided histories instead of only counting sessions", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast,
      rpcResult: {
        state: "learned",
        score: 6.2,
        label: "FAIR",
        reason_bullets: ["This is close, but the match is not clean yet."],
        sessions_in_profile: 12,
        profile_kind: "two_sided",
        aversion_sample_count: 7,
      },
    });

    expect(result).toMatchObject({
      state: "learned",
      quality_band: "mixed_signal",
      reason_facts: expect.arrayContaining([
        { kind: "signal_balance", value: "mixed" },
      ]),
    });
  });

  it("returns avoidance_learned for 5 mostly neutral or negative sessions", () => {
    expect(
      resolveMatchScoreState({
        eligibilitySource: "entitlement",
        forecast,
        rpcResult: {
          state: "onboarding",
          session_count: 5,
          sessions_needed: 0,
          reason: "no_positive_sessions",
        },
      }),
    ).toMatchObject({
      state: "avoidance_learned",
      score: null,
      reason_bullets: [
        "We know what you tend to avoid. Rate a few good sessions to sharpen your match.",
      ],
      quality_band: "mixed_signal",
      reason_type: "avoidance_learning",
    });
  });

  it("does not pass through numeric scores for avoidance_learned", () => {
    expect(
      resolveMatchScoreState({
        eligibilitySource: "entitlement",
        forecast,
        rpcResult: {
          state: "avoidance_learned",
          score: 7.2,
          session_count: 5,
          sessions_needed: 0,
          reason: "no_positive_sessions",
        },
      }),
    ).toMatchObject({
      state: "avoidance_learned",
      score: null,
    });
  });

  describe("neutral profile at a break type with no good or bad session", () => {
    const NEW_BREAK_TEXT =
      "Not enough rated sessions at this kind of break yet. Rate one here and this gets personal.";
    const OLD_TEXT =
      "We know what you tend to avoid. Rate a few good sessions to sharpen your match.";

    it("exports the approved text", () => {
      expect(NEW_BREAK_TYPE_BODY).toBe(NEW_BREAK_TEXT);
    });

    it("shows the new text with a null score and the unchanged label", () => {
      expect(
        resolveMatchScoreState({
          eligibilitySource: "entitlement",
          forecast,
          rpcResult: {
            state: "avoidance_learned",
            score: null,
            fit_label: "Need a few more ratings",
            reason_bullets: [OLD_TEXT],
            sessions_in_profile: 5,
            profile_kind: "neutral",
          },
        }),
      ).toMatchObject({
        state: "avoidance_learned",
        score: null,
        fit_label: "Need a few more ratings",
        reason_bullets: [NEW_BREAK_TEXT],
        session_count: 5,
        sessions_needed: 0,
        quality_band: "mixed_signal",
        reason_type: "avoidance_learning",
        profile_kind: "neutral",
      });
    });

    it("keeps the score null when a neutral result carries a number", () => {
      expect(
        resolveMatchScoreState({
          eligibilitySource: "entitlement",
          forecast,
          rpcResult: {
            state: "avoidance_learned",
            score: 6.4,
            fit_label: "Based on your skill + this spot",
            sessions_in_profile: 12,
            profile_kind: "neutral",
          },
        }),
      ).toMatchObject({
        state: "avoidance_learned",
        score: null,
        fit_label: "Need a few more ratings",
        reason_bullets: [NEW_BREAK_TEXT],
      });
    });

    it("keeps the avoidance text and a null score for no_positive_sessions", () => {
      expect(
        resolveMatchScoreState({
          eligibilitySource: "entitlement",
          forecast,
          rpcResult: {
            state: "avoidance_learned",
            score: null,
            fit_label: "Need a few more ratings",
            session_count: 8,
            sessions_needed: 0,
            reason: "no_positive_sessions",
            profile_kind: "neutral",
          },
        }),
      ).toMatchObject({
        state: "avoidance_learned",
        score: null,
        fit_label: "Need a few more ratings",
        reason_bullets: [OLD_TEXT],
      });
    });

    it("keeps the avoidance text for avoidance_learned with no profile_kind and no reason", () => {
      expect(
        resolveMatchScoreState({
          eligibilitySource: "entitlement",
          forecast,
          rpcResult: { state: "avoidance_learned", score: null, sessions_in_profile: 7 },
        }),
      ).toMatchObject({
        state: "avoidance_learned",
        score: null,
        fit_label: "Need a few more ratings",
        reason_bullets: [OLD_TEXT],
      });
    });
  });

  it("degrades learned state when the RPC omits a numeric score", () => {
    expect(
      resolveMatchScoreState({
        eligibilitySource: "entitlement",
        forecast,
        rpcResult: {
          state: "learned",
          score: null,
          sessions_in_profile: 5,
          profile_kind: "preference_only",
        },
      }),
    ).toMatchObject({
      state: "degraded",
      score: null,
      session_count: 5,
    });
  });

  it("sanitizes learned reason bullets so debug copy does not leak", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast,
      rpcResult: {
        state: "ready",
        score: 7,
        label: "GOOD",
        reason_bullets: [
          "Wave height 3 ft — profile peak 3 ft",
          "raw score 7 confidence low",
        ],
        sessions_in_profile: 7,
      },
    });

    expect(result.reason_bullets.join(" ")).not.toMatch(
      /profile peak|raw score|confidence low/i,
    );
  });

  it("builds learned surf-call copy from facts when raw bullets are debug-only", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast,
      boardPick,
      rpcResult: {
        state: "learned",
        score: 7.4,
        label: "GOOD",
        reason_bullets: [
          "Wave height 3 ft — profile peak 3 ft",
          "raw score 7 confidence low",
        ],
        sessions_in_profile: 12,
        profile_kind: "preference_only",
        board_tip: "Legacy board",
      },
    });

    expect(result.reason_bullets).toEqual(
      expect.arrayContaining([
        "This window sits around 3 ft at 12s with 4 mph wind.",
        boardPick.reason,
      ]),
    );
    expect(result.board_pick).toMatchObject({ id: boardPick.id, board_class: boardPick.boardClass });
    expect(result.board_tip).toBe(boardPick.name);
    expect(result.reason_bullets.join(" ")).not.toMatch(
      /profile peak|raw score|confidence low/i,
    );
  });

  it("leaves out the tide line when native sends tide_height \"null\"", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast: { ...forecast, tideHeight: "null" },
      rpcResult: {
        state: "learned",
        score: 7.4,
        label: "GOOD",
        reason_bullets: ["raw score 7 confidence low"],
        sessions_in_profile: 12,
        profile_kind: "preference_only",
      },
    });

    expect(result.reason_bullets.join(" ")).not.toMatch(/null|NaN|undefined/);
    expect(result.reason_bullets).toEqual([
      "This window sits around 3 ft at 12s with 4 mph wind.",
      "Keep rating sessions to sharpen the call.",
    ]);
  });

  it("uses cautious low-signal copy without exposing confidence labels", () => {
    const result = resolveMatchScoreState({
      eligibilitySource: "entitlement",
      forecast,
      rpcResult: {
        state: "learned",
        score: 6.1,
        label: "FAIR",
        reason_bullets: ["Light wind lines up, but the profile is still young."],
        sessions_in_profile: 5,
        profile_kind: "preference_only",
        confidence: "low",
      },
    });

    expect(result.reason_bullets[0]).toBe(
      "Early learned read: this uses 5 rated sessions, so keep rating after you surf.",
    );
    expect(result.reason_bullets.join(" ")).not.toMatch(/low confidence/i);
  });
});

describe("getPersonalizationMatchScore", () => {
  const originalBetaUserIds = process.env.PERSONALIZATION_BETA_USER_IDS;

  afterEach(() => {
    process.env.PERSONALIZATION_BETA_USER_IDS = originalBetaUserIds;
  });

  it("returns locked for free users and does not call raw scoring RPC", async () => {
    const { supabase, rpc } = makeSupabaseStub(null, {
      data: { state: "ready", score: 9 },
      error: null,
    });

    await expect(
      getPersonalizationMatchScore("user-free", supabase, forecast),
    ).resolves.toMatchObject({
      state: "locked",
      score: null,
      quality_band: "locked",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("attaches deterministic scoring latency to match score responses", async () => {
    const { supabase } = makeSupabaseStub(
      { is_pro: true, is_trialing: false },
      {
        data: {
          state: "learned",
          score: 8.4,
          label: "GOOD",
          reason_bullets: ["Light wind lines up with your better sessions"],
          sessions_in_profile: 5,
          profile_kind: "preference_only",
        },
        error: null,
      },
    );
    const now = jest
      .fn()
      .mockReturnValueOnce(100)
      .mockReturnValueOnce(137);

    await expect(
      getPersonalizationMatchScore("user-pro", supabase, forecast, { now }),
    ).resolves.toMatchObject({
      state: "learned",
      latency_ms: 37,
    });
  });

  it("loads an injected pick only for a learned result and ignores the RPC tip", async () => {
    const { supabase } = makeSupabaseStub({ is_pro: true }, { data: {
      state: "learned", score: 8, sessions_in_profile: 12, board_tip: "Legacy board", reason_bullets: [],
    }, error: null });
    const loadBoardPick = jest.fn(async () => boardPick);

    const result = await getPersonalizationMatchScore("user-pro", supabase, forecast, { loadBoardPick });

    expect(loadBoardPick).toHaveBeenCalledTimes(1);
    expect(result.board_tip).toBe(boardPick.name);
    expect(result.board_pick).toMatchObject({ name: boardPick.name, board_class: boardPick.boardClass });
    expect(result.reason_facts).toContainEqual({ kind: "board_fit", value: boardPick.name });
  });

  it("returns locked for billing_issue users even if raw scoring facts exist", async () => {
    const { supabase, rpc } = makeSupabaseStub(
      { is_pro: true, billing_issue: true },
      { data: { state: "ready", score: 9 }, error: null },
    );

    await expect(
      getPersonalizationMatchScore("user-billing", supabase, forecast),
    ).resolves.toMatchObject({
      state: "locked",
      lock_reason: "billing_issue",
      score: null,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("uses the private core scorer for allowlisted TestFlight users without entitlement rows", async () => {
    process.env.PERSONALIZATION_BETA_USER_IDS = "user-testflight";
    const { supabase, rpc: publicRpc } = makeSupabaseStub(null, {
      data: {
        state: "locked",
        score: null,
        lock_reason: "free",
      },
      error: null,
    });
    const coreRpc = jest.fn(async () => ({
      data: {
        state: "learned",
        score: 8.8,
        label: "GOOD",
        reason_bullets: ["Wave height 3 ft"],
        sessions_in_profile: 5,
        profile_kind: "preference_only",
      },
      error: null,
    }));

    await expect(
      getPersonalizationMatchScore("user-testflight", supabase, forecast, {
        createScoringClient: () =>
          ({ rpc: coreRpc }) as unknown as Pick<SupabaseClient, "rpc">,
      }),
    ).resolves.toMatchObject({
      state: "learned",
      score: 8.8,
      fit_label: "GOOD",
      session_count: 5,
    });
    expect(publicRpc).not.toHaveBeenCalled();
    expect(coreRpc).toHaveBeenCalledWith(
      "compute_user_match_score_core",
      expect.objectContaining({ p_user_id: "user-testflight" }),
    );
  });

  it("degrades TestFlight bypass scoring if the server scoring client is unavailable", async () => {
    process.env.PERSONALIZATION_BETA_USER_IDS = "user-testflight";
    const { supabase, rpc: publicRpc } = makeSupabaseStub(null, {
      data: null,
      error: null,
    });

    await expect(
      getPersonalizationMatchScore("user-testflight", supabase, forecast, {
        createScoringClient: () => {
          throw new Error("missing service role env");
        },
      }),
    ).resolves.toMatchObject({
      state: "degraded",
      score: null,
    });
    expect(publicRpc).not.toHaveBeenCalled();
  });

  it("returns degraded when scoring fails but forecast data exists", async () => {
    const { supabase } = makeSupabaseStub(
      { is_pro: true, is_trialing: false },
      { data: null, error: new Error("rpc failed") },
    );

    await expect(
      getPersonalizationMatchScore("user-pro", supabase, forecast),
    ).resolves.toMatchObject({
      state: "degraded",
      score: null,
      reason_bullets: [
        "Forecasts are still available. Retry personal match when you are ready.",
      ],
    });
  });
});
