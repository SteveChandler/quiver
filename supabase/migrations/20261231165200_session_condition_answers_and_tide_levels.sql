-- Learn each beach's best conditions from the surfers who were out there.
-- 1. sessions.swell_good / wind_good / tide_good: optional thumbs on Log Session's conditions block.
--    Each judges the conditions of that one session, so readers pair it with the session's own
--    captured swell, wind and tide.
-- 2. beach_tide_levels(): the usual low, high and extremes of each beach's own forecast tide. Tide
--    stages ("mid to high") only become feet against the same series the ratings read, because the
--    series' datum differs by source.
-- 3. beach_recommendation_calibration.best_swell_period_s_min / _max: the learned swell period, beside
--    the tide, wind and swell-direction columns the table already has.
-- 4. beaches.learned_conditions: what the daily job learned, read by ratings and windows ahead of the
--    beach's own columns, which never change. get_bulk_forecast_decision_context returns it so map
--    ratings match the beach page; the rest of that function is unchanged.
-- Native builds retry a save without these columns until this lands.
-- Rollback: DROP FUNCTION public.beach_tide_levels();
--   ALTER TABLE public.sessions DROP COLUMN swell_good, DROP COLUMN wind_good, DROP COLUMN tide_good;
--   ALTER TABLE public.beach_recommendation_calibration
--     DROP COLUMN best_swell_period_s_min, DROP COLUMN best_swell_period_s_max;
--   Re-create get_bulk_forecast_decision_context from 20261028123624_board_soft_retire.sql, then
--   ALTER TABLE public.beaches DROP COLUMN learned_conditions;
BEGIN;

ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS swell_good boolean,
  ADD COLUMN IF NOT EXISTS wind_good boolean,
  ADD COLUMN IF NOT EXISTS tide_good boolean;

COMMENT ON COLUMN public.sessions.swell_good IS
  'Optional: the surfer called this session''s swell good (true) or not good (false) for the beach. NULL = not answered.';
COMMENT ON COLUMN public.sessions.wind_good IS
  'Optional: the surfer called this session''s wind good (true) or not good (false) for the beach. NULL = not answered.';
COMMENT ON COLUMN public.sessions.tide_good IS
  'Optional: the surfer called this session''s tide good (true) or not good (false) for the beach. NULL = not answered.';

-- Restated per column, as for wave_height_min_ft, so a later table-level revoke cannot drop them.
GRANT SELECT (swell_good, wind_good, tide_good),
      INSERT (swell_good, wind_good, tide_good),
      UPDATE (swell_good, wind_good, tide_good)
  ON public.sessions TO authenticated;

ALTER TABLE public.beach_recommendation_calibration
  ADD COLUMN IF NOT EXISTS best_swell_period_s_min numeric,
  ADD COLUMN IF NOT EXISTS best_swell_period_s_max numeric;

COMMENT ON COLUMN public.beach_recommendation_calibration.best_swell_period_s_min IS
  'Shortest swell period (seconds) that works best at the beach. NULL = no lower limit, or nothing learned.';
COMMENT ON COLUMN public.beach_recommendation_calibration.best_swell_period_s_max IS
  'Longest swell period (seconds) that works best at the beach. NULL = no upper limit, or nothing learned.';

ALTER TABLE public.beaches ADD COLUMN IF NOT EXISTS learned_conditions jsonb;

COMMENT ON COLUMN public.beaches.learned_conditions IS
  'Tide, wind and swell settings learned from surfers'' sessions, written daily by /api/cron/learn-beach-conditions. NULL = use the beach''s own columns.';

