-- Public surf zone off South El Portal Street. See docs/operations/stone-steps.md.
BEGIN;

DO $$
DECLARE
  spot constant uuid := '1afe70f4-48d1-5ace-967e-5ee0b162cf4e';
  pin constant geography := ST_Point(-117.3023, 33.05462, 4326)::geography;
BEGIN
  IF EXISTS (
    SELECT FROM public.beaches b WHERE b.id <> spot AND (
      regexp_replace(lower(b.name), '[^a-z]', '', 'g') IN ('stonesteps','stonestepsbeach','stonestepsstonestepsbeach','elportal','elportalbeach')
      OR lower(b.slug) IN ('stone-steps','stonesteps','stone-steps-beach','stonesteps-beach')
      OR ST_DWithin(b.geog, pin, 300)
    )
  ) THEN RAISE EXCEPTION 'Stone Steps name, slug or location conflict'; END IF;

  INSERT INTO public.beaches (
  id, name, slug, city, state, country, region, timezone, lat, lon, is_private,
  break_type, skill_level, hazards, description, access_tips, warnings, aspect_deg,
  swell_window_min_deg, swell_window_max_deg, swell_window_center_deg, swell_window_halfwidth_deg,
  wind_offshore_deg, preferred_tide_direction, nws_office, nws_forecast_zone,
  preference_model, seo_indexable, recommendation_eligible, editorial_sources,
  swell_access_factors, wind_exposure_factors, terrain_enabled, terrain_status,
  terrain_method, terrain_params, terrain_params_hash, terrain_analyzed_at,
  wind_analyzed_at, swell_analyzed_at, terrain_analysis_debug, best_conditions_prose
  )
  SELECT
    spot, 'Stone Steps (Stonesteps Beach)', 'stone-steps', 'Encinitas', 'CA', 'USA', 'San Diego',
    'America/Los_Angeles', 33.05462, -117.3023, false,
    'beach', 'intermediate', ARRAY['Unstable bluffs','High tide can cover the beach'],
    'Stone Steps is a narrow beach break in Leucadia between Moonlight and Beacon’s. Check the peaks from the top before you take the stairs.',
    'Follow South El Portal Street to the Stonesteps Beach Access sign. Take the 130 steps down the bluff.',
    ARRAY['Stay clear of the bluff base. Check the tide before walking away from the stairs.'],
    250, 225, 315, 270, 45, 90, 'rising', 'SGX', 'CAZ043',
    '{"recommendation_ready":false,"eligibility_reason":"Verify west swell access and local forecast before promotion.",
      "skill_validation":{"status":"pending_local_validation","minimum_skill":"intermediate"},
      "tide_calibration":{"status":"unvalidated","hard_gate":false,"candidate_station_id":"9410230","datum":"MLLW"},
      "forecast_anchors":{"marine_provider":"open_meteo","nws_grid":"SGX/52,30",
        "nws_original_coordinate":[33.05462,-117.3023],"nws_used_coordinate":[33.05461,-117.35595],
        "nws_offshore_shift_km":5,"nws_offshore_bearing_deg":270}}'::jsonb,
    false, false, '[
  {
    "publisher": "City of Encinitas",
    "url": "https://www.encinitasca.gov/government/departments/parks-recreation-cultural-arts/parks-beaches-trails/trails-open-space/recommended-walks-hikes",
    "fields": [
      "identity",
      "access",
      "stairs"
    ],
    "retrievedAt": "2026-12-29"
  },
  {
    "publisher": "California Department of Fish and Wildlife",
    "url": "https://nrm.dfg.ca.gov/FileHandler.ashx?DocumentID=45766#page=91",
    "fields": [
      "access_coordinates"
    ],
    "retrievedAt": "2026-12-29"
  },
  {
    "publisher": "Esri World Imagery",
    "url": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-117.3063,33.0508,-117.2963,33.0592&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image",
    "fields": [
      "lat",
      "lon",
      "aspect_deg"
    ],
    "retrievedAt": "2026-12-29"
  },
  {
    "publisher": "City of Encinitas",
    "url": "https://www.encinitasca.gov/Government/Departments/Public-Safety/Marine-Safety/Bluff-Failures",
    "fields": [
      "hazards",
      "warnings"
    ],
    "retrievedAt": "2026-12-29"
  },
  {
    "publisher": "California Beaches",
    "url": "https://www.californiabeaches.com/beach/stone-steps-beach/",
    "fields": [
      "access_tips",
      "high_tide",
      "alias"
    ],
    "retrievedAt": "2026-12-29"
  },
  {
    "publisher": "Surf-Forecast",
    "url": "https://www.surf-forecast.com/breaks/Stone-Steps",
    "fields": [
      "break_type",
      "swell_window_center_deg",
      "wind_offshore_deg",
      "preferred_tide_direction"
    ],
    "retrievedAt": "2026-12-29"
  },
  {
    "publisher": "NWS",
    "url": "https://api.weather.gov/points/33.0548,-117.3000",
    "fields": [
      "nws_forecast_zone",
      "nws_office"
    ],
    "retrievedAt": "2026-12-29"
  },
  {
    "publisher": "NWS",
    "url": "https://api.weather.gov/points/33.05461,-117.35595",
    "fields": [
      "offshore_grid"
    ],
    "retrievedAt": "2026-12-29"
  },
  {
    "publisher": "NOAA CO-OPS",
    "url": "https://tidesandcurrents.noaa.gov/stationhome.html?id=9410230",
    "fields": [
      "tide_station"
    ],
    "retrievedAt": "2026-12-29"
  }
]'::jsonb,
    ARRAY[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.016,0.032707,0.018121,0.037247,0.113862,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.847961,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.173334,0.113862,0.037247,0.002828,0.002828,0.002828,0.002828,0.004121,0.006707,0.008,0.006707,0.005414,0.115136,0.230763,0.126947,0.010027,0.002121,0.000707,0,0]::real[],
    ARRAY[0.83541,0.815995,0.807374,0.789459,0.776565,0.753861,0.709178,0.682666,0.676239,0.655888,0.636858,0.657106,0.688596,0.697872,0.702279,0.708314,0.667728,0.59917,0.587584,0.624408,0.669127,0.699462,0.714702,0.73274,0.759729,0.783537,0.804747,0.833289,0.854192,0.871433,0.890091,0.903391,0.915894,0.926949,0.933018,0.934084,0.931429,0.928244,0.927833,0.929553,0.928759,0.925451,0.923797,0.925173,0.927461,0.927907,0.927442,0.927442,0.928326,0.930092,0.930975,0.930563,0.929739,0.929327,0.928894,0.928026,0.927593,0.927143,0.926244,0.927236,0.930121,0.931296,0.92978,0.92841,0.929149,0.931119,0.933246,0.934387,0.932252,0.924115,0.906436,0.873675]::real[],
    false, 'ok', 'dem_horizon_v1',
    '{"max_radius_m": 5000, "blockage_threshold_m": 3000, "swell_ray_length_m": 3500, "step_m": 60, "angle_mid": 8, "k": 3, "min_exposure": 0.15, "wrap_lambda": 0.04, "max_wrap_angle": 45, "smoothing_kernel": [0.25, 0.5, 0.25], "dem_source": "copernicus", "resolution_m": 30, "near_far_split_m": 500}'::jsonb,
    'b00b79ecf6aaa5edce8ee435af2d4a5e1921a81997182f403fda9741963e7f6a',
    '2026-12-29T04:46:00Z', '2026-12-29T04:46:00Z', '2026-12-29T04:46:00Z',
    '{"source":"AWS Terrarium","coordinate":[33.05462,-117.3023],"review":"hold_land_blocking"}'::jsonb,
    'Look for west swell and light east wind as the tide rises through mid tide.'
  WHERE NOT EXISTS (SELECT FROM public.beaches WHERE id = spot);

  INSERT INTO public.beach_sources (beach_id, forecast_source_id)
  SELECT spot, 'open_meteo'
  WHERE NOT EXISTS (SELECT FROM public.beach_sources WHERE beach_id = spot);

  IF (
    SELECT count(*) FROM public.beaches b JOIN public.beach_sources s ON s.beach_id = b.id
    WHERE b.id = spot AND b.name = 'Stone Steps (Stonesteps Beach)' AND b.slug = 'stone-steps'
      AND b.city = 'Encinitas' AND ST_DWithin(b.geog, pin, 1)
      AND b.timezone = 'America/Los_Angeles' AND NOT b.is_private AND b.deleted_at IS NULL
      AND s.forecast_source_id = 'open_meteo' AND s.camera_url IS NULL
      AND NOT b.terrain_enabled AND NOT b.seo_indexable AND NOT b.recommendation_eligible
      AND cardinality(b.swell_access_factors) = 72 AND cardinality(b.wind_exposure_factors) = 72
      AND b.shoaling_factors IS NULL AND b.nws_forecast_zone = 'CAZ043'
      AND NOT EXISTS (SELECT FROM public.beach_photos WHERE beach_id = spot AND deleted_at IS NULL)
  ) <> 1 THEN RAISE EXCEPTION 'Expected one public Stone Steps beach and forecast source without media or promotion'; END IF;
END $$;

COMMIT;
