-- City editorial batch 2026-12-09: reviewed, sourced copy for 10 US city hubs.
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
      'newport-beach',
      'ca',
      'Newport Beach',
      'Orange County, California',
      ARRAY[
        'Newport packs a lot of different surf into one strip of sand. The numbered-street jetties from 56th down to 52nd hold sandbars between the rocks, River Jetties sits at the Santa Ana River mouth, Blackies is the sandy peak on the north side of Newport Pier, and The Wedge sits at the tip of the peninsula beside the harbor entrance. Corona del Mar State Beach is across the channel, tucked behind the rock jetty that forms the east entrance to Newport Harbor.',
        'Most of the beach faces southwest, so it sees swell from the south through the west-northwest. South and southwest swell lights up Newport Point and The Wedge from spring into fall. The street jetties and River Jetties like a south swell mixed with a west-northwest one, and fall is when Quiver''s data shows that mix most often. Wind from the northeast or east blows offshore here, and mid tide is the safe bet at most of the sandbars.',
        'The City of Newport Beach runs the lifeguards, and they work every day of the year from 7 a.m. Ocean beaches are open 6 a.m. to 10 p.m. The city also runs Corona del Mar State Beach, where the state annual day-use pass is not accepted. Boards must be leashed. The city also keeps a designated blackball area between Towers 40 and 44, so ask a lifeguard what is open to boards that day.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Check the swell direction first. More south in it favors the Point and the peninsula end; more west spreads waves along the street jetties."},{"icon":"clock","title":"Now","summary":"Stop at a lifeguard tower before you paddle out between Towers 40 and 44. That stretch is the city''s designated blackball area."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates half of the Newport spots as very crowded. The city lists public lots, meters and street parking near the beaches, so have a second option picked."}]'::jsonb,
      '[{"label":"The Wedge","href":"/ca/newport-beach/the-wedge"},{"label":"Blackies","href":"/ca/newport-beach/blackies"},{"label":"River Jetties","href":"/ca/newport-beach/river-jetties"},{"label":"Newport Beach tide chart","href":"/tide/newport-beach"},{"label":"Newport Beach surf report","href":"/surf-report/newport-beach-today"},{"label":"Orange County forecast","href":"/forecast/orange-county"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Read the tide at NOAA''s Newport Bay Entrance station (9410580) and plan around mid tide.',
        'Check the city''s posted hours at The Wedge: flotation devices are barred there from 10 a.m. to 5 p.m. and it is body surfing only.',
        'Leash your board. The city requires it for surfboards and bodyboards.',
        'Stay off the jetties and the pier. The city warns against jumping or diving from either.'
      ]::text[],
      '[{"url":"https://www.newportbeachca.gov/government/departments/fire-department/marine-operations-division","publisher":"City of Newport Beach","retrievedAt":"2026-12-09T10:47:22Z"},{"url":"https://www.newportbeachca.gov/how-do-i-/find/beach-information","publisher":"City of Newport Beach","retrievedAt":"2026-12-09T10:47:22Z"},{"url":"https://www.parks.ca.gov/?page_id=652","publisher":"California State Parks","retrievedAt":"2026-12-09T10:47:22Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9410580.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-09T10:47:22Z"}]'::jsonb,
      'Newport Beach surf runs from the Santa Ana River jetties to The Wedge, with Corona del Mar across the harbor mouth.',
      'City lifeguards work all year from 7 a.m. and ocean beaches are open 6 a.m. to 10 p.m. The city keeps a designated blackball area between Towers 40 and 44. The Wedge is body surfing only from 10 a.m. to 5 p.m. on the city''s posted dates.'
    ),
    (
      'la-jolla',
      'ca',
      'La Jolla',
      'San Diego County, California',
      ARRAY[
        'La Jolla is two coasts in one. At the north end, La Jolla Shores and Scripps are sand-bottom beachbreaks beside the Scripps Institution of Oceanography pier. To the south, Windansea, Big Rock, Bird Rock and Horseshoe all break over reef. The city says Windansea''s surf comes from underwater reefs and warns of moderate to severe shorebreak along much of that beach.',
        'The Shores faces northwest and picks up west through north-northwest swell. The city notes that summer waves there are usually the gentlest of any San Diego beach, and Quiver lists lesson traffic among its hazards. The reefs face west. Windansea takes south and south-southwest swell on a low to mid tide, while Big Rock and Horseshoe want west to northwest swell and a mid tide coming up. An east wind is offshore on this whole stretch.',
        'La Jolla Shores has one of the city''s permanent lifeguard stations. The water off the Shores and Scripps is protected: Matlahuayl State Marine Reserve allows no take of any kind, and the San Diego-Scripps Coastal conservation area sits next to it. Scripps Pier is a research facility, and access to it is generally restricted to authorized staff.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Pick the side of town by swell. Summer south swell goes to the Windansea reefs; winter west and northwest swell fills in the Shores and the reefs to the south."},{"icon":"clock","title":"Now","summary":"Check the tide before a reef session. Horseshoe and Bird Rock get rocky at low tide, so wait for the push."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates the Shores and Windansea as very crowded. Go early, and expect company in the water."}]'::jsonb,
      '[{"label":"La Jolla Shores","href":"/ca/la-jolla/la-jolla-shores"},{"label":"Windansea","href":"/ca/la-jolla/windansea"},{"label":"Scripps","href":"/ca/la-jolla/scripps"},{"label":"La Jolla tide chart","href":"/tide/la-jolla"},{"label":"La Jolla surf report","href":"/surf-report/la-jolla-today"},{"label":"Best time to surf La Jolla","href":"/best-time-to-surf/la-jolla"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Time a reef session with the La Jolla tide chart, and aim for the rising half.',
        'Shuffle your feet in the sand at the Shores. Quiver lists stingrays as a hazard there.',
        'Leave everything on the bottom where you found it. The marine reserve off the Shores is no-take.',
        'Ask the lifeguards at the Shores station where boards are allowed that day.'
      ]::text[],
      '[{"url":"https://www.sandiego.gov/lifeguards/beaches/shores","publisher":"City of San Diego Lifeguards","retrievedAt":"2026-12-09T10:46:38Z"},{"url":"https://sandiego.gov/lifeguards/beaches/windan","publisher":"City of San Diego Lifeguards","retrievedAt":"2026-12-09T10:47:06Z"},{"url":"https://wildlife.ca.gov/Conservation/Marine/MPAs/San-Diego-Scripps-Coastal-Matlahuayl","publisher":"California Department of Fish and Wildlife","retrievedAt":"2026-12-09T10:47:06Z"},{"url":"https://scripps.ucsd.edu/about/scripps-pier","publisher":"Scripps Institution of Oceanography, UC San Diego","retrievedAt":"2026-12-09T10:47:06Z"}]'::jsonb,
      'La Jolla surf splits between the sand at the Shores and Scripps and the reefs from Windansea south to Bird Rock.',
      'La Jolla Shores has a permanent city lifeguard station. The city warns of moderate to severe shorebreak at Windansea, where the waves break over reef. The water off the Shores is a no-take marine reserve.'
    ),
    (
      'santa-cruz',
      'ca',
      'Santa Cruz',
      'Santa Cruz County, California',
      ARRAY[
        'Santa Cruz surf sits on the north edge of Monterey Bay and most of it looks south. On the west side, Steamer Lane breaks below the cliffs at Lighthouse Field State Beach on West Cliff Drive, with Cowell Beach just east of it and Mitchell''s Cove to the west. The east side is a run of reefs and points: Pleasure Point, 38th Avenue and The Hook.',
        'Because the town faces south, swell has to wrap in. Steamer Lane is at its best on long-period northwest swell from October through March. The east side reefs work on southwest and west swell, and Quiver''s data puts The Hook and 38th Avenue in their best stretch from May through October. Mid tide is the common thread, with the east side better as the tide rises. On the east side, wind out of the north blows offshore.',
        'City lifeguards cover Cowell Beach to the San Lorenzo River, daily in summer and usually from 10:00 to 7:00. That stated service area stops at Cowell. All of it is inside Monterey Bay National Marine Sanctuary. Water quality is the local catch: the county posts a 72-hour health advisory after rain, and the Neary Lagoon outfall at Cowell and the San Lorenzo River mouth are posted all the time.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"West side or east side comes down to the swell. Northwest goes to the Lane; southwest and west go to Pleasure Point and The Hook."},{"icon":"clock","title":"Now","summary":"Watch a few sets from the cliff before you climb down. Rocks and a shallow reef are listed hazards at the Lane and the east side points."},{"icon":"calendar","title":"Weekend","summary":"The Lighthouse Field lot opens at 8 a.m. and closes at sunset, so plan a dawn session at the Lane around that."}]'::jsonb,
      '[{"label":"Steamer Lane","href":"/ca/santa-cruz/steamer-lane-santa-cruz-ca"},{"label":"Pleasure Point","href":"/ca/santa-cruz/pleasure-point-santa-cruz-ca"},{"label":"The Hook","href":"/ca/santa-cruz/the-hook-santa-cruz-ca"},{"label":"Santa Cruz tide chart","href":"/tide/santa-cruz"},{"label":"Santa Cruz forecast","href":"/forecast/santa-cruz"},{"label":"Best time to surf Santa Cruz","href":"/best-time-to-surf/santa-cruz"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Check the Santa Cruz tide chart and aim for mid tide.',
        'Stay out for 72 hours after significant rain. The county advises against surfing in that window.',
        'Keep clear of the Neary Lagoon outfall at Cowell and the San Lorenzo River mouth.',
        'Look for the rocks and the current before you jump in. Quiver flags rocks, rip currents and strong currents across town.'
      ]::text[],
      '[{"url":"https://www.santacruzca.gov/government/city-departments/fire-department/marine-safety-division","publisher":"City of Santa Cruz Fire Department","retrievedAt":"2026-12-09T10:46:52Z"},{"url":"https://www.parks.ca.gov/?page_id=550","publisher":"California State Parks","retrievedAt":"2026-12-09T10:47:03Z"},{"url":"https://scceh.org/NewHome/Programs/WaterResources/SurfaceWaterStewardship/WaterQualityMonitoring/BeachWaterBodyAdvisories.aspx","publisher":"Santa Cruz County Environmental Health","retrievedAt":"2026-12-09T10:47:03Z"},{"url":"https://montereybay.noaa.gov/intro/welcome.html","publisher":"NOAA Monterey Bay National Marine Sanctuary","retrievedAt":"2026-12-09T10:47:15Z"}]'::jsonb,
      'Santa Cruz surf covers Steamer Lane and Cowell on the west side and the Pleasure Point reefs on the east side.',
      'City lifeguards cover only Cowell Beach to the San Lorenzo River, daily in summer. The county posts a 72-hour health advisory after rain, and the outfall at Cowell and the river mouth carry permanent postings.'
    ),
    (
      'westport',
      'wa',
      'Westport',
      'Grays Harbor, Washington',
      ARRAY[
        'Westport is built on the southern point at the entrance to Grays Harbor, and the jetty there shapes every wave in town. The open-ocean side, known as The Jetty, is a beachbreak on the sand that has piled up against the rocks since the jetty went in around 1900. Inside the harbor mouth, The Groins and Half Moon Bay break in the cove behind it. All of it is reached through Westport Light State Park, which now includes the old Westhaven park.',
        'The ocean side faces west and takes west and northwest swell, with fall and winter the main season in Quiver''s data. East wind is offshore. The cove is the fallback: The Groins need a bigger swell to wrap in and can stay clean when the wind turns south and wrecks the outside. Mid tide works at most of the sandbars.',
        'This is cold, moving water. Washington State Parks does not recommend ocean swimming here because of unpredictable currents and rip tides, and its beach hazards page says minutes in this water can be deadly. NOAA warns that sneaker waves run far up the beach and can lift and roll drift logs. The park is day use and you need a Discover Pass to park.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Look at the wind before the swell. East keeps the open beach clean; south pushes you into the cove."},{"icon":"clock","title":"Now","summary":"Quiver lists rip currents, rocks and strong currents around the jetty. Pick your way in and your way out before you paddle."},{"icon":"calendar","title":"Weekend","summary":"Buy the Discover Pass ahead of the drive. A one-day pass is $10 and the annual is $45."}]'::jsonb,
      '[{"label":"The Jetty","href":"/wa/westport/westport-jetty-westport-wa"},{"label":"The Groins","href":"/wa/westport/westport-groins-westport-wa"},{"label":"Half Moon Bay","href":"/wa/westport/westport-half-moon-bay-westport-wa"},{"label":"Westport tide chart","href":"/tide/westport"},{"label":"Washington forecast","href":"/forecast/washington"},{"label":"Best time to surf Westport","href":"/best-time-to-surf/westport"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Read the Westport tide chart and plan for mid tide.',
        'Wear a thick wetsuit with boots, gloves and a hood.',
        'Stay off drift logs near the waterline. A sneaker wave can roll them.',
        'Use the marked trails and beach access points through the dunes.'
      ]::text[],
      '[{"url":"https://parks.wa.gov/find-parks/state-parks/westport-light-state-park","publisher":"Washington State Parks","retrievedAt":"2026-12-09T10:46:52Z"},{"url":"https://parks.wa.gov/about/news-center/field-guide-blog/westport-light-state-park-history","publisher":"Washington State Parks","retrievedAt":"2026-12-09T10:47:21Z"},{"url":"https://parks.wa.gov/beach-hazards","publisher":"Washington State Parks","retrievedAt":"2026-12-09T10:47:21Z"},{"url":"https://oceantoday.noaa.gov/fullmoon-pacificnorthwestwavesafe/","publisher":"NOAA Ocean Today","retrievedAt":"2026-12-09T10:47:21Z"}]'::jsonb,
      'Westport surf is the jetty at the mouth of Grays Harbor: the open beach outside it and the cove at The Groins inside.',
      'Washington State Parks does not recommend ocean swimming at Westport Light State Park because of unpredictable currents and rip tides. The water is cold enough to be deadly in minutes, and sneaker waves reach far up the sand. Parking needs a Discover Pass.'
    ),
    (
      'malibu',
      'ca',
      'Malibu',
      'Los Angeles County, California',
      ARRAY[
        'Malibu''s coast runs east to west, so its breaks look south. The center of it is Surfrider Beach at Malibu Lagoon State Beach, where First, Second and Third Point break in a row beside the lagoon. East of there is the point at Topanga. West, the road passes Latigo Point, Point Dume and the long sand of Zuma, then Leo Carrillo State Park and County Line.',
        'South-facing means summer. The three points at Surfrider want south to southwest swell at mid tide, and Quiver''s data has them best from May through September. Topanga and County Line also take west swell, which stretches their season into fall. Wind from the north is offshore on most of this coast. Zuma is different: open sand, shorebreak and closeouts when the swell is up, and the county says it is known for rough surf and riptides.',
        'Three agencies run the sand. State Parks has Malibu Lagoon, with day-use parking from 8 a.m. to sunset at $3 an hour, and Leo Carrillo, with day-use parking from 8 a.m. to 10 p.m. Los Angeles County runs Zuma, which has eight lots, about 2,000 spaces and lifeguards in daylight hours. For water quality after rain, State Parks points to Los Angeles County Public Health advisories.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"No south or southwest swell, no points. Check the direction before you commit to the drive."},{"icon":"clock","title":"Now","summary":"Count heads at First Point before you suit up. Quiver lists rocks and strong currents at Second and Third Point."},{"icon":"calendar","title":"Weekend","summary":"The lagoon lot opens at 8 a.m. Zuma''s lots open at 6 a.m. if you want an early start with room to park."}]'::jsonb,
      '[{"label":"Malibu First Point","href":"/ca/malibu/malibu-first-point-surfrider"},{"label":"Topanga","href":"/ca/malibu/topanga-malibu-ca"},{"label":"Zuma Beach","href":"/ca/malibu/zuma-beach-malibu-ca"},{"label":"County Line","href":"/ca/malibu/county-line-malibu-ca"},{"label":"Malibu tide chart","href":"/tide/malibu"},{"label":"Malibu surf report","href":"/surf-report/malibu-today"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Look up Los Angeles County Public Health beach advisories after any rain, most of all near the lagoon mouth.',
        'Check the State Parks pages for closure notices at Malibu Lagoon and Leo Carrillo before you drive.',
        'Budget for parking: Leo Carrillo day use is $12 a vehicle.',
        'Give way on the points. Quiver lists rocks at all three and rates them heavy to very crowded.'
      ]::text[],
      '[{"url":"https://www.parks.ca.gov/?page_id=835","publisher":"California State Parks","retrievedAt":"2026-12-09T10:46:36Z"},{"url":"https://www.parks.ca.gov/?page_id=616","publisher":"California State Parks","retrievedAt":"2026-12-09T10:46:36Z"},{"url":"https://beaches.lacounty.gov/zuma-beach/","publisher":"Los Angeles County Beaches and Harbors","retrievedAt":"2026-12-09T10:46:48Z"}]'::jsonb,
      'Malibu surf centers on the three points at Surfrider Beach, with Topanga to the east and Zuma, Leo Carrillo and County Line to the west.',
      'Malibu Lagoon State Beach parking runs 8 a.m. to sunset. Zuma has county lifeguards in daylight hours and is known for rough surf and riptides. After rain, read the Los Angeles County Public Health advisories before you go in.'
    ),
    (
      'del-mar',
      'ca',
      'Del Mar',
      'San Diego County, California',
      ARRAY[
        'Del Mar is a little over two miles of sand with two surf zones. The main one is the beachbreak around 15th Street, below Powerhouse and Seagrove parks, with patches of reef mixed into the sandbars. The other is the rivermouth at the north end, where the San Dieguito River Lagoon meets the ocean beside North Beach, the stretch above 29th Street that dog owners call Dog Beach.',
        'The beach faces west and is open to swell from the south-southwest around to the northwest. A south-southwest and west-northwest combo at mid tide is what Quiver''s data favors at both spots. The 15th Street side tends to improve on the rising tide and the rivermouth sandbar on the falling tide. East wind is offshore. Late summer through winter is the main season.',
        'The lifeguard headquarters at 17th Street is open every day, and guards are on duty all year from 9 a.m. until half an hour after sundown. Five more towers open in summer. The city names strong rip currents and inshore holes as the hazards, and it asks people to keep away from the cliffs because they can be unstable. A yellow sign with a black ball marks a no-surfing area, set by the lifeguards each day.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Line up the tide with the spot: coming up for 15th Street, dropping for the rivermouth."},{"icon":"clock","title":"Now","summary":"Find the black ball signs before you paddle out. Lifeguards move the no-surf areas with the surf size and the crowd."},{"icon":"calendar","title":"Weekend","summary":"In summer, dogs at North Beach are off the leash only from dawn to 8 a.m. Expect them in the shallows on an early rivermouth session."}]'::jsonb,
      '[{"label":"Del Mar","href":"/ca/del-mar/del-mar"},{"label":"Del Mar Rivermouth","href":"/ca/del-mar/del-mar-rivermouth"},{"label":"Del Mar tide chart","href":"/tide/del-mar"},{"label":"Del Mar water temperature","href":"/water-temp/del-mar"},{"label":"San Diego forecast","href":"/forecast/san-diego"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Ask at the 17th Street lifeguard headquarters where to surf if the signs are not clear.',
        'Skip the rivermouth after rain. Quiver lists polluted water there when the river is flowing.',
        'Shuffle your feet on the way out. Stingrays are a listed hazard on the main beach.',
        'If a rip takes you, paddle parallel to shore until it lets go.'
      ]::text[],
      '[{"url":"https://www.delmar.ca.us/147/Lifeguards","publisher":"City of Del Mar","retrievedAt":"2026-12-09T10:46:51Z"},{"url":"https://www.delmar.ca.us/203/Beaches-Parks","publisher":"City of Del Mar","retrievedAt":"2026-12-09T10:46:51Z"},{"url":"https://www.delmar.ca.us/FAQ.aspx?QID=98","publisher":"City of Del Mar","retrievedAt":"2026-12-09T10:46:51Z"},{"url":"https://www.delmar.ca.us/FAQ.aspx?QID=96","publisher":"City of Del Mar","retrievedAt":"2026-12-09T10:46:51Z"}]'::jsonb,
      'Del Mar surf is the beachbreak at 15th Street and the rivermouth at the San Dieguito lagoon, on two miles of west-facing sand.',
      'Del Mar lifeguards are on duty all year from 9 a.m. until half an hour after sundown, based at 17th Street. The city warns of strong rip currents and inshore holes. A yellow sign with a black ball means no surfing in that area.'
    ),
    (
      'isabela',
      'pr',
      'Isabela',
      'Northwest Puerto Rico',
      ARRAY[
        'Isabela sits on the northwest corner of Puerto Rico, and its three main breaks all look north toward the open Atlantic. Jobos is a reef with an inside section that reforms closer to the sand. Middles is the next break to the west, and Shacks, west again, is a shallow coral reef. They do not surf alike.',
        'This coast runs on winter swell. North and northwest swell from November through March is the season in Quiver''s data, and the breaks stay open to anything from west around to east. Light wind from the south or southeast is offshore at Jobos and Middles, and Shacks likes a northeast swell with a light southwest wind. Tide matters less here than swell size and wind.',
        'Treat the currents with respect. The National Weather Service in San Juan issues the rip current risk for these beaches, and it says life-threatening rips can still form near reefs when the risk is low. Quiver lists strong rip currents at Middles, urchins and rocks at Jobos, and sharp coral at Shacks.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Read the San Juan rip current risk each morning. At high risk the weather service calls the surf zone dangerous for every swimmer."},{"icon":"clock","title":"Now","summary":"Watch where the water runs back out through the reef at Jobos before you jump in."},{"icon":"calendar","title":"Weekend","summary":"All three breaks face the same way and take the same north swell. When the rip current risk is high for this coast, it is high at each of them."}]'::jsonb,
      '[{"label":"Jobos","href":"/pr/isabela/jobos"},{"label":"Middles","href":"/pr/isabela/middles-isabela"},{"label":"Shacks","href":"/pr/isabela/shacks"},{"label":"Isabela tide chart","href":"/tide/isabela"},{"label":"Puerto Rico forecast","href":"/forecast/puerto-rico"},{"label":"Best time to surf Isabela","href":"/best-time-to-surf/isabela"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Check the National Weather Service San Juan beach forecast for the day''s rip current risk.',
        'Use NOAA''s Aguadilla, Crashboat Beach station (9759412) for tide times.',
        'Pack reef boots. The bottom at all three breaks is reef or rock in places.',
        'Do not rely on a calm, sunny day. The weather service says rips often form on those too.'
      ]::text[],
      '[{"url":"https://www.weather.gov/beach/sju","publisher":"NOAA National Weather Service San Juan","retrievedAt":"2026-12-09T10:46:38Z"},{"url":"https://www.weather.gov/safety/ripcurrent","publisher":"NOAA National Weather Service","retrievedAt":"2026-12-09T10:46:50Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/9759412.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-09T10:47:50Z"}]'::jsonb,
      'Isabela surf is three north-facing breaks on Puerto Rico''s northwest corner: Jobos, Middles and Shacks.',
      'The National Weather Service in San Juan issues the daily rip current risk for this coast. Even at low risk it says life-threatening rip currents may occur near reefs and structures. There is reef or rock underfoot at all three breaks.'
    ),
    (
      'hanalei',
      'hi',
      'Hanalei',
      'Kauai, Hawaii',
      ARRAY[
        'Hanalei sits on Kauai''s north-facing shore. Hanalei Bay is the main break, a point that Quiver lists with strong currents and a competitive lineup. West of the bay is Wainiha, a reef and point setup, then Hāʻena Beach Park and Kēʻē Beach inside Hāʻena State Park.',
        'Winter is the season. Hanalei Bay opens to swell from the northwest through the north-northeast, and Wainiha peaks from November through February on north and northwest groundswell with a rising tide. Wind from the south or southeast is offshore. Wainiha''s reef gets shallow at low tide. Quiver gives no surf guidance for Hāʻena Beach Park or Kēʻē. At Hāʻena Beach Park it lists powerful shorebreak, rip currents and large winter surf.',
        'When the weather service issues a High Surf Warning for north- and west-facing shores, the county advises no ocean activity on those shores, Hanalei Bay included. County lifeguard hours are 8 a.m. to 6 p.m. Hāʻena State Park is its own trip: visitors need a reservation or a Hawaii State ID to enter, reservations open 30 days ahead and sell out, and parking outside the park is not allowed.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Check for a High Surf Warning before anything else. If one is up for north-facing shores, stay on the sand."},{"icon":"clock","title":"Now","summary":"Stop at a staffed lifeguard tower and ask about the current in the bay."},{"icon":"calendar","title":"Weekend","summary":"Going past Hanalei to Kēʻē means booking Hāʻena State Park up to 30 days out. The park is open 7:00 a.m. to 6:45 p.m."}]'::jsonb,
      '[{"label":"Hanalei Bay","href":"/hi/hanalei/hanalei-bay-kauai"},{"label":"Wainiha","href":"/hi/hanalei/hanalei-wainiha-colony-resort"},{"label":"Hāʻena Beach Park","href":"/hi/hanalei/haena-beach-park-kauai"},{"label":"Hanalei tide chart","href":"/tide/hanalei"},{"label":"Hanalei water temperature","href":"/water-temp/hanalei"},{"label":"Hawaii forecast","href":"/forecast/hawaii"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Read the county and weather service surf advisories for north-facing shores before you leave.',
        'Ask at a lifeguard tower before you paddle. County towers are staffed from 8 a.m. to 6 p.m.',
        'Reserve Hāʻena State Park entry ahead of time if Kēʻē is on the plan.',
        'Keep back from the waterline on big days. The county warns that large waves endanger people on the shore as well.'
      ]::text[],
      '[{"url":"https://dlnr.hawaii.gov/dsp/parks/kauai/haena-state-park","publisher":"Hawaii DLNR Division of State Parks","retrievedAt":"2026-12-09T10:46:51Z"},{"url":"https://gohaena.com/info-faqs/","publisher":"GoHaena (Haena State Park reservations)","retrievedAt":"2026-12-09T10:46:51Z"},{"url":"https://www.kauai.gov/County-Press-Releases/Officials-advise-no-swimming-ocean-activities-on-north-facing-shores-Jan.-12-2026","publisher":"County of Kauai","retrievedAt":"2026-12-09T10:47:31Z"},{"url":"https://www.kauai.gov/County-Press-Releases/Ocean-Safety-Bureau-extending-hours-at-lifeguarded-beaches-starting-May-1-2024","publisher":"County of Kauai","retrievedAt":"2026-12-09T10:47:21Z"}]'::jsonb,
      'Hanalei surf covers Hanalei Bay and Wainiha on Kauai''s north shore, with Hāʻena and Kēʻē at the end of the road.',
      'During a High Surf Warning the County of Kauai advises no ocean activity on north-facing shores, Hanalei Bay included. County lifeguard hours are 8 a.m. to 6 p.m. Hāʻena State Park needs a reservation or a Hawaii State ID to enter.'
    ),
    (
      'pacifica',
      'ca',
      'Pacifica',
      'San Mateo County, California',
      ARRAY[
        'Pacifica has two main surf beaches. Linda Mar, officially Pacifica State Beach, is a wide crescent of sand right off Highway 1, and the City of Pacifica operates it for the state. Rockaway Beach is the next cove over, with rocks listed among its hazards. Sharp Park Beach is in Quiver for reference only.',
        'Linda Mar faces west and takes swell from the southwest through the west-northwest. Rockaway faces a little more to the north and is open to a wider slice of swell, from the south-southwest around to the north-northwest, so it usually carries more size. Both like mid tide and an east wind, and September through February is the main season in Quiver''s data.',
        'The Linda Mar parking lot is just south of Crespi Drive, and the state annual day-use pass is not accepted there. The water is cold and rip currents are a listed hazard at both beaches, along with rocks at Rockaway. Quiver has no lifeguard on record at Sharp Park and gives no surf guidance for it.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"Compare the two coves. When Linda Mar looks small and soft, Rockaway is usually carrying more swell."},{"icon":"clock","title":"Now","summary":"Spot the rip currents at Linda Mar before you paddle. The weather service says they often form on calm, sunny days."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates Linda Mar as crowded. Get to the lot south of Crespi Drive early on a clean morning."}]'::jsonb,
      '[{"label":"Linda Mar","href":"/ca/pacifica/linda-mar-pacifica-ca"},{"label":"Rockaway Beach","href":"/ca/pacifica/rockaway-beach-pacifica-ca"},{"label":"Pacifica tide chart","href":"/tide/pacifica"},{"label":"Pacifica water temperature","href":"/water-temp/pacifica"},{"label":"Northern California forecast","href":"/forecast/northern-california"},{"label":"Best time to surf Pacifica","href":"/best-time-to-surf/pacifica"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Do not count on the state annual day-use pass at Linda Mar. It is not accepted there.',
        'Wear a full suit and boots in any month.',
        'Keep your eyes on the ocean while you suit up near the waterline.',
        'Stay clear of the rocks at Rockaway, and give them more room as the tide drops.'
      ]::text[],
      '[{"url":"https://www.parks.ca.gov/?page_id=524","publisher":"California State Parks","retrievedAt":"2026-12-09T10:46:39Z"},{"url":"https://www.weather.gov/safety/ripcurrent","publisher":"NOAA National Weather Service","retrievedAt":"2026-12-09T10:47:39Z"}]'::jsonb,
      'Pacifica surf is Linda Mar, the crescent beach off Highway 1, and the rockier cove at Rockaway to the north.',
      'The City of Pacifica operates Pacifica State Beach at Linda Mar, and the lot south of Crespi Drive does not take the state annual day-use pass. Cold water and rip currents are the hazards at both beaches.'
    ),
    (
      'honolulu',
      'hi',
      'Honolulu',
      'Oahu, Hawaii',
      ARRAY[
        'Honolulu''s surf is a string of reefs along the south shore of Oahu. Waikiki holds the best-known ones: Queens and Canoes in front of the beach, Publics toward Diamond Head, and Pops, Threes and Kaisers farther west, with a long paddle to Pops and Threes. West of those are Ala Moana Bowls and Kewalo Basin, which breaks beside a harbor channel. Past Waikiki the other way, Diamond Head is open to a wider range of swell, and Sandy Beach, far to the east, is a shorebreak.',
        'The south shore is a summer coast. The state notes that large summer swells often bring high surf to the southern shoreline, and Quiver''s data has the Waikiki reefs at their best from April into October on south and south-southwest swell. Light wind from the north, or light trades, keeps them clean, and a mid to rising tide puts enough water on the reef. Sandy Beach works on east swell instead.',
        'Waikiki is managed water. The state reserves marked zones mainly for bathers and swimmers and tells everyone to heed the posted signs. The Waikiki Marine Life Conservation District covers part of the shoreline out to the reef edge, and no marine life may be taken from it. The state warns that waves are most dangerous at the outer edge of the reef. Quiver lists boat traffic as a hazard at Kewalo Basin, Kaisers and Threes.'
      ]::text[],
      '[{"icon":"sun","title":"Today","summary":"South swell in the water means Waikiki and Bowls. With none, look at Diamond Head, which also takes southeast swell."},{"icon":"clock","title":"Now","summary":"Check the tide before a long paddle to Pops or Threes. Low tide leaves the reef shallow."},{"icon":"calendar","title":"Weekend","summary":"Quiver rates Queens and Canoes as crowded. Paddle out at first light for the most room."}]'::jsonb,
      '[{"label":"Waikiki Queens","href":"/hi/honolulu/waikiki-queens"},{"label":"Waikiki Canoes","href":"/hi/honolulu/waikiki-canoes"},{"label":"Ala Moana Bowls","href":"/hi/honolulu/ala-moana-bowls"},{"label":"Diamond Head","href":"/hi/honolulu/diamond-head-cliffs"},{"label":"Honolulu tide chart","href":"/tide/honolulu"},{"label":"Hawaii forecast","href":"/forecast/hawaii"}]'::jsonb,
      ARRAY['tide', 'water-temp']::text[],
      ARRAY[
        'Look up the tide at NOAA''s Honolulu station (1612340).',
        'Read the signs on the sand at Waikiki and keep boards out of the swim zones.',
        'Watch for boat traffic at Kewalo Basin, Kaisers and Threes, and for canoes at Pops.',
        'Take nothing from the reef inside the Waikiki conservation district.'
      ]::text[],
      '[{"url":"https://dlnr.hawaii.gov/dar/marine-managed-areas/hawaii-marine-life-conservation-districts/oahu-waikiki/","publisher":"Hawaii DLNR Division of Aquatic Resources","retrievedAt":"2026-12-09T10:47:38Z"},{"url":"https://dlnr.hawaii.gov/dobor/where-can-i-fish/","publisher":"Hawaii DLNR Division of Boating and Ocean Recreation","retrievedAt":"2026-12-09T10:48:16Z"},{"url":"https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/1612340.json","publisher":"NOAA CO-OPS","retrievedAt":"2026-12-09T10:48:16Z"}]'::jsonb,
      'Honolulu surf runs along Oahu''s south shore from Ala Moana Bowls through the Waikiki reefs to Diamond Head.',
      'The state reserves marked Waikiki zones mainly for bathers and swimmers, so follow the posted signs. The Waikiki Marine Life Conservation District is no-take. The state warns that waves are most dangerous at the outer edge of the reef.'
    )
)
INSERT INTO public.city_editorial_content (
  city_slug,
  state_slug,
  country_slug,
  city_name,
  region_label,
  intent,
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
  city_name,
  region_label,
  'general',
  description,
  session_timing,
  quick_links,
  featured_intents,
  planning_checklist,
  true,
  TIMESTAMPTZ '2026-12-09 00:00:00+00',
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
  WHERE (city_slug, state_slug) IN (('newport-beach', 'ca'), ('la-jolla', 'ca'), ('santa-cruz', 'ca'), ('westport', 'wa'), ('malibu', 'ca'), ('del-mar', 'ca'), ('isabela', 'pr'), ('hanalei', 'hi'), ('pacifica', 'ca'), ('honolulu', 'hi'))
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
    RAISE EXCEPTION 'City editorial batch 2026-12-09 validation failed: reviewed % of 10', reviewed_count;
  END IF;
END
$$;

COMMIT;
