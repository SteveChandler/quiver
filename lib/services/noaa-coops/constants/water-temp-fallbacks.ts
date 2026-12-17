/**
 * Water-temperature stations to read, in order, when a beach's tide station
 * gives no reading. Keyed by the tide station that getStationForLocation returns.
 * Each fallback must be in COOPS_STATION_DETAILS and is held to the same
 * distance cap.
 *
 * Checks are the median daily |difference| over 2026-10-24..2026-12-08.
 * Nearer sensors in a bay, harbor or river are left out on purpose: distance
 * alone picked Alameda for Ocean Beach and Money Point for Virginia Beach.
 *
 * Not listed: Virginia Beach (8639208, 8639428) has every sensor in range in
 * the bay or a river. Port Canaveral (8721604, also Cocoa Beach to Flagler
 * Beach) has no Atlantic-side sensor within 200 km.
 */
export const COOPS_WATER_TEMP_FALLBACKS: Readonly<Record<string, readonly string[]>> = {
  // Newport Bay Entrance has no water sensor. La Jolla vs NDBC 46253 (San Pedro
  // South): 0.3°F. Santa Monica is nearer but ran 2.6°F cold against that buoy.
  "9410580": ["9410230"],
  // Golden Gate sensor offline since at least 2026-10-24. Point Reyes vs NDBC
  // 46237 (SF Bar): 0.4°F; vs 46014 (Point Arena): 1.0°F; it reads 3.5°F below
  // the offshore Half Moon Bay buoy 46012.
  "9414290": ["9415020"],
  // Aransas Pass sensor offline since at least 2026-10-24. No buoy here reports
  // water temperature. Bob Hall Pier is the open-Gulf pier; Port Aransas (in
  // the ship channel) read 0.9°F from it and covers its 17-day outage.
  "8775241": ["8775870", "8775237"],
  // Honolulu is past the cap from the Big Island. Kawaihae is the only water
  // sensor on the Kona coast, so nothing there checks it; vs NDBC 51206 (Hilo
  // side): 0.7°F.
  "1612340": ["1617433"],
};
