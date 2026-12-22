-- Preserve current HRRR provenance when the full forecast refresh runs (#1834).
-- The forecast sync upserts whole rows. It overwrote fresh HRRR wind with NWS
-- values and left the old wind_model_run_at. This trigger decides ownership
-- inside the row write, so it holds under any write order or row-lock wait.
--
-- HRRR_FRESHNESS_MINUTES in Seaside is 210 minutes; the valid-time check
-- separately bounds forecast hours to the HRRR extractor horizon (1 through 18).
--
-- A write whose wind_source is not HRRR:
--   * keeps the stored HRRR wind (speed, direction, deg, source, run time) when
--     the stored row is HRRR, has a model run time, and is eligible;
--   * otherwise lands as written, and wind_model_run_at is cleared, so a model
--     time never accompanies a foreign source.
-- HRRR writes (wind_source = 'HRRR') pass through unchanged.
-- Effects: row trigger on every enhanced_forecasts insert/update (cheap, no
-- queries). bulk_update_hrrr_wind and update_open_meteo_wind_for_beach are
-- unchanged; the second never touches HRRR rows.
-- Rollback: DROP TRIGGER enhanced_forecasts_wind_ownership ON public.enhanced_forecasts;
--           DROP FUNCTION public.enhanced_forecasts_wind_ownership();
-- No data change; no backfill.
BEGIN;

CREATE OR REPLACE FUNCTION public.enhanced_forecasts_wind_ownership()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.wind_source IS NOT DISTINCT FROM 'HRRR' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.wind_source = 'HRRR'
     AND OLD.forecast_at = NEW.forecast_at
     AND OLD.beach_id = NEW.beach_id
     AND OLD.wind_model_run_at > statement_timestamp() - interval '210 minutes'
     AND OLD.wind_model_run_at <= statement_timestamp()
     AND NULLIF(btrim(OLD.wind_speed), '') IS NOT NULL
     AND NULLIF(btrim(OLD.wind_direction), '') IS NOT NULL
     AND OLD.wind_direction_deg >= 0 AND OLD.wind_direction_deg <= 360
     AND NEW.forecast_at >= OLD.wind_model_run_at + interval '1 hour'
     AND NEW.forecast_at <  OLD.wind_model_run_at + interval '19 hours'
  THEN
    NEW.wind_speed := OLD.wind_speed;
    NEW.wind_direction := OLD.wind_direction;
    NEW.wind_direction_deg := OLD.wind_direction_deg;
    NEW.wind_source := OLD.wind_source;
    NEW.wind_model_run_at := OLD.wind_model_run_at;
    RETURN NEW;
  END IF;

  NEW.wind_model_run_at := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enhanced_forecasts_wind_ownership ON public.enhanced_forecasts;
CREATE TRIGGER enhanced_forecasts_wind_ownership
  BEFORE INSERT OR UPDATE ON public.enhanced_forecasts
  FOR EACH ROW EXECUTE FUNCTION public.enhanced_forecasts_wind_ownership();

COMMIT;
