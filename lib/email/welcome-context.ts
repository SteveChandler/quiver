import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { toBoardClasses } from "@/lib/profile/board-classes";
import { notificationBeachName } from "@/lib/notifications/copy/daily-call-copy";
import { createContextLogger } from "@/lib/logger";

// The read runs after the reservation (5 min), so a hung read must not outlive it.
const READ_TIMEOUT_MS = 8_000;
const log = createContextLogger("welcome-email");

export interface WelcomeContext {
  /** Null when the home beach could not be read; the email then says "your home beach". */
  beach: { name: string; slug: string } | null;
  /** True only when a saved board has a class the scorer uses. A failed read counts as true, so nobody is sent to add a board they already have. */
  hasBoard: boolean;
}

async function readBeach(beachId: string): Promise<WelcomeContext["beach"]> {
  const { data, error } = await createSupabaseServiceRoleClient().from("beaches")
    .select("name,short_name,slug").eq("id", beachId).eq("is_private", false).abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS)).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.slug ? { name: notificationBeachName(data), slug: data.slug } : null;
}

async function readHasBoard(userId: string): Promise<boolean> {
  const { data, error } = await createSupabaseServiceRoleClient().from("boards")
    .select("board_type").eq("user_id", userId).is("retired_at", null).abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
  if (error) throw new Error(error.message);
  return toBoardClasses((data ?? []).map((row) => row.board_type)).length > 0;
}

/** Reads what the "Good for who?" welcome needs. A failed read changes the wording or the link, never whether the email goes out. */
export async function loadWelcomeContext(args: { userId: string; homeBeachId: string | null }): Promise<WelcomeContext> {
  if (!args.homeBeachId) return { beach: null, hasBoard: false };
  const [beach, hasBoard] = await Promise.allSettled([readBeach(args.homeBeachId), readHasBoard(args.userId)]);
  if (beach.status === "rejected") log.warn("Welcome email beach read failed; naming no beach", { error: String(beach.reason) });
  if (hasBoard.status === "rejected") log.warn("Welcome email board read failed; linking to the beach", { error: String(hasBoard.reason) });
  return {
    beach: beach.status === "fulfilled" ? beach.value : null,
    hasBoard: hasBoard.status === "fulfilled" ? hasBoard.value : true,
  };
}
