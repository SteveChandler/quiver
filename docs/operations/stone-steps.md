# Stone Steps · Encinitas

Use one public beach for search, the map and session logging. Keep the city spelling and the sign spelling in the name so installed clients can find either with a literal substring. The deprecated coordinate dictionary only covers historical images. Do not use its inland location for the public record.

## Location and conditions · 2026-12-29 UTC

The migration stores the field sources. California lists the access at 33.054755, -117.300826. On the linked 600 px Esri image the stairs are near (328,318). Use the surf zone at (240,327), 33.05462, -117.3023, about 140 m west. This is a representative pin. The shoreline faces about 250°. There is no fixed jetty. The intermediate rating is a provisional judgment given the bluff and limited exit at high tide. The west window of ±45° is an estimate around the guide's preferred direction. Do not infer hard tide or size limits.

Open-Meteo returned 48 hourly values each for wave height, direction and period. NOAA 9410230 supplies regional MLLW predictions. Use SGX CAZ043 for land alerts at the stairs. The water pin is in PZZ740. The diagnostic NWS marine grid lies 5 km west. No independent local calibration, licensed exact photo or rights-cleared camera was confirmed. Use the default media state.

The terrain analyzer loaded a 512 × 512 Terrarium grid at about 32 m. Wind exposure is higher west than east. The model puts the pin 3.2 m above water and gives west swell 0.037 access versus 0.74 southwest. Imagery and the guide contradict that blockage. Keep both arrays inactive. No underwater survey or empirical shoaling data was used. Keep shoaling null. Hold recommendations and indexing until the directional model, skill, live forecasts and fallback display pass review.

## Apply and recovery

Before approval, check the exact UUID, names including Stonesteps and El Portal, slugs, nearby and retired rows, source, photos and migration ledger. Verify the backup and migration hash. Apply as owner after approval. Verify the ledger SQL against the file. Expect one active public beach, one open_meteo source, two 72-bin arrays, no camera or photos and all three promotion flags off. Check the next refresh for hourly wind, waves and tide. Check the marker, search, detail fallback and session picker on web and native.

If any guard fails the transaction rolls back. After commit, use a separately approved correction to soft-delete only 1afe70f4-48d1-5ace-967e-5ee0b162cf4e after checking sessions, favorites and other references. Preserve linked history and the ledger.
