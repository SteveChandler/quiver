BEGIN;

-- Issue #1623: tide_station_prediction_coverage probes tide_station_predictions
-- once per NOAA station (~3,300 index probes per read, two reads per cron run)
-- and the hourly cron hit the 8 s statement timeout.
--
-- Additive, DDL only. The backfill is in 20261203160100. Nothing here locks an
-- existing table for longer than the catalog change itself.
SET LOCAL lock_timeout = '3s';

-- Latest stored tide_station_predictions.ts per station. Written by
-- /api/cron/tide-stations/predictions right after its prediction upserts.
-- Kept apart from tide_station_prediction_attempts so retry and backoff
-- (attempted_at, outcome, never_attempted) keep their meaning.
CREATE TABLE IF NOT EXISTS public.tide_station_prediction_coverage_ends (
  station_id text PRIMARY KEY REFERENCES public.tide_stations(id) ON DELETE CASCADE,
  coverage_end timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tide_station_prediction_coverage_ends ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tide_station_prediction_coverage_ends FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.tide_station_prediction_coverage_ends TO service_role;

-- Monotonic: an overlapping cron run or a re-run backfill can never lower it.
-- coverage_end is NOT NULL, so a NULL can never replace a value.
CREATE OR REPLACE FUNCTION public.tide_station_prediction_coverage_ends_keep_latest()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.coverage_end := GREATEST(OLD.coverage_end, NEW.coverage_end);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tide_station_prediction_coverage_ends_keep_latest() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tide_station_prediction_coverage_ends_keep_latest
  ON public.tide_station_prediction_coverage_ends;
CREATE TRIGGER tide_station_prediction_coverage_ends_keep_latest
  BEFORE UPDATE ON public.tide_station_prediction_coverage_ends
  FOR EACH ROW EXECUTE FUNCTION public.tide_station_prediction_coverage_ends_keep_latest();

-- Service-role-only queue with the same columns as tide_station_prediction_coverage.
-- A station without a coverage_ends row (not backfilled yet, or predictions
-- written before this migration) falls back to one PK probe, so the view always
-- agrees with the old one. The probe is gated by a one-time filter on
-- c.station_id IS NULL, so it runs only for those stations, once per row.
CREATE OR REPLACE VIEW public.tide_station_prediction_coverage_v2
WITH (security_invoker = true) AS
SELECT s.id, s.source_station_id, s.station_kind,
  COALESCE(c.coverage_end, probe.ts) AS coverage_end,
  a.attempted_at, a.outcome, a.station_id IS NULL AS never_attempted
FROM public.tide_stations AS s
LEFT JOIN public.tide_station_prediction_coverage_ends AS c ON c.station_id = s.id
LEFT JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE c.station_id IS NULL AND p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS probe ON true
LEFT JOIN public.tide_station_prediction_attempts AS a ON a.station_id = s.id
WHERE s.source = 'noaa' AND s.active;

REVOKE ALL ON public.tide_station_prediction_coverage_v2 FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tide_station_prediction_coverage_v2 TO service_role;

COMMIT;
