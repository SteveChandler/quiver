-- Learn each beach's best conditions from the surfers who were out there.
-- 1. sessions.swell_good / wind_good / tide_good: optional thumbs on Log Session's conditions block.
--    Each judges the conditions of that one session, so readers pair it with the session's own
--    captured swell, wind and tide.
-- 2. beach_tide_levels(): the usual low, high and extremes of each beach's own forecast tide. Tide
--    stages ("mid to high") only become feet against the same series the ratings read, because the
--    series' datum differs by source.
-- 3. beach_recommendation_calibration.best_swell_period_s_min / _max: the learned swell period, beside
--    the tide, wind and swell-direction columns the table already has.
-- Native builds retry a save without these columns until this lands.
-- Rollback: DROP FUNCTION public.beach_tide_levels();
--   ALTER TABLE public.sessions DROP COLUMN swell_good, DROP COLUMN wind_good, DROP COLUMN tide_good;
--   ALTER TABLE public.beach_recommendation_calibration
--     DROP COLUMN best_swell_period_s_min, DROP COLUMN best_swell_period_s_max;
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
