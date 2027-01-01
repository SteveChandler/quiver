import type { SupabaseClient } from "@supabase/supabase-js";
import { BOARD_CLASSES, normalizeBoardClass, type BoardClass, type SizeClass } from "@/lib/domains/rideability";
import { fetchSmallDaySurfers, withSmallDays } from "@/lib/profile/small-days";
import type { Database } from "@/types/database.generated";
import { chunk as splitIntoChunks } from "@/lib/utils/chunk";

// Small chunks keep the `in()` URL short; paging gets past the PostgREST row cap.
const BOARD_USER_CHUNK_SIZE = 100;
const BOARD_ROW_PAGE_SIZE = 1000;

export function toBoardClasses(boardTypes: ReadonlyArray<string | null>): BoardClass[] {
  return Array.from(
    new Set(
      boardTypes
        .map((boardType) => normalizeBoardClass(boardType))
        .filter((boardClass): boardClass is BoardClass => boardClass !== null)
    )
  );
}

// Row order is not a real order (no ORDER BY, or a random uuid id). On a tied score the
// scorer keeps the first board, so go-check readers use this fixed class order.
export function orderBoardClasses(boardClasses: readonly BoardClass[]): BoardClass[] {
  const present = new Set(boardClasses);
  return BOARD_CLASSES.filter((boardClass) => present.has(boardClass));
}

export async function fetchUserBoardClasses(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<BoardClass[]> {
  const { data, error } = await supabase
    .from("boards")
    .select("board_type")
    .eq("user_id", userId)
    .is("retired_at", null);
  if (error || !Array.isArray(data)) return [];

  return toBoardClasses(data.map((row) => row.board_type));
}

async function fetchChunkBoardTypes(
  supabase: SupabaseClient<Database>,
  chunk: readonly string[]
): Promise<Map<string, Array<string | null>> | null> {
  const boardTypesByUser = new Map<string, Array<string | null>>(
    chunk.map((userId) => [userId, []])
  );

  for (let from = 0; ; from += BOARD_ROW_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("boards")
      .select("id, user_id, board_type")
      .in("user_id", [...chunk])
      .is("retired_at", null)
      .order("id")
      .range(from, from + BOARD_ROW_PAGE_SIZE - 1);
    if (error) {
      console.warn("[board-classes] batch read failed", error.message);
      return null;
    }

    const rows = data ?? [];
    for (const row of rows) {
      boardTypesByUser.get(row.user_id)?.push(row.board_type);
    }
    if (rows.length < BOARD_ROW_PAGE_SIZE) return boardTypesByUser;
  }
}

/** A surfer's board classes, plus SMALL_DAYS when their sessions earned it. */
export async function fetchUserSizeClasses(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<SizeClass[]> {
  const [boardClasses, smallDaySurfers] = await Promise.all([
    fetchUserBoardClasses(supabase, userId),
    fetchSmallDaySurfers(supabase, [userId]),
  ]);
  return withSmallDays(boardClasses, smallDaySurfers.has(userId));
}

export async function fetchSizeClassesByUser(
  supabase: SupabaseClient<Database>,
  userIds: readonly string[]
): Promise<Map<string, SizeClass[]>> {
  const ids = Array.from(new Set(userIds));
  const sizeClassesByUser = new Map<string, SizeClass[]>();
  const smallDaySurfers = await fetchSmallDaySurfers(supabase, ids);

  for (const chunk of splitIntoChunks(ids, BOARD_USER_CHUNK_SIZE)) {
    const boardTypesByUser = await fetchChunkBoardTypes(supabase, chunk);
    for (const userId of chunk) {
      sizeClassesByUser.set(userId, withSmallDays(
        orderBoardClasses(toBoardClasses(boardTypesByUser?.get(userId) ?? [])),
        smallDaySurfers.has(userId),
      ));
    }
  }

  return sizeClassesByUser;
}
