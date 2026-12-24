-- City editorial batch 2026-12-24: reviewed, sourced copy for 10 US city hubs.
-- Rows only (intent 'general'). No schema change. Safe to re-run: a row that an editor
-- rejected later (seo_indexable = false) is left as it is.
-- Off switch: set seo_indexable = false on a row (an editorial rejection keeps the hub noindex).

BEGIN;

WITH city_rows (
  city_slug,
  state_slug,
  city_name,
  region_label,
  description,
  session_timing,
  quick_links,
  featured_intents,
  planning_checklist,
  editorial_sources,
  seo_intro,
  seo_local_guidance
) AS (
  VALUES
    (
      'rincon',
      'pr',
      'Rincón',
      'Northwest Puerto Rico',
      ARRAY[
        'Rincón''s surf wraps around a point on the west end of Puerto Rico. Sandy Beach and The Point at Sandy sit on the north side of the point, Domes and Indicators break near the lighthouse, María''s is south of them, and Tres Palmas is the reef farthest south.',
        'Quiver''s data has these breaks facing west-northwest to northwest, with a wind from the east-southeast blowing offshore. Quiver keeps the preferred tide low at most of them and wants it rising at Domes and Tres Palmas. Its best months run from November to March. Shallow reef, sea urchins and strong currents show up in Quiver''s notes for nearly every spot.',
        'Tres Palmas lies inside the Tres Palmas Marine Reserve, and Sea Grant Puerto Rico names surfing as the reserve''s best-known use. The reserve holds one of the island''s most extensive elkhorn coral communities. NWS San Juan''s surf zone forecast covers the beaches of Aguada, Añasco and Rincón and gives a rip current risk for them.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Go early. Quiver notes that Sandy Beach is cleaner in the morning, before the trade winds build."}, {"icon": "clock", "title": "Now", "summary": "Read the NWS San Juan rip current risk. NWS says rips can form near reefs even on a low-risk day."}, {"icon": "calendar", "title": "Weekend", "summary": "On a north swell, parking by the lighthouse and at Sandy Beach goes first. Arrive before the lineup fills."}]'::jsonb,
      '[{"label": "Domes", "href": "/pr/rincon/domes"}, {"label": "Tres Palmas", "href": "/pr/rincon/tres-palmas"}, {"label": "María''s", "href": "/pr/rincon/marias"}, {"label": "Sandy Beach", "href": "/pr/rincon/sandy-beach-rincon"}, {"label": "Rincón tide chart", "href": "/tide/rincon"}, {"label": "Best time to surf Rincón", "href": "/best-time-to-surf/rincon"}, {"label": "Puerto Rico forecast", "href": "/forecast/puerto-rico"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Pack reef booties. Quiver flags urchins at Domes, Indicators, María''s and Tres Palmas.',
        'Watch a few sets from shore before you paddle out at Tres Palmas.',
        'Keep fins and feet off the elkhorn coral inside the reserve.',
        'For the tide, NOAA''s nearby station is Mayagüez (9759394).'
      ]::text[],
      '[{"url": "https://tgftp.nws.noaa.gov/data/raw/fz/fzca52.tjsj.srf.sju.txt", "publisher": "National Weather Service San Juan", "retrievedAt": "2026-12-24T23:32:50Z"}, {"url": "https://www.weather.gov/sju/beach", "publisher": "National Weather Service San Juan", "retrievedAt": "2026-12-24T23:31:14Z"}, {"url": "https://seagrantpr.org/en/marine-outreach/coastal-initiatives/", "publisher": "Sea Grant Puerto Rico", "retrievedAt": "2026-12-24T23:33:25Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9759394.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-24T23:31:14Z"}]'::jsonb,
      'Rincón surf covers Domes, Indicators, María''s, Tres Palmas and the Sandy Beach peaks on Puerto Rico''s northwest corner.',
      'Tres Palmas sits inside a marine reserve that protects elkhorn coral. NWS San Juan''s surf zone forecast covers Rincón''s beaches and rates their rip current risk.'
    ),
    (
      'santa-monica',
      'ca',
      'Santa Monica',
      'Los Angeles County, California',
      ARRAY[
        'Santa Monica has three surf zones in Quiver: Bay Street, where waves wedge off a breakwater; the main beach by the pier; and Will Rogers State Beach to the north, off Pacific Coast Highway near Temescal Canyon Road.',
        'All three face southwest. In Quiver''s data they open to swells between south-southwest and west, and they like a low to mid tide when the wind blows from the northeast. The best months in Quiver run from November into February, and it lists crowds at every spot.',
        'Los Angeles County lifeguards keep boards out of the area between their flags. When a tower flies the black ball flag, the water around it is for swimming and bodyboarding only. County rules end surfing at sundown. Public Health says to avoid the ocean for 3 days after significant rain, especially near flowing storm drains, creeks and rivers.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "A low to mid tide and a northeast wind give these beaches their best shape."}, {"icon": "clock", "title": "Now", "summary": "Look at the nearest tower first. A black ball flag closes the water around it to surfboards."}, {"icon": "calendar", "title": "Weekend", "summary": "Will Rogers is an LA County beach with lifeguards during daylight hours. Expect company at all three spots."}]'::jsonb,
      '[{"label": "Bay Street", "href": "/ca/santa-monica/bay-street-santa-monica-ca"}, {"label": "Santa Monica Beach", "href": "/ca/santa-monica/santa-monica-beach-santa-monica-ca"}, {"label": "Will Rogers State Beach", "href": "/ca/santa-monica/will-rogers-state-beach-santa-monica-ca"}, {"label": "Santa Monica tide chart", "href": "/tide/santa-monica"}, {"label": "Best time to surf Santa Monica", "href": "/best-time-to-surf/santa-monica"}, {"label": "Los Angeles forecast", "href": "/forecast/los-angeles"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Paddle out away from the flagged swim area.',
        'Be on the sand before sundown.',
        'Give the ocean 3 days after a big rain.',
        'For current water status, call the county advisory hotline at 800-525-5662.'
      ]::text[],
      '[{"url": "https://fire.lacounty.gov/lifeguard-faqs/", "publisher": "Los Angeles County Fire Department (Lifeguards)", "retrievedAt": "2026-12-24T23:31:05Z"}, {"url": "https://beaches.lacounty.gov/will-rogers-beach/", "publisher": "LA County Department of Beaches & Harbors", "retrievedAt": "2026-12-24T23:31:20Z"}, {"url": "https://admin.publichealth.lacounty.gov/phcommon/public/eh/water_quality/beach_grades.cfm", "publisher": "LA County Department of Public Health", "retrievedAt": "2026-12-24T23:31:42Z"}, {"url": "https://www.parks.ca.gov/?page_id=625", "publisher": "California State Parks", "retrievedAt": "2026-12-24T23:31:42Z"}]'::jsonb,
      'Santa Monica surf covers Bay Street by the breakwater, the beach at the pier, and Will Rogers State Beach to the north.',
      'No surfing between the county''s swim flags or around a tower flying the black ball flag, and none after sundown. Public Health advises 3 days out of the water after significant rain.'
    ),
    (
      'kailua-kona',
      'hi',
      'Kailua-Kona',
      'Hawaiʻi Island, Hawaiʻi',
      ARRAY[
        'Kailua-Kona''s surf is on the west coast of Hawaiʻi Island. Banyans is a reef off Aliʻi Drive, south of the town center, and Pine Trees is a row of reef peaks at Kohanaiki, north of town. Farther north are three beaches in Kekaha Kai State Park: Mahaiʻula, Makalawena and Maniniʻōwali, also called Kua Bay.',
        'Quiver''s data has Banyans facing west and Pine Trees facing west-southwest, and Quiver opens both to anything between a southeast and a north swell. An east wind blows offshore. Both reefs like a low tide on the rise, and Quiver''s best months there run from October to March. Expect a shallow reef with urchins and a strong current at both.',
        'State Parks lists no lifeguards at Kekaha Kai and warns of dangerous rip currents and pounding shorebreak in high surf. The park is open 8 a.m. to 6:30 p.m., and its gates close at 7. Since January 2026, non-residents pay entry and parking fees in the Kua Bay section.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Check for an east wind before you drive to Banyans or Pine Trees. It blows offshore on this coast."}, {"icon": "clock", "title": "Now", "summary": "NWS Honolulu posts High Surf Advisories for west-facing Big Island shores. Look for one before a Kua Bay session."}, {"icon": "calendar", "title": "Weekend", "summary": "Plan Kekaha Kai days around park hours, and be back at the car before the gates lock at 7 p.m."}]'::jsonb,
      '[{"label": "Banyans", "href": "/hi/kailua-kona/banyans"}, {"label": "Pine Trees (Kohanaiki)", "href": "/hi/kailua-kona/pine-trees-kohanaiki"}, {"label": "Kua Bay", "href": "/hi/kailua-kona/maniniowali-beach-kua-bay"}, {"label": "Kailua-Kona tide chart", "href": "/tide/kailua-kona"}, {"label": "Kailua-Kona water temperature", "href": "/water-temp/kailua-kona"}, {"label": "Hawaiʻi forecast", "href": "/forecast/hawaii"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Keep 10 feet from turtles and 50 feet from monk seals, in and out of the water.',
        'Carry drinking water to Mahaiʻula. State Parks lists none there.',
        'Paddle out on a low, rising tide at Banyans and Pine Trees.',
        'NOAA''s Kawaihae station (1617433) is the tide reference up the coast.'
      ]::text[],
      '[{"url": "https://dlnr.hawaii.gov/dsp/parks/hawaii/kekaha-kai-kona-coast-state-park/", "publisher": "Hawaiʻi DLNR, Division of State Parks", "retrievedAt": "2026-12-24T23:31:31Z"}, {"url": "https://www.weather.gov/hfo/highsurfinfo", "publisher": "NOAA National Weather Service, Honolulu", "retrievedAt": "2026-12-24T23:31:07Z"}, {"url": "https://www.fisheries.noaa.gov/pacific-islands/marine-life-viewing-guidelines/viewing-marine-wildlife-hawaii", "publisher": "NOAA Fisheries", "retrievedAt": "2026-12-24T23:31:31Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/1617433.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-24T23:31:07Z"}]'::jsonb,
      'Kailua-Kona surf covers the reefs at Banyans and Pine Trees and the Kekaha Kai beaches north of town, on Hawaiʻi Island''s west coast.',
      'Kekaha Kai State Park has no lifeguards and locks its gates at 7 p.m. NOAA asks for 10 feet of space around sea turtles and 50 feet around monk seals.'
    ),
    (
      'aguadilla',
      'pr',
      'Aguadilla',
      'Northwest Puerto Rico',
      ARRAY[
        'Aguadilla''s surf is on Puerto Rico''s northwest coast. Crash Boat is a beach beside the old pier, Wilderness is a point to the north at the end of a rough dirt road, and Surfer''s Beach is farther north, near the old Ramey Air Force Base buildings.',
        'All three face northwest in Quiver''s data, so a southeast wind cleans them up. They are at their best in the winter, from October into March, and Quiver keeps their tide on the low side. Expect rocky entries at Surfer''s Beach and Wilderness, and boat traffic plus a current along the pier at Crash Boat.',
        'The NWS San Juan surf zone forecast for the northwest coast includes the beaches of Aguadilla, Camuy, Isabela and Quebradillas, with a daily rip current rating. NWS adds that on any day, rips often run near jetties, reefs and piers.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Surfer''s Beach and Wilderness need a southeast wind to stay clean."}, {"icon": "clock", "title": "Now", "summary": "At Crash Boat, stay out of the boat lanes and away from the current by the pier."}, {"icon": "calendar", "title": "Weekend", "summary": "Crash Boat''s lot fills fast on weekends. Come early, or pick a weekday."}]'::jsonb,
      '[{"label": "Crash Boat", "href": "/pr/aguadilla/crash-boat"}, {"label": "Surfer''s Beach", "href": "/pr/aguadilla/surfers-beach"}, {"label": "Wilderness", "href": "/pr/aguadilla/wilderness"}, {"label": "Aguadilla tide chart", "href": "/tide/aguadilla"}, {"label": "Best time to surf Aguadilla", "href": "/best-time-to-surf/aguadilla"}, {"label": "Puerto Rico forecast", "href": "/forecast/puerto-rico"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Drive a 4x4 on the dirt road to Wilderness.',
        'At Surfer''s Beach, go in and out through the small sandy channel.',
        'Lock the car and leave valuables at home when you park at Wilderness.',
        'NOAA has a tide station right at Crashboat Beach (9759412).'
      ]::text[],
      '[{"url": "https://forecast.weather.gov/product.php?site=NWS&product=srf&issuedby=SJU", "publisher": "National Weather Service San Juan (Surf Zone Forecast)", "retrievedAt": "2026-12-24T23:31:19Z"}, {"url": "https://www.weather.gov/sju/beach", "publisher": "National Weather Service San Juan", "retrievedAt": "2026-12-24T23:31:14Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9759412.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-24T23:31:06Z"}]'::jsonb,
      'Aguadilla surf covers Crash Boat, Wilderness and Surfer''s Beach on Puerto Rico''s northwest coast.',
      'NWS San Juan rates the rip current risk for Aguadilla''s beaches each day. At Crash Boat, keep clear of boats, swimmers and the pier.'
    ),
    (
      'ventura',
      'ca',
      'Ventura',
      'Ventura County, California',
      ARRAY[
        'Ventura''s surf starts at C Street, the point on the city''s beachfront, and runs up the coast. Emma Wood is a reef west of town, and Solimar Reef and Mondos sit farther northwest along the highway.',
        'Quiver''s data has C Street, Emma Wood and Solimar at their best from October to March, with a northeast wind offshore. Emma Wood and Solimar want a rising tide. Mondos is a small-day point that Quiver rates best from June to October. Its notes list rocks, shallow reef and strong currents across the reefs, and rocks and currents at C Street.',
        'State Parks runs San Buenaventura State Beach and Emma Wood State Beach. San Buenaventura has State lifeguards all year, with every tower staffed in summer. Both are open 7 a.m. to sunset, and dogs are not allowed on either beach. State Parks posts closures for Emma Wood North Beach on its page.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Wait for the tide to come up at Emma Wood and Solimar."}, {"icon": "clock", "title": "Now", "summary": "At C Street, study the rocks and the pull along the point first."}, {"icon": "calendar", "title": "Weekend", "summary": "On a good swell the Harbor Boulevard lots fill early. Get there first or plan to walk."}]'::jsonb,
      '[{"label": "C Street", "href": "/ca/ventura/c-street-ventura-ca"}, {"label": "Emma Wood", "href": "/ca/ventura/emma-wood-ventura-ca"}, {"label": "Solimar Reef", "href": "/ca/ventura/solimar-reef-ventura-ca"}, {"label": "Mondos Beach", "href": "/ca/ventura/mondos-beach-ventura-ca"}, {"label": "Ventura tide chart", "href": "/tide/ventura"}, {"label": "Surfing Ventura guide", "href": "/guides/surfing-ventura"}, {"label": "Ventura and Santa Barbara forecast", "href": "/forecast/ventura-santa-barbara"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Read the reef before you paddle at Emma Wood and Solimar.',
        'Skip the water during a storm and for up to three days after.',
        'For local water status, call the county hotline at (805) 662-6555.',
        'Ventura has its own NOAA tide station, 9411189.'
      ]::text[],
      '[{"url": "https://www.parks.ca.gov/?page_id=604", "publisher": "California State Parks", "retrievedAt": "2026-12-24T23:31:15Z"}, {"url": "https://parks.ca.gov/?page_id=600", "publisher": "California State Parks", "retrievedAt": "2026-12-24T23:31:15Z"}, {"url": "https://www.waterboards.ca.gov/water_issues/programs/beaches/beach_water_quality/", "publisher": "California State Water Resources Control Board", "retrievedAt": "2026-12-24T23:34:44Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9411189.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-24T23:31:56Z"}]'::jsonb,
      'Ventura surf covers C Street, the Emma Wood and Solimar reefs, and the small-day point at Mondos.',
      'San Buenaventura State Beach has State lifeguards all year. Dogs are banned on San Buenaventura and Emma Wood. After rain, Ventura County''s hotline at (805) 662-6555 gives the water status.'
    ),
    (
      'san-clemente',
      'ca',
      'San Clemente',
      'Orange County, California',
      ARRAY[
        'San Clemente''s surf runs from Poche Beach at the north end past 204s, the pier, T-Street, Riviera and San Clemente State Beach, then on to Cottons, Church and Old Man''s near San Mateo Point.',
        'The town faces southwest. Quiver''s data rates south swell from June to October as best at Church, Cottons, Riviera, T-Street and the state beach, with a northeast wind offshore. It lists rocks and cobblestones at Cottons and Church and rip currents along most of the beach.',
        'City Marine Safety staffs the beaches from 8 a.m. until dusk every day of the year, and says rip currents cause over 90% of its swimmer rescues. It asks that boards be used only with a leash and suggests a breakaway leash. City beaches are open 4 a.m. to 10 p.m., and jumping or diving from the pier is not allowed.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "On a south swell, leave time for the walk or bike to Cottons and Church. There is no lot at the waves."}, {"icon": "clock", "title": "Now", "summary": "Lifeguards can close an area to any activity on crowded days. Ask at the tower if you are unsure."}, {"icon": "calendar", "title": "Weekend", "summary": "City meters run 9 a.m. to 10 p.m. at North Beach, the Pier Bowl and T-Street, and the spots near the T-Street stairs go first."}]'::jsonb,
      '[{"label": "T-Street", "href": "/ca/san-clemente/t-street"}, {"label": "San Clemente Pier", "href": "/ca/san-clemente/san-clemente-pier-northside"}, {"label": "Cottons", "href": "/ca/san-clemente/cottons"}, {"label": "Poche Beach", "href": "/ca/san-clemente/poche-beach"}, {"label": "Old Man''s", "href": "/ca/san-clemente/old-mans-sano"}, {"label": "San Clemente tide chart", "href": "/tide/san-clemente"}, {"label": "Orange County forecast", "href": "/forecast/orange-county"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Use a breakaway leash, as Marine Safety suggests.',
        'Wait 72 hours after a rainstorm before you go back in, as the county advises.',
        'Take the steep trails at the state beach slowly; State Parks says some visitors need help on them.',
        'Plan on cobblestones under your feet at Cottons and Church.'
      ]::text[],
      '[{"url": "https://www.sanclemente.gov/department-services/safety-services/lifeguard-services", "publisher": "City of San Clemente Marine Safety", "retrievedAt": "2026-12-24T23:32:21Z"}, {"url": "https://www.sanclemente.gov/m/faq?cat=17", "publisher": "City of San Clemente (FAQ)", "retrievedAt": "2026-12-24T23:32:21Z"}, {"url": "https://www.parks.ca.gov/?page_id=646", "publisher": "California State Parks", "retrievedAt": "2026-12-24T23:32:20Z"}, {"url": "https://www.ochealthinfo.com/services-programs/environment-food-safety/water/beach-faqs", "publisher": "OC Health Care Agency", "retrievedAt": "2026-12-24T23:32:22Z"}]'::jsonb,
      'San Clemente surf runs from Poche Beach past the pier and T-Street to Cottons, Church and Old Man''s at the south end of Orange County.',
      'City lifeguards staff the beaches from 8 a.m. until dusk every day, and beaches are open 4 a.m. to 10 p.m. Orange County says runoff can make the water unsafe for at least 72 hours after rain.'
    ),
    (
      'san-onofre',
      'ca',
      'San Onofre',
      'San Diego County, California',
      ARRAY[
        'San Onofre''s surf sits inside San Onofre State Beach, south of San Clemente. Upper and Lower Trestles are the main peaks, Middles is just south of them, and State Parks calls Trails the most southern of the area''s surf spots, with both rock and sand bottom.',
        'The Trestles peaks face south-southwest, and Quiver lets in swell from the southeast through the northwest. Lowers grooms best under an east-northeast breeze on a rising tide. Quiver rates Lowers best from March to October. Its notes list shallow reef at Lowers and rocks and sea urchins at Uppers.',
        'Trestles has no vehicle access. State Parks describes a long walk on a nature trail from the north or south end, and a 1.5-mile trail from San Mateo Campground. The bluffs area offers day-use parking along Old Highway 101 and is open 6 a.m. to sunset. Alcohol is not allowed on any San Onofre beach.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Lowers wants the tide coming up and a light east-northeast wind."}, {"icon": "clock", "title": "Now", "summary": "State Parks posts closures for Surf Beach and the bluffs. Read its notices before you leave home."}, {"icon": "calendar", "title": "Weekend", "summary": "Pack water and a light leash. Quiver puts the walk or bike from parking to Uppers at 10 to 15 minutes."}]'::jsonb,
      '[{"label": "Lower Trestles", "href": "/ca/san-onofre/lower-trestles"}, {"label": "Upper Trestles", "href": "/ca/san-onofre/upper-trestles"}, {"label": "Middles", "href": "/ca/san-onofre/middles"}, {"label": "Trails", "href": "/ca/san-onofre/trails"}, {"label": "San Onofre tide chart", "href": "/tide/san-onofre"}, {"label": "Best time to surf San Onofre", "href": "/best-time-to-surf/san-onofre"}, {"label": "San Diego forecast", "href": "/forecast/san-diego"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Bring water for the trail to Trestles.',
        'Budget for the vehicle day-use fee if you park on the bluffs.',
        'Track incoming swell on CDIP''s Oceanside Offshore buoy (045).',
        'Mind the reef at Lowers and the urchins at Uppers.'
      ]::text[],
      '[{"url": "https://www.parks.ca.gov/?page_id=647", "publisher": "California State Parks", "retrievedAt": "2026-12-24T23:31:05Z"}, {"url": "https://www.parks.ca.gov/post/155", "publisher": "California State Parks", "retrievedAt": "2026-12-24T23:31:54Z"}, {"url": "https://cdip.ucsd.edu/m/products/?stn=045p1", "publisher": "CDIP, Scripps Institution of Oceanography", "retrievedAt": "2026-12-24T23:32:14Z"}]'::jsonb,
      'San Onofre surf covers Upper and Lower Trestles, Middles and Trails, inside San Onofre State Beach on the San Diego County line.',
      'Trestles is walk-in only, on a nature trail from either end. The bluffs open 6 a.m. to sunset, with day-use parking on Old Highway 101. No alcohol on any San Onofre beach.'
    ),
    (
      'solana-beach',
      'ca',
      'Solana Beach',
      'San Diego County, California',
      ARRAY[
        'Solana Beach''s own Marine Safety team covers 1.7 miles of coast. Fletcher Cove is the main access, at the end of Lomas Santa Fe Boulevard. Seascape Surf has a stairway at 501 South Sierra Avenue, Tide Beach Park is known for its reef, Table Tops, and Seaside Reef breaks by the Seaside lot of Cardiff State Beach.',
        'Quiver''s data has Seaside Reef facing west-southwest, with an east wind offshore and a rising tide from low to mid; its best months run November to March. The Fletcher Cove beachbreak faces west, and Quiver rates it best on a falling mid tide from October to March.',
        'Lifeguards work Fletcher Cove all year, 8 a.m. to 6 p.m. in winter and to 8 p.m. in summer. Tide Beach Park and Seascape Surf have lifeguards in summer only, 10 a.m. to 6 p.m. The city says to stay well away from the bluffs, overhangs and caves.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Seaside Reef wants the tide climbing off low."}, {"icon": "clock", "title": "Now", "summary": "Keep clear of the bluff base and the caves as you walk the beach."}, {"icon": "calendar", "title": "Weekend", "summary": "The Seaside lot is busy all year and charges a day-use fee. Fletcher Cove has a public lot and free street parking."}]'::jsonb,
      '[{"label": "Seaside Reef", "href": "/ca/solana-beach/seaside-reef"}, {"label": "Solana Beach (Fletcher Cove)", "href": "/ca/solana-beach/solana-beach"}, {"label": "Solana Beach tide chart", "href": "/tide/solana-beach"}, {"label": "Solana Beach water temperature", "href": "/water-temp/solana-beach"}, {"label": "San Diego forecast", "href": "/forecast/san-diego"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Bring booties for Seaside Reef, where Quiver notes urchins and rock.',
        'Call the city''s surf and weather line at (858) 720-4441.',
        'Look up the county''s water status at sdbeachinfo.com.',
        'Expect no restrooms at Seascape Surf or Tide Beach Park.'
      ]::text[],
      '[{"url": "https://cityofsolanabeach.ca.gov/en/community/public-safety/marine-safety", "publisher": "City of Solana Beach (Marine Safety)", "retrievedAt": "2026-12-24T23:32:24Z"}, {"url": "https://cityofsolanabeach.ca.gov/en/community/explore-solana-beach/beaches/fletcher-cove", "publisher": "City of Solana Beach", "retrievedAt": "2026-12-24T23:32:27Z"}, {"url": "https://cityofsolanabeach.ca.gov/en/community/explore-solana-beach/beaches/tide-beach-park-table-tops", "publisher": "City of Solana Beach", "retrievedAt": "2026-12-24T23:32:29Z"}, {"url": "https://cityofsolanabeach.ca.gov/en/community/explore-solana-beach/beaches/seascape-surf", "publisher": "City of Solana Beach", "retrievedAt": "2026-12-24T23:32:31Z"}, {"url": "https://cityofsolanabeach.ca.gov/en/news/summer-beach-ocean-safety-guidelines", "publisher": "City of Solana Beach (news, dated Jun 28, 2023)", "retrievedAt": "2026-12-24T23:33:35Z"}, {"url": "https://www.parks.ca.gov/?page_id=656", "publisher": "California State Parks (Cardiff State Beach)", "retrievedAt": "2026-12-24T23:32:34Z"}, {"url": "https://www.sandiegocounty.gov/content/sdc/deh/lwqd/beachandbay.html", "publisher": "County of San Diego DEHQ", "retrievedAt": "2026-12-24T23:32:34Z"}]'::jsonb,
      'Solana Beach surf covers Seaside Reef and the beachbreak at Fletcher Cove, along 1.7 miles of bluff-backed coast in San Diego County.',
      'Fletcher Cove has lifeguards all year; Tide Beach Park and Seascape Surf have them in summer only. Stay well away from the bluffs, overhangs and caves.'
    ),
    (
      'new-smyrna-beach',
      'fl',
      'New Smyrna Beach',
      'Volusia County, Florida',
      ARRAY[
        'New Smyrna Beach surf starts at the inlet on the north end of town and runs south past Flagler Avenue to Bethune Beach.',
        'Quiver''s data has the open beaches facing east-northeast with a west-southwest wind offshore, while the inlet points due east and cleans up on a straight west wind. At the inlet, Quiver favors northeast swell and a higher tide that covers the outer sandbar. Quiver''s strongest months are August through March, and it notes shifting sandbars and rip currents along the beach.',
        'NWS Melbourne''s surf zone forecast covers New Smyrna Beach and rates the rip current risk; at High risk, life-threatening rips are likely. The Florida Department of Health in Volusia County samples beach water on a routine basis and posts advisories when bacteria run high.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "A west wind is offshore at the inlet. On the open beach, look for west-southwest."}, {"icon": "clock", "title": "Now", "summary": "Stay off the jetty. Quiver lists strong currents and jetty rocks there."}, {"icon": "calendar", "title": "Weekend", "summary": "The inlet lot charges a fee and fills quickly on weekends, so arrive early."}]'::jsonb,
      '[{"label": "New Smyrna Beach Inlet", "href": "/fl/new-smyrna-beach/new-smyrna-beach-nsb-inlet-new-smyrna-beach-fl"}, {"label": "Flagler Ave", "href": "/fl/new-smyrna-beach/flagler-ave-new-smyrna-beach-fl"}, {"label": "Bethune Beach", "href": "/fl/new-smyrna-beach/bethune-beach-new-smyrna-beach-fl"}, {"label": "New Smyrna Beach tide chart", "href": "/tide/new-smyrna-beach"}, {"label": "Best time to surf New Smyrna Beach", "href": "/best-time-to-surf/new-smyrna-beach"}, {"label": "Florida forecast", "href": "/forecast/florida"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Check NWS Melbourne''s surf zone forecast for the rip current rating.',
        'Look at the Volusia health department''s latest beach water results.',
        'For the inlet tide, use NOAA''s Ponce De Leon Inlet South station (8721147).',
        'Keep out of the swim zone at the inlet.'
      ]::text[],
      '[{"url": "https://forecast.weather.gov/product.php?site=MLB&issuedby=MLB&product=SRF", "publisher": "National Weather Service Melbourne, FL", "retrievedAt": "2026-12-24T23:31:30Z"}, {"url": "https://volusia.floridahealth.gov/programs-services/environmental-public-health/florida-healthy-beaches-program/", "publisher": "Florida Department of Health in Volusia County", "retrievedAt": "2026-12-24T23:31:30Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/8721147.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-24T23:32:11Z"}]'::jsonb,
      'New Smyrna Beach surf covers the inlet at the north end of town, Flagler Avenue and Bethune Beach on Florida''s Volusia County coast.',
      'NWS Melbourne''s surf zone forecast covers New Smyrna Beach and rates the rip current risk. The Volusia County health department tests beach water and posts advisories when bacteria are high.'
    ),
    (
      'corpus-christi',
      'tx',
      'Corpus Christi',
      'Coastal Bend, Texas',
      ARRAY[
        'Corpus Christi''s Gulf surf is on the barrier islands. Mustang Island State Park is the northern stop, Packery Channel''s jetties and Bob Hall Pier are farther south, and South Beach runs on into Padre Island National Seashore.',
        'These beaches face east to east-southeast. Quiver opens them to swells between northeast and south, and a west to northwest wind blows offshore. At Packery Channel, south to southeast swell tends to favor the north side and east to northeast swell the south side. Quiver rates August through April as the season. NOAA''s station at Bob Hall Pier shows a diurnal tide.',
        'Padre Island National Seashore has no lifeguards. The Park Service warns of currents running along the beach, sudden drop-offs, and stings from jellyfish and Portuguese man-of-war. Two-wheel-drive vehicles may use South Beach only from mile marker 0 to 5, and the seashore charges an entrance fee all year.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Look for a west or northwest wind. It blows offshore on these beaches."}, {"icon": "clock", "title": "Now", "summary": "Pick the side of Packery Channel that suits the swell, and stay well off the jetty rocks and the channel current."}, {"icon": "calendar", "title": "Weekend", "summary": "The city''s $20 beach parking permit covers designated beach areas for the calendar year. It is not valid in the national seashore."}]'::jsonb,
      '[{"label": "Bob Hall Pier", "href": "/tx/corpus-christi/bob-hall-pier-corpus-christi-tx"}, {"label": "Packery Channel Jetties", "href": "/tx/corpus-christi/packery-channel-jetties-corpus-christi-tx"}, {"label": "Mustang Island State Park", "href": "/tx/corpus-christi/mustang-island-state-park-corpus-christi-tx"}, {"label": "Padre Island National Seashore", "href": "/tx/corpus-christi/padre-island-national-seashore-south-beach-corpus-christi-tx"}, {"label": "Corpus Christi tide chart", "href": "/tide/corpus-christi"}, {"label": "Corpus Christi water temperature", "href": "/water-temp/corpus-christi"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Buy the city beach permit before you park in a designated area.',
        'Read the rip current risk in the NWS Corpus Christi surf zone forecast.',
        'NOAA''s Bob Hall Pier station (8775870) gives the local tide.',
        'Check Texas Beach Watch; it samples weekly from March through October.'
      ]::text[],
      '[{"url": "https://www.nps.gov/pais/planyourvisit/safety.htm", "publisher": "National Park Service", "retrievedAt": "2026-12-24T23:31:42Z"}, {"url": "https://www.nps.gov/pais/planyourvisit/drivingdownisland.htm", "publisher": "National Park Service", "retrievedAt": "2026-12-24T23:31:42Z"}, {"url": "https://www.nps.gov/pais/planyourvisit/fees.htm", "publisher": "National Park Service", "retrievedAt": "2026-12-24T23:32:53Z"}, {"url": "http://www.corpuschristitx.gov/department-directory/parks-and-recreation/beaches/beach-parking-permits", "publisher": "City of Corpus Christi", "retrievedAt": "2026-12-24T23:31:59Z"}, {"url": "https://forecast.weather.gov/product.php?site=CRP&issuedby=CRP&product=SRF", "publisher": "National Weather Service Corpus Christi", "retrievedAt": "2026-12-24T23:32:26Z"}, {"url": "https://www.texasbeachwatch.com/", "publisher": "Texas Beach Watch (Texas General Land Office program)", "retrievedAt": "2026-12-24T23:32:26Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/8775870.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-24T23:31:42Z"}]'::jsonb,
      'Corpus Christi surf covers Bob Hall Pier, the Packery Channel jetties, Mustang Island State Park and South Beach at Padre Island National Seashore.',
      'The national seashore has no lifeguards, and two-wheel-drive vehicles stop at mile marker 5 on South Beach. City beach permits cover designated areas but are not valid in the seashore.'
    )
)
INSERT INTO public.city_editorial_content (
  city_slug,
  state_slug,
  country_slug,
  intent,
  city_name,
  region_label,
  description,
  session_timing,
  quick_links,
  featured_intents,
  planning_checklist,
  seo_indexable,
  editorial_reviewed_at,
  editorial_sources,
  seo_intro,
  seo_local_guidance
)
SELECT
  city_slug,
  state_slug,
  'usa',
  'general',
  city_name,
  region_label,
  description,
  session_timing,
  quick_links,
  featured_intents,
  planning_checklist,
  true,
  TIMESTAMPTZ '2026-12-24 00:00:00+00',
  editorial_sources,
  seo_intro,
  seo_local_guidance
