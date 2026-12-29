-- Seven public San Diego County surf breaks. See docs/operations/san-diego-surf-breaks.md.
BEGIN;

CREATE TEMP TABLE _sd_breaks (
  id uuid PRIMARY KEY, name text UNIQUE NOT NULL, slug text UNIQUE NOT NULL, city text NOT NULL,
  lat float8 NOT NULL, lon float8 NOT NULL, aliases text[] NOT NULL,
  kind text NOT NULL, skill text NOT NULL, aspect int NOT NULL, center_deg int NOT NULL,
  halfwidth int NOT NULL, offshore int NOT NULL, use_terrain boolean NOT NULL,
  grid text NOT NULL, grid_lat float8 NOT NULL, grid_lon float8 NOT NULL,
  description text NOT NULL, access_tips text NOT NULL, hazards text[] NOT NULL,
  warning text NOT NULL, conditions text NOT NULL, sources jsonb NOT NULL,
  swell real[] NOT NULL, wind real[] NOT NULL,
  CHECK (cardinality(swell) = 72 AND cardinality(wind) = 72)
) ON COMMIT DROP;

INSERT INTO _sd_breaks VALUES
  (
    '15241d16-1f3f-55bf-b5a8-7b05545535c3', 'Boneyards', 'boneyards', 'Encinitas', 33.03828, -117.297429, ARRAY['boneyard','boneyardbeach','boneyardsbeach'],
    'reef', 'intermediate', 255, 270, 45, 90, false, 'SGX/52,29', 33.03827, -117.35107,
    'Boneyards sits below the Encinitas bluffs between D Street and Swami’s. Look for the reef peaks along the middle stretch, away from the stairs.',
    'Take the public D Street stairs and walk south only when the tide leaves a clear way back.',
    ARRAY['Rock bottom','Unstable bluffs','High tide cuts off beach access'], 'Stay away from the bluff base. Leave before the tide covers the sand.',
    'Check the reef around mid tide with light east wind. West swell reaches it directly.',
    '[{"publisher":"San Diego Tourism Authority","url":"https://www.sandiego.org/beaches-neighborhoods/beaches/encinitas-beaches","fields":["identity","access_tips"],"retrievedAt":"2026-12-29"},{"publisher":"California Beaches","url":"https://www.californiabeaches.com/beach/boneyard-beach/","fields":["access_tips","hazards"],"retrievedAt":"2026-12-29"},{"publisher":"Primo Surf","url":"https://www.primo.surf/boneyards","fields":["break_type","swell_window_center_deg","wind_offshore_deg","best_conditions_prose","hazards"],"retrievedAt":"2026-12-29"},{"publisher":"City of Encinitas","url":"https://www.encinitasca.gov/Government/Departments/Public-Safety/Marine-Safety/Bluff-Failures","fields":["warnings"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-117.302143,33.034000,-117.287857,33.046000&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["lat","lon","aspect_deg"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Street Map","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/export?bbox=-117.302143,33.034000,-117.287857,33.046000&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["access_tips","city"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/33.0385,-117.294","fields":["nws_forecast_zone","nws_office"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/33.03827,-117.35107","fields":["offshore_grid"],"retrievedAt":"2026-12-29"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/stationhome.html?id=9410230","fields":["tide_station"],"retrievedAt":"2026-12-29"},{"publisher":"Open-Meteo","url":"https://marine-api.open-meteo.com/v1/marine?latitude=33.03828&longitude=-117.297429&hourly=wave_height,wave_period,wave_direction&forecast_days=2","fields":["forecast_source_id"],"retrievedAt":"2026-12-29"}]'::jsonb,
    ARRAY[0.258584,0.21171,0.173334,0.113155,0.035126,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.035126,0.113155,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.847961,0.740404,0.632847,0.740404,0.92398,1,1,1,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.173334,0.146299,0.134557,0.132575,0.134557,0.146299,0.173334,0.21171,0.258584,0.315835,0.385762,0.481462,0.607728,0.774006,0.859616,0.740404,0.575489,0.47117,0.385762,0.315835]::real[],
    ARRAY[0.882196,0.862898,0.828877,0.789865,0.764007,0.746291,0.718296,0.672396,0.61488,0.586698,0.57113,0.538952,0.517,0.509014,0.504558,0.504468,0.508614,0.506278,0.49749,0.496744,0.542072,0.625983,0.670121,0.69109,0.73109,0.768072,0.80494,0.841159,0.861944,0.869777,0.872756,0.875093,0.889245,0.914538,0.929051,0.933093,0.934993,0.934971,0.934995,0.935026,0.935031,0.935031,0.935031,0.935031,0.935031,0.935018,0.934975,0.934913,0.93486,0.934827,0.934819,0.934831,0.934851,0.934872,0.934886,0.934889,0.93488,0.934864,0.934853,0.934851,0.934867,0.934908,0.934948,0.934956,0.934972,0.935009,0.935026,0.9349,0.934019,0.922733,0.901036,0.8883]::real[]
  ),
  (
    'ca0b79da-428d-51aa-b1b8-7d092f10d653', 'Tabletops', 'tabletops', 'Solana Beach', 32.9984, -117.279548, ARRAY['tidebeachpark','tabletopsreef'],
    'reef', 'intermediate', 245, 250, 65, 90, false, 'SGX/52,27', 32.99839, -117.33316,
    'Tabletops breaks over the shelf at the north end of Tide Beach Park. The reef sits south of Seaside and can link a fast outside section to an inside reform.',
    'Use the public stairs at Pacific Avenue and Solana Vista Drive. Look north toward the reef and tide pools.',
    ARRAY['Shallow reef','Sea urchins'], 'Check the depth over the shelf before paddling out. Give the tide pools room.',
    'Look for southwest or west swell on a low to mid tide. High water can soften the wave.',
    '[{"publisher":"City of Solana Beach","url":"https://cityofsolanabeach.ca.gov/en/community/explore-solana-beach/beaches/tide-beach-park-table-tops","fields":["identity","access_tips","break_type"],"retrievedAt":"2026-12-29"},{"publisher":"US Army Corps of Engineers","url":"https://www.spl.usace.army.mil/Portals/17/docs/projectsstudies/Encinitas_Solana/Appendices_A_D_%28VolumeII%29.pdf#page=564","fields":["identity","break_type","description"],"retrievedAt":"2026-12-29"},{"publisher":"Primo Surf","url":"https://primo.surf/tabletops","fields":["access_tips","hazards","best_conditions_prose","swell_window_center_deg"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-117.284143,32.993000,-117.269857,33.005000&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["lat","lon","aspect_deg"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Street Map","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/export?bbox=-117.284143,32.993000,-117.269857,33.005000&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["access_tips","city"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.9977,-117.275","fields":["nws_forecast_zone","nws_office"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.99839,-117.33316","fields":["offshore_grid"],"retrievedAt":"2026-12-29"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/stationhome.html?id=9410230","fields":["tide_station"],"retrievedAt":"2026-12-29"},{"publisher":"Open-Meteo","url":"https://marine-api.open-meteo.com/v1/marine?latitude=32.9984&longitude=-117.279548&hourly=wave_height,wave_period,wave_direction&forecast_days=2","fields":["forecast_source_id"],"retrievedAt":"2026-12-29"}]'::jsonb,
    ARRAY[0.037247,0.002828,0.002121,0.001414,0.002121,0.002121,0.000707,0.000707,0.002121,0.002828,0.002121,0.000707,0.000707,0.002121,0.002828,0.002121,0.001414,0.002121,0.002121,0.001414,0.002121,0.002828,0.004121,0.006707,0.008,0.009674,0.044474,0.116829,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,0.92398,0.740404,0.575489,0.47117,0.40307,0.40307,0.47117,0.575489,0.740404,0.92398,1,1,1,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.33497,0.296853,0.230845,0.173334,0.113862]::real[],
    ARRAY[0.913704,0.906285,0.903583,0.902789,0.900829,0.891807,0.876148,0.854293,0.831803,0.823512,0.819666,0.806342,0.784842,0.770235,0.76647,0.770496,0.767251,0.756419,0.772122,0.801292,0.816268,0.821248,0.826853,0.841748,0.85865,0.867407,0.879993,0.901827,0.914914,0.917648,0.918763,0.918642,0.92103,0.925935,0.929829,0.932513,0.934227,0.934802,0.9348,0.93484,0.934937,0.935003,0.935014,0.935023,0.935031,0.935031,0.935015,0.934967,0.934893,0.934801,0.934701,0.934623,0.934586,0.93459,0.934631,0.9347,0.934789,0.934879,0.934957,0.935013,0.935031,0.935016,0.934963,0.934887,0.934812,0.934753,0.934741,0.934558,0.932759,0.927729,0.92217,0.919124]::real[]
  ),
  (
    'd9fc5e5f-3671-505c-b046-1bb4913baf51', 'North Torrey Pines', 'north-torrey-pines', 'San Diego', 32.9372, -117.263238, ARRAY['torreypinesnorth','torreypinesnorthbeach','northtorreypinesstatebeach'],
    'beach', 'intermediate', 260, 270, 45, 90, true, 'SGX/53,25', 32.93719, -117.31682,
    'North Torrey Pines is the stretch of shifting sandbars north of the Los Peñasquitos Lagoon outlet. Check a few sets before picking a peak.',
    'Use the state beach North Lot off McGonigle Road. Follow the marked beach route and check the surf flags before heading north.',
    ARRAY['Rip currents','Lagoon outlet'], 'Respect the swimming zone and keep clear of the lagoon outlet.',
    'Watch for west swell and light east wind. The bars change after storms.',
    '[{"publisher":"California State Parks","url":"https://www.parks.ca.gov/?page_id=658","fields":["access_tips","identity"],"retrievedAt":"2026-12-29"},{"publisher":"California Beaches","url":"https://www.californiabeaches.com/beach/torrey-pines-state-beach-north-beach/","fields":["access_tips","warnings"],"retrievedAt":"2026-12-29"},{"publisher":"Surfline","url":"https://www.surfline.com/surf-report/torrey-pines-state-beach/584204204e65fad6a7709994/spot-guide","fields":["description","break_type","hazards"],"retrievedAt":"2026-12-29"},{"publisher":"Surf-Forecast","url":"https://www.surf-forecast.com/breaks/North-Torrey-Pines","fields":["identity","break_type","swell_window_center_deg","wind_offshore_deg"],"retrievedAt":"2026-12-29"},{"publisher":"City of San Diego","url":"https://www.sandiego.gov/lifeguards/safety/ripcurrent","fields":["hazards"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-117.269643,32.930000,-117.255357,32.942000&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["lat","lon","aspect_deg"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Street Map","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/export?bbox=-117.269643,32.930000,-117.255357,32.942000&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["access_tips","city"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.936,-117.2595","fields":["nws_forecast_zone","nws_office"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.93719,-117.31682","fields":["offshore_grid"],"retrievedAt":"2026-12-29"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/stationhome.html?id=9410230","fields":["tide_station"],"retrievedAt":"2026-12-29"},{"publisher":"Open-Meteo","url":"https://marine-api.open-meteo.com/v1/marine?latitude=32.9372&longitude=-117.263238&hourly=wave_height,wave_period,wave_direction&forecast_days=2","fields":["forecast_source_id"],"retrievedAt":"2026-12-29"}]'::jsonb,
    ARRAY[0.47117,0.385762,0.315835,0.258584,0.21171,0.173334,0.115155,0.041126,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.008,0.009674,0.044474,0.116829,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0.92398,0.740404,0.575489,0.518131,0.575489,0.740404,0.847961,0.740404,0.575489]::real[],
    ARRAY[0.916326,0.904382,0.877491,0.827233,0.773233,0.727774,0.68222,0.660214,0.682025,0.726899,0.768045,0.794401,0.80301,0.793161,0.785216,0.792931,0.806281,0.820675,0.836824,0.852418,0.868812,0.883987,0.892183,0.895807,0.899493,0.904527,0.91132,0.916628,0.913917,0.906648,0.902892,0.902791,0.905862,0.915625,0.927835,0.933819,0.934604,0.934453,0.934421,0.934447,0.934438,0.934433,0.934278,0.933957,0.933796,0.933796,0.933796,0.933946,0.934244,0.934393,0.934393,0.934393,0.934393,0.934393,0.934445,0.934547,0.934597,0.934657,0.93478,0.934829,0.934795,0.934712,0.934589,0.934357,0.933812,0.933283,0.933384,0.933879,0.934238,0.933399,0.929818,0.924012]::real[]
  ),
  (
    'b1d1300b-7a47-5419-b0bf-2e1dab0b8110', 'North Scripps', 'north-scripps', 'La Jolla', 32.869, -117.255433, ARRAY['scrippsnorth','northscrippspier','scrippspiernorth'],
    'beach', 'intermediate', 290, 270, 45, 112, true, 'SGX/52,22', 32.86899, -117.30897,
    'North Scripps is the beach break beyond the north side of Scripps Pier. Look for a sandbar away from the pilings toward the bluffs.',
    'Use the public beach access at Discovery Way in La Jolla. Check the tide and posted signs before walking north.',
    ARRAY['Rip currents','Pier pilings'], 'Stay clear of the pier and follow lifeguard directions.',
    'West swell and light east-southeast wind suit this side of the pier.',
    '[{"publisher":"Go Visit San Diego","url":"https://www.govisitsandiego.com/beaches/la-jolla-beaches/scripps/","fields":["access_tips","identity"],"retrievedAt":"2026-12-29"},{"publisher":"Surf-Forecast","url":"https://www.surf-forecast.com/breaks/North-Scripps","fields":["identity","break_type","swell_window_center_deg","wind_offshore_deg"],"retrievedAt":"2026-12-29"},{"publisher":"City of San Diego","url":"https://www.sandiego.gov/lifeguards/safety/ripcurrent","fields":["hazards"],"retrievedAt":"2026-12-29"},{"publisher":"City of San Diego","url":"https://www.sandiego.gov/lifeguards/safety/bchreg","fields":["warnings"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-117.260000,32.864800,-117.250000,32.873200&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["lat","lon","aspect_deg"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Street Map","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/export?bbox=-117.260000,32.864800,-117.250000,32.873200&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["access_tips","city"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.868,-117.252","fields":["nws_forecast_zone","nws_office"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.86899,-117.30897","fields":["offshore_grid"],"retrievedAt":"2026-12-29"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/stationhome.html?id=9410230","fields":["tide_station"],"retrievedAt":"2026-12-29"},{"publisher":"Open-Meteo","url":"https://marine-api.open-meteo.com/v1/marine?latitude=32.869&longitude=-117.255433&hourly=wave_height,wave_period,wave_direction&forecast_days=2","fields":["forecast_source_id"],"retrievedAt":"2026-12-29"}]'::jsonb,
    ARRAY[0.847961,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.173334,0.118812,0.052097,0.020645,0.01668,0.013023,0.008381,0.004121,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002121,0.001414,0.003414,0.006707,0.009674,0.013023,0.01668,0.040122,0.086624,0.124028,0.151488,0.185027,0.225993,0.276029,0.345647,0.432306,0.545314,0.671406,0.735792,0.730886,0.783596,0.847961,0.847961,0.92398,1,1,1,1,1,0.92398,0.740404,0.575489,0.47117,0.40307,0.40307,0.47117,0.575489,0.740404,0.92398,1,1,1,0.92398,0.740404,0.575489,0.518131,0.575489,0.740404]::real[],
    ARRAY[0.927658,0.920109,0.911503,0.901908,0.890475,0.879534,0.868216,0.849281,0.754532,0.555188,0.395391,0.351847,0.342355,0.328076,0.308989,0.276699,0.257274,0.263563,0.292509,0.330177,0.36316,0.414273,0.473814,0.517404,0.530979,0.524789,0.559015,0.64574,0.736328,0.797163,0.835348,0.861262,0.870068,0.872435,0.878794,0.886401,0.891524,0.894773,0.901421,0.910786,0.91832,0.923581,0.926538,0.928675,0.931446,0.933555,0.934164,0.934098,0.933969,0.933944,0.934009,0.934005,0.933969,0.933454,0.932425,0.93191,0.931969,0.932075,0.932281,0.932697,0.933142,0.933675,0.9343,0.934603,0.934656,0.934618,0.934374,0.934011,0.933746,0.933815,0.934179,0.93272]::real[]
  ),
  (
    '90116eb9-0226-543e-82c3-5dd1c0ed6fac', 'Little Point', 'little-point', 'La Jolla', 32.83402, -117.2829, ARRAY['littlepointlajolla'],
    'reef', 'advanced', 255, 225, 40, 90, true, 'SGX/51,20', 32.83401, -117.33642,
    'Little Point is the rocky left at the south end of Marine Street Beach, north of Windansea. The takeoff is tight. Wait your turn and give the rider room.',
    'Use the public Sea Lane steps to Marine Street Beach. Check the shoreline south toward the point and stay off private paths.',
    ARRAY['Shallow rocks','Rip currents','Tight takeoff'], 'The reef gets shallow at low tide. Check your exit before paddling out.',
    'Watch for southwest swell, light east wind and a rising tide.',
    '[{"publisher":"City of San Diego","url":"https://www.sandiego.gov/sites/default/files/legacy/planning/community/profiles/pdf/cp/cpljfullversion.pdf#page=158","fields":["access_tips"],"retrievedAt":"2026-12-29"},{"publisher":"SurfSpots","url":"https://www.surfspots.co/spot/little-point","fields":["hazards","description","best_conditions_prose"],"retrievedAt":"2026-12-29"},{"publisher":"Surf-Forecast","url":"https://www.surf-forecast.com/breaks/Little-Point","fields":["identity","break_type","swell_window_center_deg","wind_offshore_deg"],"retrievedAt":"2026-12-29"},{"publisher":"City of San Diego","url":"https://www.sandiego.gov/lifeguards/safety/ripcurrent","fields":["hazards"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-117.287000,32.830100,-117.277000,32.838500&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["lat","lon","aspect_deg"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Street Map","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/export?bbox=-117.287000,32.830100,-117.277000,32.838500&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["access_tips","city"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.8345,-117.28","fields":["nws_forecast_zone","nws_office"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.83401,-117.33642","fields":["offshore_grid"],"retrievedAt":"2026-12-29"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/stationhome.html?id=9410230","fields":["tide_station"],"retrievedAt":"2026-12-29"},{"publisher":"Open-Meteo","url":"https://marine-api.open-meteo.com/v1/marine?latitude=32.83402&longitude=-117.2829&hourly=wave_height,wave_period,wave_direction&forecast_days=2","fields":["forecast_source_id"],"retrievedAt":"2026-12-29"}]'::jsonb,
    ARRAY[0.258584,0.21171,0.173334,0.113862,0.037247,0.002828,0.002828,0.004121,0.006707,0.008,0.008,0.006707,0.004121,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.037247,0.113862,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.847961,0.740404,0.575489,0.47117,0.40307,0.40307,0.47117,0.575489,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835]::real[],
    ARRAY[0.934364,0.933115,0.930151,0.923891,0.911749,0.899806,0.892521,0.884184,0.873425,0.864903,0.857526,0.84597,0.829765,0.812887,0.801479,0.801526,0.80786,0.81167,0.812159,0.806131,0.795291,0.788613,0.789423,0.791902,0.79118,0.791897,0.802393,0.825566,0.848069,0.866213,0.886512,0.903252,0.915465,0.923601,0.928664,0.932774,0.934199,0.93421,0.93421,0.93421,0.93421,0.934415,0.934826,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.93486,0.934518,0.934348,0.934348,0.934348,0.934348,0.934348,0.934285,0.934159,0.934096,0.93417,0.934319,0.934386]::real[]
  ),
  (
    'c475bbe5-8906-502f-9970-46d6e584a8f0', 'Law Street', 'law-street', 'San Diego', 32.801372, -117.261533, ARRAY['lawst','lawstreetbeach'],
    'beach', 'intermediate', 245, 270, 45, 68, false, 'SGX/52,19', 32.80136, -117.31503,
    'Law Street is the sandbar break below Palisades Park in North Pacific Beach. It sits south of Tourmaline and north of the Diamond Street stairs.',
    'Use the beach access at the west end of Law Street. Check the lifeguard flags for the current board zone.',
    ARRAY['Rip currents','Shared swimming area'], 'Keep boards out of marked swimming areas.',
    'West swell and light east-northeast wind are worth a check when the bars line up.',
    '[{"publisher":"California Beaches","url":"https://www.californiabeaches.com/beach/north-pacific-beach/","fields":["access_tips"],"retrievedAt":"2026-12-29"},{"publisher":"San Diego Tourism Authority","url":"https://www.sandiego.org/beaches-neighborhoods/beaches/pacific-beach-beaches","fields":["access_tips","swimming_areas"],"retrievedAt":"2026-12-29"},{"publisher":"Surf-Forecast","url":"https://www.surf-forecast.com/breaks/Law-Street","fields":["identity","break_type","swell_window_center_deg","wind_offshore_deg"],"retrievedAt":"2026-12-29"},{"publisher":"City of San Diego","url":"https://www.sandiego.gov/lifeguards/safety/bchreg","fields":["warnings"],"retrievedAt":"2026-12-29"},{"publisher":"City of San Diego","url":"https://www.sandiego.gov/lifeguards/safety/ripcurrent","fields":["hazards"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-117.264500,32.795800,-117.254500,32.804200&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["lat","lon","aspect_deg"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Street Map","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/export?bbox=-117.264500,32.795800,-117.254500,32.804200&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["access_tips","city"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.8018,-117.258","fields":["nws_forecast_zone","nws_office"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.80136,-117.31503","fields":["offshore_grid"],"retrievedAt":"2026-12-29"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/stationhome.html?id=9410230","fields":["tide_station"],"retrievedAt":"2026-12-29"},{"publisher":"Open-Meteo","url":"https://marine-api.open-meteo.com/v1/marine?latitude=32.801372&longitude=-117.261533&hourly=wave_height,wave_period,wave_direction&forecast_days=2","fields":["forecast_source_id"],"retrievedAt":"2026-12-29"}]'::jsonb,
    ARRAY[0.002,0,0,0,0,0,0,0,0,0,0,0.035126,0.113155,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.333355,0.340797,0.402292,0.491361,0.632168,0.724001,0.632168,0.53423,0.580486,0.740404,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.187771,0.16439,0.116645,0.096476,0.114292,0.121478,0.100738,0.065703,0.035486,0.017254,0.009674,0.006]::real[],
    ARRAY[0.823434,0.817447,0.816777,0.821979,0.832411,0.8391,0.834693,0.822153,0.816228,0.821292,0.826182,0.827208,0.830064,0.838912,0.849633,0.856054,0.860495,0.864234,0.866823,0.869821,0.87218,0.875556,0.881574,0.888208,0.895129,0.900772,0.90769,0.918893,0.927822,0.931431,0.932944,0.933763,0.934161,0.934414,0.934654,0.934873,0.934955,0.934959,0.935002,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.934997,0.934917,0.934847,0.9348,0.93481,0.934815,0.934771,0.934772,0.934801,0.934876,0.934948,0.934957,0.934668,0.932495,0.928746,0.926085,0.922813,0.915103,0.90037,0.874924,0.843753]::real[]
  ),
  (
    'cd06ee78-32f3-55a4-a00e-eaca954c566c', 'Diamond Street', 'diamond-street', 'San Diego', 32.798726, -117.26005, ARRAY['diamondst','diamondstreetbeach'],
    'beach', 'intermediate', 250, 270, 45, 68, false, 'SGX/52,18', 32.79871, -117.31354,
    'Diamond Street is the beach break between Law Street and Crystal Pier in Pacific Beach. Look for a peak off the street end as the sand shifts.',
    'Take the beach access at the west end of Diamond Street. Check the posted surf zones before entering the water.',
    ARRAY['Rip currents','Shared swimming area'], 'Follow lifeguard flags and keep clear of swimmers and the pier.',
    'Look for a west swell with light east-northeast wind.',
    '[{"publisher":"California Beaches","url":"https://www.californiabeaches.com/beach/north-pacific-beach/","fields":["access_tips"],"retrievedAt":"2026-12-29"},{"publisher":"San Diego Tourism Authority","url":"https://www.sandiego.org/beaches-neighborhoods/beaches/pacific-beach-beaches","fields":["access_tips","swimming_areas"],"retrievedAt":"2026-12-29"},{"publisher":"Surf-Forecast","url":"https://www.surf-forecast.com/breaks/Diamond-Street","fields":["identity","break_type","swell_window_center_deg","wind_offshore_deg"],"retrievedAt":"2026-12-29"},{"publisher":"City of San Diego","url":"https://www.sandiego.gov/lifeguards/safety/bchreg","fields":["warnings"],"retrievedAt":"2026-12-29"},{"publisher":"City of San Diego","url":"https://www.sandiego.gov/lifeguards/safety/ripcurrent","fields":["hazards"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Imagery","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=-117.264500,32.795800,-117.254500,32.804200&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["lat","lon","aspect_deg"],"retrievedAt":"2026-12-29"},{"publisher":"Esri World Street Map","url":"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/export?bbox=-117.264500,32.795800,-117.254500,32.804200&bboxSR=4326&imageSR=3857&size=600,600&format=jpg&f=image","fields":["access_tips","city"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.799,-117.257","fields":["nws_forecast_zone","nws_office"],"retrievedAt":"2026-12-29"},{"publisher":"NWS","url":"https://api.weather.gov/points/32.79871,-117.31354","fields":["offshore_grid"],"retrievedAt":"2026-12-29"},{"publisher":"NOAA CO-OPS","url":"https://tidesandcurrents.noaa.gov/stationhome.html?id=9410230","fields":["tide_station"],"retrievedAt":"2026-12-29"},{"publisher":"Open-Meteo","url":"https://marine-api.open-meteo.com/v1/marine?latitude=32.798726&longitude=-117.26005&hourly=wave_height,wave_period,wave_direction&forecast_days=2","fields":["forecast_source_id"],"retrievedAt":"2026-12-29"}]'::jsonb,
    ARRAY[0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.002828,0.004121,0.006707,0.041126,0.115155,0.173334,0.21171,0.258584,0.315835,0.385762,0.47117,0.575489,0.740404,0.92398,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835,0.258584,0.21171,0.181111,0.181111,0.21171,0.346048,0.490762,0.473225,0.47117,0.575489,0.740404,0.847961,0.847961,0.92398,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0.92398,0.740404,0.575489,0.47117,0.385762,0.315835,0.260182,0.214907,0.174932,0.116829,0.044474,0.008381,0.004121]::real[],
    ARRAY[0.875108,0.86507,0.861015,0.861288,0.859224,0.854169,0.851913,0.846995,0.838508,0.835241,0.8368,0.841546,0.84888,0.855816,0.860905,0.864441,0.867806,0.872687,0.877722,0.88183,0.888391,0.895506,0.900762,0.905862,0.909742,0.912957,0.916604,0.921252,0.926767,0.930526,0.932062,0.932853,0.933489,0.933949,0.934312,0.934546,0.934591,0.934577,0.934631,0.934688,0.934715,0.934793,0.934849,0.934849,0.934849,0.934855,0.934866,0.934912,0.934946,0.934895,0.934849,0.934895,0.934985,0.935031,0.935031,0.935031,0.935031,0.935031,0.935031,0.934978,0.934872,0.934793,0.93466,0.934486,0.93361,0.931253,0.92843,0.924324,0.917874,0.911151,0.902533,0.889286]::real[]
  );

