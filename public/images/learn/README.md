# Learn guide imagery

Every guide in `lib/data/learn-articles.ts` gets its own hero/thumbnail; the test in
`__tests__/lib/data/learn-articles.test.ts` fails if two guides share one.

## Sourced 2026-09-02 (Openverse → Flickr, Creative Commons)

Ledger: `scripts/data/learn-approved-photos.json`. Each licence was checked on the
Flickr source page, not just Openverse's metadata. Files are stored at native
resolution (1024px wide) as WebP q82 with no crop and no upscale — the repo's
`photos:download:seo` normalizer force-crops to 4:3 and upscales, which is wrong
for these panoramas. CC BY / BY-SA are used on the same "defensible" basis as the
beach photos in `public/images/seo-dioramas/README.md`.

| File | Guide | Title | Creator | Licence | Source |
| --- | --- | --- | --- | --- | --- |
| `learn-santa-cruz-west-cliff.webp` | `/learn/beginner-breaks-santa-cruz` | Surfing teens | Richard Masoner / Cyclelicious | CC BY-SA 2.0 | https://www.flickr.com/photos/99247795@N00/11898380106 |
| `learn-noaa-buoy.webp` | `/learn/how-quiver-calibrates-your-beach` | wea04459 | NOAA Photo Library | CC BY 2.0 | https://www.flickr.com/photos/51647007@N08/14319396909 |
| `learn-rip-current-sign.webp` | `/learn/what-is-a-rip-current` | Recurring Rip Currents | Peter Kaminski | CC BY 2.0 | https://www.flickr.com/photos/35034359460@N01/47920196 |
| `learn-minus-tide-twilight.webp` | `/learn/how-do-tides-work` | Mavericks minus tide twilight | j-dub1980(THANK YOU FOR 100k+ Views) | CC BY-SA 2.0 | https://www.flickr.com/photos/48048313@N02/6794705469 |
| `learn-first-waves.webp` | `/learn/how-long-to-learn-to-surf` | Sue Surfing | Joe Shlabotnik | CC BY 2.0 | https://www.flickr.com/photos/40646519@N00/243511224 |
| `learn-wetsuit-walk.webp` | `/learn/how-does-water-temperature-affect-surfing` | Surf Enthusiasts | Chris Hunkeler | CC BY-SA 2.0 | https://www.flickr.com/photos/14913305@N00/25710415542 |
| `learn-surf-check-from-the-bluff.webp` | `/learn/how-to-read-surf-conditions` | Surfers watching the waves from a cliff | donjd2 | CC BY 2.0 | https://www.flickr.com/photos/28156071@N00/8323018224 |

## Sourced 2026-10-13 (Openverse → Flickr, Creative Commons)

Same method as above: licence checked on each Flickr source page, native size
(1000–1024px wide), WebP q82, no crop, no upscale.

| File | Guide | Title | Creator | Licence | Source |
| --- | --- | --- | --- | --- | --- |
| `learn-carlsbad-state-beach-learner.webp` | `/learn/beginner-breaks-carlsbad` | Carlsbad State Beach California | Steve Ginn (oldsport500) | CC0 1.0 | https://www.flickr.com/photos/135553449@N08/27427022086 |
| `learn-small-beach-break-peaks.webp` | `/learn/beginner-breaks-carlsbad` | Tamarack Beach | surfcrs | CC BY 2.0 | https://www.flickr.com/photos/31487723@N00/3976300684 |
| `learn-south-ponto-minus-tide.webp` | `/learn/beginner-breaks-carlsbad` | South Ponto Beach, Carlsbad February 9th 2013 | Tim Buss | CC BY 2.0 | https://www.flickr.com/photos/30492852@N00/8459272345 |
| `learn-south-carlsbad-lineup.webp` | `/learn/beginner-breaks-carlsbad` | surfers, South Carlsbad State Beach | bossco | CC BY-SA 2.0 | https://www.flickr.com/photos/43521640@N00/45185467662 |

## Reassigned from elsewhere in `public/` (2026-09-02)

