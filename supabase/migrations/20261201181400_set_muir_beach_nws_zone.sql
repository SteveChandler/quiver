-- Muir Beach gets the NWS zone of its neighbors (Steven, 2026-12-01). The 20260903200000 catalog import set no
-- nws_forecast_zone or nws_office, so the seaside rip job gave it a derived level each day while Stinson Beach and
-- Bolinas (CAZ505) and Ocean Beach (CAZ006) got NWS alerts only. Adjacent beaches then showed different rip risk.
-- The pin is in the water, so api.weather.gov/zones?type=public returns no zone there; 300 m and 700 m inland it
-- returns CAZ505 (Coastal North Bay Including Point Reyes National Seashore), office MTR.
-- With the zone set, the rip job reads NWS products for Muir Beach and swell alerts load NWS advisories for it.
-- Undo: UPDATE public.beaches SET nws_forecast_zone=NULL, nws_office=NULL WHERE id='f73cea3d-d7c7-57cf-b2d1-9a4370f75123';
BEGIN;

UPDATE public.beaches
SET nws_forecast_zone = 'CAZ505', nws_office = 'MTR'
WHERE id = 'f73cea3d-d7c7-57cf-b2d1-9a4370f75123'
  AND nws_forecast_zone IS NULL
  AND nws_office IS NULL;

DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n
  FROM public.beaches
  WHERE id = 'f73cea3d-d7c7-57cf-b2d1-9a4370f75123'
    AND nws_forecast_zone = 'CAZ505'
    AND nws_office = 'MTR';
  IF n <> 1 THEN
    RAISE EXCEPTION 'Muir Beach NWS zone not set: expected 1 row with CAZ505/MTR, found %', n;
  END IF;
END $$;

COMMIT;
