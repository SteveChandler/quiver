BEGIN;

-- Issue #1623: the hourly predictions cron read tide_station_prediction_coverage,
-- which probes tide_station_predictions once per NOAA station (~3,300 index
-- probes per read, twice per run) and hit the 8 s statement timeout.
-- Additive: store each station's latest stored prediction time on its attempt
-- row (the cron is the only writer of predictions) and read it from a new view
-- that never touches tide_station_predictions. The old view stays until the
-- new cron code is live; drop it in a later contract migration.

ALTER TABLE public.tide_station_prediction_attempts
  ADD COLUMN IF NOT EXISTS coverage_end timestamptz;

COMMENT ON COLUMN public.tide_station_prediction_attempts.coverage_end IS
  'Latest stored tide_station_predictions.ts for the station, written by /api/cron/tide-stations/predictions. NULL when nothing is stored.';

-- One-time backfill from the stored rows (one pass over the predictions PK).
UPDATE public.tide_station_prediction_attempts AS a
SET coverage_end = latest.coverage_end
FROM (
  SELECT station_id, max(ts) AS coverage_end
  FROM public.tide_station_predictions
  GROUP BY station_id
) AS latest
WHERE latest.station_id = a.station_id
  AND a.coverage_end IS DISTINCT FROM latest.coverage_end;

-- Service-role-only queue: same columns as tide_station_prediction_coverage,
-- read from the two small tables only.
CREATE OR REPLACE VIEW public.tide_station_prediction_coverage_v2
WITH (security_invoker = true) AS
SELECT s.id, s.source_station_id, s.station_kind, a.coverage_end,
  a.attempted_at, a.outcome, a.station_id IS NULL AS never_attempted
FROM public.tide_stations AS s
LEFT JOIN public.tide_station_prediction_attempts AS a ON a.station_id = s.id
WHERE s.source = 'noaa' AND s.active;

REVOKE ALL ON public.tide_station_prediction_coverage_v2 FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tide_station_prediction_coverage_v2 TO service_role;

COMMIT;
