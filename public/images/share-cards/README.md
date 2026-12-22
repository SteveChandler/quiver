# Session share card photos

Used by `/api/og/session` (the session share image) when the surfer did not add a photo.
Manifest: `lib/data/session-share-photos.json`. Loader: `lib/share/session-share-photos.ts`.
A beach that is not in the manifest gets the tide line for the session day, never a stand-in picture.

## Sourced 2026-12-17 (Wikimedia Commons)

Rules for each file:

- A person looked at the photo and checked the place against the beach name and the geotag.
- The licence was read on the Commons file page: CC0, public domain, CC BY or CC BY-SA only. No NC or ND.
- Flickr and Panoramio imports have a licence review on Commons. Unsplash imports with "review needed" were not used.
- The card prints "Photo: creator · licence" beside the photo.
- Files are scaled down to 1400 px wide at most (JPEG q80, EXIF removed). No crop and no upscale.

Beaches with no photo that clearly shows the break (tide line instead): Pipes (Cardiff), Church (San Onofre),
La Fonda, 52nd Street (Newport Beach).

| File | Beach | Title | Creator | Licence | Source |
| --- | --- | --- | --- | --- | --- |
| `ala-moana-bowls.jpg` | Ala Moana Bowls (ala-moana-bowls) | South Swell Surf (6-4-13-6-5-13) - Bowls (9178957387).jpg | Daniel Ramirez | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:South_Swell_Surf_(6-4-13-6-5-13)_-_Bowls_(9178957387).jpg |
| `beacons.jpg` | Beacons (beacons) | Beacons Beach.jpg | Bovlb | Public domain | https://commons.wikimedia.org/wiki/File:Beacons_Beach.jpg |
| `blackies.jpg` | Blackies (blackies) | Newport Beach, California - 43349248981.jpg | Ed Dunens | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Newport_Beach,_California_-_43349248981.jpg |
| `coronado-north-jetty.jpg` | Coronado North Jetty (coronado-north-jetty) | Coronado, CA - panoramio.jpg | MARELBU | CC BY 3.0 | https://commons.wikimedia.org/wiki/File:Coronado,_CA_-_panoramio.jpg |
| `crystal-pier.jpg` | Crystal Pier (crystal-pier) | Crystal Pier - Flickr - Joe Parks.jpg | Joe Parks | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Crystal_Pier_-_Flickr_-_Joe_Parks.jpg |
| `del-mar.jpg` | Del Mar (del-mar) | Del Mar, CA - panoramio (1).jpg | catlin.wolfard | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:Del_Mar,_CA_-_panoramio_(1).jpg |
| `doheny-state-beach.jpg` | Doheny State Beach (doheny-state-beach) | OhanaSep18-17 (43410500760).jpg | Raph_PH | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:OhanaSep18-17_(43410500760).jpg |
| `inches-patillas-pr.jpg` | Inches (inches-patillas-pr) | Inches Beach (2025).jpg | Ligocsicnarf89 | CC BY 4.0 | https://commons.wikimedia.org/wiki/File:Inches_Beach_(2025).jpg |
| `la-jolla-shores.jpg` | La Jolla Shores (la-jolla-shores) | La Jolla Shores, San Diego, CA 92037, USA - panoramio (3).jpg | Roman Eugeniusz | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:La_Jolla_Shores,_San_Diego,_CA_92037,_USA_-_panoramio_(3).jpg |
| `linda-mar-pacifica-ca.jpg` | Pacifica / Linda Mar (linda-mar-pacifica-ca) | Linda Mar Beach, Pacifica.jpg | Lee & Chantelle McArthur | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Linda_Mar_Beach,_Pacifica.jpg |
| `mission-beach-central.jpg` | Mission Beach (Central) (mission-beach-central) | Mission Beach, San Diego USA - panoramio (6).jpg | The Erica Chang | CC BY 3.0 | https://commons.wikimedia.org/wiki/File:Mission_Beach,_San_Diego_USA_-_panoramio_(6).jpg |
| `muir-beach-muir-beach-ca.jpg` | Muir Beach (muir-beach-muir-beach-ca) | Muir Beach, CA - panoramio.jpg | Doug Olson | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:Muir_Beach,_CA_-_panoramio.jpg |
| `navarre-beach-pier-navarre-fl.jpg` | Navarre Beach Pier (navarre-beach-pier-navarre-fl) | Navarre Beach Pier IGP2095.jpg | Taminar | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Navarre_Beach_Pier_IGP2095.jpg |
| `newport-lower-jetties.jpg` | Newport Lower Jetties (newport-lower-jetties) | Balboa Peir at sunset.jpg | ZacharyCrespin | CC BY 4.0 | https://commons.wikimedia.org/wiki/File:Balboa_Peir_at_sunset.jpg |
| `ocean-beach.jpg` | Ocean Beach (ocean-beach) | Ocean Beach north - panoramio.jpg | Alen Ištoković | CC BY 3.0 | https://commons.wikimedia.org/wiki/File:Ocean_Beach_north_-_panoramio.jpg |
| `ocean-beach-pier.jpg` | Ocean Beach Pier (ocean-beach-pier) | Big surf hits Ocean Beach, California - panoramio.jpg | Bengt Nyman | CC BY 3.0 | https://commons.wikimedia.org/wiki/File:Big_surf_hits_Ocean_Beach,_California_-_panoramio.jpg |
| `pacific-beach.jpg` | Pacific Beach (pacific-beach) | Pacific Beach.jpg | Stevekc | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Pacific_Beach.jpg |
| `pipeline.jpg` | Pipeline (pipeline) | North Shore Walk - Banzai Pipeline (13922734292).jpg | Daniel Ramirez | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:North_Shore_Walk_-_Banzai_Pipeline_(13922734292).jpg |
| `ponce-inlet-ponce-inlet-fl.jpg` | Ponce Inlet (ponce-inlet-ponce-inlet-fl) | Sunrise at Ponce Inlet (3650019435).jpg | Jay Malone | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Sunrise_at_Ponce_Inlet_(3650019435).jpg |
| `ponto.jpg` | Ponto (ponto) | SouthCarlsbadStateBeach2019.jpg | Sam Trenholme | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:SouthCarlsbadStateBeach2019.jpg |
| `salt-creek.jpg` | Salt Creek (salt-creek) | Salt Creek Beach (20140510-0117).JPG | Nandaro | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:Salt_Creek_Beach_(20140510-0117).JPG |
| `san-clemente-state-beach.jpg` | San Clemente State Beach (san-clemente-state-beach) | San Clemente State Beach 94 2018-07-02.jpg | FASTILY | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:San_Clemente_State_Beach_94_2018-07-02.jpg |
| `scripps.jpg` | Scripps (scripps) | San Diego Pier.jpg | Mwinog2777 | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:San_Diego_Pier.jpg |
| `stinson-beach-stinson-beach-ca.jpg` | Stinson Beach (stinson-beach-stinson-beach-ca) | Houses on the beach in Stinson Beach.jpg | Alexia Boulot | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Houses_on_the_beach_in_Stinson_Beach.jpg |
| `sunset-cliffs-garbage-san-diego-ca.jpg` | Sunset Cliffs – Garbage (sunset-cliffs-garbage-san-diego-ca) | Sunset from Sunset Cliffs Park.jpg | dany13 | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Sunset_from_Sunset_Cliffs_Park.jpg |
| `tamarack.jpg` | Tamarack (tamarack) | Carlsbad Beach (15833135230).jpg | Tony Webster | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Carlsbad_Beach_(15833135230).jpg |
| `terramar-point.jpg` | Terramar Point (terramar-point) | Impact (23284273724).jpg | Chris Hunkeler | CC BY-SA 2.0 | https://commons.wikimedia.org/wiki/File:Impact_(23284273724).jpg |
| `tourmaline.jpg` | Tourmaline Beach (tourmaline) | San Diego (30988756720).jpg | Sergei Gussev | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:San_Diego_(30988756720).jpg |
| `tourmaline.jpg` | Tourmaline Surf Park (tourmaline-surf-park) | San Diego (30988756720).jpg | Sergei Gussev | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:San_Diego_(30988756720).jpg |
| `windansea.jpg` | Windansea (windansea) | WindanseaBeachShack.jpg | Intelligence3 | CC BY-SA 3.0 | https://commons.wikimedia.org/wiki/File:WindanseaBeachShack.jpg |
