import { isHandoffBeachSlug } from "@/lib/app-store/beach-app-handoff";
import type { HandoffBeach } from "@/lib/seo/funnel-beach-handoff";
import { getBeachesBySlugFromDb } from "@/lib/services/beach-query-service";

/**
 * One public beach with exactly this slug, or null. A failed lookup, a missing
 * or private beach, and a duplicate slug all return null, so the caller keeps
 * browsing instead of sending the visitor to a beach it cannot confirm.
 */
export async function resolveHandoffBeach(
  slug: string | null | undefined,
): Promise<HandoffBeach | null> {
  if (!isHandoffBeachSlug(slug)) return null;

  const result = await getBeachesBySlugFromDb(slug);
  if (!result.success) return null;

  const matches = (result.data ?? []).filter((beach) => beach.slug === slug);
  if (matches.length !== 1) return null;

  const name = matches[0].name?.trim();
  return name ? { slug, name } : null;
}
