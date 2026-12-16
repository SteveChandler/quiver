-- City editorial batch 2026-12-16: reviewed, sourced copy for 10 US city hubs.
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
      'oceanside',
      'ca',
      'Oceanside',
      'San Diego County, California',
      ARRAY[
        'Oceanside surf runs along one long, mostly southwest-facing beach. The harbor jetty is at the north end, the pier is in the middle of town, and The Rock is a reef just north of the pier. Forster Street is a sand-bottom stretch south of the pier.',
        'Quiver''s data gives this beach a wide swell window, from southeast swell around through northwest, with an offshore wind from the northeast or east. The harbor jetty peaks on a higher tide, and The Rock likes the lower half of the tide while it fills. For most Oceanside spots, Quiver''s strongest months are October to March.',
        'The city flags its swimming and bodyboarding areas with a black-and-yellow checkered flag, and hard surfboards must stay outside them. Stay 100 feet away from the pier in the water: the city bars paddling through or shooting the pier on a surfboard. Alcohol is not allowed on the beaches, jetties, pier or lots.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Pick by tide. The harbor jetty wants more water over it; The Rock wants the push off low tide."},{"icon":"clock","title":"Now","summary":"Find the checkered flags before you paddle out, and keep your board outside them."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates all four Oceanside spots as crowded. Harbor parking is first come, first served with a time limit, so arrive early."}]'::jsonb,
      '[{"label":"Oceanside Pier","href":"/ca/oceanside/oceanside-pier"},{"label":"Oceanside Harbor","href":"/ca/oceanside/oceanside-harbor"},{"label":"The Rock","href":"/ca/oceanside/the-rock-oceanside"},{"label":"Oceanside tide chart","href":"/tide/oceanside"},{"label":"Best time to surf Oceanside","href":"/best-time-to-surf/oceanside"},{"label":"San Diego forecast","href":"/forecast/san-diego"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Keep 100 feet between you and the pier pilings.',
        'Pick a tide for the spot: higher for the harbor jetty, low to mid and rising for The Rock.',
        'Wear booties at The Rock. Quiver lists rocks and sea urchins there.',
        'Check the county''s beach water status after rain. Quiver flags pollution after storms at the pier.'
      ]::text[],
      '[{"url":"https://records.ci.oceanside.ca.us/gov/pw/harbor/info/default.asp","publisher":"City of Oceanside","retrievedAt":"2026-12-16T10:46:11Z"},{"url":"https://records.ci.oceanside.ca.us/gov/pw/harbor/default.asp","publisher":"City of Oceanside","retrievedAt":"2026-12-16T10:46:25Z"},{"url":"https://www.sandiegocounty.gov/content/sdc/deh/lwqd/beachandbay.html","publisher":"County of San Diego Department of Environmental Health and Quality","retrievedAt":"2026-12-16T10:50:27Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9410230.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-16T10:45:50Z"}]'::jsonb,
      'Oceanside surf runs from the harbor jetty past the pier and The Rock to Forster Street, on one southwest-facing beach.',
      'Hard surfboards stay outside the city''s checkered-flag swim zones. Keep 100 feet from the pier; the city bars shooting the pier on a board. No alcohol on the beaches, jetties, pier or lots.'
    ),
    (
      'redondo-beach',
      'ca',
      'Redondo Beach',
      'Los Angeles County, California',
      ARRAY[
        'Redondo Beach has two kinds of surf. The Breakwall is a breakwater on the north side of town. To the south, Sapphire Street and Knob Hill are west-facing beachbreaks with sandbars and a jetty nearby.',
        'Quiver''s data has the Breakwall working on northwest swell when the tide is low to mid, with an east-southeast wind offshore. The beachbreaks face west, and an east wind blows offshore there. Quiver lists strong currents and heavy waves at the Breakwall, and rip currents, shorebreak and jetty rocks at Sapphire Street and Knob Hill.',
        'Los Angeles County lifeguards post orange flags near open towers, and no surfing is allowed between them. A yellow flag with a black dot, the black ball flag, makes the area around that tower swim and bodyboard only. County code bars surfing after sundown.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Northwest swell plus a lower tide lines up the Breakwall."},{"icon":"clock","title":"Now","summary":"Check the tower for the black ball flag before you paddle out. When it flies, the area around that tower is closed to boards."},{"icon":"calendar","title":"Weekend","summary":"Quiver lists crowds and surf lessons at Sapphire Street. The Pier and Plaza parking structures are pay-by-space, and the pay stations give no change."}]'::jsonb,
      '[{"label":"Redondo Breakwall","href":"/ca/redondo-beach/redondo-breakwall-redondo-beach-ca"},{"label":"Sapphire Street","href":"/ca/redondo-beach/sapphire-street-redondo-beach-ca"},{"label":"Knob Hill","href":"/ca/redondo-beach/knob-hill-redondo-beach-ca"},{"label":"Redondo Beach tide chart","href":"/tide/redondo-beach"},{"label":"Best time to surf Redondo Beach","href":"/best-time-to-surf/redondo-beach"},{"label":"Los Angeles forecast","href":"/forecast/los-angeles"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Look for the orange flags near open towers, and surf outside them.',
        'Plan a Breakwall session around low to mid tide.',
        'Leave the water by sundown, as county code requires.',
        'Skip a session after heavy rain. Quiver lists poor water quality after storms on these beaches.'
      ]::text[],
      '[{"url":"https://fire.lacounty.gov/lifeguard-faqs/","publisher":"Los Angeles County Fire Department, Lifeguard Division","retrievedAt":"2026-12-16T10:46:12Z"},{"url":"https://redondo.org/departments/waterfront_and_economic_development/harbor/parking_and_directions.php","publisher":"City of Redondo Beach","retrievedAt":"2026-12-16T10:46:00Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9410660.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-16T10:46:05Z"}]'::jsonb,
      'Redondo Beach surf covers the Breakwall on the north side of town and the beachbreaks at Sapphire Street and Knob Hill.',
      'No surfing between the county''s orange flags, and none around a tower that flies the black ball flag. County code bars surfing after sundown. The Pier and Plaza structures are pay-by-space.'
    ),
    (
      'encinitas',
      'ca',
      'Encinitas',
      'San Diego County, California',
      ARRAY[
        'Encinitas strings a row of breaks along its bluffs. Grandview and Beacons are at the north end, Moonlight and D Street are in the middle, and Swami''s and Cardiff Reef are at the south end. State Parks says the locals call Leucadia State Beach Beacons, and you reach it on a trail at the foot of Leucadia Boulevard.',
        'The town faces west. Quiver''s data has Swami''s working on swell from south-southwest around to northwest, and Cardiff Reef taking southwest to north-northwest. Both reefs like a rising tide, as does Beacons. The sand at Moonlight, D Street and Grandview is better on a falling mid tide. An east wind is offshore along the whole stretch, and the best months run from fall into spring.',
        'Swami''s State Marine Conservation Area lies in the waters next to Moonlight State Beach. Take is not allowed there, except recreational hook-and-line fishing from shore and spearfishing for white seabass and some open-ocean fish. State Parks calls Cardiff State Beach a very popular surfing location, and its lot is busy all year. The gates open at 7 a.m. and close at sunset.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Match the reef to the tide. Swami''s, Cardiff Reef and Beacons want it coming up; the beachbreaks in the middle of town want it going out."},{"icon":"clock","title":"Now","summary":"Stay away from the base of the bluffs. Quiver lists bluff collapse zones at Swami''s."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates Swami''s and Cardiff Reef as very crowded. Get to the Cardiff lot early, or pick a beachbreak to the north."}]'::jsonb,
      '[{"label":"Swami''s","href":"/ca/encinitas/swamis"},{"label":"Cardiff Reef","href":"/ca/encinitas/cardiff-reef"},{"label":"Beacons","href":"/ca/encinitas/beacons"},{"label":"Encinitas tide chart","href":"/tide/encinitas"},{"label":"Encinitas longboard spots","href":"/longboard/encinitas"},{"label":"San Diego forecast","href":"/forecast/san-diego"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Plan reef sessions for a rising tide and beachbreak sessions for a falling one.',
        'Take nothing from the water off Moonlight. It is a conservation area.',
        'Pay at the machine near the restrooms at Cardiff Reef if the kiosk is empty.',
        'After rain, see if the county has posted an advisory. Quiver flags pollution at most Encinitas spots.'
      ]::text[],
      '[{"url":"https://www.parks.ca.gov/?page_id=661","publisher":"California State Parks","retrievedAt":"2026-12-16T10:50:27Z"},{"url":"https://www.parks.ca.gov/?page_id=656","publisher":"California State Parks","retrievedAt":"2026-12-16T10:50:27Z"},{"url":"https://wildlife.ca.gov/Conservation/Marine/MPAs/Swamis-San-Elijo-Lagoon","publisher":"California Department of Fish and Wildlife","retrievedAt":"2026-12-16T10:46:00Z"},{"url":"https://www.parks.ca.gov/?page_id=27929","publisher":"California State Parks","retrievedAt":"2026-12-16T10:46:35Z"},{"url":"https://www.sandiegocounty.gov/content/sdc/deh/lwqd/beachandbay.html","publisher":"County of San Diego Department of Environmental Health and Quality","retrievedAt":"2026-12-16T10:50:27Z"}]'::jsonb,
      'Encinitas surf runs from Grandview and Beacons in the north to Swami''s and Cardiff Reef in the south, with beachbreaks at Moonlight and D Street.',
      'Swami''s State Marine Conservation Area, next to Moonlight State Beach, bans take except shore fishing and some spearfishing. Cardiff State Beach opens at 7 a.m. and closes at sunset, and its lot is busy all year. Beacons is reached by a trail from Leucadia Boulevard.'
    ),
    (
      'virginia-beach',
      'va',
      'Virginia Beach',
      'Hampton Roads, Virginia',
      ARRAY[
        'Virginia Beach surf runs for miles down an east-facing coast. In town, 1st Street Jetty sits by Rudee Inlet and the Oceanfront runs north past the pier to the North End. South of the inlet are Croatan, Camp Pendleton, Little Island and the long stretch at Sandbridge and S-Turn.',
        'Quiver''s data gives most of these spots a swell window from the northeast around to the south, with a west to west-southwest wind offshore. Sandbars shift here, so Quiver lists rip currents and shorebreak at almost every spot. The city notes that hard structures such as jetties and piers create rips that stay in place.',
        'From Memorial Day weekend to Labor Day weekend, surfing is limited by time and place. The city''s visitor bureau says that in the resort area from Rudee Inlet to 42nd Street, it is not allowed from 10 a.m. to 4 p.m. on weekdays and 10 a.m. to 6 p.m. on weekends and holidays, except in the surfing areas at Rudee Inlet and between 4th and 5th Streets. Surfers must wear a leash and stay at least 30 feet from the shoreline.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Check the wind first. Anything from the west is offshore along this coast."},{"icon":"clock","title":"Now","summary":"Watch a set from the sand before you paddle out near a jetty or a pier. The rips there sit in the same places."},{"icon":"calendar","title":"Weekend","summary":"In summer, check the clock: midday surfing in the resort area is limited to Rudee Inlet and 4th to 5th Streets."}]'::jsonb,
      '[{"label":"1st Street Jetty","href":"/va/virginia-beach/1st-street-jetty-virginia-beach-va"},{"label":"Croatan Jetty","href":"/va/virginia-beach/croatan-jetty-virginia-beach-va"},{"label":"Sandbridge","href":"/va/virginia-beach/sandbridge-beach-virginia-beach-va"},{"label":"Virginia Beach tide chart","href":"/tide/virginia-beach"},{"label":"Virginia Beach water temperature","href":"/water-temp/virginia-beach"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Wear a leash. City rules require it in season.',
        'Stay at least 30 feet out from the shoreline when you surf.',
        'Plan summer resort-area sessions for early morning or late day, or use the designated surfing areas.',
        'Read the tide at NOAA''s Chesapeake Bay Bridge Tunnel station (8638863).'
      ]::text[],
      '[{"url":"https://www.vabeach.com/virginia-beach-surf-report","publisher":"Virginia Beach Convention & Visitors Bureau","retrievedAt":"2026-12-16T10:47:04Z"},{"url":"https://cvb.virginiabeach.gov/resort-management/beach-rules","publisher":"City of Virginia Beach","retrievedAt":"2026-12-16T10:46:34Z"},{"url":"https://virginiabeach.gov/connect/blog/ocean-safety-beach-rules","publisher":"City of Virginia Beach","retrievedAt":"2026-12-16T10:46:34Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/8638863.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-16T10:45:58Z"}]'::jsonb,
      'Virginia Beach surf runs from the North End past 1st Street Jetty at Rudee Inlet, south to Croatan and Sandbridge.',
      'From Memorial Day weekend to Labor Day weekend, resort-area surfing between Rudee Inlet and 42nd Street is limited by the clock, except in the surfing areas at Rudee Inlet and 4th to 5th Streets. Leashes are required. Lifeguards cover Sandbridge, Croatan and the Oceanfront in season.'
    ),
    (
      'carlsbad',
      'ca',
      'Carlsbad',
      'San Diego County, California',
      ARRAY[
        'Carlsbad surf runs south from Tamarack, past Terramar Point, to Ponto. Carlsbad State Beach sits at the foot of coastal bluffs from Pine Avenue to Cannon Road. Farther south, South Carlsbad State Beach has a bluff-top campground with stairs down to the sand.',
        'Most of this coast faces southwest. Quiver''s data gives Tamarack and Terramar a swell window from the southeast around to the north, with a northeast wind offshore and a mid tide on the rise. Ponto faces west and works better on a falling tide. Quiver''s best months for all four spots run from October through March.',
        'In December 2026, State Parks listed the Tamarack day-use lot as closed to vehicles after summer swells and high tides eroded the beach. The area stays open to people on foot and on bikes, and State Parks has not given a date to reopen. Batiquitos Lagoon is a no-take State Marine Conservation Area.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Plan the tide by spot. Tamarack and Terramar want it rising through mid; Ponto works as it drops."},{"icon":"clock","title":"Now","summary":"Check the State Parks page before you drive to Tamarack. Its lot was closed to cars in December 2026."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates all four Carlsbad spots as crowded. State Parks says parking at South Carlsbad is limited, so share a ride."}]'::jsonb,
      '[{"label":"Tamarack","href":"/ca/carlsbad/tamarack"},{"label":"Terramar Point","href":"/ca/carlsbad/terramar-point"},{"label":"Ponto","href":"/ca/carlsbad/ponto"},{"label":"Carlsbad tide chart","href":"/tide/carlsbad"},{"label":"Carlsbad longboard spots","href":"/longboard/carlsbad"},{"label":"San Diego forecast","href":"/forecast/san-diego"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Look at the Carlsbad State Beach page for the Tamarack lot status.',
        'Wear booties at Terramar, where Quiver flags rocks and urchins on the point.',
        'Lock valuables out of sight. Quiver lists car break-ins at Tamarack.',
        'Look up county beach water postings after a storm.'
      ]::text[],
      '[{"url":"https://www.parks.ca.gov/?page_id=653","publisher":"California State Parks","retrievedAt":"2026-12-16T10:45:54Z"},{"url":"https://www.parks.ca.gov/?page_id=660","publisher":"California State Parks","retrievedAt":"2026-12-16T10:46:10Z"},{"url":"https://wildlife.ca.gov/Conservation/Marine/MPAs/Batiquitos-Lagoon","publisher":"California Department of Fish and Wildlife","retrievedAt":"2026-12-16T10:50:27Z"},{"url":"https://www.sandiegocounty.gov/content/sdc/deh/lwqd/beachandbay.html","publisher":"County of San Diego Department of Environmental Health and Quality","retrievedAt":"2026-12-16T10:50:27Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9410230.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-16T10:46:10Z"}]'::jsonb,
      'Carlsbad surf runs from Tamarack and Terramar Point south to Ponto, below the bluffs of Carlsbad and South Carlsbad State Beaches.',
      'In December 2026 the Tamarack day-use lot was closed to vehicles after erosion, with no reopening date; walk-in and bike access stayed open. Parking at South Carlsbad State Beach is limited. Batiquitos Lagoon is a no-take conservation area.'
    ),
    (
      'dana-point',
      'ca',
      'Dana Point',
      'Orange County, California',
      ARRAY[
        'Dana Point has three surf spots that face different ways. Doheny State Beach faces south. Salt Creek and Strands sit to the northwest and face southwest to west-southwest.',
        'Quiver''s data has Doheny taking swell from the east around to the west-northwest, with a north wind offshore. Salt Creek takes southeast to west-southwest swell, and Quiver puts its best months from June through October. OC Parks says a small offshore reef at Salt Creek makes the lefts. At Strands, an east-northeast wind is offshore.',
        'State Parks lifeguards patrol Doheny all year, and its towers are staffed roughly Memorial Day weekend through Labor Day weekend. Doheny is open 6 a.m. to 10 p.m. OC Parks keeps Salt Creek and Strands open from 5 a.m. to midnight. When OC Health closed water near San Juan Creek at Doheny in 2023, the closure covered surfing and lifted only after follow-up tests passed.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Compare the facing. Doheny looks south; Salt Creek and Strands look more to the west."},{"icon":"clock","title":"Now","summary":"Look for closure signs at Doheny after rain. Quiver flags water quality there after storms."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates Salt Creek as very crowded. State Parks puts the consistent break at Doheny''s north end, so the pack forms there."}]'::jsonb,
      '[{"label":"Doheny State Beach","href":"/ca/dana-point/doheny-state-beach"},{"label":"Salt Creek","href":"/ca/dana-point/salt-creek"},{"label":"Strands","href":"/ca/dana-point/strands"},{"label":"Dana Point tide chart","href":"/tide/dana-point"},{"label":"Best time to surf Dana Point","href":"/best-time-to-surf/dana-point"},{"label":"Orange County forecast","href":"/forecast/orange-county"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Shuffle your feet at Doheny. Quiver lists stingrays there.',
        'Check the OC Parks page for current parking fees at Salt Creek.',
        'Leave the tidepools as they are. The Dana Point conservation area bars tidepool take.',
        'Be at Doheny between 6 a.m. and 10 p.m., the park''s open hours.'
      ]::text[],
      '[{"url":"https://www.parks.ca.gov/?page_id=645","publisher":"California State Parks","retrievedAt":"2026-12-16T10:46:00Z"},{"url":"https://parks.oc.gov/beaches/salt-creek-beach","publisher":"OC Parks","retrievedAt":"2026-12-16T10:46:14Z"},{"url":"https://parks.oc.gov/beaches/salt/rules","publisher":"OC Parks","retrievedAt":"2026-12-16T10:46:14Z"},{"url":"https://ochealthinfo.com/press/ocean-water-closure-dana-point","publisher":"OC Health Care Agency","retrievedAt":"2026-12-16T10:46:24Z"},{"url":"https://wildlife.ca.gov/Conservation/Marine/MPAs/Dana-Point","publisher":"California Department of Fish and Wildlife","retrievedAt":"2026-12-16T10:46:33Z"}]'::jsonb,
      'Dana Point surf splits between south-facing Doheny State Beach and Salt Creek and Strands, which face southwest.',
      'State Parks lifeguards patrol Doheny all year, with towers staffed from about Memorial Day to Labor Day. OC Parks keeps Salt Creek and Strands open 5 a.m. to midnight. An OC Health water closure at Doheny includes surfing.'
    ),
    (
      'cocoa-beach',
      'fl',
      'Cocoa Beach',
      'Brevard County, Florida',
      ARRAY[
        'Cocoa Beach is a straight, east-facing sand beach. The Cocoa Beach Pier is the center of it, and 16th Street South is a sandbar peak to the south. The city counts 40 street-end beach accesses with dune crossovers and metered parking.',
        'Quiver''s data has the beach facing east, with a west wind offshore. Quiver lists shifting sandbars here, so a peak that works one month can move the next. Quiver''s best months run from August through March.',
        'The city says surfing is welcome, and it asks surfers to check the conditions and the flags first. Rip currents are common. The city lists lifeguard towers daily from 10 a.m. to 5 p.m. with Brevard County Ocean Rescue, at Alan Shepard Park, Lori Wilson Park, Minutemen Causeway and south of the pier. City-managed parking is paid by app only, and overnight parking is not allowed.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Swell with east in it reaches this whole beach. Walk a few accesses and look for the bar that is breaking best."},{"icon":"clock","title":"Now","summary":"Read the beach flags at the nearest tower before you paddle out."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates the pier as very crowded and 16th Street South as moderate."}]'::jsonb,
      '[{"label":"Cocoa Beach Pier","href":"/fl/cocoa-beach/cocoa-beach-pier-cocoa-beach-fl"},{"label":"16th Street South","href":"/fl/cocoa-beach/16th-st-south-cocoa-beach-fl"},{"label":"Cocoa Beach tide chart","href":"/tide/cocoa-beach"},{"label":"Best time to surf Cocoa Beach","href":"/best-time-to-surf/cocoa-beach"},{"label":"Florida forecast","href":"/forecast/florida"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Download the parking app first. City lots take payment by app only.',
        'Keep clear of the pier pilings. Quiver lists them as a hazard.',
        'Look at the rip current information from NWS Melbourne before you go.',
        'Use NOAA''s Trident Pier station at Port Canaveral (8721604) for the tide.'
      ]::text[],
      '[{"url":"https://cityofcocoabeach.com/192/Beach-Guidelines","publisher":"City of Cocoa Beach","retrievedAt":"2026-12-16T10:46:36Z"},{"url":"https://cityofcocoabeach.com/193/Beach-Safety","publisher":"City of Cocoa Beach","retrievedAt":"2026-12-16T10:46:37Z"},{"url":"https://cityofcocoabeach.com/185/Parking","publisher":"City of Cocoa Beach","retrievedAt":"2026-12-16T10:46:29Z"},{"url":"https://cityofcocoabeach.com/198/Beach-Access-Parks","publisher":"City of Cocoa Beach","retrievedAt":"2026-12-16T10:46:38Z"},{"url":"https://www.weather.gov/mlb/ripcurrents","publisher":"NOAA National Weather Service Melbourne","retrievedAt":"2026-12-16T10:46:18Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/8721604.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-16T10:46:52Z"}]'::jsonb,
      'Cocoa Beach surf centers on the pier and the sandbar peaks south of it, on a straight east-facing beach.',
      'The city lists lifeguard towers daily 10 a.m. to 5 p.m. at Alan Shepard Park, Lori Wilson Park, Minutemen Causeway and south of the pier. Rip currents are common. City parking is paid by app, with no overnight parking.'
    ),
    (
      'belmar',
      'nj',
      'Belmar',
      'Monmouth County, New Jersey',
      ARRAY[
        'Belmar surf is a mix of jetties and open sand on the Jersey Shore. Quiver tracks the 3rd Avenue and 8th Avenue jetties, the fishing pier, and the main beach.',
        'The beach faces east-southeast. Quiver''s data gives it a swell window from the north-northeast around to the south-southwest, with a west to west-northwest wind offshore. 8th Avenue works best as the tide rises from low toward mid, and Quiver''s best months there are September to March.',
        'Beach badges are required seven days a week in the summer season, which runs from Memorial Day weekend until Labor Day. Paid parking on the east side of Ocean Avenue runs from May 1 to October 1. The Monmouth County Health Department samples ocean water every week in the bathing season, in a joint program with the state.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Look at the swell direction. Anything from the north-northeast through the south-southwest can reach this beach."},{"icon":"clock","title":"Now","summary":"Check the wind before you go. A west or west-northwest wind is offshore here."},{"icon":"calendar","title":"Weekend","summary":"In summer, buy a badge and plan for paid parking. Paid parking on Ocean Avenue ends October 1."}]'::jsonb,
      '[{"label":"8th Avenue Jetty","href":"/nj/belmar/8th-avenue-jetty-belmar-nj"},{"label":"3rd Avenue Jetty","href":"/nj/belmar/3rd-avenue-jetty-belmar-nj"},{"label":"Belmar Beach","href":"/nj/belmar/belmar-belmar-nj"},{"label":"Belmar surf report","href":"/surf-report/belmar-today"},{"label":"Belmar tide chart","href":"/tide/belmar"},{"label":"New Jersey forecast","href":"/forecast/new-jersey"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Buy a beach badge before a summer session.',
        'Hit 8th Avenue on the incoming tide.',
        'Watch for rip currents. Quiver lists them at Belmar Beach.',
        'Use NOAA''s Sandy Hook station (8531680) for tide predictions.'
      ]::text[],
      '[{"url":"https://belmarbeachnj.com/beach/rules","publisher":"Borough of Belmar","retrievedAt":"2026-12-16T10:46:21Z"},{"url":"https://www.belmar.com/visitor/parking-rules-paid-parking","publisher":"Borough of Belmar","retrievedAt":"2026-12-16T10:46:10Z"},{"url":"https://www.visitmonmouth.com/Page.aspx?Id=2031","publisher":"Monmouth County Health Department","retrievedAt":"2026-12-16T10:46:10Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/8531680.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-16T10:46:10Z"}]'::jsonb,
      'Belmar surf runs along the jetties at 3rd and 8th Avenues, the fishing pier and the main beach on the Jersey Shore.',
      'Beach badges are required every day in summer, Memorial Day weekend until Labor Day. Paid parking east of Ocean Avenue runs May 1 to October 1. Monmouth County samples the water weekly in the bathing season.'
    ),
    (
      'haleiwa',
      'hi',
      'Haleiwa',
      'North Shore, Oʻahu, Hawaiʻi',
      ARRAY[
        'Haleiwa surf starts at the river mouth at Haleʻiwa Aliʻi Beach. Puaʻena Point is just to the north, and the reefs at Laniakea and Chun''s Reef sit farther northeast along the coast.',
        'These reefs face northwest. Quiver''s data gives them a swell window from the west around to the northeast, with a wind from the south or south-southeast offshore, and a rising tide between low and mid. Quiver''s best months run from October through April, and Quiver lists shallow reef at every spot here.',
        'The National Weather Service issues a High Surf Advisory for north-facing shores at 15 feet and a warning at 25 feet, measured as full face height. Quiver lists turtles at Laniakea, and NOAA Fisheries asks people to stay at least 10 feet from sea turtles in Hawaiʻi, on land and in the water. Stay out of brown storm water at beaches and stream mouths after rain.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Plan the reefs around the tide. Quiver''s window here is the rising stretch from low to mid."},{"icon":"clock","title":"Now","summary":"Check for a High Surf Advisory or Warning before you paddle out. Quiver lists strong currents at the river mouth."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates Laniakea, Chun''s and Puaʻena as high-crowd spots, and lists traffic at Laniakea. Go early."}]'::jsonb,
      '[{"label":"Haleʻiwa Aliʻi Beach","href":"/hi/haleiwa/haleiwa"},{"label":"Laniakea","href":"/hi/haleiwa/laniakea"},{"label":"Chun''s Reef","href":"/hi/haleiwa/chuns-reef"},{"label":"Puaʻena Point","href":"/hi/haleiwa/puaena-point"},{"label":"Haleiwa tide chart","href":"/tide/haleiwa"},{"label":"Hawaiʻi forecast","href":"/forecast/hawaii"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Check the NWS Honolulu surf products for an advisory or warning.',
        'Give sea turtles at least 10 feet, on the sand and in the water.',
        'Time reef sessions for the incoming tide, low to mid.',
        'Skip the river mouth after heavy rain. The state says to stay out of brown water.'
      ]::text[],
      '[{"url":"https://www.weather.gov/hfo/highsurfinfo","publisher":"NOAA National Weather Service Honolulu","retrievedAt":"2026-12-16T10:46:02Z"},{"url":"https://www.fisheries.noaa.gov/topic/marine-life-viewing-guidelines/guidelines-and-distances","publisher":"NOAA Fisheries","retrievedAt":"2026-12-16T10:46:02Z"},{"url":"https://health.hawaii.gov/cwb/?p=232","publisher":"Hawaiʻi Department of Health, Clean Water Branch","retrievedAt":"2026-12-16T10:46:14Z"}]'::jsonb,
      'Haleiwa surf covers the river mouth at Aliʻi Beach, Puaʻena Point, and the reefs at Laniakea and Chun''s on Oʻahu''s North Shore.',
      'NWS issues a High Surf Advisory for north-facing shores at 15 feet full face and a warning at 25 feet. Stay at least 10 feet from sea turtles. Stay out of brown storm water after rain.'
    ),
    (
      'folly-beach',
      'sc',
      'Folly Beach',
      'Charleston County, South Carolina',
      ARRAY[
        'Folly Beach surf has two anchors: the fishing pier, with peaks on its north and south sides, and The Washout, the stretch along East Ashley Avenue.',
        'Quiver''s data has the pier and The Washout facing south-southeast, open to swell between east and west-southwest, with a northwest wind offshore. Quiver lists shifting sandbars at both, and jetty rocks, submerged debris and powerful surf at The Washout. Quiver''s best months for both are August to March.',
        'City rules require a leash. Surfing is never allowed within 200 feet of the fishing pier. From May 15 to September 15, surfing is banned 10 a.m. to 6 p.m. between 2nd Street East and 3rd Street West, the swimming zone. Charleston County lifeguards cover West End County Park and that same stretch from May through Labor Day. The city warns that strong rip currents are common.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Check the wind. A northwest wind is offshore on this beach."},{"icon":"clock","title":"Now","summary":"Keep 200 feet from the pier on either side. The city bans surfing inside that line all year."},{"icon":"calendar","title":"Weekend","summary":"From mid-May to mid-September, plan midday sessions outside the swimming zone between 2nd Street East and 3rd Street West."}]'::jsonb,
      '[{"label":"The Washout","href":"/sc/folly-beach/washout-north-folly-beach-sc"},{"label":"Folly Pier south side","href":"/sc/folly-beach/folly-beach-pier-southside-folly-beach-sc"},{"label":"Folly Pier north side","href":"/sc/folly-beach/folly-beach-pier-northside-folly-beach-sc"},{"label":"Folly Beach tide chart","href":"/tide/folly-beach"},{"label":"Best time to surf Folly Beach","href":"/best-time-to-surf/folly-beach"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Wear a leash. The city bans surfing without one.',
        'Watch for the jetty rocks and debris at The Washout.',
        'Read NWS Charleston''s rip current page before you paddle out.',
        'Use NOAA''s Charleston station (8665530) for the tide.'
      ]::text[],
      '[{"url":"https://cityoffollybeach.com/visitors/beach_access.php","publisher":"City of Folly Beach","retrievedAt":"2026-12-16T10:51:38Z"},{"url":"https://www.weather.gov/chs/ripcurrents","publisher":"NOAA National Weather Service Charleston","retrievedAt":"2026-12-16T10:52:00Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/8665530.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-16T10:51:40Z"}]'::jsonb,
      'Folly Beach surf covers both sides of the fishing pier and The Washout, on a south-southeast-facing beach in Charleston County.',
      'Leashes are required. Surfing is never allowed within 200 feet of the fishing pier. From May 15 to September 15, the swimming zone from 2nd Street East to 3rd Street West is closed to surfing 10 a.m. to 6 p.m.'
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
  TIMESTAMPTZ '2026-12-16 00:00:00+00',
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
  WHERE (city_slug, state_slug) IN (('oceanside', 'ca'), ('redondo-beach', 'ca'), ('encinitas', 'ca'), ('virginia-beach', 'va'), ('carlsbad', 'ca'), ('dana-point', 'ca'), ('cocoa-beach', 'fl'), ('belmar', 'nj'), ('haleiwa', 'hi'), ('folly-beach', 'sc'))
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
    RAISE EXCEPTION 'City editorial batch 2026-12-16 validation failed: reviewed % of 10', reviewed_count;
  END IF;
END
$$;

COMMIT;
