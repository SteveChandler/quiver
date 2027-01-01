import type { SupabaseClient } from "@supabase/supabase-js";
import type { SizeClass } from "@/lib/domains/rideability";
import { isSkillAwareGoChecksOn, ratingExperience } from "@/lib/flags/skill-aware-go-checks";
import { fetchSizeClassesByUser } from "@/lib/profile/board-classes";
import type { Database } from "@/types/database.generated";
import type { AlertSurfer } from "./rate-alert-hour";

/** Saved boards and small days, for the surfers the go checks rate that way in the other pushes. */
export async function fetchAlertSizeClasses(
  supabase: SupabaseClient<Database>,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, SizeClass[]>> {
  const covered = userIds.filter((userId) => isSkillAwareGoChecksOn(userId));
  return covered.length > 0 ? fetchSizeClassesByUser(supabase, covered) : new Map();
}

export function alertSurferFor(
  userId: string,
  experienceLevel: string | null,
  sizeClassesByUser: ReadonlyMap<string, SizeClass[]>,
): AlertSurfer {
  return {
    skillLevel: ratingExperience(experienceLevel, isSkillAwareGoChecksOn(userId)),
    sizeClasses: sizeClassesByUser.get(userId) ?? null,
  };
}
