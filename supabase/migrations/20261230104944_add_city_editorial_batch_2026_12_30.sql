-- City editorial batch 2026-12-30: reviewed, sourced copy for 10 US city hubs.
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
      'lahaina',
      'hi',
      'Lahaina',
      'West Maui, Hawaiʻi',
      ARRAY[
        'Lahaina''s main break is the Breakwall, a shallow reef beside the jetty at Lahaina Harbor. North along West Maui, Quiver also tracks Kāʻanapali Beach below Black Rock, the rocky reef at Pohaku Park (S-Turns) and the sandy crescent of Nāpili Bay.',
        'The Breakwall faces south, so summer is its season: Quiver''s best months run from May through September. A light north wind grooms the lefts. Low tide leaves little water over the reef, and a mid to high tide gives you more room. Rocks, sea urchins and a packed lineup come with it.',
        'The town is still rebuilding after the August 2023 fire. Maui County keeps the current rules for the harbor and shoreline on its recovery site, and they have changed more than once. The state Department of Health says its monitoring shows Lahaina''s coastal waters are safe for recreation, but to stay out during a Brown Water Advisory.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Look for a light north wind and enough tide to cover the Breakwall reef."}, {"icon": "clock", "title": "Now", "summary": "Brown water means stay out. The Department of Health posts the advisories."}, {"icon": "calendar", "title": "Weekend", "summary": "Read the county''s harbor access page before you drive in. Parking and paths near the Breakwall can change with the rebuild."}]'::jsonb,
      '[{"label": "Lahaina Breakwall", "href": "/hi/lahaina/lahaina-harbor-breakwall"}, {"label": "Pohaku Park (S-Turns)", "href": "/hi/lahaina/pohaku-park-s-turns-lahaina-hi"}, {"label": "Kāʻanapali Beach", "href": "/hi/lahaina/kaanapali-beach-lahaina-hi"}, {"label": "Nāpili Bay", "href": "/hi/lahaina/napili-bay-beach-lahaina-hi"}, {"label": "Lahaina tide chart", "href": "/tide/lahaina"}, {"label": "Lahaina water temperature", "href": "/water-temp/lahaina"}, {"label": "Hawaiʻi forecast", "href": "/forecast/hawaii"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Open the county''s Lahaina harbor access page the day you go.',
        'Bring reef booties for the urchins at the Breakwall.',
        'Give the surf schools on the inside plenty of space.',
        'Kāʻanapali''s sand moves with the seasons, so expect the beach to look different in winter and summer.'
      ]::text[],
      '[{"url": "https://www.mauirecovers.org/lahainaharboraccess", "publisher": "County of Maui Office of Recovery", "retrievedAt": "2026-12-30T10:46:24Z"}, {"url": "https://health.hawaii.gov/environmental-data/coastal-waters/", "publisher": "Hawaii Department of Health", "retrievedAt": "2026-12-30T10:46:25Z"}, {"url": "https://dlnr.hawaii.gov/occl/kaanapali/", "publisher": "Hawaii DLNR Office of Conservation and Coastal Lands", "retrievedAt": "2026-12-30T10:46:24Z"}]'::jsonb,
      'Lahaina surf centers on the Breakwall reef by the harbor, with S-Turns, Kāʻanapali and Nāpili Bay to the north.',
      'Harbor and shoreline access is still changing as Lahaina rebuilds, so check Maui County''s recovery site first. Stay out of the water during a Brown Water Advisory.'
    ),
    (
      'ocean-city',
      'nj',
      'Ocean City',
      'Cape May County, New Jersey',
      ARRAY[
        'Ocean City, New Jersey has three breaks in Quiver. The 1st Street Jetty, near the inlet, sends rights off the rocks and shorter lefts. The 7th Street Beach is a sandbar with lefts and rights and the biggest crowd in town. Waverly Beach is the quiet one.',
        'All three take swell between northeast and south, and a west-northwest wind blows offshore. The jetty likes the tide coming in, from low to mid. Mid tide is the pick at 7th Street and Waverly. Fall is good at all three, and the jetty and 7th Street keep going through March.',
        'Summer changes where you can surf. While Beach Patrol guards are on duty, the city''s surfing beaches are Waverly Boulevard, Seventh Street, 16th Street, and those south of 36th Street where the lifeguard stands are three blocks apart. 1st Street is not on that list. Guards work from Memorial Day weekend to mid-September.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "A west-northwest wind cleans up the sandbars. Match it with mid tide at 7th Street."}, {"icon": "clock", "title": "Now", "summary": "In summer, look for the guard stands first. When guards are on, surf only at the city''s surfing beaches."}, {"icon": "calendar", "title": "Weekend", "summary": "7th Street packs out on any rideable swell. Waverly spreads people out more."}]'::jsonb,
      '[{"label": "1st Street Jetty", "href": "/nj/ocean-city/1st-street-jetty-ocean-city-nj"}, {"label": "7th Street Beach", "href": "/nj/ocean-city/7th-street-beach-ocean-city-nj"}, {"label": "Waverly Beach", "href": "/nj/ocean-city/waverly-beach-ocean-city-nj"}, {"label": "Ocean City tide chart", "href": "/tide/ocean-city-nj"}, {"label": "Ocean City water temperature", "href": "/water-temp/ocean-city-nj"}, {"label": "New Jersey forecast", "href": "/forecast/new-jersey"}]'::jsonb,
      ARRAY[]::text[],
      ARRAY[
        'Buy a beach tag for anyone 12 or older between early June and Labor Day.',
        'Stay off the rocks at 1st Street. Rips form beside jetties even on days rated low risk.',
        'Look for the outfall pipe before you paddle out at 7th Street.',
        'Use the city''s public restrooms at 1st, 6th, 11th, 12th, 34th and 58th streets.'
      ]::text[],
      '[{"url": "https://www.ocnj.us/beach-faqs", "publisher": "City of Ocean City, New Jersey", "retrievedAt": "2026-12-30T10:45:08Z"}, {"url": "https://www.weather.gov/phi/marine", "publisher": "NOAA National Weather Service Mount Holly", "retrievedAt": "2026-12-30T10:45:46Z"}]'::jsonb,
      'Ocean City, NJ surf runs from the 1st Street Jetty by the inlet to the sandbars at 7th Street and Waverly Beach.',
      'In guard season, surf at Waverly Boulevard, Seventh Street, 16th Street or the city''s surfing beaches south of 36th Street. Beach tags are required from early June through Labor Day at age 12 and up.'
    ),
    (
      'venice',
      'ca',
      'Venice',
      'Los Angeles County, California',
      ARRAY[
        'Venice has two very different waves a short walk apart. The Breakwater throws up hollow, wedging lefts and rights off the rocks. Venice Beach is open sand with peaks that move around.',
        'They trade seasons too. In Quiver''s data the Breakwater is at its best from October to March, on a west or northwest swell. The open beach faces southwest and does better from June to September. Keep the tide in its lower half for both. East is the offshore wind at the Breakwater, northeast at the beach.',
        'LA County counts almost 3 miles of coastline here, with three lots at Rose Avenue, Venice Boulevard and Washington Boulevard. Lifeguards work during daylight. The orange flags mark a swim zone with no surfing, and a black ball flag means boards stay out of that tower''s water.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Get in near low water, before the wind turns onshore."}, {"icon": "clock", "title": "Now", "summary": "Check the towers for flags as you walk down. They decide where a board can go."}, {"icon": "calendar", "title": "Weekend", "summary": "The Breakwater crowd is competitive and the boardwalk fills up. Park early in the Venice Boulevard lot."}]'::jsonb,
      '[{"label": "Venice Breakwater", "href": "/ca/venice/venice-breakwater-los-angeles-ca"}, {"label": "Venice Beach", "href": "/ca/venice/venice-beach-venice-ca"}, {"label": "Venice dawn patrol", "href": "/dawn-patrol/venice"}, {"label": "Venice tide chart", "href": "/tide/venice"}, {"label": "Venice water temperature", "href": "/water-temp/venice"}, {"label": "Los Angeles forecast", "href": "/forecast/los-angeles"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Keep clear of the breakwater rocks and the current beside them.',
        'Get out of the water by sundown. County code ends surfing then.',
        'After significant rain, wait 3 days, and always avoid flowing storm drains.',
        'Leave the dog at home. LA County beaches allow service dogs only.'
      ]::text[],
      '[{"url": "https://beaches.lacounty.gov/venice-beach/", "publisher": "Los Angeles County Department of Beaches and Harbors", "retrievedAt": "2026-12-30T10:46:01Z"}, {"url": "https://beaches.lacounty.gov/annual-senior-parking-pass/", "publisher": "Los Angeles County Department of Beaches and Harbors", "retrievedAt": "2026-12-30T10:46:24Z"}, {"url": "https://fire.lacounty.gov/lifeguard-faqs/", "publisher": "Los Angeles County Fire Department", "retrievedAt": "2026-12-30T10:46:02Z"}, {"url": "http://publichealth.lacounty.gov/phcommon/public/eh/water_quality/beach_grades.cfm/", "publisher": "Los Angeles County Department of Public Health", "retrievedAt": "2026-12-30T10:45:12Z"}]'::jsonb,
      'Venice surf means the wedging Breakwater in fall and winter and the shifting sand peaks of Venice Beach in summer.',
      'Watch for orange flags and the black ball at each lifeguard tower, and finish before sundown. LA County Public Health says to skip the ocean for 3 days following significant rain.'
    ),
    (
      'carmel-by-the-sea',
      'ca',
      'Carmel-by-the-Sea',
      'Monterey County, California',
      ARRAY[
        'Carmel Beach is the town break: white sand at the foot of Ocean Avenue with shifting peaks near 4th, 8th and 11th avenues. South of town, Carmel River State Beach breaks on a rivermouth sandbar, and Garrapata State Park has exposed coves off Highway 1.',
        'Swell out of the west or northwest and a light easterly wind suit Carmel Beach and Garrapata, and winter is the heart of the season for all three. Mid tide is a good first guess at Carmel Beach. Garrapata wants the tide lower. The water is cold year-round, and the sandbars change fast.',
        'This coast is serious. Carmel Beach has no lifeguards. The river beach has sudden drop-offs, hard shorebreak and sleeper waves, and State Parks calls swimming, wading or even walking near the water at Monastery Beach, in the same park, potentially extremely dangerous. State Parks news releases from November 2025 record people swept into the ocean at Garrapata.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Check Carmel Beach before the wind comes up. A light east wind is the clean one."}, {"icon": "clock", "title": "Now", "summary": "Watch the sets from the sand for a while, and look up any NWS Beach Hazards Statement for Monterey County."}, {"icon": "calendar", "title": "Weekend", "summary": "Sunny weekends fill the Ocean Avenue lot. Scenic Road has marked spaces with no daytime limit from 8th Avenue to Martin Way."}]'::jsonb,
      '[{"label": "Carmel Beach", "href": "/ca/carmel-by-the-sea/carmel-beach-carmel-ca"}, {"label": "Carmel River State Beach", "href": "/ca/carmel-by-the-sea/carmel-river-state-beach-carmel-ca"}, {"label": "Garrapata", "href": "/ca/carmel-by-the-sea/garrapata-southern-coves-carmel-ca"}, {"label": "Carmel tide chart", "href": "/tide/carmel-by-the-sea"}, {"label": "Carmel water temperature", "href": "/water-temp/carmel-by-the-sea"}, {"label": "Northern California forecast", "href": "/forecast/northern-california"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Check the State Parks pages for closures at Carmel River and Garrapata, which are open 8 a.m. to sunset.',
        'Never surf Garrapata alone. It is remote, and help is far away.',
        'Watch for loose dogs at Carmel Beach, where they can run under voice control.',
        'Park with care on Highway 1 at Garrapata.'
      ]::text[],
      '[{"url": "https://ci.carmel.ca.us/post/carmel-beach", "publisher": "City of Carmel-by-the-Sea", "retrievedAt": "2026-12-30T10:45:10Z"}, {"url": "https://www.parks.ca.gov/?page_id=567", "publisher": "California State Parks", "retrievedAt": "2026-12-30T10:45:10Z"}, {"url": "https://www.parks.ca.gov/?page_id=579", "publisher": "California State Parks", "retrievedAt": "2026-12-30T10:45:11Z"}]'::jsonb,
      'Carmel-by-the-Sea surf starts at Carmel Beach below Ocean Avenue, with a rivermouth bar and the Garrapata coves farther south.',
      'Carmel Beach has no lifeguards, and the state beaches to the south have rips, drop-offs and sleeper waves. Watch the ocean before you go in, and check State Parks for closures.'
    ),
    (
      'koloa',
      'hi',
      'Kōloa',
      'South Shore Kauaʻi, Hawaiʻi',
      ARRAY[
        'Kōloa is the south side of Kauaʻi. Quiver tracks Poʻipū Beach, the county beach park, and Lāwaʻi Beach, a small strip on Lāwaʻi Road next to the Beach House Restaurant.',
        'South swell runs this shore. Hawaii Ocean Safety says larger surf can reach south-facing beaches from May through October, sent by winter storms in the Southern Hemisphere, and that the south side is flat to small the rest of the year. Quiver has Poʻipū at its best from May to September, on a middle tide with the wind out of the east.',
        'Poʻipū has two lifeguard towers, Nukumoi and Poʻipū. Lāwaʻi Beach has none. Hawaiian monk seals haul out in the islands, and NOAA recommends a distance of at least 50 feet from them, wet or dry, and 150 feet from a mother with a pup.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "In the summer months, look for south swell and an east wind at Poʻipū."}, {"icon": "clock", "title": "Now", "summary": "Ask the guards at Nukumoi or Poʻipū tower about the current before you go in."}, {"icon": "calendar", "title": "Weekend", "summary": "If the south side is flat in winter, that is normal. Check the forecast before you cross the island."}]'::jsonb,
      '[{"label": "Poʻipū Beach", "href": "/hi/koloa/poipu-beach-kauai"}, {"label": "Lāwaʻi Beach", "href": "/hi/koloa/lawai-beach-koloa-hi"}, {"label": "Kōloa tide chart", "href": "/tide/koloa-hi"}, {"label": "Kōloa water temperature", "href": "/water-temp/koloa-hi"}, {"label": "Hawaiʻi forecast", "href": "/forecast/hawaii"}]'::jsonb,
      ARRAY[]::text[],
      ARRAY[
        'Surf near a tower. Rip currents are Quiver''s main flag at Poʻipū.',
        'Give any seal on the sand a wide berth, and never get between a mother and her pup.',
        'For tide times, NOAA''s nearby station is Nāwiliwili (1611400).'
      ]::text[],
      '[{"url": "https://oceansafety.hawaii.gov/hawaiis-surf-seasons/", "publisher": "Hawaii Department of Health, Hawaii Ocean Safety", "retrievedAt": "2026-12-30T10:45:17Z"}, {"url": "https://oceansafety.hawaii.gov/list-of-lifeguarded-beaches/", "publisher": "Hawaii Department of Health, Hawaii Ocean Safety", "retrievedAt": "2026-12-30T10:45:41Z"}, {"url": "https://www.fisheries.noaa.gov/pacific-islands/marine-life-viewing-guidelines/viewing-marine-wildlife-hawaii", "publisher": "NOAA Fisheries", "retrievedAt": "2026-12-30T10:45:15Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/1611400.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-30T10:45:40Z"}]'::jsonb,
      'Kōloa surf is Kauaʻi''s south shore: Poʻipū Beach and little Lāwaʻi Beach, both tuned to summer south swell.',
      'Poʻipū Beach Park has two lifeguard towers and Lāwaʻi Beach has no guard. Keep at least 50 feet from monk seals, on the sand or in the water.'
    ),
    (
      'york',
      'me',
      'York',
      'York County, Maine',
      ARRAY[
        'In York, the surf is at Long Sands Beach, a mile of sand along Long Beach Avenue with sandbars that shift. Short Sands Beach is a quarter-mile pocket between rocky cliffs in York Beach village, and the town''s beach page lists surfing there as prohibited.',
        'Long Sands faces southeast. It picks up northeast, east and southeast swell, and a northwest wind is offshore. Go on the incoming tide, from low to the middle. Quiver''s best months are September through April, so plan on cold water.',
        'The town lets you surf Long Sands in mixed-use zones marked by orange buoys. Lifeguards cover both beaches in summer. From April 15 to October 31, you pay to park from 8 a.m. until 10 p.m., every day.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Time Long Sands for a rising tide and a northwest wind."}, {"icon": "clock", "title": "Now", "summary": "When the orange buoys are out, find them before you wax up. They mark where boards are allowed."}, {"icon": "calendar", "title": "Weekend", "summary": "From mid-June to Labor Day the town counts thousands of beachgoers a day here. Fall brings space and more swell."}]'::jsonb,
      '[{"label": "Long Sands Beach", "href": "/me/york/long-sands-beach-york-me"}, {"label": "Short Sands Beach", "href": "/me/york/short-sands-beach-york-me"}, {"label": "York tide chart", "href": "/tide/york"}, {"label": "York water temperature", "href": "/water-temp/york"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Take your board to Long Sands, not Short Sands.',
        'Pay the kiosk in season. Enforcement runs seven days a week.',
        'Skip the water for 24 to 48 hours once the rain stops, as Maine Healthy Beaches advises.',
        'Use NOAA''s Wells station (8419317) as a nearby tide reference.'
      ]::text[],
      '[{"url": "https://www.yorkparksandrec.org/beaches", "publisher": "York Parks and Recreation", "retrievedAt": "2026-12-30T10:45:10Z"}, {"url": "https://www.yorkparksandrec.org/york-ocean-rescue", "publisher": "York Parks and Recreation, York Ocean Rescue", "retrievedAt": "2026-12-30T10:46:23Z"}, {"url": "https://www.yorkmaine.org/398/Parking-Information", "publisher": "Town of York, Maine", "retrievedAt": "2026-12-30T10:45:22Z"}, {"url": "https://apps.web.maine.gov/online/healthy_beaches/public/beach.html?beach=Short+Sands+Beach", "publisher": "Maine DEP, Maine Healthy Beaches", "retrievedAt": "2026-12-30T10:46:12Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/8419317.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-30T10:45:26Z"}]'::jsonb,
      'York, Maine surf happens at Long Sands Beach, a mile-long stretch of shifting sandbars that likes fall and winter swell.',
      'Surf Long Sands inside the zones that the town marks with orange buoys. The town lists surfing as prohibited at Short Sands. Parking meters run April 15 to October 31.'
    ),
    (
      'hermosa-beach',
      'ca',
      'Hermosa Beach',
      'South Bay, Los Angeles County, California',
      ARRAY[
        'Hermosa Beach is almost 2 miles of sand on Santa Monica Bay, with the pier in the middle of the action. Sandbars build on both sides of the pilings, and the north side often has the better shape. South of the pier, the peaks shift more and the crowd thins out.',
        'The beach looks just south of due west. The pier takes southwest and northwest swell from October to March, and the south end is at its best from September to November on a west-northwest swell. An east wind is offshore. Quiver likes a middle tide on the way up.',
        'County lifeguard rules apply. No boards go between the orange flags, and when the black ball flag flies, the water around that tower is for swimming and bodyboarding. Surfing ends at sundown. The county lists metered street parking, restrooms and showers.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Early is best at the pier, before the lineup and the wind build."}, {"icon": "clock", "title": "Now", "summary": "Compare both sides of the pier from the sand, then pick the bar with fewer people on it."}, {"icon": "calendar", "title": "Weekend", "summary": "If the pier is packed, walk south. The street-end accesses lead to emptier sand."}]'::jsonb,
      '[{"label": "Hermosa Beach Pier", "href": "/ca/hermosa-beach/hermosa-beach-pier-hermosa-beach-ca"}, {"label": "Hermosa Beach South", "href": "/ca/hermosa-beach/hermosa-beach-south-hermosa-beach-ca"}, {"label": "Hermosa tide chart", "href": "/tide/hermosa-beach"}, {"label": "Hermosa water temperature", "href": "/water-temp/hermosa-beach"}, {"label": "Los Angeles forecast", "href": "/forecast/los-angeles"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Leave a wide gap between you and the pilings.',
        'South of the pier, read the curb signs. Some blocks are permit parking.',
        'Wait out the 3 days Public Health recommends after significant rain.',
        'NOAA''s Santa Monica station (9410840) is a nearby tide reference.'
      ]::text[],
      '[{"url": "https://beaches.lacounty.gov/hermosa-beach/", "publisher": "Los Angeles County Department of Beaches and Harbors", "retrievedAt": "2026-12-30T10:47:33Z"}, {"url": "https://fire.lacounty.gov/lifeguard-faqs/", "publisher": "Los Angeles County Fire Department", "retrievedAt": "2026-12-30T10:47:38Z"}, {"url": "http://publichealth.lacounty.gov/phcommon/public/eh/water_quality/beach_grades.cfm/", "publisher": "Los Angeles County Department of Public Health", "retrievedAt": "2026-12-30T10:45:16Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9410840.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-30T10:45:17Z"}]'::jsonb,
      'Hermosa Beach surf is about the sandbars on each side of the pier, with quieter shifting peaks toward the south end.',
      'Black ball and orange flags limit where you can take a board, and surfing stops at sundown. Street parking is metered near the beach.'
    ),
    (
      'st-augustine',
      'fl',
      'St. Augustine',
      'St. Johns County, Florida',
      ARRAY[
        'St. Augustine''s surf is spread down Anastasia Island. A Street is the town beach at St. Augustine Beach, Crescent Beach is the long open stretch to the south, and Matanzas Inlet is the last stop, beside Fort Matanzas National Monument.',
        'All of it is Atlantic sandbar. The coast faces east, takes swell from north around to southeast, and cleans up on a west wind. No single tide wins here, because the bars move. August to March is the stretch Quiver rates best.',
        'The National Park Service calls the ocean beach by the inlet a favorite of surfers and warns that the currents there are extremely strong as the tide goes in and out. Up at the county ocean pier, surfing is not allowed within 400 feet, and the county asked surfers to keep 500 feet away during its 2026 repairs.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Walk the beach and find the bar that is working. Look for a light west wind."}, {"icon": "clock", "title": "Now", "summary": "At Matanzas Inlet, watch the current from the beach first. It is extremely strong as the tide moves in and out."}, {"icon": "calendar", "title": "Weekend", "summary": "Beach drivers need a pass from March through September. The A Street ramp closes at 5 p.m. all year."}]'::jsonb,
      '[{"label": "A Street", "href": "/fl/st-augustine/a-st-st-augustine-fl"}, {"label": "Crescent Beach", "href": "/fl/st-augustine/crescent-beach-st-augustine-fl"}, {"label": "Matanzas Inlet", "href": "/fl/st-augustine/matanzas-inlet-st-augustine-fl"}, {"label": "St. Augustine tide chart", "href": "/tide/st-augustine"}, {"label": "St. Augustine water temperature", "href": "/water-temp/st-augustine"}, {"label": "Florida forecast", "href": "/forecast/florida"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Check the county''s pier page for the current no-surf distance and access closures.',
        'Take a four-wheel drive if you plan to drive on the sand.',
        'Expect limited parking at Fort Matanzas.',
        'County lifeguards cover summer only, Memorial Day weekend through Labor Day weekend, from 10 a.m. until 6 p.m.'
      ]::text[],
      '[{"url": "https://www.nps.gov/places/000/beaches.htm", "publisher": "National Park Service, Fort Matanzas National Monument", "retrievedAt": "2026-12-30T10:46:46Z"}, {"url": "https://www.sjcfl.us/beach-services/beach-rules/", "publisher": "St. Johns County, Florida", "retrievedAt": "2026-12-30T10:45:20Z"}, {"url": "https://www.sjcfl.us/beach-safety/", "publisher": "St. Johns County Marine Rescue", "retrievedAt": "2026-12-30T10:46:05Z"}, {"url": "https://www.sjcfl.us/parks_trails/st-johns-county-ocean-pier-park/", "publisher": "St. Johns County, Florida", "retrievedAt": "2026-12-30T10:45:25Z"}, {"url": "https://www.sjcfl.us/sjc-ocean-and-fishing-pier-to-close-for-repairs-05-13-26/", "publisher": "St. Johns County, Florida", "retrievedAt": "2026-12-30T10:47:36Z"}, {"url": "https://www.nps.gov/foma/planyourvisit/hours.htm", "publisher": "National Park Service, Fort Matanzas National Monument", "retrievedAt": "2026-12-30T10:46:06Z"}]'::jsonb,
      'St. Augustine surf follows Anastasia Island from A Street to Crescent Beach and down to Matanzas Inlet.',
      'Currents at Matanzas Inlet are extremely strong on a moving tide. Stay at least 400 feet from the county ocean pier, or 500 while repairs are on, and get a pass before you drive on the beach between March and September.'
    ),
    (
      'pompano-beach',
      'fl',
      'Pompano Beach',
      'Broward County, Florida',
      ARRAY[
        'Pompano Beach surf means the sandbars north and south of the Fisher Family Pier. Quiver tracks each side on its own page.',
        'The beach faces a touch south of east. Quiver''s data opens it to swell between north-northeast and south, with a west wind offshore and its best months from August to March. The useful tide depends on where the sand is, so check it in person.',
        'The city sets the rules. Surfing is allowed in designated areas only, a leash is mandatory, and no craft can go within 100 yards of the pier. Guards watch the swimming areas from 9 a.m. to 4:45 p.m. every day. In 2016 a county project placed about 650,000 cubic yards of sand along Pompano Beach and its neighbors to the south.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Go when a light west wind lines up with new swell from the northeast or east."}, {"icon": "clock", "title": "Now", "summary": "After 9 a.m., dial 954-786-4005 for the city''s recorded beach conditions."}, {"icon": "calendar", "title": "Weekend", "summary": "Use the Pier Parking Garage. Beach parking is not allowed from 11 p.m. to 6 a.m., so check the signs for a dawn session."}]'::jsonb,
      '[{"label": "Pompano Pier north side", "href": "/fl/pompano-beach/pompano-pier-northside-pompano-beach-fl"}, {"label": "Pompano Pier south side", "href": "/fl/pompano-beach/pompano-pier-southside-pompano-beach-fl"}, {"label": "Pompano tide chart", "href": "/tide/pompano-beach"}, {"label": "Pompano water temperature", "href": "/water-temp/pompano-beach"}, {"label": "Florida forecast", "href": "/forecast/florida"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Ask a lifeguard where the surfing area is.',
        'Wear a leash. The city requires one.',
        'Keep 100 yards off the pier, and watch for fishing lines.',
        'Leave turtle nests alone. Broward''s nesting season is March 1 to October 31.'
      ]::text[],
      '[{"url": "https://parks.pompanobeachfl.gov/beach/water-rules", "publisher": "City of Pompano Beach Parks and Recreation", "retrievedAt": "2026-12-30T10:45:34Z"}, {"url": "https://parks.pompanobeachfl.gov/beach", "publisher": "City of Pompano Beach Parks and Recreation", "retrievedAt": "2026-12-30T10:45:33Z"}, {"url": "https://parks.pompanobeachfl.gov/beach/beach-conditions", "publisher": "City of Pompano Beach Parks and Recreation", "retrievedAt": "2026-12-30T10:47:30Z"}, {"url": "https://pompanobeachfl.gov/residents/parking/parking-faqs", "publisher": "City of Pompano Beach", "retrievedAt": "2026-12-30T10:46:13Z"}, {"url": "https://www.broward.org/marineresources/SeaTurtles", "publisher": "Broward County", "retrievedAt": "2026-12-30T10:46:08Z"}, {"url": "https://www.broward.org/Beaches/Pages/default.aspx", "publisher": "Broward County", "retrievedAt": "2026-12-30T10:46:10Z"}]'::jsonb,
      'Pompano Beach surf breaks on shifting sandbars north and south of the Fisher Family Pier.',
      'Surf only in the city''s designated areas, wear a leash, and stay 100 yards from the pier. For the day''s water and weather, the city records a message at 954-786-4005 after 9 a.m.'
    ),
    (
      'lake-worth-beach',
      'fl',
      'Lake Worth Beach',
      'Palm Beach County, Florida',
      ARRAY[
        'Lake Worth Beach has one pier and two moods. The north side picks up windswell peaks. The south side is the hollow one. Quiver gives each its own page.',
        'Both sides face due east and take swell from north to south, and a west wind is offshore. An incoming tide is the one to wait for. August through March are Quiver''s best months. When Sandy passed offshore in October 2012, NWS Miami estimated southeast Florida''s largest breakers at the Palm Beaches.',
        'The pier brings its own problems: pilings, fishing lines and rips. NWS Miami says dangerous rip currents often form near piers, even on a day it rates low risk. Palm Beach County''s advice is to surf away from a pier and never through one.'
      ]::text[],
      '[{"icon": "sun", "title": "Today", "summary": "Wait for the tide to push in, then choose a side: windswell to the north, hollow to the south."}, {"icon": "clock", "title": "Now", "summary": "The NWS Miami surf zone forecast covers this coast and gives a rip current risk. Read it first."}, {"icon": "calendar", "title": "Weekend", "summary": "A storm far out in the Atlantic can still send dangerous surf and rips here under a blue sky."}]'::jsonb,
      '[{"label": "Lake Worth Pier north side", "href": "/fl/lake-worth-beach/lake-worth-pier-northside-lake-worth-beach-fl"}, {"label": "Lake Worth Pier south side", "href": "/fl/lake-worth-beach/lake-worth-pier-southside-lake-worth-beach-fl"}, {"label": "Lake Worth tide chart", "href": "/tide/lake-worth-beach"}, {"label": "Lake Worth water temperature", "href": "/water-temp/lake-worth-beach"}, {"label": "Florida forecast", "href": "/forecast/florida"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Look for anglers on the pier and stay outside their casting range.',
        'Read the posted signs for the swim area and the pier distance.',
        'Get tide readings from the pier itself: NOAA station 8722670.',
        'Sea turtles nest on this coast from March through October, so stay off marked nests.'
      ]::text[],
      '[{"url": "https://discover.pbc.gov/parks/aquatics/about-our-beaches.aspx", "publisher": "Palm Beach County Parks & Recreation", "retrievedAt": "2026-12-30T10:47:33Z"}, {"url": "https://forecast.weather.gov/product.php?site=MFL&product=SRF&issuedby=MFL", "publisher": "NOAA National Weather Service Miami", "retrievedAt": "2026-12-30T10:46:20Z"}, {"url": "https://www.weather.gov/beach/forecast?site=mfl&action=", "publisher": "NOAA National Weather Service Miami", "retrievedAt": "2026-12-30T10:46:20Z"}, {"url": "https://www.weather.gov/mfl/sandy", "publisher": "NOAA National Weather Service Miami", "retrievedAt": "2026-12-30T10:46:56Z"}, {"url": "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/8722670.json", "publisher": "NOAA CO-OPS", "retrievedAt": "2026-12-30T10:46:03Z"}]'::jsonb,
      'Lake Worth Beach surf splits at the pier: windswell peaks on the north side and a hollow wave on the south side.',
      'Rip currents often form near piers, so surf well away from the pilings. NOAA measures the tide right at Lake Worth Pier.'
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
  TIMESTAMPTZ '2026-12-30 00:00:00+00',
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
  WHERE (city_slug, state_slug) IN (('lahaina', 'hi'), ('ocean-city', 'nj'), ('venice', 'ca'), ('carmel-by-the-sea', 'ca'), ('koloa', 'hi'), ('york', 'me'), ('hermosa-beach', 'ca'), ('st-augustine', 'fl'), ('pompano-beach', 'fl'), ('lake-worth-beach', 'fl'))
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
    RAISE EXCEPTION 'City editorial batch 2026-12-30 validation failed: reviewed % of 10', reviewed_count;
  END IF;
END
$$;

COMMIT;
