export const FAIR_ACTION_PHRASES = ["Could be fun", "Fair shot", "Decent shot"] as const;

export interface FairActionIdentity {
  beachId?: string | null;
  instantIso?: string | null;
}

/**
 * The UTC hour at which the surf day rolls over. 07:00 UTC is dark at
 * every beach from UTC-4 to UTC-10 all year (05:48-08:30 UTC), so each daylight
 * instant keys on its beach's local date. At 11:00 UTC, dawn on the East Coast
 * and in Puerto Rico keyed on the day before. A beach east of UTC-4 or west of
 * UTC-10 needs the beach's local date instead. Native mirrors this value.
 */
const FAIR_SURF_DAY_ROLLOVER_HOURS = 7;

/** One phrase per beach and surf day, on every surface. */
export function fairActionPhrase({ beachId, instantIso }: FairActionIdentity = {}): string {
  const instantMs = Date.parse(instantIso ?? "");
  if (!beachId || !Number.isFinite(instantMs)) return FAIR_ACTION_PHRASES[0];

  const surfDate = new Date(instantMs - FAIR_SURF_DAY_ROLLOVER_HOURS * 60 * 60 * 1000).toISOString().slice(0, 10);
  const bytes = new TextEncoder().encode(`${beachId}|${surfDate}`);
  let hash = 2166136261;
  for (const byte of bytes) {
    hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  }
  return FAIR_ACTION_PHRASES[hash % FAIR_ACTION_PHRASES.length];
}
