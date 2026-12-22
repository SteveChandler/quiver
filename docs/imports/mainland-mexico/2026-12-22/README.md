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

`pin_confidence` is `low` for five beaches, because the guides do not say exactly where the wave breaks: Dimas Rivermouth, Stoners Point, Ostiones, Palmitas and San Agustin. Review these first.

The supplied "Chacala" pin was about 2 miles north of the village. That matches La Caleta, so the record is named La Caleta (Chacala).

Guides disagree on San Pancho for beginners. The record uses the stricter level, intermediate.

## Known limits

1. **Tides are blank.** No NOAA station serves this coast and `fes2022-constituents.json` has no entry for these ids. Follow `scripts/tides/README.md` to add them. That needs an AVISO account.
2. **Waves come from Open-Meteo.** On 2026-12-22 all 49 pins returned 48 hours of wave height, swell height, direction and period. The model point is up to 10.3 km from the pin (`wave_grid_km`), so nearby beaches can share a forecast.
3. **No swell windows.** They are null until a source or logged sessions support them. Keep recommendations off until then.
4. **No photos.** The pages use the standard fallback.
5. **Globe region dots.** `lib/map/map-region-sets.ts` has no mainland Mexico groups, so these beaches are not in the globe intro. Add groups after the import. Adding them earlier would show empty dots.
6. **Public counts.** `PUBLIC_BREAK_COUNT` and `docs/COVERAGE_AREAS.md` describe production, so update them after the import.

## Before production

Follow `docs/MIGRATION_SAFETY.md`: fresh backup, plan, then `APPROVE`. The migration stops if a beach with the same name or slug exists, or a public beach is within 150 m. Running it twice adds nothing the second time. Rollback is manual: check for sessions, favorites and alerts before retiring any of the 49 ids.