FROM city_rows
ON CONFLICT (city_slug, state_slug, country_slug, intent) DO UPDATE SET
  city_name = EXCLUDED.city_name,
  region_label = EXCLUDED.region_label,
  description = EXCLUDED.description,
  session_timing = EXCLUDED.session_timing,
  quick_links = EXCLUDED.quick_links,
  featured_intents = EXCLUDED.featured_intents,
  planning_checklist = EXCLUDED.planning_checklist,
  seo_indexable = EXCLUDED.seo_indexable,
  editorial_reviewed_at = EXCLUDED.editorial_reviewed_at,
  editorial_sources = EXCLUDED.editorial_sources,
  seo_intro = EXCLUDED.seo_intro,
  seo_local_guidance = EXCLUDED.seo_local_guidance,
  updated_at = now()
-- A row that an editor rejected after this batch was written stays rejected.
WHERE NOT (
  public.city_editorial_content.seo_indexable = false
  AND public.city_editorial_content.editorial_reviewed_at IS NOT NULL
);

DO $$
DECLARE
  reviewed_count integer;
BEGIN
  SELECT count(*)
  INTO reviewed_count
  FROM public.city_editorial_content
  WHERE (city_slug, state_slug) IN (('rincon', 'pr'), ('santa-monica', 'ca'), ('kailua-kona', 'hi'), ('aguadilla', 'pr'), ('ventura', 'ca'), ('san-clemente', 'ca'), ('san-onofre', 'ca'), ('solana-beach', 'ca'), ('new-smyrna-beach', 'fl'), ('corpus-christi', 'tx'))
    AND country_slug = 'usa'
    AND intent = 'general'
    AND editorial_reviewed_at IS NOT NULL
    AND (
      -- A later editorial rejection is a valid end state for a re-run.
      NOT seo_indexable
      OR (
        jsonb_array_length(editorial_sources) >= 2
        AND COALESCE(array_length(description, 1), 0) >= 3
        AND NULLIF(trim(seo_intro), '') IS NOT NULL
        AND NULLIF(trim(seo_local_guidance), '') IS NOT NULL
      )
    );

  IF reviewed_count <> 10 THEN
    RAISE EXCEPTION 'City editorial batch 2026-12-24 validation failed: reviewed % of 10', reviewed_count;
  END IF;
END
$$;

COMMIT;
