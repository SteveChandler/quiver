/** @jest-environment node */
import {
  homeBreakAskDedupeKey,
  parseOptions,
  resolveTarget,
  selectHomeBreakAskTargets,
  sendBlockReason,
  sendHomeBreakAsks,
  supabaseDeps,
  type AskCandidateProfile,
  type AskHistory,
  type SelectionDeps,
} from "../send-home-break-ask";

type Row = Record<string, unknown>;

/** In-memory PostgREST stand-in with the 1,000-row cap a real client has. */
function fakeSupabase(tables: Record<string, Row[]>, options: { failTable?: string } = {}) {
  const calls: Array<{ table: string; range: [number, number] | null }> = [];
  function builder(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    let range: [number, number] | null = null;
    let orderKey: string | null = null;
    const run = () => {
      calls.push({ table, range });
      if (options.failTable === table) return { data: null, error: { message: `${table} down` } };
      let rows = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
      if (orderKey) rows = [...rows].sort((a, b) => String(a[orderKey!]).localeCompare(String(b[orderKey!])));
      const [from, to] = range ?? [0, 999];
      return { data: rows.slice(from, Math.min(to, from + 999) + 1), error: null };
    };
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
      is: (key: string, value: unknown) => { filters.push((row) => (row[key] ?? null) === value); return query; },
      in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return query; },
      order: (key: string) => { orderKey = key; return query; },
      range: (from: number, to: number) => { range = [from, to]; return query; },
      maybeSingle: async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error }; },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  }
  return { client: { from: builder } as never, calls };
}

const NOW = new Date("2026-12-06T17:00:00Z");

function poolModule(poolSize: (location: unknown) => number) {
  const loadUserPool = jest.fn(async ({ location }: { location: unknown }) =>
    Array.from({ length: poolSize(location) }, (_, index) => ({ beach: { id: `b${index}` }, relation: "nearby", distanceMiles: 1 })));
  const capNearbyPool = jest.fn((pool: unknown[]) => ({ pool, cappedCount: 0, farthestNearbyMiles: null }));
  return { loadUserPool, capNearbyPool } as never as Parameters<typeof supabaseDeps>[2] & {
    loadUserPool: jest.Mock;
  };
}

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

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

function sentAsk(days: number, overrides: Partial<AskHistory> = {}): AskHistory {
  return { active: false, sentCount: 1, lastSentAt: daysAgo(days), ...overrides };
}

function deps(profiles: AskCandidateProfile[], options: {
  noDevice?: string[];
  withPool?: string[];
  asked?: Record<string, AskHistory>;
} = {}): SelectionDeps {
  return {
    loadProfiles: async () => profiles,
    loadUsersWithDevice: async (ids) => new Set(ids.filter((id) => !options.noDevice?.includes(id))),
    loadAlreadyAsked: async (ids) => new Map(Object.entries(options.asked ?? {}).filter(([id]) => ids.includes(id))),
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
    ], { noDevice: ["no-device"], withPool: ["has-pool"], asked: { asked: sentAsk(30) } }));

    expect(result.targetIds).toEqual(["target-a", "target-b"]);
    expect(result.stages).toEqual({
      push_on_real: 6,
      with_device: 5,
      no_home_break: 4,
      pool_errors: 0,
      no_pool: 3,
      not_already_asked: 2,
      second_ask: 0,
    });
  });

  it("asks nobody twice: a delivered earlier ask removes the surfer even with no active event", async () => {
    const result = await selectHomeBreakAskTargets(deps([profile("u1")], { asked: { u1: sentAsk(30) } }));
    expect(result.targetIds).toEqual([]);
  });
});

describe("selectHomeBreakAskTargets second ask", () => {
  const secondAsk = { secondAsk: true, now: NOW };

  it("asks again only a surfer whose single sent ask is 14 or more days old, and counts them apart", async () => {
    const source = deps(
      ["new", "day-14", "day-30", "day-13", "twice", "waiting", "pending"].map((id) => profile(id)),
      {
        asked: {
          "day-14": sentAsk(14),
          "day-30": sentAsk(30),
          "day-13": sentAsk(13),
          twice: sentAsk(30, { sentCount: 2 }),
          waiting: sentAsk(30, { active: true }),
          pending: { active: true, sentCount: 0, lastSentAt: null },
        },
      },
    );

    const on = await selectHomeBreakAskTargets(source, secondAsk);
    expect(on.targetIds).toEqual(["day-14", "day-30", "new"]);
    expect(on.stages).toMatchObject({ no_pool: 7, not_already_asked: 1, second_ask: 2 });

    const off = await selectHomeBreakAskTargets(source, { secondAsk: false, now: NOW });
    expect(off.targetIds).toEqual(["new"]);
    expect(off.stages).toMatchObject({ no_pool: 7, not_already_asked: 1, second_ask: 0 });
  });

  it("applies the other stages: a home break, a pool, no device or push off since the first ask ends it", async () => {
    const ids = ["due", "has-home", "has-pool", "no-device", "push-off"];
    const result = await selectHomeBreakAskTargets(deps([
      profile("due"),
      profile("has-home", { home_beach_id: "beach-1" }),
      profile("has-pool"),
      profile("no-device"),
      profile("push-off", { notif_push_enabled: false }),
    ], {
      withPool: ["has-pool"],
      noDevice: ["no-device"],
      asked: Object.fromEntries(ids.map((id) => [id, sentAsk(30)])),
    }), secondAsk);
    expect(result.targetIds).toEqual(["due"]);
    expect(result.stages.second_ask).toBe(1);
  });

  it("leaves out a surfer whose pool check fails", async () => {
    const result = await selectHomeBreakAskTargets({
      ...deps([profile("due"), profile("broken")], { asked: { due: sentAsk(30), broken: sentAsk(30) } }),
      hasRankablePool: async (candidate) => {
        if (candidate.id === "broken") throw new Error("pool timeout");
        return false;
      },
    }, secondAsk);
    expect(result.targetIds).toEqual(["due"]);
    expect(result.stages.pool_errors).toBe(1);
  });
});