| File | Guide | Provenance |
| --- | --- | --- |
| `seo-dioramas/beginner/socal/bolsa-chica-photo.webp` | `/learn/beginner-breaks-orange-county` | Wikimedia, Jeff Turner, CC BY 2.0 — ledgered in `scripts/data/socal-beginner-approved-photos.json`. |
| `seo-dioramas/surf-cams/san-diego/san-diego-tourmaline-break-photo.webp` | `/learn/beginner-breaks-san-diego` | Same image as `images/tourmaline.png`, already live on-site. No ledger entry. |
| `seo-dioramas/surf-report/scripps-pier-today/scripps-clean-set-photo.webp` | `/learn/swell-period-explained` | Already live on `/surf-report/scripps-pier-today`. No ledger entry. |
| `seo-dioramas/surf-cams/hawaii/hawaii-misty-lineup-photo.webp` | `/learn/how-are-ocean-waves-formed` | Added with the surf-cams funnel pages (commit ffde4f016); was unused. No ledger entry. |

## Sourced 2026-10-20 (Wikimedia Commons, Creative Commons / public domain)

Openverse's search endpoint returned 504s all run, so these were found through the
Wikimedia Commons API and the licence was checked on each source page (the Flickr
original where Commons mirrors one, otherwise the Commons file page). WebP q82, no
crop, no upscale; the three 5000+ px originals are stored downscaled to 1600 px wide.

| File | Guide | Title | Creator | Licence | Source |
| --- | --- | --- | --- | --- | --- |
| `learn-sandy-hook-surfer.webp` | `/learn/can-you-surf-in-new-jersey` | Surfing at Sandy Hook | NPS Photo | Public domain (PD-USGov-NPS) | https://commons.wikimedia.org/wiki/File:Surfing_at_Sandy_Hook_(2042bac6-9611-4aef-a119-c7db4576893e).JPG |
| `learn-bay-head-winter-beach-break.webp` | `/learn/can-you-surf-in-new-jersey` | Surfing, Bay Head New Jersey | James Loesch | CC BY 2.0 | https://www.flickr.com/photos/jal33/50995415231/ |
| `learn-manasquan-inlet-jetty.webp` | `/learn/can-you-surf-in-new-jersey` | Manasquan Beach Inlet (7.13.08) | Luigi Novi (Nightscream) | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:ManasquanBeachInlet7.13.08ByLuigiNovi8.jpg |
| `learn-cape-may-wetsuit-surfer.webp` | `/learn/can-you-surf-in-new-jersey` | AtlanticSurfing (Cape May, New Jersey) | Shiva Shenoy | CC BY 4.0 | https://www.flickr.com/photos/shivashenoy/55312082547/ |

## Sourced 2026-10-27 (Openverse → Flickr, Creative Commons)

Each licence was checked on the Flickr source page. WebP q82 at native resolution,
no crop, no upscale.

