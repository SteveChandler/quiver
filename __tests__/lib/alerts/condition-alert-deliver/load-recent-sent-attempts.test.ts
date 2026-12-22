/** @jest-environment node */

import { cooldownDecision } from "@/lib/alerts/throttle";
import {
  loadRecentSentAttempts,
  type RecentSentAttempt,
} from "@/lib/alerts/condition-alert-deliver/load-recipients";
import type { ServiceRoleClient } from "@/lib/alerts/condition-alert-deliver/run-state";

const NOW = new Date("2026-04-26T17:00:00Z");
const MAX_ROWS = 1000;

type AttemptRow = {
  id: string;
  rule_id: string;
  user_id: string;
  attempted_at: string;
  skip_reason: string | null;
};
type Call = [method: string, ...args: unknown[]];

/** Applies order and range as PostgREST does, with its 1,000-row response cap. */
function fakeClient(
  rows: AttemptRow[],
  pageError: (pageIndex: number) => { message: string } | null = () => null,
): { client: ServiceRoleClient; pages: Call[][] } {
  const pages: Call[][] = [];
  const from = (table: string): unknown => {
    const calls: Call[] = [["from", table]];
    const pageIndex = pages.push(calls) - 1;
    const orders: Array<keyof AttemptRow> = [];
    let range: [number, number] = [0, MAX_ROWS - 1];
    const query: Record<string, unknown> = {};
    for (const method of ["select", "eq", "gte", "order", "range"]) {
      query[method] = (...args: unknown[]): unknown => {
        calls.push([method, ...args]);
        if (method === "order") orders.push(args[0] as keyof AttemptRow);
        if (method === "range") range = args as [number, number];
        return query;
      };
    }
    query.then = (resolve: (value: unknown) => unknown): unknown => {
      const error = pageError(pageIndex);
      if (error) return resolve({ data: null, error });
      const sorted = [...rows].sort((a, b) => {
        for (const column of orders) {
          const order = String(a[column]).localeCompare(String(b[column]));
          if (order !== 0) return order;
        }
        return 0;
      });
      const end = Math.min(range[1] + 1, range[0] + MAX_ROWS);
      return resolve({ data: sorted.slice(range[0], end), error: null });
    };
    return query;
  };
  return { client: { from } as unknown as ServiceRoleClient, pages };
}

function attempts(count: number): AttemptRow[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(index).padStart(6, "0"),
    rule_id: `rule-${index}`,
    user_id: `user-${index}`,
    attempted_at: new Date(NOW.getTime() - (count - index) * 30_000).toISOString(),
    skip_reason: null,
  }));
}

function cooldownFor(ruleId: string, recentSentAttempts: RecentSentAttempt[]): boolean {
  return cooldownDecision({ ruleId, now: NOW, recentSentAttempts, windowHours: 24 }).ok;
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOW);
});

afterEach(() => {
  jest.useRealTimers();
});

describe("loadRecentSentAttempts", () => {
  it("returns every sent attempt past the 1,000-row response cap", async () => {
    const { client, pages } = fakeClient(attempts(2345));

    const recentSent = await loadRecentSentAttempts(client);

    expect(new Set(recentSent.map((row) => row.rule_id)).size).toBe(2345);
    expect(recentSent).toHaveLength(2345);
    expect(pages).toHaveLength(3);
    expect(cooldownFor("rule-0", recentSent)).toBe(false);
    expect(cooldownFor("rule-2344", recentSent)).toBe(false);
    expect(cooldownFor("rule-never-sent", recentSent)).toBe(true);
  });

  it("keeps the same filters and result when the rows fit one page", async () => {
    const [row] = attempts(1);
    const { client, pages } = fakeClient([
      { ...row, skip_reason: "watched_call:call_changed:sent" },
    ]);

    await expect(loadRecentSentAttempts(client)).resolves.toEqual([
      {
        rule_id: "rule-0",
        user_id: "user-0",
        attempted_at: new Date(row.attempted_at),
        skip_reason: "watched_call:call_changed:sent",
      },
    ]);
    expect(pages).toEqual([
      [
        ["from", "alert_delivery_attempts"],
        ["select", "rule_id, user_id, attempted_at, skip_reason"],
        ["eq", "status", "sent"],
        ["gte", "attempted_at", "2026-04-19T17:00:00.000Z"],
        ["order", "attempted_at", { ascending: true }],
        ["order", "id", { ascending: true }],
        ["range", 0, 999],
      ],
    ]);
  });

  it.each([0, 1])("rejects when page %i fails instead of returning a partial list", async (failed) => {
    const { client } = fakeClient(attempts(1500), (pageIndex) =>
      pageIndex === failed ? { message: "attempt history failed" } : null,
    );

    await expect(loadRecentSentAttempts(client)).rejects.toThrow("attempt history failed");
  });
});
