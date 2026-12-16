-- #1771. Search and logging only. Leave the Clam Beach and College Cove holds untouched.
-- See docs/operations/north-coast-1771.md for sources, limitations and rollback.
BEGIN;

CREATE TEMP TABLE _north_coast (
  id uuid PRIMARY KEY, name text UNIQUE NOT NULL, slug text UNIQUE NOT NULL,
  city text NOT NULL, region text NOT NULL, lat float8 NOT NULL, lon float8 NOT NULL,
  aliases text[] NOT NULL, description text NOT NULL, access_tips text NOT NULL,
  hazards text[] NOT NULL, skill text, aspect integer NOT NULL, swell_center integer,
  halfwidth integer, offshore integer, tide_station text NOT NULL, zone text NOT NULL,
  nws_grid text NOT NULL, grid_lat float8 NOT NULL, grid_lon float8 NOT NULL,
  use_terrain boolean NOT NULL, sources jsonb NOT NULL, swell real[] NOT NULL, wind real[] NOT NULL,
  CHECK (cardinality(swell) = 72 AND cardinality(wind) = 72)
) ON COMMIT DROP;

-- The last two arrays are the terrain analyzer's five-degree swell and wind bins.
INSERT INTO _north_coast VALUES
  (
    '51b3a530-1fda-5d1e-817e-660c6d55c6c9', 'Virgin Creek Beach', 'virgin-creek-beach-ca',
    'Fort Bragg', 'Mendocino County', 39.4733, -123.80652, ARRAY['Virgin Creek'],
    'The beach break runs north from the mouth of Virgin Creek. West swell reaches it directly. Rocks frame the south end.',
    'Use the marked MacKerricher trail. Give nesting shorebirds space and leave dogs off this beach.',
    ARRAY['rocks','rip currents','cold water','sneaker waves'],
    'intermediate', 285, 270, 60, 112, '9417426', 'CAZ109', 'EKA/60,47', 39.47329, -123.86477, True,
    '[{"publisher":"California State Parks","url":"https://www.parks.ca.gov/?page_id=436","fields":["identity","access","parking"],"retrievedAt":"2026-12-11"},{"publisher":"Visit Fort Bragg","url":"https://visitfortbraggca.com/category/beaches/","fields":["identity","access","nesting_birds"],"retrievedAt":"2026-12-11"},{"publisher":"Surf-Forecast","url":"https://www.surf-forecast.com/breaks/Virgin-Creek","fields":["break_type","wind","swell","hazards"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://www.weather.gov/media/eka/Beach_Safety_Brochure_2022.pdf","fields":["regional_hazards"],"retrievedAt":"2026-12-11"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-123.812997,39.468300,-123.800043,39.478300&bboxSR=4326&imageSR=3857&size=440,440&format=jpg&f=image","fields":["surf_zone","coordinates","aspect","headlands"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/zones?type=public&point=39.4733,-123.80152","fields":["nws_forecast_zone"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/points/39.47329,-123.86477","fields":["nws_grid","nws_office"],"retrievedAt":"2026-12-11"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=9417426","fields":["candidate_tide_station"],"retrievedAt":"2026-12-11"},{"publisher":"Quiver editorial review","url":"https://github.com/SteveChandler/quiver/issues/1771","fields":["provisional_skill_by_exposure","proposed_swell_width"],"retrievedAt":"2026-12-11"}]'::jsonb,
    ARRAY[1,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.173334,0.115155,0.041126,0.006707,0.004121,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.037247,0.113862,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
    ARRAY[0.935031,0.934508,0.933208,0.931741,0.930189,0.928804,0.926842,0.92197,0.914193,0.905643,0.899207,0.895005,0.889368,0.883193,0.88015,0.878129,0.877571,0.880175,0.879226,0.872595,0.868986,0.876701,0.890331,0.899448,0.902844,0.90051,0.894576,0.89105,0.890031,0.890421,0.893379,0.894906,0.893701,0.889666,0.887253,0.895854,0.888112,0.870186,0.888132,0.917539,0.930732,0.935018,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031]
  ),
  (
    '5f6730b3-3dc4-5766-8ba5-b7f096609565', 'Pudding Creek Beach', 'pudding-creek-beach-ca',
    'Fort Bragg', 'Mendocino County', 39.45988, -123.81071, ARRAY['Pudding Creek'],
    'Pudding Creek meets the ocean below the old rail trestle. Rocks bracket this short stretch of sand.',
    'Use the public access at Pudding Creek Beach. Check posted water-quality notices at the creek.',
    ARRAY['rocks','creek outflow','cold water','sneaker waves'],
    NULL, 280, NULL, NULL, NULL, '9417426', 'CAZ109', 'EKA/59,46', 39.45987, -123.86895, True,
    '[{"publisher":"California State Parks","url":"https://www.parks.ca.gov/?page_id=436","fields":["identity","access","parking"],"retrievedAt":"2026-12-11"},{"publisher":"Visit Fort Bragg","url":"https://visitfortbraggca.com/pudding-creek-beach/","fields":["identity","access","creek","trestle"],"retrievedAt":"2026-12-11"},{"publisher":"California State Water Resources Control Board","url":"https://www.waterboards.ca.gov/water_issues/programs/beaches/cbi_projects/docs/summaries/506_fortbragg.pdf#page=4","fields":["surf_use","creek","water_quality"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://www.weather.gov/media/eka/Beach_Safety_Brochure_2022.pdf","fields":["regional_hazards"],"retrievedAt":"2026-12-11"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-123.817186,39.454880,-123.804234,39.464880&bboxSR=4326&imageSR=3857&size=440,440&format=jpg&f=image","fields":["surf_zone","coordinates","aspect","headlands"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/zones?type=public&point=39.45988,-123.80571","fields":["nws_forecast_zone"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/points/39.45987,-123.86895","fields":["nws_grid","nws_office"],"retrievedAt":"2026-12-11"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=9417426","fields":["candidate_tide_station"],"retrievedAt":"2026-12-11"}]'::jsonb,
    ARRAY[1,0.956378,0.80638,0.611213,0.475074,0.388957,0.318451,0.260726,0.213464,0.17477,0.143089,0.094118,0.031118,0.002828,0.002121,0.000707,0,0.000707,0.002121,0.002828,0.002828,0.002828,0.002828,0.002828,0.002121,0.000707,0,0,0.000707,0.001414,0.035833,0.113155,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
    ARRAY[0.935031,0.935013,0.934646,0.923971,0.912298,0.910485,0.886231,0.869924,0.876552,0.752017,0.525066,0.524304,0.729807,0.837201,0.829678,0.824579,0.856761,0.883729,0.889144,0.896711,0.902097,0.903105,0.901069,0.899671,0.901017,0.903782,0.902519,0.892981,0.883542,0.884113,0.889604,0.893757,0.89746,0.900629,0.905639,0.905271,0.901515,0.907314,0.916414,0.925933,0.933108,0.934707,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031]
  ),
  (
    '51e09107-f404-5482-b135-53d7a9706842', 'Caspar Beach', 'caspar-beach-ca',
    'Caspar', 'Mendocino County', 39.36129, -123.81811, ARRAY['Caspar Headlands State Beach','Caspar Creek','Caspar Cove'],
    'Caspar Creek meets a short sandy cove between rocky headlands. The surf inside the cove can differ from the open coast.',
    'Use the public beach at Caspar Headlands State Beach. Check conditions at the creek and keep clear of the rocks.',
    ARRAY['rocky headlands','creek outflow','cold water','sneaker waves'],
    NULL, 290, NULL, NULL, NULL, '9417426', 'CAZ109', 'EKA/58,42', 39.36128, -123.87627, False,
    '[{"publisher":"California State Parks","url":"https://www.parks.ca.gov/?page_id=445","fields":["identity","access"],"retrievedAt":"2026-12-11"},{"publisher":"Caspar Community","url":"https://www.casparevents.com/area-information","fields":["cove","surf_use"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://www.weather.gov/media/eka/Beach_Safety_Brochure_2022.pdf","fields":["regional_hazards"],"retrievedAt":"2026-12-11"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-123.824577,39.356290,-123.811643,39.366290&bboxSR=4326&imageSR=3857&size=440,440&format=jpg&f=image","fields":["surf_zone","coordinates","aspect","headlands"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/zones?type=public&point=39.36129,-123.81311","fields":["nws_forecast_zone"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/points/39.36128,-123.87627","fields":["nws_grid","nws_office"],"retrievedAt":"2026-12-11"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=9417426","fields":["candidate_tide_station"],"retrievedAt":"2026-12-11"}]'::jsonb,
    ARRAY[0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.173334,0.113155,0.035833,0.002121,0.002828,0.004121,0.006707,0.008,0.008,0.008,0.006707,0.003414,0.000707,0,0,0,0,0,0,0,0.035126,0.113155,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,1,1,0.92398,0.847961,0.847961,0.847961,0.847961,0.847961,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0.92398,0.740404,0.632847,0.740404,0.847961,0.771941,0.771941,0.847961,0.740404],
    ARRAY[0.878478,0.875591,0.858333,0.82834,0.808106,0.809061,0.818482,0.825696,0.828793,0.831207,0.832714,0.829862,0.830971,0.842541,0.856727,0.862206,0.859628,0.849964,0.834196,0.826657,0.811667,0.781896,0.769659,0.792493,0.829753,0.842239,0.83752,0.832067,0.822928,0.822978,0.828751,0.825185,0.665191,0.515683,0.677192,0.831286,0.829121,0.833458,0.842573,0.852781,0.864546,0.873316,0.87878,0.885026,0.892911,0.899612,0.904759,0.909363,0.912256,0.915096,0.920744,0.928917,0.934099,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.933924,0.931764,0.930248,0.926269,0.915128,0.897036,0.882122]
  ),
  (
    'd52a517c-eae3-54a8-8d83-3e2d2ca330a3', 'Ward Avenue Beach', 'ward-avenue-beach-ca',
    'Cleone', 'Mendocino County', 39.50193, -123.79109, ARRAY['Ward Ave','Ward Avenue'],
    'West swell reaches the open beach off Ward Avenue. The sandbars shift. Watch for rocks and rip currents.',
    'Use the Ward Avenue access in MacKerricher State Park and stay on the marked paths.',
    ARRAY['rip currents','rocks','cold water','sneaker waves'],
    'intermediate', 295, 270, 60, 112, '9417426', 'CAZ109', 'EKA/60,48', 39.50192, -123.84937, True,
    '[{"publisher":"California State Parks","url":"https://www.parks.ca.gov/?page_id=436","fields":["identity","access","parking"],"retrievedAt":"2026-12-11"},{"publisher":"California Coastal Trail","url":"https://californiacoastaltrail.org/info-point/ward-ave-beach-access-at-mackerricher-state-park/","fields":["identity","locality","access"],"retrievedAt":"2026-12-11"},{"publisher":"Surf-Forecast","url":"https://www.surf-forecast.com/breaks/Ward-Avenue","fields":["break_type","wind","swell","hazards"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://www.weather.gov/media/eka/Beach_Safety_Brochure_2022.pdf","fields":["regional_hazards"],"retrievedAt":"2026-12-11"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-123.797570,39.496930,-123.784610,39.506930&bboxSR=4326&imageSR=3857&size=440,440&format=jpg&f=image","fields":["surf_zone","coordinates","aspect","headlands"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/zones?type=public&point=39.50193,-123.78609","fields":["nws_forecast_zone"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/points/39.50192,-123.84937","fields":["nws_grid","nws_office"],"retrievedAt":"2026-12-11"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=9417426","fields":["candidate_tide_station"],"retrievedAt":"2026-12-11"},{"publisher":"Quiver editorial review","url":"https://github.com/SteveChandler/quiver/issues/1771","fields":["provisional_skill_by_exposure","proposed_swell_width"],"retrievedAt":"2026-12-11"}]'::jsonb,
    ARRAY[1,1,1,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.173334,0.113155,0.035126,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.035126,0.113155,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,0.92398,0.740404,0.632847,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
    ARRAY[0.935031,0.935031,0.935031,0.935031,0.934687,0.933221,0.931042,0.928935,0.926051,0.920858,0.911126,0.899207,0.890591,0.884993,0.880871,0.877045,0.873124,0.870784,0.865575,0.857816,0.851082,0.845133,0.846756,0.850912,0.850613,0.856408,0.866747,0.869112,0.86701,0.870575,0.877933,0.882741,0.886966,0.893762,0.902402,0.909803,0.913048,0.915405,0.919056,0.921539,0.923292,0.926135,0.9288,0.930705,0.932806,0.934488,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031]
  ),
  (
    'aa670524-cb1f-5512-83f5-c10366126eaa', 'Samoa Beach – Power Poles', 'samoa-beach-power-poles-ca',
    'Samoa Peninsula', 'Humboldt County', 40.82135, -124.19318, ARRAY['Power Pole','Power Poles','Samoa Beach'],
    'Power Poles is the ocean beach across the dunes on the Samoa Peninsula. North Jetty is a separate break farther south.',
    'Use the signed Power Poles beach access. Stay on the public route across the dunes.',
    ARRAY['rip currents','exposed shoreline','cold water','sneaker waves'],
    NULL, 300, NULL, NULL, NULL, '9418817', 'CAZ103', 'EKA/60,109', 40.82133, -124.2526, False,
    '[{"publisher":"Humboldt County","url":"https://humboldtgov.org/DocumentCenter/View/71172/49-Land-Use-and-Planning-PDF#page=1","fields":["identity","access"],"retrievedAt":"2026-12-11"},{"publisher":"California Coastal Commission","url":"https://documents.coastal.ca.gov/reports/2006/2/Th7b-2-2006.pdf#page=55","fields":["identity","surf_use"],"retrievedAt":"2026-12-11"},{"publisher":"Visit Humboldt","url":"https://visithumboldt.com/things-to-do/samoa-beach/","fields":["locality","beach_type"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://www.weather.gov/media/eka/Beach_Safety_Brochure_2022.pdf","fields":["regional_hazards"],"retrievedAt":"2026-12-11"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-124.199787,40.816350,-124.186573,40.826350&bboxSR=4326&imageSR=3857&size=440,440&format=jpg&f=image","fields":["surf_zone","coordinates","aspect","headlands"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/zones?type=public&point=40.82135,-124.18818","fields":["nws_forecast_zone"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/points/40.82133,-124.25260","fields":["nws_grid","nws_office"],"retrievedAt":"2026-12-11"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=9418817","fields":["candidate_tide_station"],"retrievedAt":"2026-12-11"}]'::jsonb,
    ARRAY[1,1,1,1,0.92398,0.740404,0.575489,0.518131,0.575489,0.740404,0.92398,0.92398,0.847961,0.847961,0.771941,0.771941,0.92398,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.181111,0.181111,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,0.92398,0.740404,0.575489,0.518131,0.575489,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
    ARRAY[0.935031,0.935031,0.935031,0.935031,0.935031,0.934451,0.932975,0.931251,0.92953,0.928278,0.925241,0.918568,0.912305,0.906875,0.897275,0.890527,0.896501,0.906027,0.910034,0.911334,0.912998,0.914779,0.915586,0.915709,0.915496,0.91542,0.916322,0.917374,0.917707,0.918129,0.918893,0.919678,0.92001,0.920406,0.920893,0.921224,0.923467,0.927571,0.930759,0.932357,0.933418,0.934324,0.934871,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031]
  ),
  (
    'd0e3a767-08c5-5a1f-980a-36e5ea38e81b', 'Mad River Beach', 'mad-river-beach-ca',
    'Arcata', 'Humboldt County', 40.9293, -124.13742, ARRAY['Mad River Beach County Park'],
    'The county park opens onto a long sand beach west of Arcata. Northwest swell can produce peaks in both directions.',
    'Use the Mad River Road county park entrance and the beach path through the dunes. Keep clear of river currents.',
    ARRAY['river currents','rip currents','cold water','sneaker waves'],
    'intermediate', 285, 315, 40, 90, '9419059', 'CAZ103', 'EKA/62,114', 40.92928, -124.19694, True,
    '[{"publisher":"Humboldt County","url":"https://humboldtgov.org/Facilities/Facility/Details/Mad-River-8","fields":["identity","access","locality"],"retrievedAt":"2026-12-11"},{"publisher":"Surf-Forecast","url":"https://www.surf-forecast.com/breaks/Mad-River-Beach","fields":["break_type","wind","swell","hazards","tide_stage"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://www.weather.gov/media/eka/Beach_Safety_Brochure_2022.pdf","fields":["regional_hazards"],"retrievedAt":"2026-12-11"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-124.144038,40.924300,-124.130802,40.934300&bboxSR=4326&imageSR=3857&size=440,440&format=jpg&f=image","fields":["surf_zone","coordinates","aspect","headlands"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/zones?type=public&point=40.9293,-124.13242","fields":["nws_forecast_zone"],"retrievedAt":"2026-12-11"},{"publisher":"National Weather Service","url":"https://api.weather.gov/points/40.92928,-124.19694","fields":["nws_grid","nws_office"],"retrievedAt":"2026-12-11"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=9419059","fields":["candidate_tide_station"],"retrievedAt":"2026-12-11"},{"publisher":"Quiver editorial review","url":"https://github.com/SteveChandler/quiver/issues/1771","fields":["provisional_skill_by_exposure","proposed_swell_width"],"retrievedAt":"2026-12-11"}]'::jsonb,
    ARRAY[1,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.173334,0.115155,0.041126,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.006707,0.004121,0.002828,0.002828,0.004121,0.006707,0.008,0.006707,0.005414,0.006707,0.008,0.009674,0.013023,0.014697,0.01668,0.022894,0.029374,0.058843,0.121061,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
    ARRAY[0.934818,0.934841,0.934807,0.933783,0.931429,0.927921,0.923093,0.917254,0.911547,0.907554,0.903414,0.898577,0.894378,0.890555,0.88841,0.887521,0.886552,0.885162,0.883093,0.879189,0.876584,0.881308,0.888267,0.891552,0.893478,0.894458,0.892571,0.887772,0.883861,0.883991,0.8866,0.89021,0.896221,0.902224,0.905294,0.91079,0.920021,0.926834,0.930096,0.931822,0.932523,0.932793,0.933097,0.933417,0.933697,0.933951,0.934178,0.934379,0.934552,0.934712,0.934863,0.934952,0.934989,0.935011,0.935022,0.935027,0.935028,0.935028,0.935028,0.935026,0.935025,0.935022,0.935015,0.934996,0.93496,0.934908,0.934861,0.934827,0.934789,0.934761,0.934758,0.93479]
  );

-- Refuse drift, including retired identities. Never attach new data to a nearby record.
DO $$
BEGIN
  IF (SELECT count(*) FROM _north_coast) <> 6 OR EXISTS (
    SELECT 1 FROM _north_coast n, unnest(n.swell || n.wind) AS bin
    WHERE bin IS NULL OR bin NOT BETWEEN 0 AND 1
  ) THEN
    RAISE EXCEPTION 'North Coast catalog or terrain input invalid';
  END IF;
  IF EXISTS (
    SELECT 1 FROM _north_coast n JOIN public.beaches b ON b.id <> n.id
    WHERE lower(b.name) = lower(n.name) OR lower(b.slug) = lower(n.slug)
       OR EXISTS (SELECT FROM unnest(n.aliases) a WHERE lower(a) = lower(b.name))
       OR ST_DWithin(b.geog, ST_SetSRID(ST_MakePoint(n.lon, n.lat), 4326)::geography, 150)
  ) OR EXISTS (
    SELECT 1 FROM _north_coast n JOIN public.beaches b USING (id)
    WHERE (b.name, b.slug, b.lat, b.lon, b.city, b.state, b.is_private, b.deleted_at)
      IS DISTINCT FROM (n.name, n.slug, n.lat, n.lon, n.city, 'CA'::text, false, NULL::timestamptz)
  ) THEN
    RAISE EXCEPTION 'North Coast identity conflict. Review the existing record before importing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.beaches WHERE id <> 'cb488223-4397-415c-a4f4-cdf3845dc241'
      AND lower(name) IN ('north jetty (samoa dunes surf area)', 'samoa dunes surf area')
  ) THEN
    RAISE EXCEPTION 'Samoa Dunes name conflict';
  END IF;
END $$;

-- Preserve the name as a substring for installed name-only pickers. Only the label changes.
UPDATE public.beaches
SET name = 'North Jetty (Samoa Dunes Surf Area)'
WHERE id = 'cb488223-4397-415c-a4f4-cdf3845dc241'
  AND slug = 'samoa-dunes-surf-area-ca' AND name = 'Samoa Dunes Surf Area'
  AND NOT is_private AND deleted_at IS NULL;

INSERT INTO public.beaches (
  id, name, slug, city, state, country, region, timezone, lat, lon, is_private,
  break_type, skill_level, hazards, description, access_tips, warnings, aspect_deg,
  swell_window_min_deg, swell_window_max_deg, swell_window_center_deg, swell_window_halfwidth_deg,
  wind_offshore_deg, preferred_tide_direction, nws_office, nws_forecast_zone,
  preference_model, seo_indexable, recommendation_eligible, editorial_sources,
  swell_access_factors, wind_exposure_factors, terrain_enabled, terrain_status,
  terrain_method, terrain_params, terrain_params_hash, terrain_analyzed_at,
  wind_analyzed_at, swell_analyzed_at, terrain_analysis_debug
)
SELECT
  n.id, n.name, n.slug, n.city, 'CA', 'USA', n.region, 'America/Los_Angeles', n.lat, n.lon, false,
  'beach', n.skill, n.hazards, n.description, n.access_tips,
  ARRAY['Watch for sneaker waves and rip currents. Check local advisories before entering the water.'],
  n.aspect, n.swell_center - n.halfwidth, n.swell_center + n.halfwidth, n.swell_center, n.halfwidth,
  n.offshore, CASE WHEN n.slug = 'mad-river-beach-ca' THEN 'rising' END, 'EKA', n.zone,
  jsonb_build_object(
    'recommendation_ready', false,
    'eligibility_reason', 'Local skill and tide guidance and beach-specific forecast checks are pending.',
    'skill_validation', jsonb_build_object('status', 'pending_local_validation', 'minimum_skill', n.skill),
    'tide_calibration', jsonb_build_object('status', 'unvalidated', 'hard_gate', false,
      'candidate_station_id', n.tide_station, 'datum', 'MLLW'),
    'forecast_anchors', jsonb_build_object('marine_provider', 'open_meteo',
      'nws_grid', n.nws_grid, 'nws_original_coordinate', jsonb_build_array(n.lat, n.lon),
      'nws_used_coordinate', jsonb_build_array(n.grid_lat, n.grid_lon),
      'nws_offshore_shift_km', 5, 'nws_offshore_bearing_deg', 270)
  ), false, false, n.sources,
  n.swell, n.wind, n.use_terrain, 'ok', 'dem_horizon_v1',
  '{"max_radius_m":5000,"blockage_threshold_m":3000,"swell_ray_length_m":3500,"step_m":60,"angle_mid":8,"k":3,"min_exposure":0.15,"wrap_lambda":0.04,"max_wrap_angle":45,"smoothing_kernel":[0.25,0.5,0.25],"dem_source":"copernicus","resolution_m":30,"near_far_split_m":500}'::jsonb,
  'b00b79ecf6aaa5edce8ee435af2d4a5e1921a81997182f403fda9741963e7f6a',
  '2026-12-11T21:25:00Z', '2026-12-11T21:25:00Z', '2026-12-11T21:25:00Z',
  jsonb_build_object('source', 'AWS Terrarium', 'coordinate', jsonb_build_array(n.lat,n.lon),
    'review', CASE WHEN n.use_terrain THEN 'reviewed' ELSE 'hold_land_blocking' END)
FROM _north_coast n
WHERE NOT EXISTS (SELECT 1 FROM public.beaches b WHERE b.id = n.id);

INSERT INTO public.beach_sources (beach_id, forecast_source_id)
SELECT n.id, 'open_meteo' FROM _north_coast n
WHERE NOT EXISTS (SELECT 1 FROM public.beach_sources b WHERE b.beach_id = n.id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.beaches WHERE id = 'cb488223-4397-415c-a4f4-cdf3845dc241'
      AND slug = 'samoa-dunes-surf-area-ca' AND name = 'North Jetty (Samoa Dunes Surf Area)'
      AND city = 'Samoa' AND NOT is_private AND deleted_at IS NULL
      AND 'Stay off the North Jetty' = ANY(warnings)
  ) THEN
    RAISE EXCEPTION 'North Jetty identity or access warning missing';
  END IF;
  IF (
    SELECT count(*) FROM public.beaches b JOIN _north_coast n USING (id)
    JOIN public.beach_sources s ON s.beach_id = b.id
    WHERE s.forecast_source_id = 'open_meteo' AND s.camera_url IS NULL
      AND b.geog IS NOT NULL AND b.timezone = 'America/Los_Angeles'
      AND NOT b.is_private AND b.deleted_at IS NULL
      AND NOT b.recommendation_eligible AND NOT b.seo_indexable
      AND b.preference_model->>'recommendation_ready' = 'false'
      AND cardinality(b.wind_exposure_factors) = 72 AND cardinality(b.swell_access_factors) = 72
      AND b.terrain_enabled = n.use_terrain AND b.shoaling_factors IS NULL
      AND b.nws_forecast_zone = n.zone AND b.nws_office = 'EKA'
      AND NOT EXISTS (SELECT 1 FROM public.beach_photos p WHERE p.beach_id = b.id AND p.deleted_at IS NULL)
  ) <> 6 THEN
    RAISE EXCEPTION 'Expected six public logging beaches with verified forecast sources and no media or promotion';
  END IF;
END $$;

COMMIT;