describe("selectHomeBreakAskTargets pool errors", () => {
  it("counts a failed pool check, leaves that surfer out and keeps checking the rest", async () => {
    const base = deps([profile("ok"), profile("broken")]);
    const result = await selectHomeBreakAskTargets({
      ...base,
      hasRankablePool: async (candidate) => {
        if (candidate.id === "broken") throw new Error("pool timeout");
        return false;
      },
    });
    expect(result.targetIds).toEqual(["ok"]);
    expect(result.stages.pool_errors).toBe(1);
    expect(result.stages.no_pool).toBe(1);
    expect(result.firstPoolError).toBe("pool timeout");
  });

  it("runs at most 5 pool checks at a time", async () => {
    let active = 0;
    let peak = 0;
    const base = deps(Array.from({ length: 12 }, (_, index) => profile(`u${index}`)));
    await selectHomeBreakAskTargets({
      ...base,
      hasRankablePool: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 1));
        active -= 1;
        return false;
      },
    });
    expect(peak).toBe(5);
  });
});

describe("sendHomeBreakAsks", () => {
  it("counts enqueued and duplicate outcomes as success and uses one dedupe key per surfer", async () => {
    const enqueue = jest.fn(async (userId: string) => (userId === "dup"
      ? { enqueued: false as const, reason: "duplicate" as const }
      : { enqueued: true as const, eventId: `event-${userId}` }));
    expect(await sendHomeBreakAsks(["a", "dup"], enqueue))
      .toEqual({ outcomes: { enqueued: 1, duplicate: 1 }, firstErrors: {}, ok: true });
    expect(homeBreakAskDedupeKey("a")).toBe("home_break_ask:a");
  });

  it("keeps counting past a thrown error, keeps the first message per reason and is not ok", async () => {
    const enqueue = jest.fn(async (userId: string) => {
      if (userId.startsWith("throw")) throw new Error(`boom ${userId}`);
      if (userId === "bad") return { enqueued: false as const, reason: "internal_error" as const, message: "insert failed" };
      return { enqueued: true as const, eventId: userId };
    });
    expect(await sendHomeBreakAsks(["throw-1", "a", "throw-2", "bad", "b"], enqueue)).toEqual({
      outcomes: { enqueued: 2, exception: 2, internal_error: 1 },
      firstErrors: { exception: "boom throw-1", internal_error: "insert failed" },
      ok: false,
    });
  });
});

describe("sendBlockReason", () => {
  it("never blocks a dry run", () => {
    expect(sendBlockReason([])).toBeNull();
  });

  it("blocks --send without --native-route-live and says why", () => {
    expect(sendBlockReason(["--send"])).toMatch(/--native-route-live.*home_break_ask tap route/);
    expect(sendBlockReason(["--send", "--native-route-live"])).toBeNull();
  });
});

describe("parseOptions", () => {
  it("turns the second ask on only with --second-ask, apart from --send", () => {
    expect(parseOptions([])).toEqual({ send: false, secondAsk: false });
    expect(parseOptions(["--second-ask"])).toEqual({ send: false, secondAsk: true });
    expect(parseOptions(["--send", "--native-route-live"])).toEqual({ send: true, secondAsk: false });
    expect(parseOptions(["--second-ask", "--send", "--native-route-live"])).toEqual({ send: true, secondAsk: true });
  });

  it("does not let --second-ask stand in for --native-route-live", () => {
    expect(sendBlockReason(["--second-ask"])).toBeNull();
    expect(sendBlockReason(["--send", "--second-ask"])).toMatch(/--native-route-live/);
  });
});

