/** @jest-environment node */
const mockResults: Record<string, { data: unknown; error: { message: string } | null }> = {};
jest.mock("@/lib/supabase/server", () => ({ createSupabaseServiceRoleClient: () => ({ from: (table: string) => {
  const result = Promise.resolve(mockResults[table]);
  const query = { select: () => query, eq: () => query, is: () => query, abortSignal: () => Object.assign(result, { maybeSingle: () => result }) };
  return query;
} }) }));
import { loadWelcomeContext } from "@/lib/email/welcome-context";

const args = { userId: "user", homeBeachId: "beach" };
beforeEach(() => {
  mockResults.beaches = { data: { name: "Doheny State Beach", short_name: null, slug: "doheny-state-beach" }, error: null };
  mockResults.boards = { data: [], error: null };
});

it("names the beach the way notifications do and sees no board", async () => {
  await expect(loadWelcomeContext(args)).resolves.toEqual({ beach: { name: "Doheny", slug: "doheny-state-beach" }, hasBoard: false });
});

it("counts a board the scorer can use, but not one saved as Other", async () => {
  mockResults.boards = { data: [{ board_type: "longboard" }], error: null };
  await expect(loadWelcomeContext(args)).resolves.toMatchObject({ hasBoard: true });
  mockResults.boards = { data: [{ board_type: "other" }], error: null };
  await expect(loadWelcomeContext(args)).resolves.toMatchObject({ hasBoard: false });
});

it("falls back without throwing when reads fail", async () => {
  mockResults.beaches = { data: null, error: { message: "down" } };
  mockResults.boards = { data: null, error: { message: "down" } };
  await expect(loadWelcomeContext(args)).resolves.toEqual({ beach: null, hasBoard: true });
});

it("reads nothing without a home beach", async () => {
  await expect(loadWelcomeContext({ userId: "user", homeBeachId: null })).resolves.toEqual({ beach: null, hasBoard: false });
});
