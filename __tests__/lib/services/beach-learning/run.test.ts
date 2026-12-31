import { LEARNED_METHOD, runBeachLearning } from "@/lib/services/beach-learning/run";

const NOW = new Date("2027-01-10T09:25:00.000Z");
const BEACH = {
  id: "beach-1", region: "Baja Norte", break_type: "reef", preferred_tide_ft_min: null, preferred_tide_ft_max: null,
  preference_model: { tide_editorial_review: { preferred_stage: "mid", confidence: "high" } },
  wind_offshore_deg: 60, wind_offshore_tol_deg: 30, aspect_deg: 240,
};
const LEVEL = { beach_id: "beach-1", min_ft: "0", low_ft: "1", high_ft: "5", max_ft: "6", samples: 336 };

function client(data: Record<string, unknown[]>, errors: Record<string, { message: string }> = {}) {
  const calls: Record<string, jest.Mock> = { upsert: jest.fn(), update: jest.fn(), delete: jest.fn(), eq: jest.fn(), lt: jest.fn() };
  const query = (name: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "is", "not", "or", "order"]) chain[method] = () => chain;
    chain.eq = (...args: unknown[]) => { calls.eq!(name, ...args); return chain; };
    chain.update = (values: unknown) => ({
      eq: async (_column: string, id: string) => { calls.update!(name, id, values); return { error: errors.update ?? null }; },
    });
    chain.range = async () => ({ data: data[name] ?? [], error: errors[name] ?? null });
    chain.upsert = async (...args: unknown[]) => { calls.upsert!(name, ...args); return { error: errors.upsert ?? null }; };
    chain.delete = () => { calls.delete!(name); return chain; };
    chain.lt = async (...args: unknown[]) => { calls.lt!(name, ...args); return { error: null }; };
    return chain;
  };
  return { supabase: { from: query, rpc: query } as never, calls };
}

