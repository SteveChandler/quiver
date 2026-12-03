-- Backfill for 20261203160000 (#1623). Fills or advances
-- tide_station_prediction_coverage_ends from the stored predictions.
--
-- No BEGIN/COMMIT on purpose: under psql (autocommit) each batch below commits
-- on its own, so a stop part-way keeps the finished batches. Every batch is
-- idempotent and never lowers a value (WHERE clause plus the keep-latest
-- trigger), so the file can be re-run to resume or to catch up after the cron
-- deploy. Each batch covers 1/8 of the stations (hashtext(id) & 7 bucket) and does one
-- PK probe (station_id, ts DESC) per station; it takes only row locks on the
-- new table and AccessShare on tide_station_predictions.
SET lock_timeout = '3s';
SET statement_timeout = '60s';

-- batch 1 of 8
INSERT INTO public.tide_station_prediction_coverage_ends AS c (station_id, coverage_end)
SELECT s.id, latest.ts
FROM public.tide_stations AS s
CROSS JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS latest
WHERE s.source = 'noaa' AND (hashtext(s.id) & 7) = 0
ON CONFLICT (station_id) DO UPDATE SET coverage_end = EXCLUDED.coverage_end
WHERE c.coverage_end < EXCLUDED.coverage_end;

-- batch 2 of 8
INSERT INTO public.tide_station_prediction_coverage_ends AS c (station_id, coverage_end)
SELECT s.id, latest.ts
FROM public.tide_stations AS s
CROSS JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS latest
WHERE s.source = 'noaa' AND (hashtext(s.id) & 7) = 1
ON CONFLICT (station_id) DO UPDATE SET coverage_end = EXCLUDED.coverage_end
WHERE c.coverage_end < EXCLUDED.coverage_end;

-- batch 3 of 8
INSERT INTO public.tide_station_prediction_coverage_ends AS c (station_id, coverage_end)
SELECT s.id, latest.ts
FROM public.tide_stations AS s
CROSS JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS latest
WHERE s.source = 'noaa' AND (hashtext(s.id) & 7) = 2
ON CONFLICT (station_id) DO UPDATE SET coverage_end = EXCLUDED.coverage_end
WHERE c.coverage_end < EXCLUDED.coverage_end;

-- batch 4 of 8
INSERT INTO public.tide_station_prediction_coverage_ends AS c (station_id, coverage_end)
SELECT s.id, latest.ts
FROM public.tide_stations AS s
CROSS JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS latest
WHERE s.source = 'noaa' AND (hashtext(s.id) & 7) = 3
ON CONFLICT (station_id) DO UPDATE SET coverage_end = EXCLUDED.coverage_end
WHERE c.coverage_end < EXCLUDED.coverage_end;

-- batch 5 of 8
INSERT INTO public.tide_station_prediction_coverage_ends AS c (station_id, coverage_end)
SELECT s.id, latest.ts
FROM public.tide_stations AS s
CROSS JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS latest
WHERE s.source = 'noaa' AND (hashtext(s.id) & 7) = 4
ON CONFLICT (station_id) DO UPDATE SET coverage_end = EXCLUDED.coverage_end
WHERE c.coverage_end < EXCLUDED.coverage_end;

-- batch 6 of 8
INSERT INTO public.tide_station_prediction_coverage_ends AS c (station_id, coverage_end)
SELECT s.id, latest.ts
FROM public.tide_stations AS s
CROSS JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS latest
WHERE s.source = 'noaa' AND (hashtext(s.id) & 7) = 5
ON CONFLICT (station_id) DO UPDATE SET coverage_end = EXCLUDED.coverage_end
WHERE c.coverage_end < EXCLUDED.coverage_end;

-- batch 7 of 8
INSERT INTO public.tide_station_prediction_coverage_ends AS c (station_id, coverage_end)
SELECT s.id, latest.ts
FROM public.tide_stations AS s
CROSS JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS latest
WHERE s.source = 'noaa' AND (hashtext(s.id) & 7) = 6
ON CONFLICT (station_id) DO UPDATE SET coverage_end = EXCLUDED.coverage_end
WHERE c.coverage_end < EXCLUDED.coverage_end;

-- batch 8 of 8
INSERT INTO public.tide_station_prediction_coverage_ends AS c (station_id, coverage_end)
SELECT s.id, latest.ts
FROM public.tide_stations AS s
CROSS JOIN LATERAL (
  SELECT p.ts FROM public.tide_station_predictions AS p
  WHERE p.station_id = s.id
  ORDER BY p.ts DESC LIMIT 1
) AS latest
WHERE s.source = 'noaa' AND (hashtext(s.id) & 7) = 7
ON CONFLICT (station_id) DO UPDATE SET coverage_end = EXCLUDED.coverage_end
WHERE c.coverage_end < EXCLUDED.coverage_end;

RESET statement_timeout;
RESET lock_timeout;