CREATE OR REPLACE FUNCTION "public"."get_bulk_forecast_decision_context"("p_user_id" "uuid", "p_beach_ids" "uuid"[], "p_slots" "jsonb", "p_start" "date", "p_end" "date") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
WITH runs AS MATERIALIZED (
  (SELECT r.* FROM public.county_beach_advisory_runs r
    WHERE source_identifier = 'county-san-diego-dehq-sdbeachinfo'
    ORDER BY fetched_at DESC LIMIT 1)
  UNION
  (SELECT r.* FROM public.county_beach_advisory_runs r
    WHERE source_identifier = 'county-san-diego-dehq-sdbeachinfo' AND status = 'completed'
    ORDER BY fetched_at DESC LIMIT 1)
)
SELECT jsonb_build_object(
  'beaches', (SELECT coalesce(jsonb_agg(to_jsonb(b)), '[]') FROM (
    SELECT id, name, slug, lat, lon,
      city, state, country, region, timezone,
      break_type, skill_level, cdip_station, cdip_eligible, wind_offshore_deg,
      wind_offshore_tol_deg, wind_cross_shore_ok_kt, wind_onshore_bad_kt, swell_window_center_deg, swell_window_halfwidth_deg,
      swell_access_factors, wind_exposure_factors, preferred_tide_direction, preferred_tide_ft_min, preferred_tide_ft_max,
      tide_direction_sensitivity, preference_model, features, hazards, average_rating,
      review_count, shoaling_factors, learned_conditions FROM public.beaches
    WHERE id = ANY(p_beach_ids) AND (NOT coalesce(is_private, false) OR owner_id = p_user_id)) b),
  'profile', (SELECT jsonb_build_object('experience_level',experience_level) FROM public.profiles WHERE id=p_user_id),
  'boards', (SELECT coalesce(jsonb_agg(jsonb_build_object('board_type',board_type)), '[]') FROM public.boards WHERE user_id=p_user_id AND retired_at IS NULL),
  'sun_times', (SELECT coalesce(jsonb_agg(jsonb_build_object('beach_id',beach_id,
    'sunrise_utc',sunrise_utc,'sunset_utc',sunset_utc) ORDER BY sunrise_utc), '[]')
    FROM public.sun_times WHERE beach_id=ANY(p_beach_ids) AND date BETWEEN p_start AND p_end),
  'personalization', CASE WHEN p_user_id IS NOT NULL THEN
    public.get_week_scout_personalization(p_user_id,p_beach_ids,p_slots) ELSE NULL END,
  'water_quality', jsonb_build_object(
    'beach_water_quality', (SELECT coalesce(jsonb_agg(to_jsonb(w)), '[]') FROM public.beach_water_quality w WHERE beach_id=ANY(p_beach_ids)),
    'water_quality_held_beaches', (SELECT coalesce(jsonb_agg(to_jsonb(w)), '[]') FROM public.water_quality_held_beaches w WHERE beach_id=ANY(p_beach_ids)),
    'county_beach_advisory_runs', (SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]') FROM runs r),
    'county_beach_advisories', (SELECT coalesce(jsonb_agg(to_jsonb(a)), '[]') FROM public.county_beach_advisories a
      WHERE run_id IN (SELECT id FROM runs) AND beach_id=ANY(p_beach_ids))
  )
);
$$;

CREATE OR REPLACE FUNCTION public.beach_tide_levels()
RETURNS TABLE (beach_id uuid, min_ft numeric, low_ft numeric, high_ft numeric, max_ft numeric, samples integer)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH heights AS (
    SELECT f.beach_id, substring(f.tide_height FROM '-?[0-9]+(?:\.[0-9]+)?')::numeric AS ft
    FROM public.enhanced_forecasts f
    WHERE f.forecast_at >= now()
      AND f.forecast_at < now() + interval '14 days'
      AND f.tide_height ~ '[0-9]'
  )
  SELECT
    h.beach_id,
    min(h.ft),
    percentile_cont(0.1) WITHIN GROUP (ORDER BY h.ft)::numeric,
    percentile_cont(0.9) WITHIN GROUP (ORDER BY h.ft)::numeric,
    max(h.ft),
    count(*)::integer
  FROM heights h
  GROUP BY h.beach_id
$$;

REVOKE ALL ON FUNCTION public.beach_tide_levels() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.beach_tide_levels() TO service_role;

COMMIT;