describe("supabaseDeps", () => {
  it("pages profiles past 1,000 rows", async () => {
    const profiles = Array.from({ length: 1205 }, (_, index) => ({ ...profile(`p${String(index).padStart(5, "0")}`) }));
    const { client, calls } = fakeSupabase({ profiles });
    const loaded = await supabaseDeps(client, NOW, poolModule(() => 0)).loadProfiles();
    expect(loaded).toHaveLength(1205);
    expect(calls.filter((call) => call.table === "profiles").map((call) => call.range)).toEqual([[0, 999], [1000, 1999]]);
  });

  it("pages devices past 1,000 rows and skips retired devices", async () => {
    const devices = [
      ...Array.from({ length: 1100 }, (_, index) => ({ id: `d${String(index).padStart(5, "0")}`, user_id: "heavy", retired_at: null })),
      { id: "z1", user_id: "late", retired_at: null },
      { id: "z2", user_id: "retired", retired_at: "2026-11-01T00:00:00Z" },
    ];
    const { client } = fakeSupabase({ user_devices: devices });
    const withDevice = await supabaseDeps(client, NOW, poolModule(() => 0))
      .loadUsersWithDevice(["heavy", "late", "retired"]);
    expect([...withDevice].sort()).toEqual(["heavy", "late"]);
  });

  it("counts an ask as done only when active, or processed with a sent push", async () => {
    const events = [
      { id: "e1", type: "home_break_ask", recipient_user_id: "pending", status: "pending" },
      { id: "e2", type: "home_break_ask", recipient_user_id: "processing", status: "processing" },
      { id: "e3", type: "home_break_ask", recipient_user_id: "delivered", status: "processed" },
      { id: "e4", type: "home_break_ask", recipient_user_id: "no-device", status: "processed" },
      { id: "e5", type: "home_break_ask", recipient_user_id: "failed", status: "failed" },
      { id: "e6", type: "home_break_ask", recipient_user_id: "cancelled", status: "cancelled" },
      { id: "e7", type: "daily_call", recipient_user_id: "other-type", status: "pending" },
    ];
    const attempts = [
      { id: "a1", notification_event_id: "e3", channel: "push", status: "sent", created_at: daysAgo(1) },
      { id: "a2", notification_event_id: "e4", channel: "push", status: "skipped_no_device", created_at: daysAgo(1) },
      { id: "a3", notification_event_id: "e5", channel: "push", status: "sent", created_at: daysAgo(1) },
    ];
    const { client } = fakeSupabase({ notification_events: events, notification_delivery_attempts: attempts });
    const asked = await supabaseDeps(client, NOW, poolModule(() => 0)).loadAlreadyAsked(
      ["pending", "processing", "delivered", "no-device", "failed", "cancelled", "other-type"],
    );
    expect([...asked.keys()].sort()).toEqual(["delivered", "pending", "processing"]);
  });

  it("counts sent asks per event and dates them by the latest sent push", async () => {
    const event = (id: string, userId: string, status = "processed") =>
      ({ id, type: "home_break_ask", recipient_user_id: userId, status });
    const attempt = (id: string, eventId: string, days: number, status = "sent") =>
      ({ id, notification_event_id: eventId, channel: "push", status, created_at: daysAgo(days) });
    const { client } = fakeSupabase({
      notification_events: [
        event("e1", "once"),
        event("e2", "twice"),
        event("e3", "twice"),
        event("e4", "waiting"),
        event("e5", "waiting", "pending"),
      ],
      notification_delivery_attempts: [
        attempt("a1", "e1", 20),
        attempt("a2", "e1", 22),
        attempt("a3", "e1", 1, "failed"),
        attempt("a4", "e2", 15),
        attempt("a5", "e3", 40),
        attempt("a6", "e4", 30),
      ],
    });
    const asked = await supabaseDeps(client, NOW, poolModule(() => 0)).loadAlreadyAsked(["once", "twice", "waiting"]);
    expect(Object.fromEntries(asked)).toEqual({
      once: sentAsk(20),
      twice: sentAsk(15, { sentCount: 2 }),
      waiting: sentAsk(30, { active: true }),
    });
  });

  it("ranks around a fresh fix only; a stale or missing fix gives no anchor", async () => {
    const snapshots = [
      { user_id: "fresh", lat: 32.8, lon: -117.2, captured_at: "2026-12-06T12:00:00Z" },
      { user_id: "stale", lat: 32.8, lon: -117.2, captured_at: "2026-12-05T01:00:00Z" },
    ];
    const pools = poolModule((location) => (location ? 3 : 0));
    const { client } = fakeSupabase({ user_location_snapshots: snapshots });
    const sourceDeps = supabaseDeps(client, NOW, pools);
    expect(await sourceDeps.hasRankablePool(profile("fresh"))).toBe(true);
    expect(await sourceDeps.hasRankablePool(profile("stale"))).toBe(false);
    expect(await sourceDeps.hasRankablePool(profile("missing"))).toBe(false);
    expect(pools.loadUserPool.mock.calls.map(([args]) => args.location)).toEqual([{ lat: 32.8, lon: -117.2 }, null, null]);
    expect(pools.loadUserPool.mock.calls.every(([args]) => args.homeBeachId === null)).toBe(true);
  });

  it("throws on a read error so the pool check fails closed", async () => {
    const { client } = fakeSupabase({}, { failTable: "user_location_snapshots" });
    await expect(supabaseDeps(client, NOW, poolModule(() => 0)).hasRankablePool(profile("x")))
      .rejects.toThrow("Failed to load location: user_location_snapshots down");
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