| File | Guide | Title | Creator | Licence | Source |
| --- | --- | --- | --- | --- | --- |
| `learn-folly-beach-learners.webp` | `/learn/can-you-surf-in-south-carolina` | 'Learning to Ride the Waves' No.1 -- Folly Beach (SC) July 2012 | Ron Cogswell | CC BY 2.0 | https://www.flickr.com/photos/22711505@N05/7794455966 |
| `learn-folly-beach-hurricane-irene.webp` | `/learn/can-you-surf-in-south-carolina` | H. Irene | Gretchen Esbensen | CC BY 2.0 | https://www.flickr.com/photos/59435511@N02/6663054411 |
| `learn-folly-beach-longboarders.webp` | `/learn/can-you-surf-in-south-carolina` | 'Looking for the Perfect Wave' -- Folly Beach (SC) 2012 | Ron Cogswell | CC BY 2.0 | https://www.flickr.com/photos/22711505@N05/7770892728 |
| `learn-breakwater-diffraction-ashkelon.webp` | `/learn/what-is-wave-diffraction` | BreakWaterDiffraction Ashkelon2 | Dmitris1 | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:BreakWaterDiffraction_Ashkelon2.jpg |
| `learn-charlestown-harbor-diffraction.webp` | `/learn/what-is-wave-diffraction` | Charlestown - wave diffraction | Stephen Craven | CC BY-SA 2.0 | https://commons.wikimedia.org/wiki/File:Charlestown_-_wave_diffraction_-_geograph.org.uk_-_6002891.jpg |
| `learn-anacapa-island-santa-barbara-channel.webp` | `/learn/what-is-wave-diffraction` | Anacapa Island from Excursion on Santa Barbara Channel Between Ventura and Santa Cruz Island, California 2 | Ken Lund | CC BY-SA 2.0 | https://commons.wikimedia.org/wiki/File:Anacapa_Island_from_Excursion_on_Santa_Barbara_Channel_Between_Ventura_and_Santa_Cruz_Island,_California_2_(4066985844).jpg |
| `learn-dana-point-breakwater-sign.webp` | `/learn/what-is-wave-diffraction` | Dana Point, Orange County, California - Breakwater | Steve Hedin | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:Dana_Point,_Orange_County,_California_-_Breakwater_-_panoramio.jpg |
| `learn-king-tide-malibu-road.webp` | `/learn/what-is-a-king-tide` | King Tides 2012: Water under beachfront homes | LA Waterkeeper | CC BY 2.0 | https://www.flickr.com/photos/75139013@N06/6757727785 |
| `learn-king-tide-morro-strand.webp` | `/learn/what-is-a-king-tide` | Morro Strand Beach, Morro Bay - During King Tide of 7.0 on 12/13/2012 | docentjoyce | CC BY 2.0 | https://www.flickr.com/photos/99003655@N00/8279439698 |
| `learn-king-tide-san-francisco-embarcadero.webp` | `/learn/what-is-a-king-tide` | San Francisco King Tide \| January 22, 2016 | Chris Martin | CC BY 2.0 | https://www.flickr.com/photos/42982698@N00/24249380510 |
| `learn-rogue-wave-bolinas-sneaker-wave.webp` | `/learn/what-is-a-rogue-wave` | Sneaker Wave | Jesse Wagstaff | CC BY 2.0 | https://www.flickr.com/photos/49503128117@N01/12419949853 |
| `learn-rogue-wave-gray-whale-cove.webp` | `/learn/what-is-a-rogue-wave` | Lively Gray Whale Cove beach - Pacific Ocean south of San Francisco, California, USA | Wonderlane | CC0 1.0 | https://www.flickr.com/photos/71401718@N00/3272164111 |
| `learn-rogue-wave-reynisfjara-runup.webp` | `/learn/what-is-a-rogue-wave` | Sneaker Wave At High Tide | Eric Kilby | CC BY-SA 2.0 | https://www.flickr.com/photos/8749778@N06/51910048834 |
| `learn-mavericks-contest-wave.webp` | `/learn/where-to-watch-mavericks` | Mavericks Surf Contest 2010b | Shalom Jacobovitz | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:Mavericks_Surf_Contest_2010b.jpg |
| `learn-mavericks-breakwater-danger-sign.webp` | `/learn/where-to-watch-mavericks` | D'NGER ELY HAZARDOUS WAVES, warning sign, bad condition, Mavericks, Half Moon Bay, California, USA | Wonderlane | CC BY 2.0 | https://www.flickr.com/photos/71401718@N00/3180878107 |
| `learn-mavericks-spectator-boats.webp` | `/learn/where-to-watch-mavericks` | Mavericks Surf Contest | Steve Jurvetson | CC BY 2.0 | https://www.flickr.com/photos/44124348109@N01/8171362329 |
| `learn-turtle-roll-paddle-out.webp` | `/learn/how-to-turtle-roll-a-surfboard` | Surfer Paddles Out at Coal Oil Point | Glenn Beltz (beltz6) | CC BY 2.0 | https://www.flickr.com/photos/23089307@N02/43383452842 |
| `learn-turtle-roll-duck-dive-spray.webp` | `/learn/how-to-turtle-roll-a-surfboard` | this feeling | Chris Kuga | CC BY 2.0 | https://www.flickr.com/photos/126928999@N04/16435952202 |
| `learn-turtle-roll-whitewater-set.webp` | `/learn/how-to-turtle-roll-a-surfboard` | Surfer paddling out into waves | bigwavephoto | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Surfer_paddling_out_into_waves.jpg |
| `learn-santa-monica-learners.webp` | `/learn/beginner-breaks-los-angeles` | Surfing in Santa Monica beach | Giuseppe Milo | CC BY 2.0 | https://www.flickr.com/photos/87690240@N03/8361266070 |
| `learn-malibu-first-point-longboard.webp` | `/learn/beginner-breaks-los-angeles` | Malibu Surfer | Steven Straiton | CC BY 2.0 | https://www.flickr.com/photos/94299816@N00/15192443571 |
| `learn-santa-monica-whitewater.webp` | `/learn/beginner-breaks-los-angeles` | Santa Monica Surf | Sharon Mollerus | CC BY 2.0 | https://www.flickr.com/photos/38315261@N00/30805618141 |