describe("runBeachLearning", () => {
  it("keeps one row per beach and clears rows it no longer stands behind", async () => {
    const { supabase, calls } = client({ beaches: [BEACH], beach_tide_levels: [LEVEL] });
    await expect(runBeachLearning(supabase, NOW)).resolves.toEqual({ learned: 1, beaches: 1, sessions: 0, changed: 1 });
    expect(calls.upsert).toHaveBeenCalledWith("beach_recommendation_calibration", [expect.objectContaining({
      id: "beach-1", beach_id: "beach-1", method: LEARNED_METHOD, best_tide_ft_min: 2.2, best_tide_ft_max: 3.8,
      metrics: { tide_source: "recorded_stage", tide_shift_ft: 0, wind_tolerance_shift_deg: 0, swell_min_edge_shift_deg: 0, swell_max_edge_shift_deg: 0 },
    })], { onConflict: "id" });
    expect(calls.delete).toHaveBeenCalledWith("beach_recommendation_calibration");
    expect(calls.eq).toHaveBeenCalledWith("beach_recommendation_calibration", "method", LEARNED_METHOD);
    expect(calls.lt).toHaveBeenCalledWith("beach_recommendation_calibration", "updated_at", NOW.toISOString());
  });

  it("judges the tide halfway through the surf, not at the start", async () => {
    // Range 1-3 ft. The surf starts at 2.5 ft, inside it, and passes out of the top by its midpoint.
    const curated = { ...BEACH, preferred_tide_ft_min: 1, preferred_tide_ft_max: 3 };
    const sessions = Array.from({ length: 40 }, (_, i) => ({
      user_id: `u${i}`, beach_id: "beach-1", arrival_time: "2027-01-02T15:00:00Z", rating: null,
      tide_height_ft: "2.5", tide_rate_ft_per_hr: "1.0", duration_minutes: 120, tide_good: true, wind_good: null,
      wind_speed_mph: null, wind_direction_deg: null,
    }));
    const { supabase, calls } = client({ beaches: [curated], beach_tide_levels: [LEVEL], sessions });
    await runBeachLearning(supabase, NOW);
    expect(calls.upsert!.mock.calls[0][1][0]).toMatchObject({
      best_tide_ft_min: 1.4, best_tide_ft_max: 3.4, samples_count: 40, window_start: "2027-01-02",
    });
  });

  it("stores a learned swell direction and period", async () => {
    const curated = { ...BEACH, preference_model: null, swell_window_center_deg: 270, swell_window_halfwidth_deg: 40 };
    const swell = (i: number, period: string, good: boolean) => ({
      user_id: `u${i}`, beach_id: "beach-1", arrival_time: "2027-01-02T15:00:00Z", rating: null,
      swell_height_ft: "4.0", swell_period_s: period, swell_direction_deg: 320, swell_good: good,
    });
    const sessions = [
      ...Array.from({ length: 20 }, (_, i) => swell(i, "15.0", true)),
      ...Array.from({ length: 5 }, (_, i) => swell(20 + i, "7.0", false)),
    ];
    const { supabase, calls } = client({ beaches: [curated], beach_tide_levels: [LEVEL], sessions });
    await runBeachLearning(supabase, NOW);
    expect(calls.upsert!.mock.calls[0][1][0]).toMatchObject({
      best_tide_ft_min: null, best_swell_dir_deg_min: 230, best_swell_dir_deg_max: 316,
      best_swell_period_s_min: 13, best_swell_period_s_max: null,
    });
  });

  it("learns nothing from a tide series too short to show a high and a low", async () => {
    const { supabase, calls } = client({ beaches: [BEACH], beach_tide_levels: [{ ...LEVEL, samples: 4 }] });
    await expect(runBeachLearning(supabase, NOW)).resolves.toMatchObject({ learned: 0 });
    expect(calls.upsert).not.toHaveBeenCalled();
  });

  it("deletes nothing when a read or the write fails", async () => {
    for (const failing of ["sessions", "upsert"]) {
      const { supabase, calls } = client({ beaches: [BEACH], beach_tide_levels: [LEVEL] }, { [failing]: { message: "down" } });
      await expect(runBeachLearning(supabase, NOW)).rejects.toThrow("down");
      expect(calls.delete).not.toHaveBeenCalled();
    }
  });

  describe("what ratings read", () => {
    const learned = { tide_min_ft: 2.2, tide_max_ft: 3.8, tide_rating_only: true };

    it("marks a range from a tide stage as rating only", async () => {
      const { supabase, calls } = client({ beaches: [BEACH], beach_tide_levels: [LEVEL] });
      await runBeachLearning(supabase, NOW);
      expect(calls.update!.mock.calls).toEqual([["beaches", "beach-1", { learned_conditions: learned }]]);
    });

    it("writes nothing when nothing changed", async () => {
      const beaches = [{ ...BEACH, learned_conditions: learned }];
      const { supabase, calls } = client({ beaches, beach_tide_levels: [LEVEL] });
      await expect(runBeachLearning(supabase, NOW)).resolves.toMatchObject({ learned: 1, changed: 0 });
      expect(calls.update).not.toHaveBeenCalled();
    });

    it("clears every beach when switched off", async () => {
      process.env.BEACH_LEARNING_DISABLED = "true";
      try {
        const beaches = [{ ...BEACH, learned_conditions: learned }];
        const { supabase, calls } = client({ beaches, beach_tide_levels: [LEVEL] });
        await expect(runBeachLearning(supabase, NOW)).resolves.toMatchObject({ learned: 0, changed: 1 });
        expect(calls.update!.mock.calls).toEqual([["beaches", "beach-1", { learned_conditions: null }]]);
      } finally {
        delete process.env.BEACH_LEARNING_DISABLED;
      }
    });

    it("learns from the beach's own range, not from yesterday's result", async () => {
      const own = { ...BEACH, preferred_tide_ft_min: 1, preferred_tide_ft_max: 3 };
      const sessions = Array.from({ length: 40 }, (_, i) => ({
        user_id: `u${i}`, beach_id: "beach-1", arrival_time: "2027-01-02T15:00:00Z", rating: null,
        tide_height_ft: "3.5", tide_good: true,
      }));
      const run = async (learned_conditions: unknown) => {
        const { supabase, calls } = client({ beaches: [{ ...own, learned_conditions }], beach_tide_levels: [LEVEL], sessions });
        await runBeachLearning(supabase, NOW);
        return calls.upsert!.mock.calls[0][1][0].best_tide_ft_min;
      };
      const first = await run(null);
      expect(first).toBeGreaterThan(1);
      await expect(run({ tide_min_ft: first, tide_max_ft: first + 2 })).resolves.toBe(first);
    });

    it("reports a beach it could not update", async () => {
      const { supabase } = client({ beaches: [BEACH], beach_tide_levels: [LEVEL] }, { update: { message: "nope" } });
      await expect(runBeachLearning(supabase, NOW)).rejects.toThrow("Failed to apply learned beach conditions: nope");
    });
  });
});
