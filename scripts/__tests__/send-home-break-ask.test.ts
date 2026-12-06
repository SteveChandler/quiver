/** @jest-environment node */
import {
  homeBreakAskDedupeKey,
  resolveTarget,
  selectHomeBreakAskTargets,
  sendHomeBreakAsks,
  type AskCandidateProfile,
  type SelectionDeps,
} from "../send-home-break-ask";

const FOUNDER = "610a5745-1fac-429c-8f5a-8d085783a5ea";

function profile(id: string, overrides: Partial<AskCandidateProfile> = {}): AskCandidateProfile {
  return {
    id,
    home_beach_id: null,
    notif_push_enabled: true,
    deleted_at: null,
    is_mock: false,
    is_system_account: false,
    analytics_is_real_user: true,
    analytics_exclusion_reason: null,
    experience_level: "intermediate",
    max_drive_minutes: 60,
    ...overrides,
  };
}

function deps(profiles: AskCandidateProfile[], options: {
  noDevice?: string[];
  withPool?: string[];
  asked?: string[];
} = {}): SelectionDeps {
  return {
    loadProfiles: async () => profiles,
    loadUsersWithDevice: async (ids) => new Set(ids.filter((id) => !options.noDevice?.includes(id))),
    loadAlreadyAsked: async (ids) => new Set(ids.filter((id) => options.asked?.includes(id))),
    hasRankablePool: async (candidate) => options.withPool?.includes(candidate.id) ?? false,
  };
}

describe("selectHomeBreakAskTargets", () => {
  it("keeps only real push-on surfers with a device, no home break, no pool and no earlier ask", async () => {
    const result = await selectHomeBreakAskTargets(deps([
      profile("target-b"),
      profile("target-a"),
      profile("push-off", { notif_push_enabled: false }),
      profile("mock", { is_mock: true }),
      profile("system", { is_system_account: true }),
      profile("not-real", { analytics_is_real_user: false }),
      profile("excluded", { analytics_exclusion_reason: "qa" }),
      profile("deleted", { deleted_at: "2026-11-01T00:00:00Z" }),
      profile(FOUNDER),
      profile("no-device"),
      profile("has-home", { home_beach_id: "beach-1" }),
      profile("has-pool"),
      profile("asked"),
    ], { noDevice: ["no-device"], withPool: ["has-pool"], asked: ["asked"] }));

    expect(result.targetIds).toEqual(["target-a", "target-b"]);
    expect(result.stages).toEqual({
      push_on_real: 6,
      with_device: 5,
      no_home_break: 4,
      no_pool: 3,
      not_already_asked: 2,
    });
  });

  it("asks nobody twice: a delivered earlier ask removes the surfer even with no active event", async () => {
    const result = await selectHomeBreakAskTargets(deps([profile("u1")], { asked: ["u1"] }));
    expect(result.targetIds).toEqual([]);
  });
});

describe("sendHomeBreakAsks", () => {
  it("counts enqueued and duplicate outcomes and uses one dedupe key per surfer", async () => {
    const enqueue = jest.fn(async (userId: string) => (userId === "dup"
      ? { enqueued: false as const, reason: "duplicate" as const }
      : { enqueued: true as const, eventId: `event-${userId}` }));
    expect(await sendHomeBreakAsks(["a", "dup"], enqueue)).toEqual({ enqueued: 1, duplicate: 1 });
    expect(homeBreakAskDedupeKey("a")).toBe("home_break_ask:a");
  });
});

describe("resolveTarget", () => {
  const key = { SUPABASE_SERVICE_ROLE_KEY: "service" };

  it("accepts the local Supabase", () => {
    expect(resolveTarget({ ...key, SUPABASE_URL: "http://127.0.0.1:54321" } as NodeJS.ProcessEnv))
      .toMatchObject({ local: true });
  });

  it("refuses a remote host unless the env allows it", () => {
    const env = { ...key, NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" } as NodeJS.ProcessEnv;
    expect(() => resolveTarget(env)).toThrow(/Refusing non-local/);
    expect(resolveTarget({ ...env, HOME_BREAK_ASK_ALLOW_REMOTE: "1" })).toMatchObject({ local: false });
  });
});