The older `learn-*.jpg` files in this directory predate the ledger and have no
recorded provenance.

## Web photo audit (2026-12-29)

The existing [photo ledger](../../../scripts/data/learn-approved-photos.json)
also records the credited photos used by the tools, plans, blog, roadmap,
free reports and location guides. Entries with a route in `slug` identify
the page that uses the photo. The ledger links to the source and the licence
shown on the page. The audit rechecked the source links and licences for all
37 existing Learn entries and checked the new photos against the source pages
and by eye. The new WebP files are at most 300 KB.

| Former placement | Source and licence evidence | Result |
| --- | --- | --- |
| Tool heroes and tool index thumbnails | `48079e4b7` introduced the kit photos. Git history and file metadata give no creator, original source or reuse licence. The assets with “screenshot” in the name also depict scenes. | Replaced the heroes and removed the tool index thumbnails. |
| Plans barrel and social photo | `369b6a75b` and `80a84d65f` added the assets. No original source or reuse licence in the asset history or metadata. | Replaced both placements with the credited Santa Cruz photo. |
| Older Learn and blog photos | The JPGs listed above predate the ledger. The root photos, activity images and site hero images also lack a source and licence in the checked history and metadata. | Replaced the heroes. Removed the inline photos without source records and the duplicate Learn thumbnails. |
| Reused Learn funnel photos | No verified source or licence was found for the old Scripps, Tourmaline or Hawaii photos. Bolsa Chica has a verified Commons source in the SoCal ledger. | Replaced the three unverified images. Kept the verified Bolsa Chica image on the Orange County location guide and used a distinct Doheny photo for the Learn article. |
| Free reports pier and San Onofre scenes | `0c4207ee6` introduced the files with the surf diorama visuals. No verifiable source or reuse licence. | Replaced the pier hero and removed the second scene. |
| Location guide and surf report images | Some seeds are dioramas. The Scripps and former La Jolla lead photos have no source and licence. The SoCal and Long Island approved ledgers verify selected photo seeds. | Serve credited, place-specific heroes. Verified files reused from the regional ledgers have a new path. Nearby links use text. |
| Roadmap lead loops | The roadmap used four generated diorama videos. | Replaced the loops with one credited photo. |

No photo in the audit scope has confirmed Steven or Quiver ownership. The
local filenames `4groms.jpg`, `beginnerWhiteWater.jpg`, `offShore.jpeg`,
`point-break.webp`, `Winter-Swamis.webp`, `blacks.webp`, and
`surfer-wave-sample.jpg` have no reliable creator or ownership record.
Confirm ownership or find the source and licence before reusing them.

### Follow-up review

The guide and tool cards use their destination page's photo. The destination
shows the credit. The existing ledger records updated sources after the review.
The review removed photos with a child or recognizable private person as the
subject. It also replaced the marked Doheny aerial, the watermarked Swami's
photo, the vessel off Dockweiler, and the La Jolla Cove photo. The current
Shores photo shows the beach looking north toward Scripps Pier. The free
reports page includes a lineup off Santa Cruz.
