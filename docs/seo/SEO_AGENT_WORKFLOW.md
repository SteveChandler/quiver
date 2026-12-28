# Quiver SEO Agent Workflow

This workflow is Quiver-first and review-gated. It reuses the current Next.js SEO surfaces, `learnArticles`, curated SEO funnel pages, the existing Python content-pipeline staging area, the current GSC script, Vercel analytics exports, PostHog behavior exports, and Ahrefs audit/keyword exports instead of creating a parallel CMS.

## Embedded Skill Map

- `seo-plan`: sequencing, keyword queue shape, and dashboard status discipline.
- `seo-technical`: robots, sitemap, canonicals, metadata, broken links, and Vercel performance signals.
- `seo-content`: E-E-A-T, answer-first structure, citation readiness, and thin-content review.
- `seo-audit`: report priority labels and the Critical / High / Medium / Low action list.

## Commands

```bash
yarn seo:keyword-bank
yarn seo:export:vercel
yarn seo:export:posthog
yarn seo:export:dataforseo
yarn seo:export:competitors
yarn seo:export:aeo
yarn seo:store-snapshot
yarn seo:backlink-proxy
yarn seo:outreach-digest
yarn seo:gsc-refresh --input path/to/gsc-export.json
yarn seo:gsc-refresh --input path/to/gsc-export.json --protection-output lib/seo/gsc-performance-protection.v1.json
yarn seo:technical-audit
yarn seo:enrich --source vercel --input path/to/vercel-export.json
yarn seo:enrich --source posthog --input path/to/posthog-export.json
yarn seo:enrich --source ahrefs --input ../Brand-Vault/seo-audit/YYYY-MM-DD/AHREFS-SCREENSHOT-INPUT.json --output ../Brand-Vault/seo-audit/YYYY-MM-DD/AHREFS-ENRICHMENT.json
yarn seo:recommend --input ../Brand-Vault/seo-audit/YYYY-MM-DD/GSC-REFRESH.json --input ../Brand-Vault/seo-audit/YYYY-MM-DD/TECHNICAL-AUDIT.json --input ../Brand-Vault/seo-audit/YYYY-MM-DD/VERCEL-ENRICHMENT.json
yarn seo:weekly-report
yarn seo:weekly-report --dir ../Brand-Vault/seo-audit/YYYY-MM-DD --audit-date YYYY-MM-DD
```

The commands generate dashboard updates or review reports only. They do not publish content, apply migrations, commit, push, or mutate production data. Weekly audit artifacts default to `../Brand-Vault/seo-audit/YYYY-MM-DD/` so generated marketing intelligence stays outside the app repo.

## Weekly public link check

Use Node 22 and the frozen Yarn install. Run `yarn seo:weekly-check --sample` to check
the first ten sitemap URLs. Run `yarn seo:weekly-check` for the full flat sitemap.
The checker makes public GET requests without credentials, JavaScript, external
requests or paid APIs. It waits half a second between pages and stops on HTTP 429
or three consecutive network or server failures. Each run still creates web traffic.

Install or refresh the Mac job with `bash scripts/seo/install-weekly-check.sh`.
It bundles the current checkout into `~/Library/Application Support/QuiverSEO`.
Run it again after changing the checker or moving Node. The login agent runs on
Mondays at 03:15 local time. Use `launchctl print gui/$(id -u)/com.quiver.weekly-seo`
to check it. To stop the schedule, use `launchctl disable gui/$(id -u)/com.quiver.weekly-seo`
and `launchctl bootout gui/$(id -u)/com.quiver.weekly-seo`. Enable it again before reinstalling.

Review `~/Library/Logs/QuiverSEO/weekly-*.json`, `audit.log` and `errors.log`.
Exit 1 means findings, unreachable pages, an incomplete full scan or a run error.
A null orphan list means insufficient coverage. Review redirect and error sources
first. The graph uses followed HTML anchors without query strings, plus up to 1,000
additional public paths one hop beyond the sitemap. Check unchecked targets and
client navigation before treating a candidate as an orphan. Slow means a local
response took at least one second. A single measurement cannot diagnose a cause.
Use the existing GSC export for ranking changes and the monthly Ahrefs report
for external links and rendered pages. Keep the Ahrefs page cap within free credits.

