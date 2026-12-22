BEGIN;

-- A bounded, independent wind input. The six array positions have valid times
-- model_run_at + 1 ... 6 hours; each row is one complete HRRR run for a break.
CREATE TABLE public.hrrr_hourly_wind_snapshots (
  beach_id uuid PRIMARY KEY REFERENCES public.beaches(id) ON DELETE CASCADE,
  model_run_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  speed_ms real[] NOT NULL,
  direction_from_deg real[] NOT NULL,
  CHECK (isfinite(model_run_at) AND mod(extract(epoch FROM model_run_at), 3600) = 0),
  CHECK (isfinite(received_at) AND received_at >= model_run_at),
  CHECK (array_ndims(speed_ms) = 1 AND array_lower(speed_ms, 1) = 1
    AND cardinality(speed_ms) = 6 AND array_position(speed_ms, NULL) IS NULL
    AND 0 <= ALL(speed_ms) AND 100 >= ALL(speed_ms)),
  CHECK (array_ndims(direction_from_deg) = 1 AND array_lower(direction_from_deg, 1) = 1
    AND cardinality(direction_from_deg) = 6 AND array_position(direction_from_deg, NULL) IS NULL
    AND 0 <= ALL(direction_from_deg) AND 360 > ALL(direction_from_deg))
);
ALTER TABLE public.hrrr_hourly_wind_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hrrr_hourly_wind_snapshots FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.hrrr_hourly_wind_snapshots TO service_role;

CREATE FUNCTION public.store_hrrr_hourly_wind_snapshots(payload jsonb)
RETURNS integer
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH written AS (
    INSERT INTO public.hrrr_hourly_wind_snapshots AS snapshots
      (beach_id, model_run_at, speed_ms, direction_from_deg)
    SELECT r.beach_id, r.model_run_at, r.speed_ms, r.direction_from_deg
    FROM jsonb_to_recordset(payload) AS r(
      beach_id uuid, model_run_at timestamptz, speed_ms real[], direction_from_deg real[]
    )
    ORDER BY r.beach_id
    ON CONFLICT (beach_id) DO UPDATE SET
      model_run_at = EXCLUDED.model_run_at,
      received_at = EXCLUDED.received_at,
      speed_ms = EXCLUDED.speed_ms,
      direction_from_deg = EXCLUDED.direction_from_deg
    WHERE snapshots.model_run_at < EXCLUDED.model_run_at
    RETURNING 1
  )
  SELECT count(*)::integer FROM written;
$$;
REVOKE ALL ON FUNCTION public.store_hrrr_hourly_wind_snapshots(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_hrrr_hourly_wind_snapshots(jsonb) TO service_role;

COMMENT ON TABLE public.hrrr_hourly_wind_snapshots IS
  'Latest complete NOAA HRRR f01–f06 wind snapshot per break. Directions are wind-from bearings relative to true north. Reject stale model runs when reading. Same-run retries preserve the original database receipt time.';

COMMIT;