DO $$
BEGIN
  IF (SELECT count(*) FROM _sd_breaks) <> 7 OR EXISTS (
    SELECT FROM _sd_breaks n, unnest(n.swell || n.wind) bin
    WHERE bin IS NULL OR bin NOT BETWEEN 0 AND 1
  ) THEN RAISE EXCEPTION 'Invalid San Diego batch or terrain'; END IF;

  -- Include retired and private rows. Preserve the three reviewed neighboring breaks.
  IF EXISTS (
    SELECT FROM _sd_breaks n JOIN public.beaches b ON b.id <> n.id
    WHERE lower(b.name) = lower(n.name) OR lower(b.slug) = n.slug
       OR regexp_replace(lower(b.name), '[^a-z]', '', 'g') = ANY(n.aliases || ARRAY[replace(n.slug, '-', '')])
       OR regexp_replace(lower(b.slug), '[^a-z]', '', 'g') = ANY(n.aliases || ARRAY[replace(n.slug, '-', '')])
       OR (ST_DWithin(b.geog, ST_Point(n.lon, n.lat, 4326)::geography, 300) AND NOT EXISTS (
         SELECT FROM (VALUES
           ('tabletops', '5a34b2ac-01b9-4b83-8c05-c47b1b55d923'::uuid, 'seaside-reef', 32.99876, -117.278036),
           ('north-scripps', '4b0cf129-c706-4e24-8210-2219defc5ea7', 'scripps', 32.867, -117.2573),
           ('diamond-street', '65809772-20bc-4009-b9b2-89c8ef3c4127', 'pacific-beach', 32.797429, -117.258157)
         ) AS neighbor(candidate, id, slug, lat, lon)
         WHERE n.slug = neighbor.candidate AND b.id = neighbor.id AND b.slug = neighbor.slug
           AND b.lat = neighbor.lat::float8 AND b.lon = neighbor.lon::float8
       ))
  ) OR EXISTS (
    SELECT FROM _sd_breaks n JOIN public.beaches b USING (id)
    WHERE (b.name, b.slug, b.city, b.state, b.lat, b.lon, b.is_private, b.deleted_at)
      IS DISTINCT FROM (n.name, n.slug, n.city, 'CA'::text, n.lat, n.lon, false, NULL::timestamptz)
  ) THEN RAISE EXCEPTION 'San Diego identity or proximity conflict'; END IF;