## Optional Enrichment Sources

- Vercel: traffic and Speed Insights. Use it to prioritize pages with real visits plus poor LCP, INP, or CLS.
- PostHog: behavior after landing. Use it to prioritize weak click-around, underused related paths, and high-converting SEO pages that deserve more internal links.
- DataForSEO: paid API source for Google SERP rank tracking, App Store ASO rank snapshots, and competitor keyword rows. Google Play ASO rank snapshots are on in the watchlist since 2026-12-04 (see the ASO note below). Backlinks API is intentionally not used.
- Competitor export: structured weekly competitor technical-surface and comparison-page inputs sourced from the latest archived competitor deep-dive run.
- AEO export: structured llms inventory, AI referrer traffic, and Ahrefs AI citation snapshot inputs for weekly citation-readiness reporting.
- Ahrefs: external SEO. Use it for crawl issues, backlink/ranking context, and keyword opportunities that should enter the review queue. The manual snapshot file is `AHREFS-SCREENSHOT-INPUT.json`; do not use the same path for `--input` and `--output`, because that overwrites the source export and can silently produce an empty enrichment. Ahrefs keyword priorities are cross-checked against same-folder `GSC-EXPORT.json`, `VERCEL-EXPORT.json`, and `POSTHOG-EXPORT.json`; Ahrefs-only keyword rows stay low priority until one of those sources corroborates demand.
- GSC remains the indexing/query source of truth when available. `scripts/gsc-stats.py --json-output` now also performs read-only URL Inspection checks for the high-value URLs in `docs/seo/gsc-indexing-watchlist.json`; discovered/crawled-but-not-indexed states appear under **Google Indexing Health** and become high-priority technical actions. This is a bounded watchlist, not a substitute for sitewide Index Coverage.
- The optional `--protection-output` refreshes the reviewed, versioned performance-protection snapshot from the latest complete 28-day export and reports canonical paths added to or removed from the rolling cohort. Review that diff before committing it; the snapshot is passive evidence and route-level data checks still control final robots and sitemap decisions.
- Store snapshots: App Store / Play listing metadata, sampled App Store keyword position checks, competitor version/rating/IAP deltas, and listing drift against Brand Vault copy. Current iOS competitor targets are Lazy Surfer, Swellify, Swell Scope, Duune, and Surf Radar.
- Backlink proxy: Vercel referrers, widget embed referrers, outreach tracker rows, and optional manual Ahrefs Webmaster Tools, Moz Link Explorer, GSC links, or generic backlink CSV/JSON exports.

## Merged Capabilities And Live Actions

The weekly report is the single home for the SEO workflow's deterministic report inputs. Live actions remain opt-in through explicit interactive runs, not report-only runs.

- **Broken-link scanner (deterministic):** `seo:technical-audit` extracts same-origin `<a href>` links from the pages it already crawls and HEAD-checks a bounded sample (cap 40, 8s timeout). Broken links (status >= 400) surface under Technical Crawl Health.
- **AEO citation monitor:** the report folds the latest `docs/seo/reports/aeo-citation-tracking/*.md` baseline into the AI Citation / AEO Signals section. The audit is a search-presence proxy, not a true multi-engine AI-answer citation measurement. Keep queries stable and append rather than replace so the citation rate stays comparable.
- **Weekly freshness and movement guard:** the weekly report records source age for GSC, Vercel, PostHog, DataForSEO, store, Ahrefs, competitor, AEO-baseline, and backlink inputs. It labels sources as fresh, lagged, stale, or missing, compares the current bundle with the previous dated audit when available, and surfaces Ahrefs audit recommendations under Technical Crawl Health. Pass `--audit-date` when a scheduler needs the report date pinned independently of UTC.
- **Backlink scanner:** the report folds the latest `docs/seo/backlink-reports/*.md` confirmed/unverified target list into the Backlink / Referrer Signals section, alongside referrer/embed/manual-export signals.
- **Outreach drafter:** `seo:outreach-digest` reads `docs/seo/outreach-tracker.md`, picks this week's rotation category (Week 1 schools, Week 2 bloggers, Week 3 coastal businesses, Week 4 publications, by week-of-month), and emits draft candidates into the Outreach Queue section. Candidates without a direct email are explicitly marked for contact research; in live mode, the agent may create a Gmail draft only after verifying a direct email, then mark the tracker row `drafted`. Review drafts in Gmail before sending.

