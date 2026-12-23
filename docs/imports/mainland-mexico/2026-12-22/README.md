# Mainland Mexico catalog

49 beaches in Sinaloa, Nayarit, Jalisco, Colima, Michoacan, Guerrero and Oaxaca, for search, maps and session logging. They are not recommended and not indexed. The migration is `supabase/migrations/20261222163000_add_mainland_mexico_beaches.sql`. It has not been applied to production.

## Where the data comes from

Steven supplied a list of 182 Mexico spots. It carries Surfline spot ids and cam links, and Surfline's terms do not allow extracting its data. The list was used to choose spots and to find the right stretch of coast. No value from it is imported.

| Field | Source |
| --- | --- |
| Pin | Placed by eye on the surf zone in Esri World Imagery. Each record links its map frame. |
| Beach aspect | Estimated by eye from the same image. |
| Offshore wind | The opposite of the aspect. It is an estimate. |
| City and state | OpenStreetMap |
| Time zone | Looked up from the pin with `timezonefinder` |
| Break type, skill, descriptions | Public surf guides, linked per record. Null when no guide covers it. Some details, such as rocks, river mouths and sand, come from the image. |

`pin_confidence` is `low` for five beaches, because the guides do not say exactly where the wave breaks: Dimas Rivermouth, Ostiones, Palmitas, Aticama and San Agustin. Review these first.

The supplied "Chacala" pin was north of the village, which matches La Caleta, so the record is named La Caleta (Chacala).

When guides disagree on skill level, the record uses the stricter one.

## Second check

A separate reviewer looked up all 49 again on 2026-12-22 from its own sources. The corrections moved five pins: La Caleta (1.8 km), Rucos (1.5 km), Stoners Point, San Agustinillo and Ostiones. They also raised La Ticla and Rio Nexpa from intermediate to advanced, filled some empty break types and skill levels, and added missing hazards. Two pins have no published position to compare with: Aticama and Palmitas. The position of Ostiones is still unresolved. No one with local knowledge has checked any pin.

## Known limits

1. **Tides are modeled.** All 49 use FES2022 constants, extracted at the pin (grid cell within 2.3 km). NOAA has stations within 120 km of 46 of them, but its Mazatlan, Puerto Vallarta, Manzanillo and Acapulco predictions are poor, so the tide cron now prefers model constants when a beach has them. Checked for 2026-12-23 to 12-29 against TICON-4 gauge constants:

   | Gauge | Model: median time error | Nearest NOAA station: median time error |
   | --- | --- | --- |
   | Puerto Vallarta | 6 min | 121 min |
   | Manzanillo | 8 min | 135 min |
   | Acapulco | 3 min | 26 min |
   | Huatulco | 7 min | 3 min |
   | Salina Cruz | 4 min | 5 min |

   No gauge was available near Mazatlan, where the model and NOAA differ by about an hour. If a pin moves, extract that beach again with `scripts/tides/README.md`.
2. **Waves come from Open-Meteo.** On 2026-12-22 all 49 pins returned 48 hours of wave height, swell height, direction and period. The model point is up to 10.3 km from the pin (`wave_grid_km`), so nearby beaches can share a forecast.
3. **No swell windows.** They are null until a source or logged sessions support them. Keep recommendations off until then.
4. **Photos are not all of the beach itself.** 18 beaches have a photo of that beach. The other 31 use the nearest suitable coast, and the credit line says it is not this exact break. See [`beach-photos.json`](beach-photos.json), applied by `20261223160000_add_mainland_mexico_beach_photos.sql`. All photos are openly licensed Wikimedia Commons files.
5. **Globe region dots.** `lib/map/map-region-sets.ts` has no mainland Mexico groups, so these beaches are not in the globe intro. Add groups after the import. Adding them earlier would show empty dots.
6. **Public counts.** `PUBLIC_BREAK_COUNT` and `docs/COVERAGE_AREAS.md` describe production, so update them after the import.

## Before production

Release the PR #1864 code first, so the tide cron uses the model constants. Then follow `docs/MIGRATION_SAFETY.md`: fresh backup, plan, then `APPROVE`. The migration stops if a beach with the same name or slug exists, or a public beach is within 150 m. Running it twice adds nothing the second time. Rollback is manual: check for sessions, favorites and alerts before retiring any of the 49 ids.