END $$;

INSERT INTO public.beaches (
  id, name, slug, city, state, country, region, timezone, lat, lon, is_private,
  break_type, skill_level, hazards, description, access_tips, warnings, best_conditions_prose,
  aspect_deg, swell_window_min_deg, swell_window_max_deg, swell_window_center_deg,
  swell_window_halfwidth_deg, wind_offshore_deg, preferred_tide_direction,
  nws_office, nws_forecast_zone, preference_model, seo_indexable, recommendation_eligible,
  editorial_sources, swell_access_factors, wind_exposure_factors, terrain_enabled, terrain_status,
  terrain_method, terrain_params, terrain_params_hash, terrain_analyzed_at, wind_analyzed_at,
  swell_analyzed_at, terrain_analysis_debug
)
SELECT
  n.id, n.name, n.slug, n.city, 'CA', 'USA', 'San Diego', 'America/Los_Angeles', n.lat, n.lon, false,
  n.kind, n.skill, n.hazards, n.description, n.access_tips, ARRAY[n.warning], n.conditions,
  n.aspect, (n.center_deg - n.halfwidth + 360) % 360, (n.center_deg + n.halfwidth) % 360,
  n.center_deg, n.halfwidth, n.offshore, CASE WHEN n.slug = 'little-point' THEN 'rising' END,
  'SGX', 'CAZ043',
  jsonb_build_object(
    'recommendation_ready', false,
    'eligibility_reason', 'Verify local skill, tide, forecast and media before promotion.',
    'skill_validation', jsonb_build_object('status', 'pending_local_validation', 'minimum_skill', n.skill),
    'tide_calibration', jsonb_build_object('status', 'unvalidated', 'hard_gate', false,
      'candidate_station_id', '9410230', 'datum', 'MLLW'),
    'forecast_anchors', jsonb_build_object('marine_provider', 'open_meteo', 'nws_grid', n.grid,
      'nws_original_coordinate', jsonb_build_array(n.lat, n.lon),
      'nws_used_coordinate', jsonb_build_array(n.grid_lat, n.grid_lon),
      'nws_offshore_shift_km', 5, 'nws_offshore_bearing_deg', 270)
  ), false, false, n.sources, n.swell, n.wind, n.use_terrain, 'ok', 'dem_horizon_v1',
  '{"max_radius_m":5000,"blockage_threshold_m":3000,"swell_ray_length_m":3500,"step_m":60,"angle_mid":8,"k":3,"min_exposure":0.15,"wrap_lambda":0.04,"max_wrap_angle":45,"smoothing_kernel":[0.25,0.5,0.25],"dem_source":"copernicus","resolution_m":30,"near_far_split_m":500}'::jsonb,
  'b00b79ecf6aaa5edce8ee435af2d4a5e1921a81997182f403fda9741963e7f6a',
  '2026-12-29T05:12:00Z', '2026-12-29T05:12:00Z', '2026-12-29T05:12:00Z',
  jsonb_build_object('source', 'AWS Terrarium', 'coordinate', jsonb_build_array(n.lat, n.lon),
    'review', CASE WHEN n.use_terrain THEN 'reviewed' ELSE 'hold_land_blocking' END)