## U.S. Google Play brand defense (monitoring first)

- Use the existing weekly U.S. English Play ASO pull for `quiver`, `quiver app`, `quiver surf` and `quiver surf app`. Start with the December 9 baseline. Distinguish a completed top-100 no-rank from a missing or timed-out query; check the direct listing separately. No extra paid pull.
- Spot-check on an eligible U.S. Play account if Quiver drops out or is repeatedly outranked on surf-qualified brand terms. Record app title and package, rank and date, and distinguish sponsored from organic results where visible. The bare `quiver` query is ambiguous and not an alert on its own.
- Do not copy Apple Ads Exact Brand Defense into a Google App campaign: [App campaigns automate targeting and placement](https://support.google.com/google-ads/answer/6357595) across Play and other Google surfaces. If there is a proven gap on Google **web** search, consider a separately approved U.S. exact-match Search test on surf-qualified brand terms. [Exact match includes close variants](https://support.google.com/google-ads/answer/9342105); review actual search terms. Keep Mexico out until [native #849](https://github.com/SteveChandler/quiver-native/issues/849) confirms its Play state. Judge any paid test on whether first opens and trial starts increase, not installs alone.

## Weekly Coverage Notes

The weekly report must explicitly label its coverage boundaries without treating expected coverage limits as failures:

- DataForSEO is the paid SERP/API source when `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD` are configured; otherwise no paid SERP API is configured.
- DataForSEO is pulled at most once a week: `seo:export:dataforseo` reuses the newest `DATAFORSEO-EXPORT.json` with data from the last 6 days under the SEO audit root (`DATAFORSEO_MIN_PULL_INTERVAL_HOURS`, default 144) and marks it `reusedFrom`. `DATAFORSEO_REFRESH=true` forces a pull; scheduled runs never set it.
- DataForSEO weekly live runs default to `watchlistMode=live`, which executes only `critical` watchlist keywords. Use `--watchlist-mode full` or `DATAFORSEO_WATCHLIST_MODE=full` for the larger manual run.
- ASO checks can optionally overlay Apple Search Ads campaign keywords from `docs/seo/apple-search-ads-keywords.json` or `APPLE_SEARCH_ADS_KEYWORDS_PATH`. When present, those keywords are treated as `critical` weekly iOS checks.
- No paid full backlink index is configured unless explicitly enabled. The report uses free/provided backlink sources: referrers, embeds, outreach tracker rows, and manual CSV/JSON imports.
- Manual backlink imports are auto-discovered from the audit folder and `docs/seo/backlink-reports/` when filenames match Ahrefs Webmaster Tools, Moz Link Explorer, GSC links, manual backlinks, backlinks, or referring domains.
- Manual Ahrefs screenshot inputs should include `issues` and `keywordOpportunities` arrays. Utility tide/water-temp keyword opportunities stay dismissed by strategy unless the work is technical crawl hygiene; non-utility surf-report, forecast, best-time, beginner, learn, longboard, and local-spot opportunities should remain open for review.
- DataForSEO Labs covers only the configured competitor set and provider index.
- DataForSEO ASO tracks iOS and Android (`aso.platforms` in `docs/seo/dataforseo-watchlist.json`; Android app id `app.quiversurf.surf`). Steven approved the Android rows on 2026-12-04; they add at most about $0.48 to each weekly pull (44 keywords at $0.011; the 2026-12-02 pull returned 23 iOS rows). Each store has its own time window (`DATAFORSEO_ASO_PHASE_MS`); a store that uses all of its window does not stop the other store. The ASO phase runs last, after the competitor keyword phase, so a slow store day cannot take the time of another phase. The weekly report lists each store separately, and its week-over-week ASO line compares a store only when the two reports both have rows for it. The export reads the watchlist from the checkout that `seo_exports.sh` runs in, so a new watchlist counts only after that checkout has it.
- Competitor technical-page reporting should cover robots/sitemap availability, sitemap count, raw-HTML schema visibility, and direct comparison-page signals when the latest competitor report is present.
- For active, smaller competitors such as Lazy Surfer, do not default to direct branded `/vs/<competitor>` pages or named rebuttal pages. Prefer capability-led or job-to-be-done pages that capture the same intent without expanding the competitor's branded footprint.
- AEO reporting should cover `llms.txt` / `llms-full.txt`, AI referrer traffic, Ahrefs AI citation snapshots, the latest citation-tracking baseline, and notable citation domains from manual Ahrefs inputs when available.
- No automated Google SERP scraping is performed.
- Competitor export coverage comes from store snapshots and explicitly configured comparison pages only. If a competitor claim is not visible at the checked live URL, document it as monitor-only until the exact live URL or captured HTML is available.
- AEO export coverage is a citation-tracking input, not proof that a page won organic clicks. Pair it with GSC page/query data before prioritizing content changes.

## Dashboard Runtime Reconciliation

Before marking an SEO dashboard proposal as covered, verify the runtime surface exists in code, not only in `docs/seo/seo-dashboard.json`.

Required checks:

1. The canonical route is present in the relevant runtime source, such as `lib/seo/funnel-pages.ts` or an app route.
2. Unit tests name the route and assert the metadata, title, and internal-link behavior that make it the owner.
3. E2E coverage includes the route when the page belongs to an existing public SEO surface family.
4. The weekly report records the GSC baseline and the intended rerun window.

Track repeated low-CTR work in `docs/seo/CTR_HISTORY.md` so refreshes do not repeat old assumptions.

## Image Asset Guardrails

Do not use the following generated or geographically-mismatched SEO assets in active funnel pages, hero images, Open Graph images, or nearby-spot cards:

- `public/images/seo-dioramas/longboard/la-jolla/la-jolla-cove-cliffs-diorama.webp`
- `public/images/seo-dioramas/longboard/la-jolla/tourmaline-lineup-diorama.webp`
- `public/images/seo-dioramas/longboard/la-jolla/windansea-mellow-reef-diorama.webp`
- `public/images/seo-dioramas/surf-cams/orange-county/orange-county-aerial-shore-photo.webp`
- `public/images/seo-dioramas/surf-cams/orange-county/orange-county-open-wave-photo.webp`
- `public/images/seo-dioramas/surf-cams/orange-county/orange-county-sunset-beach-photo.webp`
- `public/images/seo-dioramas/surf-report/scripps-pier-today/scripps-board-choice-diorama.webp`
- `public/images/seo-dioramas/surf-report/scripps-pier-today/scripps-pier-surf-check-diorama.webp`

`__tests__/lib/seo/funnel-pages.test.ts` enforces this list against active page images and nearby-spot card backgrounds. The approved Blackies/Newport runtime photo is documented in `docs/seo/photo-candidates/` and `scripts/data/socal-beginner-approved-photos.json`; add future source and license records there before wiring new runtime SEO images.

## Draft Queue

Drafts belong under `tools/content-pipeline/output/seo-drafts/` and must stay in `status: review-queue` until manually approved. Use `.claude/product-marketing-context.md` for Quiver voice and positioning, and cite factual surf/ocean claims with trusted sources such as NOAA, NDBC, CDIP, NWS, `.gov`, or `.edu`.
