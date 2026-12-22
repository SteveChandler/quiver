import { z } from "zod";

export const MAJOR_SWELL_NOTIFICATION_SCHEMA_VERSION =
  "major-swell-notification.v1" as const;

const instantSchema = z.string().datetime({ offset: true });
export const majorSwellSurfWindowReasonSchema = z.enum([
  "high_tide_outside_preference", "low_tide_outside_preference",
  "better_tide_before_peak", "better_tide_after_peak",
  "tide_data_unavailable", "no_overlap_with_usable_swell",
]);
export const majorSwellSurfWindowSchema = z.object({
  state: z.enum(["recommended", "no_suitable_window", "insufficient_tide_evidence"]),
  start: instantSchema.nullable(),
  end: instantSchema.nullable(),
  local_date: z.string().date().nullable(),
  timezone: z.string().min(1).nullable(),
  reasons: z.array(majorSwellSurfWindowReasonSchema),
}).strict();
const cohortsSchema = z.array(
  z.enum(["beginner", "intermediate", "unknown"]),
);
const enforcementSchema = z.object({
  hold_id: z.string().uuid(),
  hold_record_id: z.string().uuid(),
  hold_valid_until: instantSchema,
}).strict();
const rankedBeachSchema = z.object({
  beach_id: z.string().uuid(),
  beach_name: z.string().min(1),
  rank: z.number().int().min(1).max(3),
  forecast_at: instantSchema.optional(),
}).strict();

const baseSchema = z.object({
  schema_version: z.literal(MAJOR_SWELL_NOTIFICATION_SCHEMA_VERSION),
  anchor_source: z.enum(["location", "home", "none"]).optional(),
  beach_id: z.string().uuid(),
  beach_slug: z.string().min(1).optional(),
  beach_name: z.string().min(1),
  awareness_severity: z.enum(["significant", "major"]),
  would_suppress_cohorts: cohortsSchema,
  title: z.string().min(1),
  body: z.string().min(1),
  beaches: z.array(rankedBeachSchema).min(1).max(3).optional(),
  surf_window: majorSwellSurfWindowSchema.optional(),
  rarity: z.string().min(1).optional(),
  event_key: z.string().min(1).optional(),
  title_id: z.string().min(1).optional(),
  // Follow-ups for the same swell. An absent kind means 'coming' (the first alert).
  kind: z.enum(["coming", "bigger", "smaller", "moved", "dropped", "arrived"]).optional(),
  share_url: z.string().url().optional(),
  // What this user was last told; only on follow-ups.
  previous_peak_height_ft: z.number().positive().optional(),
  previous_peak_date: z.string().date().optional(),
  // Only while the swell_story_push switch is on: the region swell the push named (on a match) and where its text came from.
  region_event_key: z.string().min(1).optional(),
  story_key: z.string().min(1).optional(),
  body_source: z.enum(["written", "code", "template"]).optional(),
  // The surfer's local date at send: the worker's one-surf-push-a-day slot key, shared with the Daily Call.
  alert_date: z.string().date().optional(),
});

const physicalEventSchema = {
  event_start_date: z.string().date(),
  peak_date: z.string().date(),
  peak_height_ft: z.number().positive(),
  peak_period_s: z.number().positive(),
  forecast_at: instantSchema,
};

const shadowFields = {
  awareness_mode: z.literal("shadow"),
  automation_enabled: z.literal(false),
  enforcement: z.null(),
};

const enforceFields = {
  awareness_mode: z.literal("enforce"),
  automation_enabled: z.literal(true),
  enforcement: enforcementSchema,
};

const officialEvidenceReferenceSchema = z.string().regex(
  /^official:(?:rip_current_risks|nws_alert):.+$/,
);
const officialEvidenceReferencesSchema = z
  .array(officialEvidenceReferenceSchema)
  .min(1);

const forecastTrendSchema = baseSchema.extend({
  ...physicalEventSchema,
  ...shadowFields,
  awareness_signal: z.literal("forecast_trend"),
  official_evidence_refs: z.array(z.string().min(1)).length(0),
}).strict();

const officialAdvisorySchema = baseSchema.extend({
  event_start_date: z.null(),
  peak_date: z.null(),
  peak_height_ft: z.null(),
  peak_period_s: z.null(),
  forecast_at: z.null(),
  ...shadowFields,
  awareness_signal: z.literal("official_advisory"),
  official_evidence_refs: officialEvidenceReferencesSchema,
}).strict();

const officialAdvisoryEnforceSchema = baseSchema.extend({
  event_start_date: z.null(),
  peak_date: z.null(),
  peak_height_ft: z.null(),
  peak_period_s: z.null(),
  forecast_at: z.null(),
  ...enforceFields,
  awareness_signal: z.literal("official_advisory"),
  official_evidence_refs: officialEvidenceReferencesSchema,
}).strict();

const corroboratedShadowSchema = baseSchema.extend({
  ...physicalEventSchema,
  ...shadowFields,
  awareness_signal: z.literal("corroborated"),
  official_evidence_refs: officialEvidenceReferencesSchema,
}).strict();

const corroboratedEnforceSchema = baseSchema.extend({
  ...physicalEventSchema,
  ...enforceFields,
  awareness_signal: z.literal("corroborated"),
  official_evidence_refs: officialEvidenceReferencesSchema,
}).strict();

export const majorSwellNotificationPayloadSchema = z.union([
  forecastTrendSchema,
  officialAdvisorySchema,
  officialAdvisoryEnforceSchema,
  corroboratedShadowSchema,
  corroboratedEnforceSchema,
]);

export type MajorSwellNotificationPayload = z.infer<
  typeof majorSwellNotificationPayloadSchema
>;

const legacyForecastTrendSchema = z.object({
  schema_version: z.undefined().optional(),
  beach_id: z.string().min(1),
  beach_slug: z.string().min(1).optional(),
  beach_name: z.string().min(1),
  event_start_date: z.string().date(),
  peak_date: z.string().date(),
  peak_height_ft: z.number().positive(),
  peak_period_s: z.number().positive(),
  forecast_at: instantSchema,
  awareness_mode: z.literal("shadow"),
  automation_enabled: z.literal(false).optional(),
  awareness_signal: z.literal("forecast_trend"),
  awareness_severity: z.enum(["significant", "major"]),
  official_evidence_refs: z.array(z.string()).optional(),
  would_suppress_cohorts: cohortsSchema.optional(),
  title: z.string().min(1),
  body: z.string().min(1),
});

export function parseMajorSwellNotificationPayload(
  value: unknown,
): MajorSwellNotificationPayload {
  const current = majorSwellNotificationPayloadSchema.safeParse(value);
  if (current.success) return current.data;

  const legacy = legacyForecastTrendSchema.parse(value);
  return forecastTrendSchema.parse({
    ...legacy,
    schema_version: MAJOR_SWELL_NOTIFICATION_SCHEMA_VERSION,
    automation_enabled: false,
    official_evidence_refs: [],
    would_suppress_cohorts:
      legacy.would_suppress_cohorts ??
      ["beginner", "intermediate", "unknown"],
    enforcement: null,
  });
}
