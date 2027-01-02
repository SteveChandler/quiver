import type { SupabaseClient } from "@supabase/supabase-js";
import { orderSizeClasses, SMALL_DAYS, type SizeClass } from "@/lib/domains/rideability";
import { chunk as splitIntoChunks } from "@/lib/utils/chunk";

/**
 * A surfer likes small days once they have rated at least three sessions of 2 ft or less and
 * those average 3.5 stars or more. Going is not enough: in the sessions checked on 2027-01-01,
 * advanced surfers who went often in small surf averaged 2.5 stars there.
 */
const SMALL_DAY_MAX_FT = 2;
const MIN_SMALL_SESSIONS = 3;
const MIN_AVERAGE_RATING = 3.5;
/** The same 12 months the match scorer reads. */
const HISTORY_MS = 365 * 24 * 60 * 60 * 1000;
// Small chunks keep the `in()` URL short; paging gets past the PostgREST row cap.
const USER_CHUNK_SIZE = 100;
const ROW_PAGE_SIZE = 1000;

export function ratingsShowSmallDays(ratings: readonly number[]): boolean {
  if (ratings.length < MIN_SMALL_SESSIONS) return false;
  return ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length >= MIN_AVERAGE_RATING;
}

/** The surfers whose own sessions show they like small days. A failed read leaves those users out. */
export async function fetchSmallDaySurfers(
  supabase: Pick<SupabaseClient, "from">,
  userIds: readonly string[],
  now = new Date(),
): Promise<Set<string>> {
  const surfers = new Set<string>();
  for (const chunk of splitIntoChunks([...new Set(userIds)], USER_CHUNK_SIZE)) {
    try {
      const ratings = new Map<string, number[]>();
      for (let from = 0; ; from += ROW_PAGE_SIZE) {
        const { data, error } = await supabase
          .from("sessions")
          .select("id, user_id, rating")
          .in("user_id", chunk)
          .eq("status", "completed")
          .is("deleted_at", null)
          .not("rating", "is", null)
          .gt("wave_height_ft", 0)
          .lte("wave_height_ft", SMALL_DAY_MAX_FT)
          .gte("arrival_time", new Date(now.getTime() - HISTORY_MS).toISOString())
          .order("id")
          .range(from, from + ROW_PAGE_SIZE - 1);
        if (error) throw new Error(error.message);
        const rows = (data ?? []) as Array<{ user_id: string; rating: number }>;
        for (const row of rows) ratings.set(row.user_id, [...(ratings.get(row.user_id) ?? []), row.rating]);
        if (rows.length < ROW_PAGE_SIZE) break;
      }
      for (const [userId, own] of ratings) if (ratingsShowSmallDays(own)) surfers.add(userId);
    } catch (error) {
      console.warn("[small-days] session read failed", error instanceof Error ? error.message : error);
    }
  }
  return surfers;
}

export function withSmallDays(sizeClasses: readonly SizeClass[], likes: boolean): SizeClass[] {
  return likes ? orderSizeClasses([...sizeClasses, SMALL_DAYS]) : [...sizeClasses];
}