FROM _sd_breaks n
WHERE NOT EXISTS (SELECT FROM public.beaches b WHERE b.id = n.id);

INSERT INTO public.beach_sources (beach_id, forecast_source_id)
SELECT n.id, 'open_meteo' FROM _sd_breaks n
WHERE NOT EXISTS (SELECT FROM public.beach_sources s WHERE s.beach_id = n.id);

DO $$
BEGIN
  IF (
    SELECT count(*) FROM _sd_breaks n JOIN public.beaches b USING (id)
    JOIN public.beach_sources s ON s.beach_id = b.id
    WHERE b.slug = n.slug AND b.name = n.name AND b.city = n.city
      AND ST_DWithin(b.geog, ST_Point(n.lon, n.lat, 4326)::geography, 1)
      AND b.timezone = 'America/Los_Angeles' AND NOT b.is_private AND b.deleted_at IS NULL
      AND b.nws_office = 'SGX' AND b.nws_forecast_zone = 'CAZ043'
      AND b.swell_access_factors = n.swell AND b.wind_exposure_factors = n.wind
      AND b.terrain_enabled = n.use_terrain AND b.shoaling_factors IS NULL
      AND NOT b.seo_indexable AND NOT b.recommendation_eligible
      AND s.forecast_source_id = 'open_meteo' AND s.camera_url IS NULL
      AND NOT EXISTS (SELECT FROM public.beach_photos p WHERE p.beach_id = b.id AND p.deleted_at IS NULL)
  ) <> 7 THEN RAISE EXCEPTION 'Expected seven public breaks, seven sources and no media or promotion'; END IF;
END $$;

COMMIT;
