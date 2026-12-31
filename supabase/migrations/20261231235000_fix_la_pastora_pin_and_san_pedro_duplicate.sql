-- La Pastora and Playa San Pedro (Todos Santos, Baja California Sur).
--
-- 1. La Pastora's pin was about 6 km too far north. Two independent local maps
--    put it at 23.48771, -110.27247 (todossantosmap.com) and 23.48577, -110.27525
--    (surfnerd.com). The new pin is the shoreline bend between them.
-- 2. "Playa San Pedro" is another name for Playa Las Palmas, at km 57 of Highway 19
--    south of Todos Santos (cabosanlucasbeaches.com, OpenStreetMap). The
--    catalog already has Las Palmas, so the San Pedro row is a duplicate.
--
-- The delete stops if the duplicate has rows in any table other than the
-- generated or anonymous ones listed below. Safe to run again.

BEGIN;

DO $$
DECLARE
  la_pastora constant uuid := 'aad65c42-a9f4-5104-807b-801a6524014c';
  duplicate constant uuid := '4d0d90ab-8b06-5f06-8adc-9561cf1afa1f';
  las_palmas constant uuid := '10f5842d-a2f5-5c44-b1e3-b5ca92ea9c58';
  new_lat constant double precision := 23.4868;
  new_lon constant double precision := -110.2742;
  current_lat double precision;
  current_lon double precision;
  reference record;
  row_total bigint;
BEGIN
  SELECT lat, lon INTO STRICT current_lat, current_lon
  FROM public.beaches
  WHERE id = la_pastora AND slug = 'la-pastora'
  FOR UPDATE;

  IF (current_lat, current_lon) = (23.530544::double precision, -110.301476::double precision) THEN
    INSERT INTO public.beach_coordinate_corrections
      (beach_id, slug, old_lat, old_lon, new_lat, new_lon, reason)
    VALUES
      (la_pastora, 'la-pastora', current_lat, current_lon, new_lat, new_lon,
       'la-pastora-2026-12-31: pin was about 6 km north of the break on two local maps');

    UPDATE public.beaches SET lat = new_lat, lon = new_lon WHERE id = la_pastora;
  ELSIF (current_lat, current_lon) <> (new_lat, new_lon) THEN
    RAISE EXCEPTION 'La Pastora coordinates changed unexpectedly: lat=%, lon=%', current_lat, current_lon;
  END IF;

  PERFORM 1 FROM public.beaches WHERE id = duplicate FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.beaches
    WHERE id = las_palmas AND slug = 'playa-las-palmas-palm-beach' AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Playa Las Palmas is missing, so its duplicate must stay';
  END IF;

  FOR reference IN
    SELECT c.table_name, c.column_name
    FROM information_schema.columns AS c
    JOIN information_schema.tables AS t USING (table_schema, table_name)
    WHERE c.table_schema = 'public'
      AND t.table_type = 'BASE TABLE'
      AND c.data_type = 'uuid'
      AND (c.column_name LIKE '%beach\_id' OR c.column_name IN ('spot_id', 'favorite_spot_id', 'source_point_id'))
      AND c.table_name NOT IN (
        'beach_photos',
        'beach_traffic_weights',
        'enhanced_forecasts',
        'ml_predictions_log',
        'rip_current_risks',
        'sun_times',
        'swell_event_forecast_snapshots',
        'tide_forecasts',
        'user_events'
      )
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %I = $1', reference.table_name, reference.column_name)
    INTO row_total
    USING duplicate;

    IF row_total > 0 THEN
      RAISE EXCEPTION 'Playa San Pedro has % rows in %.%', row_total, reference.table_name, reference.column_name;
    END IF;
  END LOOP;

  UPDATE public.user_events SET beach_id = las_palmas WHERE beach_id = duplicate;
  -- This table has no ON DELETE rule. The other listed tables cascade.
  DELETE FROM public.enhanced_forecasts WHERE beach_id = duplicate;
  DELETE FROM public.beaches WHERE id = duplicate AND slug = 'playa-san-pedro';
END
$$;

COMMIT;

-- ROLLBACK (manual):
-- - Pin: set lat and lon from old_lat and old_lon in beach_coordinate_corrections
--   where reason starts with 'la-pastora-2026-12-31'.
-- - Playa San Pedro: restore its row from the backup taken before this migration.
