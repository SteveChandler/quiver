\set ON_ERROR_STOP on
-- Disposable local PostgreSQL only. This fixture creates roles and a minimal beaches table.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE public.beaches (id uuid PRIMARY KEY);
INSERT INTO public.beaches VALUES ('00000000-0000-4000-8000-000000000001');
\ir ../migrations/20261222142527_create_hrrr_hourly_wind_snapshots.sql
BEGIN;
DO $$
BEGIN
  ASSERT NOT has_table_privilege('anon','public.hrrr_hourly_wind_snapshots','SELECT');
  ASSERT NOT has_function_privilege('authenticated','public.store_hrrr_hourly_wind_snapshots(jsonb)','EXECUTE');
END
$$;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  beach uuid := '00000000-0000-4000-8000-000000000001';
  model timestamptz := date_trunc('hour', now()) - interval '2 hours';
  data jsonb := jsonb_build_object('beach_id', beach, 'model_run_at', model,
     'speed_ms', array[1,2,3,4,5,6], 'direction_from_deg', array[0,90,180,270,359.9,1]);
  receipt timestamptz;
BEGIN
  ASSERT public.store_hrrr_hourly_wind_snapshots(jsonb_build_array(data)) = 1;
  SELECT received_at INTO STRICT receipt FROM public.hrrr_hourly_wind_snapshots WHERE beach_id=beach;
  ASSERT receipt >= model;
  ASSERT public.store_hrrr_hourly_wind_snapshots(jsonb_build_array(data)) = 0;
  ASSERT public.store_hrrr_hourly_wind_snapshots(jsonb_build_array(data ||
     jsonb_build_object('model_run_at',model-interval '1 hour'))) = 0;
  ASSERT (SELECT received_at=receipt AND speed_ms[2]=2 FROM public.hrrr_hourly_wind_snapshots WHERE beach_id=beach);
  ASSERT public.store_hrrr_hourly_wind_snapshots(jsonb_build_array(data ||
     jsonb_build_object('model_run_at',model+interval '1 hour'))) = 1;
  ASSERT (SELECT count(*)=1 AND max(model_run_at)=model+interval '1 hour' FROM public.hrrr_hourly_wind_snapshots);
  BEGIN
    PERFORM public.store_hrrr_hourly_wind_snapshots(jsonb_build_array(data || '{"speed_ms":[1,2,3]}'::jsonb));
    RAISE EXCEPTION 'partial run accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.store_hrrr_hourly_wind_snapshots(jsonb_build_array(data || '{"direction_from_deg":[0,90,null,1,4,8]}'::jsonb));
    RAISE EXCEPTION 'missing true bearing accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;
ROLLBACK;
