# SEO Outreach Tracker

Last updated: 2026-12-04 (3 drafts created 02:37 PT and SENT 07:50 PT the same day at Steven's chat request: Noozhawk, Laguna Beach Independent, California King Tides Project follow-up; no SEO draft is unsent; the King Tides Project declined the same day)

**Editor pitches since 2026-11-27: 4 sent, 0 replies, 0 live links** (stop rule, Steven 2026-11-24: the test is 20 pitches or 2027-01-31; sent 11-27: Chinook Observer, Lincoln County Leader; sent 12-04: Noozhawk, Laguna Beach Independent. The Ken Merrill question and the King Tides Project follow-up are not editor pitches and are not counted). Recount this line from `in:sent` at each run.

**Editor pitches first (Steven, 2026-12-04; rule 7 in the routine's task file).** After the California King Tides Project declined ("not interested in partnering"), all three weekly slots go to editor pitches: a named editor or the editorial inbox of a local coastal news outlet, with dated data for one event at one place and one ask. No cold draft and no follow-up to a government agency or state program. A Surfrider chapter or Sea Grant program gets a slot only when fewer than three verified editors exist that week. No email offers a link, an embed or a page to post. A follow-up to an editor delivers only what the pitch promised. First in line: Lookout Santa Cruz, Santa Cruz Sentinel, Point Reyes Light (see the 2026-12-04 run log; recheck by curl).

## How This File Works

This tracker is read and updated by the weekly "SEO Outreach Drafter" scheduled agent. It:
1. Reads targets below to avoid duplicate outreach
2. Researches new targets via web search
3. Drafts personalized emails as Gmail drafts
4. Updates this file with new entries and status changes

Steven reviews Gmail drafts and sends. Status updates happen here.

**No-email guard (2026-08-24):** `buildOutreachDigest` (`lib/seo/agent-workflow/outreach-digest.ts`)
emits every queued row in the current rotation, marking rows without an `@` address in `Contact` as
requiring contact research. The live drafter must find and verify a direct email before creating a
Gmail draft; it must never draft to a phone number, contact form, or blank address. This currently includes:
Hawaiian Surfing Adventures and Island Water Sports (phone/form only; North Shore Surf Girls was cleared 2026-10-09 with an address verified on its own contact page),
Cocoa Beach Surf School (no email on its HTTP-only site), and the Santa Cruz "needs manual check" row.
Those rows stay `queued` until a Gmail draft exists; a verified email from research (or a different
outreach channel, e.g. a DM) is required before drafting.

**Gmail-vs-tracker reconciliation (2026-08-24):** the tracker had drifted badly. Gmail is the
surviving record and was trusted over this file wherever they disagreed. Corrections applied this run:

- The five "drafted 2026-08-17" coastal-business rows were **sent on 2026-08-18**, including the
  Cleanline **Short Sands** draft the previous note said to delete. Deleting it is no longer possible.
- The surf-school follow-ups were **sent on 2026-08-18**, not left as duplicate drafts.
- A batch of outreach on **2026-08-20** (HSS Surf sent; Whalebone, Skudin, Cape Hatteras, Padre Island,
  Safari Town, Cannon Beach Surf Lessons, Cleanline, Kale Brock, Barefoot Surf drafted) had **no rows
  at all** here. They are recorded below.
- Three targets that had already replied — Stab Magazine, Surf Simply, Hawaii Public Radio — were
  recorded as `queued`/`drafted`/absent. See **Warm leads** below; two of them went unanswered for
  weeks.

**Gmail-vs-tracker reconciliation (2026-08-31):** Gmail was diffed against this file again.
Two findings, both of which stop this week's run:

1. **The August sent count was stale again — 15 recorded, 34 actual.** Two separate omissions: the
   whole 2026-08-25 batch (15 sends) post-dated the 08-24 recount, and an entire **2026-08-03 batch
   of 7** had never been counted at all. Four of those seven targets have no row anywhere in this
   file. Recounted from Gmail below.
2. **An unsent-draft backlog of 15 outreach drafts.** Drafts from 08-20, 08-25 and 08-31 are all
   still sitting unsent. Per the routine's Step 4 that is a hard stop: adding more is how a batch
   goes out at once and lands as spam. **No new drafts were created this run.**

**Two drafts created 2026-08-31 05:08 PT carry defective copy and must not be sent as written**
(Hans Hedemann Surf School, Nor Cal Surf Shop). The fault is in the template, not the drafts:

- **A false claim.** `lib/seo/agent-workflow/outreach-digest.ts:186` writes *"ML-tuned forecasts"*.
  Quiver ships **no live ML forecast** — ML corrections have been off since 2026-04-23 because raw
  Open-Meteo beat them by 35% MAE. This is the same class of unsupportable accuracy claim that got
  `/forecast-accuracy` pulled from outreach. It must not go out over Steven's name.
- **A placeholder leak, and the root cause is worse than the symptom.** The template falls back to
  `"your local breaks"` when a row has no `nearestBeach`, then interpolates it as
  `for your ${where} crew` — producing **"Free ML surf forecasts for your your local breaks crew"**.
  But `nearestBeach` was *never* populated for any row: `buildRow` looked up the exact normalized
  header `nearestbeach`, and no table in this file uses that. The real headers are
  **"Beach slug (verified 200)"** (`beachslugverified200`) and **"Nearest Beach (verified 200)"**
  (`nearestbeachverified200`). So every draft in every rotation category, going back to the
  generator's introduction, shipped the placeholder — the beach was always right there in the row
  and was never read.
- **The unit test could not have caught it.** `outreach-digest.test.ts` builds its fixture with a
  header literally named `Nearest Beach`, which normalizes cleanly and matches. The test asserted
  the beach flowed into the subject and passed, while production silently produced the placeholder
  for 100% of rows. The fixture, not the code, was doing the work.
- **Wrong audience.** Both drafts say *"set your school up"* and *"your students"*. Nor Cal Surf Shop
  is a shop, not a school. The Hans Hedemann row also carries a standing instruction to lead with the
  cam partnership, which the template ignores.

**The template was repaired in the working tree at 10:25 PT on 2026-08-31, after those two drafts were
generated at 05:08.** `outreach-digest.ts` now adds a `humanizeBeach()` helper that turns the slug
`steamer-lane-santa-cruz-ca` into "Steamer Lane Santa Cruz", drops the ML claims from both the
surf-schools and surf-bloggers templates, drops the "5,000+ US spots" count, and adds an explicit
"a one-line no is completely fine" out. A carried comment now records why no template may claim ML,
AI, a spot count, or superiority over a named competitor.

`buildRow` now resolves the beach column by header **prefix** (`nearestbeach`, `beachslug`) instead
of exact match, so the live tracker's real headers are read.

Two regression tests were added to `__tests__/lib/seo/agent-workflow/outreach-digest.test.ts`, both
verified to **fail against the pre-fix code and pass after** — the fixture-shaped test did neither:

1. A fixture using the live headers verbatim, asserting the beach is read and the subject is
   `Free surf forecasts for Waikiki Beach` with no doubled `your`.
2. A sweep over all four rotation categories asserting no subject or body matches
   `/\bML\b|machine.learning|\bAI\b/`.

`npx jest __tests__/lib/seo/agent-workflow/outreach-digest.test.ts` → 20 passed. `tsc --noEmit`
reports nothing for this file. **The fix is uncommitted**; it sits in the working tree alongside
this file. Note `yarn` refuses to run under the default Node 14 — prepend a v22 bin dir.

**Both 08-31 drafts were rewritten in place at 10:2x PT**, rather than deleted or re-drafted
alongside — stacking a second draft on an unsent one is exactly how Cleanline ended up with three
emails naming three beaches in fifteen days. The rewrites drop every ML claim and the invented spot
count, name a real verified beach page, and give an explicit one-line-no out:

| Draft | New subject | Beach page (200 this run) |
|---|---|---|
| Hans Hedemann Surf School | Free Waikiki Beach conditions page, and a thought about your cam | `https://www.quiversurf.app/hi/honolulu/waikiki-beach` |
| Nor Cal Surf Shop | Free Linda Mar conditions page, if it's useful to you | `https://www.quiversurf.app/ca/pacifica/linda-mar-pacifica-ca` |

Hans Hedemann now leads with the cam partnership, per the standing note on that row. Nor Cal is
addressed as a shop, not a school, and its draft no longer mentions students. Neither is sent.

**Email copy (2026-08-10, corrected 2026-08-24):** the surf-schools template no longer references an
iframe embed. It links to `https://www.quiversurf.app/for-surf-schools` in the body.

**The "plain unlinked URL avoids the redirect" claim was wrong.** That was the stated reason for the
2026-08-10 change and it does not hold. Gmail autolinks bare URLs at compose time and rewrites them to
`https://www.google.com/url?q=...&source=gmail&ust=...&sa=E` regardless of whether the draft body
contains an `<a>` tag. Verified 2026-08-24 by reading the stored bodies of drafts created through the
Gmail API with plain-text URLs — every one came back wrapped. The same wrapping is visible in the
sent June, July, and August messages.

What this actually costs:

- The recipient sees a `google.com/url?q=...` hover target instead of `quiversurf.app`. Mildly worse
  for trust, and it looks like tracking.
- The click still lands on the right page, so **no link is broken** and no draft needs rewriting.
- For SEO it is irrelevant either way: these are email clicks, not crawlable links. A backlink only
  exists once the target puts the URL on their own site.

**Nine URL forms were tested on 2026-08-24** — two throwaway drafts, read back from the API. All nine
were rewritten. There is no form that survives:

| Form written | What Gmail stored |
|---|---|
| `https://www.quiversurf.app/x` (plain text) | wrapped, scheme preserved (`q=https://`) |
| `www.quiversurf.app/x` | wrapped **and downgraded** to `q=http://` |
| `quiversurf.app/x` | wrapped **and downgraded** to `q=http://` |
| scheme and path split by a space | host wrapped, **path orphaned** — link broken |
| `<a href="https://...">https://...</a>` | **href rewritten**, visible text left clean |
| `<a href="https://...">custom text</a>` | **href rewritten** |
| bare URL inside `htmlBody`, no anchor | Gmail *added* an anchor, href rewritten |
| URL in `&lt;angle brackets&gt;` | anchor added, href rewritten |
| URL inside `<code>` | anchor added, href rewritten |

Two conclusions that matter:

1. **Dropping the scheme is worse, not better** — it hands the recipient an `http://` destination.
   Always write the full `https://` form.
2. **The visible text is preserved.** Only the `href` is wrapped. A recipient reading the email sees
   `https://www.quiversurf.app/...`; the redirect appears on hover and on click. So write the clean
   URL as the visible text rather than hiding it behind link text like "click here".

**Correction 2026-09-14: the visible text is NOT preserved when a draft is created from a plain-text
`body`.** The connector's `create_draft` writes the wrapper into the readable link itself, and it goes
out that way. The raw MIME of the 2026-09-08 OBX follow-up and of the 2026-09-14 Whatever Sportfishing
and NJ Sea Grant follow-ups all carry `https://www.google.com/url?q=...&source=gmail...` as the visible
link, in both the text and HTML parts. Recipients saw it.

- Passing an `htmlBody` with an explicit anchor,
  `<a href="https://www.quiversurf.app/...">https://www.quiversurf.app/...</a>`, keeps the **visible
  text clean**. Verified by reading the raw MIME back. The href underneath is still wrapped.
- The only fully clean mail found: the 2026-08-31 sends went out as `text/plain` only, with no HTML part
  and no wrapper anywhere. Gmail's compose **Plain text mode** should give the same result on send. Not
  yet verified.
- **Rule: any draft containing a URL must be created with `htmlBody` and explicit anchors.** A plain
  `body` alone is how the wrapped links above reached recipients.

**This is Gmail's own link wrapper, not Quiver tracking.** `source=gmail&ust=<timestamp>&sa=E` is
applied to outbound links for every Gmail user. It persists into sent mail — visible in the June, July
and August sends already in this account. It cannot be suppressed through the API.

What *is* under our control is the URL itself: **never append `utm_*`, `?ref=`, or any campaign
parameter to an outreach URL.** A bare path is what should be pasted, so that if a target ever copies
it onto their own site the backlink is clean. Every URL in the 2026-08-24 drafts is bare.

**A "here's the clean link" follow-up has nothing to deliver (2026-11-06).** Since 09-14 every URL draft uses `htmlBody` anchors, so the
HTML part already shows clean visible text; only the href and the `text/plain` part are wrapped, and a new draft is wrapped the
same way. Two follow-ups written on that premise were superseded the same run. Do not use the wrapper as a follow-up hook.

**Do not re-litigate this per-run.** Nine forms have been tested and none works. Every click still
lands correctly, and there is no SEO effect — a backlink only exists once a target publishes the URL
on their own site, at which point the wrapper is out of the picture entirely. This is written down so
the next run does not spend itself "fixing" it again.

---

## Status Legend

| Status | Meaning |
|--------|---------|
| `queued` | Identified, not yet contacted |
| `drafted` | Gmail draft created, awaiting review |
| `sent` | Email sent |
| `follow-up` | Follow-up email sent |
| `responded` | Target responded |
| `embed-live` | Widget embed confirmed live |
| `declined` | Target explicitly declined. Silence after the one follow-up is **not** `declined`: the row keeps its sent status with the note "follow-up exhausted; no response" (routine rule, applied from 2026-09-14) |
| `rejected` | Investigated and ruled out for cause (dead domain, hard-bounced address, no email, unverifiable). Never offered as a candidate. Rows in any "Rejected" table are treated as `rejected` automatically. |
| `backlink-confirmed` | Referring domain confirmed in Ahrefs |

**Put only one of these exact values in a Status cell.** `buildRow` in
`lib/seo/agent-workflow/outreach-digest.ts` maps anything else to `queued`, including a date appended
to a real status (`sent 2026-08-31`) or a phrase like `follow-up drafted`. Dates and follow-up notes
belong in the Date or Notes column. Found 2026-09-14, when six contacted rows were parsing as queued.

---

## Surf School Targets (Playbook Section 1.3)

> **Category stopped 2026-11-24 (Steven).** No cold email and no follow-up to any row in this section. Each row keeps its factual status.

> **Verified live 2026-08-04, data re-checked 2026-08-05.** Every row was checked: DNS, homepage
> status, real contact channel, and an embed slug confirmed to return HTTP 200 **and to render actual
> conditions**. Three rows were dead or misidentified (see Rejected); two more are blocked on missing
> forecast data. **Do not draft to a row whose contact channel or beach slug is blank or BLOCKED.**
>
> **HTTP 200 is not sufficient.** `/embed/conditions/<slug>` returns 200 even when the widget renders
> "No conditions available". Grep the response body for that string, not just the status code.
>
> **CORRECTION 2026-08-05:** an earlier revision of this note listed
> `south-padre-island-isla-blanca-park-south-padre-island-tx`, `deerfield-beach-pier-deerfield-beach-fl`
> and `12th-street-jetty-sea-isle-city-nj` as "dataless". **That was wrong.** All three have data; they
> were merely **stale**, and the widget blanked instead of showing it — the bug in
> `quiver/.planning/embed-freshness-fix-and-refactor-20260805.md`. Verified on the fix branch:
> `deerfield-beach-pier` is blank on prod yet renders conditions plus "as of Wed, Aug 5 at 10:30 AM"
> once the widget stops discarding stale rows. **No target is blocked on missing beach data.** A blank
> widget is a symptom of the freshness bug, not evidence of absent data — do not classify a beach from
> the rendered output until that fix ships.

### California
| Target | Website | Beach slug (verified 200) | Contact channel (verified) | Status | Date | Notes |
|--------|---------|---------------------------|----------------------------|--------|------|-------|
| Surf Diva | surfdiva.com | `la-jolla-shores` | askadiva@surfdiva.com | follow-up | 2026-08-25 | **Four emails, not three** (Gmail recount 2026-09-14): a 2026-07-08 send ("Free ML surf forecasts for your La Jolla crew") predates the 08-03 initial, then follow-ups on 08-18 and 08-25. **Follow-up exhausted; no response** as of 2026-09-14. Do not contact again. |
| Pacific Surf School | pacificsurfschool.com | `pacific-beach` | pacificsurf@pacificsurf.org | follow-up | 2026-08-25 | Initial 2026-08-03, follow-ups 2026-08-18 and 2026-08-25 (three emails, one over the limit). **Follow-up exhausted; no response** as of 2026-09-14. Do not contact again. |
| Corky Carroll's Surf School | corkysurfschool.com | `huntington-beach-pier` | info@surfschool.net | follow-up | 2026-08-25 | Initial 2026-08-03, follow-ups 2026-08-18 and 2026-08-25 (three emails, one over the limit). **Follow-up exhausted; no response** as of 2026-09-14. Do not contact again. |
| Santa Cruz Surf School | santacruzsurfschool.com | `steamer-lane-santa-cruz-ca` | **needs manual check** — site 200, no email/phone in raw HTML (JS-rendered) | queued | | |
| Nor Cal Surf Shop | norcalsurfshop.com | `linda-mar-pacifica-ca` | mia@norcalsurfshop.com | sent | 2026-08-31 | **Sent 2026-08-31 10:50 PT** (row was left at `drafted`; corrected 2026-09-07 09:00 run). Contact form also present. Draft **rewritten in place 2026-08-31 10:2x PT** — the original carried the false "ML-tuned forecasts" claim, the doubled-`your` subject, and school/student wording aimed at a shop. Pitched the verified Linda Mar page as a shop, not a school. Sent as rewritten; no ML claim went out. Follow-up eligible 2026-09-14. **Not drafted on 09-14:** the three-draft cap went to the UML, Whatever Sportfishing and NJ Sea Grant follow-ups, each of which had a verified, still-broken target page to fix. No reply through 09-14. First in line next run. **2026-09-21: follow-up drafted** into the 08-31 thread. The shop's own "Surf Report" nav link still points at `magicseaweed.com/Linda-Mar-Pacifica-Surf-Report/819/`, which 301s to Surfline; the draft offers the Linda Mar page as the replacement. **Follow-up SENT 2026-09-21 10:19 PT**; no reply through 09-25. Follow-up exhausted; do not contact again. |
| Ventura Surf School | venturasurfschool.com | `mondos-beach-ventura-ca` | venturasurfschool@gmail.com (`mailto:` and footer on its own homepage, 2026-11-06) | follow-up | 2026-11-20 | Ventura County's oldest school (est. 1996), lessons and camps at Mondos. Never contacted (Gmail `in:anywhere` by address and name, trash included: zero). Cold draft carries the 11-03 content Pitch: `/learn/what-is-wave-diffraction` (live, in sitemap) plus the Mondos page (200, embed renders: 2.4 ft @ 11s W after the 11-05 Ventura buoy move). **Sent 2026-11-06 06:13 PT** (Gmail, 11-13 reconciliation); no reply through 11-20. **2026-11-20: follow-up drafted** into the 11-06 thread (the one permitted): the Mondos tide page `/ca/ventura/mondos-beach-ventura-ca/tides` (200, in sitemap). Homepage has zero `quiversurf` references. Follow-up exhausted once sent. **Follow-up SENT 2026-11-20** (Steven's chat request). Follow-up exhausted. |
| Ohana Surf Camp | ohanasurfcamp.com | `mondos-beach-ventura-ca` | ohanasurfcamp@gmail.com (`mailto:` on its own homepage, 2026-11-06) | queued | | Lessons at Mondos, camps at Marina Park. Never contacted. Verified and draftable; held 11-06 because the cold slot went to Ventura Surf School (same beach). Pitch the diffraction guide with a different opening.  **Category stopped 2026-11-24** (Steven: no cold email and no follow-up to surf schools, shops, hotels, tourism businesses or bloggers). Not drafted; stays `queued` as a record only. |

### Hawaii
| Target | Website | Beach slug (verified 200) | Contact channel (verified) | Status | Date | Notes |
|--------|---------|---------------------------|----------------------------|--------|------|-------|
| Hans Hedemann Surf School | hhsurf.com | `waikiki-beach` | info@hhsurf.com | sent | 2026-09-07 | **Sent 2026-09-07 06:35 PT** (row was left at `drafted 2026-08-31`; corrected in the 09:00 run). Follow-up eligible 2026-09-21. **2026-09-25: follow-up drafted** into the 09-07 thread. Their `/oahu-surf-spots/` page describes Queens and Canoes; the draft offers `/hi/honolulu/waikiki-queens` and `/hi/honolulu/waikiki-canoes` (200, in sitemap, embeds render). The homepage no longer carries a YouTube cam embed, so the draft does not mention the cam. Unsent; follow-up exhausted once sent. **Runs own YouTube cam `c5vgnhcxgYU`** — lead with the cam partnership, not the widget. Draft **rewritten in place 2026-08-31 10:2x PT** — the original carried the false "ML-tuned forecasts" claim, the doubled-`your` subject, and ignored the cam angle. It leads with the cam offer and links the verified Waikiki Beach page. Sent as rewritten; no ML claim went out. |
| North Shore Surf Girls | northshoresurfgirls.com | `puaena-point`, `chuns-reef` (was `haleiwa`; their site says lessons run at Puaena Point or Chun's Reef) | lessons@northshoresurfgirls.com (verified 2026-10-09 on `/contact-us`, Cloudflare-obfuscated `data-cfemail` decoded; the Codex 10-05 brief found it first; re-confirmed there 2026-11-20) | sent | 2026-11-20 | **Cold draft created 2026-11-20** (Steven's 11-13 decision). Hook: their `/chuns-beach/` page says winter swell moves first lessons from Chun's Reef to Puaena Point. Offers `/hi/haleiwa/puaena-point` and `/hi/haleiwa/chuns-reef` (200, in sitemap, embeds render) for those two pages. No cam on their site (no YouTube embed found 11-20). Follow-up eligible 14 days after it is sent. **Now draftable.** No Gmail history to the address or domain (searched 10-09, trash included). Not drafted 10-09: week 2, and the three-draft cap went to a Sea Grant follow-up and two Surfrider chapters. First in line for a week-1 run. **Held again 2026-10-30** (week 1): the three-draft cap went to the two due follow-ups and the SC guide pitch. **Held a third time 2026-11-06** (week 1): cap went to the two due Surfrider follow-ups and the diffraction guide pitch. **Held a fourth time 2026-11-13** (week 2). **Steven, 2026-11-13: it takes the next cold slot**, whatever the rotation week. Draft it first in the 2026-11-20 run (recheck the address on `/contact-us` and the `haleiwa` page and embed before creating). Phone 808-637-2977 and a contact form also on the site. **SENT 2026-11-20 by Steven's chat request** (Gmail). Follow-up eligible 2026-12-04.  **Category stopped 2026-11-24** (Steven: no cold email and no follow-up to surf schools, shops, hotels, tourism businesses or bloggers). The follow-up that was eligible 2026-12-04 will not be drafted. No reply through 11-27. |
| Hawaiian Surfing Adventures | hawaiiansurfingadventures.com | `hanalei-bay-kauai` | 808-482-0749 (no email published) | queued | | |

### East Coast
| Target | Website | Beach slug (verified 200) | Contact channel (verified) | Status | Date | Notes |
|--------|---------|---------------------------|----------------------------|--------|------|-------|
| Island Water Sports | islandwatersports.com | `deerfield-beach-pier-deerfield-beach-fl` | contact form + 954-427-4929 | queued | | **Was wrongly listed as OBX.** Actually Deerfield Beach FL, 4 South FL stores, since 1978. Previously marked blocked for "no data" — that was wrong; the beach has data and blanked only because of the stale-widget bug. Unblocked once that fix ships |
| Ron Jon Surf School | ronjonsurfschool.com | `cocoa-beach-pier-cocoa-beach-fl` | rjss1993@gmail.com | sent | 2026-09-07 | **Sent 2026-09-07 07:10 PT**, ~24 min after the 06:46 run committed the row as `drafted`. Follow-up eligible 2026-09-21. **2026-09-25: follow-up drafted** into the 09-07 thread. The 09-07 send's visible link was Gmail's `google.com/url?q=` wrapper (read back from Gmail); the draft resends the clean Cocoa Beach Pier URL as an anchor and repeats the cam-panel offer. Cam `MNFZ08D5L40` still on their homepage 09-25. Unsent; follow-up exhausted once sent. **Runs own YouTube cam `MNFZ08D5L40`** — lead with the cam partnership. Drafted 2026-09-07 on the cam angle: the panel fills in what a camera cannot show (period, tide state, water temp). No prior contact — Gmail searched for `ronjon`/`rjss1993`, zero hits. Beach page and embed both verified 200 and rendering this run. |
| Cocoa Beach Surf School | cocoabeachsurfingschool.com | `cocoa-beach-pier-cocoa-beach-fl` | **HTTP only** — `http://www.cocoabeachsurfingschool.com/`; HTTPS fails | queued | | Verify contact manually |

### Rejected — do not draft (verified dead or out of scope 2026-08-04)
| Target | Website | Reason |
|--------|---------|--------|
| Zuma Jay Surfboards | zmjay.com | **NXDOMAIN** — domain does not resolve. Was listed as a ready draft candidate in the 2026-08-03 weekly report |
| Breakers Surf School | breakerssurfschool.com | **NXDOMAIN** — domain does not resolve |
| Big Island Surf Company | bigislandsurfco.com | **Australian company** ("Big Island Surf Co Australia"), contact@bigislandsurfco.com.au. Outside Quiver's US/HI/Baja coverage |

**Verification procedure — run before drafting to any new row:**

1. `host <domain>` — reject on NXDOMAIN.
2. `curl -sIL --max-time 15 -A "Mozilla/5.0" -o /dev/null -w "%{http_code} %{url_effective}" https://<domain>/` — note HTTP-only sites.
3. Find the real contact channel on the live page. **Do not assume a `/contact` path exists** — two of
   the three form-based targets in the 2026-07 batch had no such page.
4. Confirm the business's actual location from its own site, not from this tracker.
5. `curl -sL -o /dev/null -w "%{http_code}" https://www.quiversurf.app/embed/conditions/<slug>` —
   require `200`. A wrong slug returns a clean 404, so this check is meaningful.
6. Check for an existing cam (`youtube.com/embed/` or `youtu.be/` in the page source). If they have
   one, lead with the cam partnership instead of the widget.

---

### MagicSeaweed replacement drafts — 2026-08-25

| Target | Contact | Status | Replacement offered | Notes |
|--------|---------|--------|---------------------|-------|
| Odyssey Surf School | info@odysseysurfschool.com | sent | `/learn/how-to-read-surf-conditions` | Address and source page re-verified live. Sent 2026-08-31 (cell corrected 2026-11-27; the later copy of this table already said `sent`). Category stopped 2026-11-24. |
| UMass Lowell Outdoor Adventure | OutdoorAdventure@uml.edu | follow-up | Hampton Beach and Narragansett Town Beach | Rye is not covered; the draft explicitly excludes it. Follow-up sent 2026-09-14 09:32 PT (see New Sources row). |
| Whatever Sportfishing | freddy@foxwatersports.com | follow-up | Cape Hatteras Lighthouse forecast | Whatever's own page publishes the cross-domain address. Follow-up sent 2026-09-14 09:28 PT (see New Sources row). |

---

## Surf Bloggers & Micro-Influencers

> **Category stopped 2026-11-24 (Steven).** No cold email and no follow-up to any row in this section. Each row keeps its factual status.

| Target | Website/Channel | Contact | Status | Date | Notes |
|--------|----------------|---------|--------|------|-------|
| Ben Gravy | YouTube 520K | BENDAFEN@aol.com (**source unverified**) | sent | 2026-07-08 | **Already contacted; found in Gmail 2026-09-14.** A 2026-07-08 send to this address ("A free surf-forecast tool your audience might dig", carrying the retired "ML-powered" claim) never had a row, which is why the digest kept offering Ben Gravy as a fresh target. No reply. One follow-up remains, but the address was never verified on Ben Gravy's own channel, so the no-email guard still applies: verify it before any follow-up. East Coast angle. |
| Kale Brock | kalebrock.com.au | gee@kalebrock.com.au | sent | 2026-07-08 | **Sent, not drafted** — tracker previously said "drafted 2026-07-14". No response. The 2026-08-20 draft to a *second* address (`hello@kalebrock.com.au`) **was sent 2026-08-31 10:54 PT**. That is the one permitted follow-up; **do not contact Kale Brock again.** Silent through 2026-09-14: **follow-up exhausted; no response.** |
| Surf Simply | surfsimply.com | info@surfsimply.com | responded | 2026-07-11 | **2026-09-14: both 09-07 reply drafts are gone, deleted unsent.** Gmail shows no send on the thread after their 07-11 reply. The inbox owner holds the thread as `waiting_for_contact` and has recorded not to regenerate the discarded reply; this routine does not draft to it. Prior notes: **They replied** on 07-11: forwarding internally, team would reach out. Nobody did, and Quiver never followed up for 58 days. **Reply drafted 2026-09-07.** It explicitly retracts the "ML-powered" claim in the original 07-08 pitch, notes that US-only beach pages are little use to a Nosara audience, and offers forecast-versus-observed data instead of asking for a link. **Two drafts exist on this thread.** Keep the 06:55 PT rewrite; the 06:44 PT original is the pre-rewrite copy ("treat this as a nudge rather than a pitch", "a one-line no is completely fine", "with no expectation of a mention") and **must be deleted by hand.** Still unsent as of 2026-09-07 09:00 PT. |
| Barefoot Surf | barefootsurftutorials.com | support@barefootsurftutorials.com | sent | 2026-09-07 | The 08-20 draft sat unsent for 18 days and **went out 2026-09-07 06:35 PT**. Follow-up eligible 2026-09-21. |

---

## Coastal Businesses (Hotels, Tourism, Shops)

> **Category stopped 2026-11-24 (Steven).** No cold email and no follow-up to any row in this section. Each row keeps its factual status.

> **Recovered 2026-08-17.** These rows were created by the 2026-08-17 cloud run,
> whose tracker commit (`88cfe03`) never pushed. The rows were reconstructed from
> the Gmail drafts themselves, which are the surviving record. The routine now
> runs locally and writes this file directly.

| Target | Website | Nearest Beach (verified 200) | Contact | Status | Date | Notes |
|--------|---------|------------------------------|---------|--------|------|-------|
| Surf N' Wear Beach House | surfnwear.com | `leadbetter-santa-barbara-ca` | online@surfnwear.com | sent | 2026-08-18 | Verified sent in Gmail; no response as of 2026-08-24. Follow-up eligible 2026-09-01. |
| Glide Surf Co | glidesurfco.com | `asbury-park-asbury-park-nj` | info@glidesurfco.com | sent | 2026-08-18 | Verified sent in Gmail; no response as of 2026-08-24. Follow-up eligible 2026-09-01. |
| Corolla Surf Shop | corollasurfshop.com | `corolla-corolla-nc` | info@corollasurfshop.com | sent | 2026-08-18 | Verified sent in Gmail; no response as of 2026-08-24. Follow-up eligible 2026-09-01. |
| The Inn at Cocoa Beach | theinnatcocoabeach.com | `cocoa-beach-pier-cocoa-beach-fl` | reservations@theinnatcocoabeach.com | sent | 2026-08-18 | Verified sent in Gmail; no response as of 2026-08-24. Follow-up eligible 2026-09-01. **2026-09-21: follow-up drafted** into the 08-18 thread. Their `/cocoabeach-webcam/` page is only a YouTube cam with no conditions; the draft offers the Cocoa Beach Pier embed (200, renders) to sit under it. Address re-confirmed as a `mailto:` on their own site. **Follow-up SENT 2026-09-21 10:19 PT**; no reply through 09-25. Follow-up exhausted. |
| Cleanline Surf | cleanlinesurf.com | `seaside-cove-oregon-seaside-or`, `short-sands-manzanita-or`, `cannon-beach-ecolaindian` | support@cleanlinesurf.com | sent | 2026-08-25 | **Contacted three times. See below — stop.** |

### Cleanline Surf — contacted three times (open, needs Steven)

Gmail record, verified 2026-08-24:

| When | Beach used | Outcome |
|------|-----------|---------|
| 2026-08-10 | `seaside-cove-oregon-seaside-or` | **sent** |
| 2026-08-18 | `short-sands-manzanita-or` (Manzanita, ~15 mi from their town) | **sent** |
| 2026-08-25 | `cannon-beach-ecolaindian` (their actual town) | **sent** |

The 2026-08-17 note in this file said to delete the Short Sands draft and keep the Cannon
Beach one. That is now impossible — Short Sands went out on 2026-08-18, naming a beach in a
different town, as the third distinct beach pitched to the same address in ten days.

**The Cannon Beach draft was sent on 2026-08-25 rather than deleted.** Cleanline has now had three
emails naming three different beaches in fifteen days. **Do not contact Cleanline again under any
rotation.** Nothing came back by 2026-09-14: **follow-up exhausted; no response.** The row stays
`sent`; `declined` is reserved for an explicit refusal.

---

## Coastal Businesses & Surf Shops — 2026-08-20 batch (was missing from this file)

> **Category stopped 2026-11-24 (Steven).** No cold email and no follow-up to any row in this section. Each row keeps its factual status.

> Recorded 2026-08-24 from Gmail. None of these had a tracker row. All beach pages returned
> 200 and rendered conditions when re-verified 2026-08-24.

| Target | Contact | Beach page used | Status | Date | Notes |
|--------|---------|-----------------|--------|------|-------|
| Huntington Surf & Sport | info@hsssurf.com | `huntington-beach-pier` | sent | 2026-08-20 | An earlier 2026-06-15 attempt **bounced** — `hello@quiversurf.app` send-as alias was misconfigured. First real delivery is 08-20. |
| Whalebone Surf Shop | info@whalebonesurfshop.com | `nags-head-nags-head-nc` | sent | 2026-08-25 | Follow-up eligible 2026-09-08 |
| Skudin Surf | info@skudinsurf.com | `long-beach-long-beach-ny` | sent | 2026-08-25 | Follow-up eligible 2026-09-08. **2026-09-25: follow-up drafted** into the 08-25 thread (exactly one prior message, Gmail). Their `/surf-cam` page carries two Surfers View cams (Boardwalk Cam, Surf Cam) and no swell, wind or tide text; the draft offers `/embed/conditions/long-beach-long-beach-ny` (200, renders) for that page. `info@` re-confirmed as a `mailto:` on their own site. Unsent; follow-up exhausted once sent. |
| Cape Hatteras Surf School | capehatterassurfschool@gmail.com | `cape-hatteras-lighthouse-buxton-nc` | sent | 2026-08-25 | Follow-up eligible 2026-09-08 |
| Padre Island Surf Camp | info@padreislandsurfcamp.com | `port-aransas-horace-caldwell-pier-port-aransas-tx` | sent | 2026-08-25 | Follow-up eligible 2026-09-08 |
| Safari Town Surf Shop | safaritown@gmail.com | `nelscott-reef-lincoln-city-or` | sent | 2026-08-25 | Follow-up eligible 2026-09-08 |
| Cannon Beach Surf Lessons & Rentals | julie@cannonbeachsurflessonsandrentals.com | `cannon-beach-ecolaindian` | sent | 2026-08-25 | Follow-up eligible 2026-09-08 |
| Shoreline OBX | info@shorelineobx.com | `nags-head-nags-head-nc` | sent | 2026-08-10 | No response. Follow-up was already eligible on 08-24 but **was not drafted this run** — this is a coastal-business row and week 4 is publications. Draft it in week 3 of September. **2026-09-21: follow-up drafted** into the 08-10 thread. Their `/corolla-surf-report/` page, linked from the homepage, still shows the "October 5-11, 2015" weekly report; the draft offers `/nc/corolla/corolla-corolla-nc` (200, renders), their own town. Address re-confirmed from the Cloudflare-obfuscated `data-cfemail` on their contact page. **Follow-up SENT 2026-09-21 10:19 PT**; no reply through 09-25. Follow-up exhausted. |
| Ho Stevie! | help@hostevie.com | `ocean-beach` | sent | 2026-08-10 | Same as above — follow-up eligible, deferred to the coastal-business rotation. |

---

## Untracked 2026-08-03 sends (recovered 2026-08-31)

> Found by diffing `in:sent` against this file. Seven emails went out on 2026-08-03; only the three
> California school initials were ever recorded. These four had **no row anywhere**, which means
> every run since 08-03 could have re-pitched them. All four domains re-verified this run; embed
> slugs returned 200 and rendered conditions.

| Target | Contact | Location | Beach slug (200 + renders) | Status | Date | Notes |
|--------|---------|----------|---------------------------|--------|------|-------|
| OBX Surf School | info@obxsurfschool.com | Outer Banks, NC | `nags-head-nags-head-nc` | follow-up | 2026-09-08 | **Follow-up SENT 2026-09-08 19:03 PT** (found in the 09-14 reconciliation); no bounce, no reply. Follow-up exhausted; do not contact again. Prior note: Site returns **403 to automated requests** with a browser UA — unverifiable for any claim about their page; the address is trusted from the clean 08-03 delivery, not from a re-scrape. **One follow-up drafted 2026-09-07 20:20 PT** into the original thread, correcting the raw `/embed/conditions/` link the 08-03 mail sent and handing over the real beach page. Follow-up now exhausted; set `declined` if silent by 2026-09-21. |
| Moment Surf Co | info@momentsurfco.com | Pacific City, OR | `pacific-city-cape-kiwanda` | follow-up | 2026-08-03 | Silent through 2026-09-14: **follow-up exhausted; no response.** Stays `follow-up` (no explicit refusal). Shop, not a school. Cape Kiwanda is their own beach; no proximity substitution needed. **Follow-up already exhausted — corrected 2026-09-07.** Gmail shows two sends to this address: 2026-06-29 ("Free surf conditions widget for Moment Surf Company") and 2026-08-03. The 08-03 mail *was* the one permitted follow-up, so this row was never eligible. **Do not contact again.** Set `declined` if silent by 2026-09-14. |
| Oregon Surf Adventures | info@oregonsurfadventures.com | **Seaside, OR** | `seaside-cove-oregon-seaside-or` | rejected | 2026-09-08 | **Hard bounce, so `rejected`.** **The 09-08 19:03 PT follow-up BOUNCED**: a `550` delivery failure 15 seconds later, the domain's mail host rejecting the recipient. The address is dead. Do not retry it and do not count this send as delivered. Handed to this routine by the inbox owner on 09-09. Any further contact needs a new address verified on their own site. Prior note: **Slug corrected 2026-09-07.** This row recorded `pacific-city-cape-kiwanda`; that was wrong on both counts. The 08-03 email actually used `seaside-cove-oregon-seaside-or`, and oregonsurfadventures.com names Seaside five times and no other town at all. The 200 + renders check was run on the corrected slug. **One follow-up drafted 2026-09-07 20:21 PT** into the original thread. Follow-up now exhausted; set `declined` if silent by 2026-09-21. |
| Rincon Surf School | info@rinconsurfschool.com | Rincón, Puerto Rico | `marias` → `/pr/rincon` hub | follow-up | 2026-09-08 | **Follow-up SENT 2026-09-08 19:03 PT**; no bounce, no reply. Follow-up exhausted; do not contact again. Prior note: `mailto:info@rinconsurfschool.com` re-confirmed on their own homepage this run. Quiver covers **six** Rincón breaks, not one: Marías, Domes, Indicators, Sandy Beach, The Point at Sandy, Tres Palmas (counted from the live sitemap). **One follow-up drafted 2026-09-07 20:22 PT** into the original thread, offering the `/pr/rincon` hub instead of the single break. Follow-up now exhausted; set `declined` if silent by 2026-09-21. |

**No reply from any of the four.** A Gmail search across all four domains returns nothing.

**Three of the four were drafted on 2026-09-07 after Steven removed the backlog stop.** OBX Surf
School, Oregon Surf Adventures and Rincon Surf School each got one follow-up, threaded into the
original 08-03 conversation. Moment Surf Co was **skipped**: Gmail shows it had already been
contacted twice (06-29 and 08-03), so its one permitted follow-up was spent before this row was
ever written.

**Open item — the 08-03 batch carried an unsupportable accuracy claim.** Reading the quoted
originals back during this run showed all four 08-03 emails linked `https://quiversurf.app/forecast-accuracy`,
and the OBX and Oregon Surf Adventures ones additionally stated *"Quiver's wave-height error is 55%
lower than the NOAA baseline."* That is the same class of claim that got `/forecast-accuracy` pulled
from outreach, and it is standing in these recipients' inboxes under Steven's name. The 2026-09-07
follow-ups do not repeat it, but they also do not retract it — unlike the Surf Simply reply drafted
the same morning, which explicitly retracted "ML-powered". **Settled 2026-09-07: Steven's call is not to retract.** The three follow-ups stand as drafted.
Do not re-open this, redraft them, or append a correction. Forward looking rules are unchanged: no
new copy claims ML, AI, a spot count, or competitor superiority, and nothing links `/forecast-accuracy`.

---

## Run log — 2026-12-04 (3 drafts: Noozhawk, Laguna Beach Independent, King Tides Project follow-up)

Rotation **week 1 → surf schools** is recorded only. Digest `Brand-Vault/seo-audit/2026-12-04/OUTREACH-DIGEST.json`
(Node 22): 101 rows, 2 candidates (Ohana Surf Camp, Visit Pacifica), **both in stopped categories**; not drafted.

**Send by:** Noozhawk 2026-12-11 · Laguna Beach Independent 2026-12-11 · King Tides Project follow-up 2026-12-11 (all
three name the Dec 23 to 25 king tides and promise swell numbers around Dec 17). Send the three in the same week.
No dated draft from an earlier run is unsent, so nothing is stale.

**Update 07:50 PT: Steven asked in chat to send the three drafts. All three were sent as drafted** (send by draft ID; the
King Tides reply stayed in its thread). The "Send by" lines above are done. The swell and wind numbers that five mails
promise come from `enhanced_forecasts` (the table behind the beach page), read at each morning's high tide hour around
Dec 17 for: Long Beach Boardwalk WA, Agate Beach OR, Leadbetter, Brooks Street, La Jolla Shores, Huntington Beach Pier,
Steamer Lane, Ocean Beach SF.

**Update 08:50 PT: the California King Tides Project declined.** Annie Kohut Frankel (Public Education Program
Manager, California Coastal Commission) replied on the thread: "We're not interested in partnering at this time." Row
set to `declined`; no answer owed; do not contact again. It was not an editor pitch, so the stop-rule line is unchanged
(4 sent, 0 replies, 0 live links). Reading: both mails to them offered something to link or post, and a state agency
read that as a partnership ask. The two editor pitches sent today make no such offer. Swell numbers are now owed only to
Chinook Observer and Lincoln County Leader (the 12-18 follow-up), and to Noozhawk or the Indy if they say yes.

### Replies and their age (rule 1)

| Reply | Date | Age on 12-04 | Answered by Steven? |
|---|---|---|---|
| Surfrider Monterey (Peter Adame, chair): "This is very cool" | 2026-10-07 | 58 days | **No. `[SEND EMAIL] OVERDUE`.** No inbox-owner draft exists in Drafts |
| Oregon Coast Today (Gretchen Ammerman) | 2026-09-04 | 91 days | No. Inbox owner holds it as `waiting_for_contact` |
| Stab Magazine, Surf Simply, Hawaii Public Radio | 07-29, 07-11, 06-23 | 128, 146, 164 days | No. Reply drafts deleted earlier |

No new outreach reply since 11-27. Ken Merrill has not answered the 11-27 link question.

### Gmail reconciliation (Step 0)

Drafts: 10 before this run, one page, full view: two personal expense drafts (12-03), one inbox-owned welcome reply
(12-03), one untitled (11-29), 5 Baja pilot drafts (11-26, another workflow), one untitled (10-24). **No SEO draft was
left.** `in:sent` since 11-19 with the welcome subject excluded: 16 threads, one page. Inbound from every contacted
outreach domain since 11-19, trash included: none. Bounces: one, to a welcome email (not outreach).

| Finding | Correction |
|---|---|
| **Chinook Observer and Lincoln County Leader SENT 2026-11-27 05:56 PT** | Rows `drafted` → `sent`; stop-rule line now 2 sent |
| **Ken Merrill link question SENT 2026-11-27 10:59 PT**, no reply | Noted on his row; no more drafts to him |
| California King Tides Project: one message (11-20), no reply in 14 days | Follow-up drafted (below) |
| November | **16 sent, final**, 0 responses, recounted from `in:sent` |

Live links: homepages of capecodsurfrider.org, chinookobserver.com, newportnewstimes.com and the King Tides page were
fetched; zero `quiversurf` on each. This is a homepage check only, not a site search.

### Drafted (3)

| Target | Email | Page (200, in sitemap, embed renders) | Kind |
|---|---|---|---|
| Noozhawk | gmagnoli@noozhawk.com | `/ca/santa-barbara/leadbetter-santa-barbara-ca` | cold, editor; Dec 23 to 25 king tides at Santa Barbara |
| Laguna Beach Independent | aventer@timeslocalmedia.com | `/ca/laguna-beach/brooks-street` | cold, editor; Dec 23 to 25 king tides at Laguna |
| California King Tides Project | kingtides@coastal.ca.gov | none (no URL in the draft) | the one permitted follow-up, threaded into the 11-20 original |

Tide numbers came from the NOAA CO-OPS predictions API this run (stations 9411340 and 9410580, MLLW, local time). Both
editors' roles and addresses were read on the outlets' own contact pages by curl this run, after a research agent
found them. Hook stories fetched (200), headline, byline and date read. No link or embed is asked for; one ask each.
Exact addresses and domains checked in Drafts and `in:anywhere` (trash included) before creation. `htmlBody` with the
URL as the anchor text; the Noozhawk draft read back: visible text clean, href wrapped as documented. The King Tides
reply kept thread `1a1d47c41bf09ce7`. Final list: 13 drafts, one for each of the three
recipients. No dashes in prose, no competitor, no ML or accuracy claim, no campaign parameters. Openings, asks and
closings differ from each other and from the 11-27 set. No test drafts. Signed "Steve". Voice: the 11-27 pitches were
sent as drafted; no new founder-typed outreach mail exists, so voice matching is not verified.

The Noozhawk line "the ocean ran more than a foot over the tide table" was checked: NOAA's observed water level at
9411340 peaked at 8.21 ft MLLW at 9:00 a.m. on Nov 25 against a 7.05 ft prediction. `update_draft` was used once on that
standalone cold draft, for the subject only (the first subject read as a forecast above the record); it kept its thread
and body. The "+1.5 ft sea-level adjustment" sentence was read on `/tide/santa-barbara` and `/tide/laguna-beach`. The
two linked beach pages show a current tide height that includes the adjustment, so an editor can see a small mismatch
with NOAA's figures. The live sitemap returned 3,980 URLs; the 11-27 receipt says 6,403; the difference is not explained.
Five mails now promise swell and wind numbers around Dec 16 to 17 (two sent, three drafted): someone must supply them
if an editor says yes.

### Not drafted, with cause

| Target | Reason |
|---|---|
| 12-01 content Pitch (`/learn/how-to-turtle-roll-a-surfboard`) | Its audience is surf schools and rental shops: stopped categories |
| Ohana Surf Camp, Visit Pacifica (digest candidates) | Category stopped 2026-11-24 |
| Lookout Santa Cruz (lookout.co) | **Usable, first in line next run.** news@lookoutlocal.com ("story tips and corrections", `/contact`); Richard Martin, Executive Editor, richard@lookoutlocal.com on the same page (agent report 12-04; recheck by curl before drafting). Hooks: 11-24 beach and wharf closure story (Tania Ortiz), 11-30 Kelvin waves and flooding (Kate Lipsky). Pages: Santa Cruz Main Beach, Steamer Lane, Capitola. `/tide/santa-cruz` adds 1.5 ft: link a beach page. The Jan 21 to 22 king tides are the next dated event |
| Santa Cruz Sentinel | Usable: Tom Wright, managing editor, twright@santacruzsentinel.com on `/contact-us` (agent report; recheck). Bay Area News Group; several hooks are syndicated. Do not pitch in the same week as Lookout |
| Point Reyes Light | Role now confirmed: Tess Elliott, Editor and Co-publisher, editor@ptreyeslight.com on `/contact` (agent report; recheck). Newest hook is 2026-01-07. Pages: Bolinas, Stinson Beach; no Marin tide page |
| Stu News Laguna | Editor@StuNewsLaguna.com on `/contact-us/`; no hook story found; same town as the Indy. Hold |
| Coronado Eagle & Journal | editor.eaglenews@gmail.com (Associate Publisher/Editor, `/site/about.html`); newest hook is 2025-11-05 with no byline; no `/tide/coronado` page. Hold |
| Coastal View News (Carpinteria) | news@coastalview.com, generic; same county as Noozhawk. Hold while Noozhawk is open |
| VC Reporter, Newport Beach Independent | Same owner and editorial supervisor as the Laguna Beach Independent. Hold |
| Coronado Times, The Cambrian | 403 to a browser UA. Rejected under gate 2 |
| Seal Beach Sun | Contact and about pages 403. Not verified |
| Malibu Times, Easy Reader | Home 200, no email in the contact page HTML. No-email guard |
| Del Mar Times | Redirects to sandiegouniontribune.com (already rejected) |
| Good Times Santa Cruz | Contact page masks every address. Rejected |
| Imperial Beach Eagle & Times, Pacifica Tribune, Half Moon Bay Review, Monterey County Weekly, Carmel Pine Cone | No connection or contact paths 404. Not verified, not rejected |
| Washington Sea Grant follow-up | Unchanged: their calendar already publishes the highs |

### Eligible for a follow-up

Chinook Observer and Lincoln County Leader from 2026-12-11, but hold the one follow-up for the 2026-12-18 run: the
forecast reaches Dec 22 to 26 from about Dec 16, and the follow-up carries the promised swell and wind numbers. Every school, shop, hotel, tourism and blogger row is stopped.

### Coverage gaps

**Every California tide page checked this run shows NOAA plus 1.5 ft** (Santa Barbara, Laguna Beach, Santa Cruz,
Pacifica, San Francisco), and `/tide/santa-barbara` uses the Gaviota gauge, about 30 miles from the city. A NOAA number
quoted to a California editor does not match the tide page, so both cold drafts link a beach page. No tide page for
Coronado or Carpinteria. Oxnard and Port Hueneme, Rye NH, Long Beach Island NJ and Ocean County NJ tides remain open.

## Run log — 2026-11-27 (3 drafts: Ken Merrill link question, Chinook Observer, Lincoln County Leader)

First run under the 2026-11-24 rules. Rotation **week 4 → publications** is recorded only; it no longer selects targets.
Digest `Brand-Vault/seo-audit/2026-11-27/OUTREACH-DIGEST.json` (Node 22): 99 rows, **0 candidates**.

**Send by:** Chinook Observer 2026-12-04 · Lincoln County Leader 2026-12-04 (both name the Dec 22 to 26 king tides). The Ken
question has no date; send it with them. Send the three in the same week.

### Replies and their age (rule 1)

| Reply | Date | Age on 11-27 | Answered by Steven? |
|---|---|---|---|
| Surfrider Monterey (Peter Adame, chair): "This is very cool" | 2026-10-07 | 51 days | **No. `[SEND EMAIL] OVERDUE`.** No inbox-owner draft exists in Drafts |
| Oregon Coast Today (Gretchen Ammerman): "I'll keep you posted" | 2026-09-04 | 84 days | No. Reply drafts deleted unsent 09-14; inbox owner holds it as `waiting_for_contact` |
| Ken Merrill: "here is the updated page" | 2026-09-07 | answered 09-10 | Yes. Links since removed; link question drafted this run |
| Island Free Press: passed | 2026-09-02 | closed | No answer owed |
| Stab Magazine | 2026-07-29 | 121 days | No. Reply draft deleted by Steven 09-23 |
| Surf Simply | 2026-07-11 | 139 days | No. Reply drafts deleted unsent 09-14 |
| Hawaii Public Radio | 2026-06-23 | 157 days | No. Reply draft deleted by Steven 09-23 |

No new outreach reply since 11-20.

### Gmail reconciliation (Step 0)

Drafts: 11 before this run, one page, full view: 5 welcome and review-ask drafts (11-27), 5 Baja pilot drafts in Spanish
(11-26, another workflow; not touched), one untitled (10-24). **No SEO draft was left**: the six sent 11-20 are all in
`in:sent`. `in:sent` since 11-12 with the welcome subjects excluded: 10 threads, one page; no SEO send after 11-20. Inbound
from every contacted outreach domain since 11-12, trash included: none. Bounces: none to outreach (two unrelated). Gmail
and this file agreed; the only repair is the stale Odyssey cell in the first MagicSeaweed table (`drafted` → `sent`).

| Finding | Correction |
|---|---|
| North Shore Surf Girls, King Tides Project (sent 11-20): no reply | NSSG follow-up will not be drafted (category stopped). King Tides follow-up eligible 12-04 |
| Ken Merrill: capecodsurfrider.org home 200, zero `quiversurf`; `/surf-report` 404 | Link question drafted (rule 5) |
| November | **13 sent**, 0 responses, recounted from `in:sent` |

### Drafted (3)

| Target | Email | Page (200, in sitemap) | Kind |
|---|---|---|---|
| Ken Merrill, Cape Cod Surfrider | ken.merrillcc@gmail.com | none (no URL in the draft) | one-time link question, threaded on his 09-07 message |
| Chinook Observer | matthew.winters@chinookobserver.com | `/tide/long-beach-wa` | cold, editor; Dec 22 to 26 king tides at Long Beach WA |
| Lincoln County Leader | jruark@countrymedia.net | `/or/newport/agate-beach` | cold, editor; Dec 22 to 26 king tides at Newport OR |

Tide numbers came from the NOAA CO-OPS predictions API this run (stations TWC0933 and 9435385, MLLW, local time). King
tide dates were checked per state: Washington Sea Grant's calendar lists Dec 22 to 26 for the outer coast; the Leader's
own 11-23 story gives Dec 22 to 26 for Oregon. No link or embed is asked for; each cold draft has one ask. Exact addresses
checked in Drafts and `in:anywhere` (trash included) before creation. `htmlBody` only, URL as the anchor text; the Chinook
draft read back: visible text clean, href wrapped as documented. The Ken reply kept thread `19e1e410ea63f5d0`.
`update_draft` was used once on each of the two cold drafts (standalone, no thread to lose) to replace "this week" with fixed dates; never on the Ken reply. Final list: 14 drafts, one for each of the three recipients, all read back. No dashes in prose, no competitor, no ML or accuracy claim, no campaign parameters. Openings and
closings differ. No test drafts. Signed "Steve". Voice: Steven's own typed 09-10 note to Ken is the only founder-typed
outreach mail available; no newer sample.

### Not drafted, with cause

| Target | Reason |
|---|---|
| 11-24 content Pitch (`/learn/where-to-watch-mavericks`) | Its audience is visitor pages, harbor businesses and surf schools: all stopped categories. The guide is live and in the sitemap; not pitched |
| Visit Pacifica, Ohana Surf Camp, North Shore Surf Girls follow-up | Category stopped 2026-11-24 |
| Washington Sea Grant follow-up | Allowed, but their own calendar already publishes the Westport king tide highs. Held |
| The Daily World (Aberdeen and Westport WA) | Home and About 200; no editorial email in the HTML (contact goes to the subscriber center). No-email guard |
| Oregon King Tides Project (oregonkingtides.net) | Home is a script shell with no email; `/contact/` 404. Not verified |
| Lincoln Chronicle (lincolnchronicle.org) | Only an unlabelled non-domain address on `/contact/`; role not confirmed. Same county as the Leader; hold |
| Tillamook Headlight Herald, Cannon Beach Gazette | Same owner as the Leader (Country Media); contact paths 404. Hold while the Leader pitch is open |
| The Astorian | Contact path 404; not verified |

### Eligible for a follow-up

California King Tides Project from 2026-12-04 (allowed category; the Dec 23 to 25 run is its hook). Washington Sea Grant
and Surfrider national unchanged. Every school, shop, hotel, tourism and blogger row is stopped.

### Coverage gaps

None new. **The Newport, Oregon tide page shows NOAA plus 1.5 ft** (the page says so), so a NOAA number quoted to an
Oregon editor does not match it; the Long Beach and Westport, Washington pages show NOAA unchanged. Oxnard and Port
Hueneme, Rye NH, Long Beach Island NJ and Ocean County NJ tides remain open.

## Run log — 2026-11-20 (3 drafts: North Shore Surf Girls, Ventura Surf School and Shaka Surf School follow-ups)

Rotation: **week 3 → coastal businesses.** Digest `Brand-Vault/seo-audit/2026-11-20/OUTREACH-DIGEST.json` (Node 22): 98 rows,
**0 candidates**. The cold slot went to North Shore Surf Girls (Steven's 11-13 decision). Follow-ups rank above cold, so the
11-17 content **Pitch** (`/learn/what-is-a-rogue-wave`, live on prod since the 11-17 release, in the sitemap) was **not**
pitched this run. Its targets were researched and held (below). Visit Pacifica is first in line for it.

### Gmail reconciliation (Step 0)

Drafts: 48 before this run, one page (metadata only; "welcome" is inferred from recipient and time): 37 dated 11-20
(welcome), 6 other dated 11-13 (welcome), one inbox-owned reply (11-06), one untitled (10-24), and the **three 11-13 SEO
drafts, all unsent** (OCNJ Daily and Jersey Shore Online follow-ups, California King Tides Project). 51 after this run.
`in:sent` since 11-12: 27 threads, one page. Welcome sends and two unrelated threads only: **no SEO outreach sent after
11-06.** Inbound: a named-sender search (Shaka, Ventura, King Tides, OCNJ, JSO, Visit Carlsbad, Lost Coast, Surfrider,
NSSG, Sea Grant, Ken Merrill, Maui Now) since 11-05, trash included, found none; a broad `in:inbox` primary search since
11-13 found no outreach reply (one recruiter, one HDOnTap legal-hold thread, account alerts). Bounces: none to outreach.
Ken Merrill: capecodsurfrider.org home 200, zero `quiversurf`; unchanged, inbox-owned.

| Finding | Correction |
|---|---|
| Ventura Surf School, Shaka Surf School: one message each (11-06), no reply in 14 days | Follow-ups drafted (below) |
| OCNJ Daily, Jersey Shore Online, King Tides Project: drafted 11-13, still unsent | Rows unchanged. King Tides is time-sensitive (run starts Nov 24) |
| November | **7 sent** through 11-20, recounted from `in:sent` (unchanged since 11-06) |

### Drafted (3)

| Target | Email | Page(s) (200, in sitemap) | Kind |
|---|---|---|---|
| North Shore Surf Girls | lessons@northshoresurfgirls.com | `/hi/haleiwa/puaena-point`, `/hi/haleiwa/chuns-reef` (embeds render) | cold; their lesson spots |
| Ventura Surf School | venturasurfschool@gmail.com | `/ca/ventura/mondos-beach-ventura-ca/tides` | the one permitted follow-up, threaded into the 11-06 original |
| Shaka Surf School | follybeach@shakasurfschool.com | Washout and pier `/tides` pages | the one permitted follow-up, threaded into the 11-06 original |

Exact addresses checked in Drafts and `in:anywhere` (trash included) immediately before creation. Replies made with
`replyToMessageId`; both kept the original `threadId`. `update_draft` not used. `htmlBody` anchors with the URL as visible
text (NSSG read back: visible text clean, hrefs wrapped as expected). No dashes in prose, no competitor, no ML or accuracy
claim, no `/forecast-accuracy`, no campaign parameters, no wave or tide numbers. Openings and closings differ from each other
and from the 11-06 and 11-13 sets. No test drafts. Signed "Steve". Voice: no new founder-typed mail since 11-13 (the one
founder reply in the window is under the HDOnTap legal hold and was not read); checked against the 11-06 sent follow-ups.

### Checked, not drafted (rogue wave Pitch, NorCal; none has Gmail history)

| Target | Contact | Reason |
|---|---|---|
| Visit Pacifica (visitpacifica.com) | info@visitpacifica.com, the site's Contact address | **Usable.** Tourism site with Beaches and Surfing pages. Pages: Linda Mar, Rockaway, Sharp Park. Hold for the next cold slot with the rogue wave guide |
| Point Reyes Light (ptreyeslight.com) | editor@ptreyeslight.com listed on `/contact` | Role not confirmed from the page text. Not draftable yet. Pages: Bolinas, Stinson, Dillon Beach (no Point Reyes Beach page) |
| Marin Independent Journal (marinij.com) | localnews@marinij.com, labelled "Press releases" | Weak role (press releases, not a named editor). Hold |
| Point Reyes National Seashore Association (ptreyes.org) | | 403 to a browser UA. Rejected under gate 2 |
| City of Pacifica (cityofpacifica.org) | | 403 to a browser UA. Rejected under gate 2 |
| Pacifica Tribune | | Redirects to coastsidenews.com (the sandbox blocked the redirect). Coastside News had only a customer service address on 10-02. Not verified |
| Visit Half Moon Bay (visithalfmoonbay.org), San Mateo County Parks | | Homepage 200, no email in the HTML; contact pages not checked. Not verified |

`host`/`dig` timed out in the sandbox this run; DNS is evidenced by the curl 200s, not by gate 1.

### Eligible for a follow-up, held

No new row became due this week. The old coastal-business and school rows that still have one delivered email and no
follow-up stay held for lack of a concrete hook, as in the 09-21 and 09-25 logs: Surf N' Wear, Glide, Corolla Surf Shop
(08-18); HSS Surf (08-20); Whalebone, Cape Hatteras Surf School, Padre Island, Safari Town, Cannon Beach Surf Lessons
(08-25); Ho Stevie! (08-10); Odyssey Surf School (08-31). The cap of three was full this run. OCNJ Daily and Jersey Shore
Online follow-ups and King Tides wait on Steven's send. The three `/tides` pages in the follow-ups were checked for body
content (high and low tide entries present), not only for status.

### Coverage gaps

None new. Oxnard and Port Hueneme, Rye NH, Long Beach Island NJ and Ocean County NJ tides remain open.

## Run log — 2026-11-13 (3 drafts: OCNJ Daily and Jersey Shore Online follow-ups, California King Tides Project)

Rotation: **week 2 → surf bloggers.** Digest `Brand-Vault/seo-audit/2026-11-13/OUTREACH-DIGEST.json` (Node 22): 97 rows,
**0 candidates**. The bloggers lane is exhausted (Ben Gravy unverified address, Kale Brock exhausted, Surf Simply inbox-owned,
Barefoot Surf exhausted). Research went to the 11-10 content **Pitch** (`/learn/what-is-a-king-tide`, live, in the sitemap):
king tide groups and San Diego and Orange County outlets.

### Gmail reconciliation (Step 0)

Drafts: 17, one page: 15 welcome (11-13), one inbox-owned reply (11-06), one untitled (10-24). **No SEO draft was left.**
`in:sent` since 11-01: 47 threads, one page. Inbound from every contacted outreach domain since 10-25, trash included: none.
Bounces: none to outreach (one unrelated tesla.com bounce).

| Finding | Correction |
|---|---|
| **All six SEO drafts SENT 2026-11-06 06:12 to 06:14 PT**: Visit Carlsbad, Lost Coast Outpost, Surfrider Rincón and Space Coast follow-ups; Shaka Surf School and Ventura Surf School | Four rows to `follow-up` (exhausted); Shaka and Ventura to `sent`, follow-ups eligible 2026-11-20 |
| **Space Coast got two follow-ups 17 s apart.** The second is the superseded 10:37Z draft, whose first line falsely says the last link "came through as a Google redirect" | Row `follow-up`, one over the limit. **Steven, 11-13: leave it, no correction. Do not re-raise** |
| The superseded Rincón draft is gone from Drafts and was not sent (thread has two messages) | Hand deletion no longer needed |
| OCNJ Daily, Jersey Shore Online: one message each, no reply in 19 days | Follow-ups drafted (below) |
| Ken Merrill: capecodsurfrider.org home 200, zero `quiversurf` | Unchanged; inbox-owned |
| November | **7 sent** through 11-13 (all on 11-06), recounted from `in:sent` |

### Drafted (3)

| Target | Email | Page(s) (200, in sitemap) | Kind |
|---|---|---|---|
| OCNJ Daily | news@fiderinews.com | `/tide/ocean-city-nj`, `/tide/sea-isle-city` | the one permitted follow-up, threaded into the 10-25 original |
| Jersey Shore Online | news@jerseyshoreonline.com | `/learn/can-you-surf-in-new-jersey` | the one permitted follow-up, threaded into the 10-25 original |
| California King Tides Project | kingtides@coastal.ca.gov | king tide guide, `/tide/la-jolla`, `/tide/san-francisco` | cold, `.gov`; carries the 11-10 Pitch |

Exact addresses checked in Drafts and `in:anywhere` (trash included) immediately before creation. Replies made with
`replyToMessageId`; `update_draft` not used. `htmlBody` anchors with the URL as visible text (read back: visible text clean,
hrefs wrapped as expected). No dashes in prose, no competitor, no ML or accuracy claim, no `/forecast-accuracy`, no
campaign parameters, no tide heights quoted. Openings and closings differ from each other and from the 11-06 set. No test
drafts. Signed "Steve". Voice checked against Steven's typed 11-06 reply to a welcome-email user (short, warm, plain).

### Checked, not drafted

| Target | Reason |
|---|---|
| North Shore Surf Girls | Verified, still first cold surf-school candidate; week 2 and the cap went to two due follow-ups and the king tide pitch. **Fourth hold**. Steven, 11-13: takes the next cold slot (11-20 run) |
| Ohana Surf Camp | Verified; Ventura Surf School (same beach) was pitched 11-06, so held until that one resolves |
| The Coast News (thecoastnews.com) | Home 200, no email in the HTML. No-email guard |
| La Jolla Light | Redirects to sandiegouniontribune.com; only an unrelated Rotary address on the page. No editorial email. No-email guard |
| Surfrider North OC | chair@northoc.surfrider.org re-confirmed on its homepage; zero "king tide" mentions, no page hook. Hold |
| Washington Sea Grant | Already contacted (08-25); runs king tide programs, but this is a follow-up question, not a new target. Unchanged |

### Eligible for a follow-up, held

Ventura Surf School and Shaka Surf School from 11-20. King Tides Project 14 days after it is sent.

### Coverage gaps

None new. No Ocean County, NJ tide page (`/tide/seaside` is Seaside, Oregon). Oxnard and Port Hueneme, Rye NH and Long
Beach Island NJ remain open.

## Run log — 2026-11-06 (3 drafts: Surfrider Rincón and Space Coast follow-ups, Ventura Surf School)

Rotation: **week 1 → surf schools.** Digest `Brand-Vault/seo-audit/2026-11-06/OUTREACH-DIGEST.json` (Node 22): 95 rows,
**1 candidate** (North Shore Surf Girls, held a third time; see its row). Research went to Ventura, Santa Barbara and
Oxnard surf schools, matching the 11-03 content **Pitch** (`/learn/what-is-wave-diffraction`, live, in the sitemap).

### Gmail reconciliation (Step 0)

Drafts: 45 before this run, one page: 17 welcome (11-06), 20 welcome (10-30), the 3 SEO drafts from 10-30 (Visit
Carlsbad and Lost Coast Outpost follow-ups, Shaka Surf School, **all still unsent**), inbox-owned replies (10-24 ×2,
10-26), one untitled (10-24). The inbox-owned Surfrider Monterey reply draft (10-08) is no longer in Drafts and was not
sent; inbox owner's lane. `in:sent` since 10-25: 28 threads, one page; **no outreach sent after 10-25**. Inbound from
every contacted outreach domain (recent and older: Sea Grant, Cape Cod Surfrider, Island Free Press, Oregon Coast
Today, Coastal Review, UML, Surfrider, surf schools) in the last 14 to 30 days, trash included: none. Bounces: none.

| Finding | Correction |
|---|---|
| Surfrider Rincón and Space Coast: sent 10-18, no reply in 19 days, no follow-up yet | Follow-ups drafted (below) |
| OCNJ Daily, Jersey Shore Online: sent 10-25, no reply | Follow-ups eligible 2026-11-08 |
| Ken Merrill: capecodsurfrider.org home 200, zero `quiversurf`; `/surf-report` 404 | Unchanged; inbox-owned |
| October | **10 sent, final**; November **0 sent** so far |

### Drafted (3)

| Target | Email | Page(s) (200, in sitemap, embeds render) | Kind |
|---|---|---|---|
| Surfrider Rincón chapter | chair@rincon.surfrider.org | `/pr/rincon` hub (six breaks) | the one permitted follow-up, threaded into the 10-18 original |
| Surfrider Space Coast chapter | chair@spacecoast.surfrider.org | Satellite Beach, Cocoa Beach Pier | the one permitted follow-up, threaded into the 10-18 original |
| Ventura Surf School | venturasurfschool@gmail.com | diffraction guide, `mondos-beach-ventura-ca` | cold; carries the 11-03 Pitch |

**Two superseded reply drafts (created 10:37Z, same two recipients) need hand deletion.** Their first sentence said the
earlier link "went out wrapped in a Google redirect" and offered a clean one. Read-back showed the 10-18 originals'
HTML part already had clean visible text, and the new drafts' hrefs and plain-text part are wrapped the same way, so the
claim was false. Corrected replies were created at 10:39Z with `replyToMessageId`; `update_draft` was not used.

Exact addresses checked in Drafts and `in:anywhere` (trash included) immediately before creation. `htmlBody` anchors
with the URL as visible text. No dashes in prose, no competitor, no ML or accuracy claim, no `/forecast-accuracy`, no
campaign parameters. Openings and closings differ across the three. No test drafts. Signed "Steve". Voice checked
against Steven's own typed 09-09 reply to a user (short, plain, one direct question).

### Checked, not drafted

| Target | Reason |
|---|---|
| North Shore Surf Girls | Still verified and first in line; cap went to the two due follow-ups and the guide pitch. Third hold |
| Ohana Surf Camp (ohanasurfcamp.com, Mondos) | Verified email on own site; held, same beach as Ventura Surf School. Next cold slot (see row) |
| iSurf (isurfschool.com) | info@ address on its own homepage; teaching beach not confirmed from the HTML. Not drafted |
| A-Frame Surf (aframesurf.com, Santa Claus Lane, Carpinteria) | Home 200, no email in the HTML; `/contact` not checked. Nearest Quiver page is Rincon, about 5 miles. Not verified |
| Lovewater Surf School, Silver Strand Surf School | Guessed domains returned no connection; real sites not found this run. Not verified, not rejected |
| Santa Barbara Adventure Company (sbadventureco.com) | Home 200, no email in the HTML. No-email guard |

### Eligible for a follow-up, held

OCNJ Daily and Jersey Shore Online from 11-08. Visit Carlsbad and Lost Coast Outpost follow-ups and Shaka Surf School
are drafted and unsent. WA Sea Grant and Surfrider national unchanged (no hook).

### Coverage gaps

**Oxnard and Port Hueneme have no Quiver beach pages** (Silver Strand, Hollywood Beach, Port Hueneme; nearest page is
C Street, Ventura, about 6 to 10 miles north across the harbors). Momentum Ride Shop, Silver Strand Surf School and the
Channel Islands Boating Center teach there. Rye, NH and Long Beach Island, NJ remain open.

## Run log — 2026-10-30 (3 drafts: Visit Carlsbad and Lost Coast Outpost follow-ups, Shaka Surf School)

Rotation: **week 1 → surf schools.** Digest `Brand-Vault/seo-audit/2026-10-30/OUTREACH-DIGEST.json` (Node 22): 93 rows,
**1 candidate** (North Shore Surf Girls, held; see its row). Research went to Charleston and Folly Beach surf schools,
matching the content routine's 10-27 **Pitch** (`/learn/can-you-surf-in-south-carolina`, live, in the sitemap).

### Gmail reconciliation (Step 0)

Drafts: page 1 of the full list read (25 at 09:30 UTC; a second page exists only after this run's creates): 21 welcome
drafts (10-30), inbox-owned replies (10-24 ×2, 10-26), one untitled draft (10-24). **No unsent SEO drafts** before this
run. `in:sent` since 10-22: 32 threads, one page. Inbound from every contacted outreach domain since 10-15 (trash
included): none. Bounces: none.

| Finding | Correction |
|---|---|
| **All three 10-23 drafts SENT 2026-10-25** (Maui Now follow-up 07:05 PT, OCNJ Daily 07:07 PT, Jersey Shore Online 08:01 PT) | Maui Now → `follow-up`, exhausted; OCNJ, JSO → `sent`, follow-ups eligible 2026-11-08 |
| Visit Carlsbad, Lost Coast Outpost: no reply in 14 days | Follow-ups drafted (below) |
| **Isla Surf School was emailed 2026-06-29** from the personal Gmail address and never had a row | Row added as `sent`, not a follow-up candidate |
| Rob (One More Wave) replied 10-23 to a 10-16 win-back email | Not SEO outreach; inbox owner's lane. Not touched |
| October | **10 sent**, 1 response (recounted from `in:sent`) |

### Drafted (3)

| Target | Email | Page(s) (200, in sitemap, embeds render) | Kind |
|---|---|---|---|
| Visit Carlsbad | maria@visitcarlsbad.com | `/ca/carlsbad` | the one permitted follow-up, threaded into the 10-16 original |
| Lost Coast Outpost | news@lostcoastoutpost.com | `clam-beach-ca`, `samoa-dunes-surf-area-ca` | the one permitted follow-up, threaded into the 10-16 original |
| Shaka Surf School | follybeach@shakasurfschool.com | Washout North, Folly pier northside, SC guide | cold; offered for the conditions list in their FAQ; carries the 10-27 Pitch |

Exact addresses searched in Drafts and `in:anywhere` (trash included) immediately before creation. The first Visit
Carlsbad create returned a connection error; Drafts showed nothing to that address, so it was created once more (one
draft exists). `htmlBody` anchors with the URL as visible text. No dashes in prose, no competitor named, no ML or
accuracy claim, no `/forecast-accuracy`, no campaign parameters. Openings and closings differ. No test drafts. Signed
"Steve". Voice matching not verified: the only recent sent outreach read was routine-drafted.

### Checked, not drafted

| Target | Reason |
|---|---|
| North Shore Surf Girls | Still verified and first in line; cap went to the two due follow-ups and the SC guide pitch |
| Isla Surf School (islasurfschool-charleston.com) | Already emailed 2026-06-29 (untracked, see row) |
| Carolina Salt (carolinasalt.com, Folly and IOP lessons) | Home and `/contact` 200, no email in the HTML. No-email guard |
| McKevlin's Surf Shop (mckevlins.com, Folly) | Home 200, no email on home; `/contact` and `/about` 404 |
| Salt Marsh Surf (saltmarshsurf.com, Isle of Palms) | Home 200, no email; contact paths 404 |
| Charleston Surf Co, Float Club Surf Co | Guessed domains did not resolve; real sites not found this run. Not verified, not rejected |

`host` timed out inside the sandbox for every domain this run; a curl 200 with a browser UA is the resolution evidence.

### Eligible for a follow-up, held

Rincón and Space Coast from 11-01 (next run); OCNJ Daily and Jersey Shore Online from 11-08. WA Sea Grant and
Surfrider national unchanged (no hook).

### Coverage gaps

None new. Rye, NH and Long Beach Island, NJ remain open.

## Run log — 2026-10-23 (3 drafts: Maui Now follow-up, OCNJ Daily, Jersey Shore Online)

Rotation: **week 4 → publications** (new outlets only). Digest `Brand-Vault/seo-audit/2026-10-23/OUTREACH-DIGEST.json`
(Node 22): 91 rows, **0 candidates**. Research went to NJ local news, matching the content routine's 10-20 **Pitch**
(`/learn/can-you-surf-in-new-jersey`, live on prod and in the sitemap).

### Gmail reconciliation (Step 0)

Drafts: 26, one page. **No unsent SEO drafts** before this run: 22 welcome drafts (10-23), the Android beta note
(10-22), one win-back (10-19), and the inbox owner's Monterey (10-08) and Sean (09-10) replies. `in:sent` since 10-15:
48 threads, one page. Inbound from every contacted outreach domain since 10-09: none. Bounces: none SEO.

| Finding | Correction |
|---|---|
| **PR Sea Grant follow-up SENT 2026-10-18 14:24 UTC** (this file still said unsent) | Row → `follow-up`, follow-up exhausted |
| Rincón and Space Coast sent 10-18 14:08 UTC, no reply | Unchanged; follow-ups eligible 2026-11-01 |
| Visit Carlsbad, Lost Coast Outpost: no reply | Follow-ups eligible 2026-10-30 |
| Ken Merrill: capecodsurfrider.org still zero `quiversurf`; `/surf-report` now 404 | Noted on his row; still inbox-owned |
| October | **7 sent**, 1 response (recounted from `in:sent`) |

### Drafted (3)

| Target | Email | Page(s) (200, in sitemap, embeds render) | Kind |
|---|---|---|---|
| Maui Now | newsdesk@mauinow.com | `hi/paia/hookipa` | the one permitted follow-up, threaded into the 10-04 original (19 days, no reply) |
| OCNJ Daily | news@fiderinews.com | Ocean City 7th Street, 1st Street Jetty; Sea Isle 12th Street Jetty | cold; hook is their 10-20 coastal flooding story |
| Jersey Shore Online | news@jerseyshoreonline.com | NJ guide; Ortley Beach, Seaside Park | cold; carries the 10-20 content Pitch |

Exact address searched in Drafts and `in:anywhere` (trash included) immediately before creation: no hits except the
Maui Now original. Created with `htmlBody` anchors whose text is the URL. Town hubs `/nj/ocean-city` and
`/nj/sea-isle-city` return 200 but are **not in the sitemap**, so only beach pages were linked. No dashes in prose, no
competitor, no ML/accuracy claim, no `/forecast-accuracy`, no campaign parameters. Openings, asks and closings differ.
No test drafts. Signed "Steve".

### Checked, not drafted

| Target | Reason |
|---|---|
| Sea Isle News (seaislenews.com) | Same Fideri inbox as OCNJ Daily; one pitch covers both |
| The Coast Star (thecoaststar.com → starnewsgroup.com, Manasquan) | Gravity Forms contact only; no email published. No-email guard |
| Asbury Park Sun (asburyparksun.com) | Home and about 200, no email found |
| Ocean City Sentinel (ocsentinel.com) | Home, contact and about 200, no email found |
| Surfrider Jersey Shore (chair@ verified again) | `/beach-replenishment` is beach-fill advocacy with no conditions or resource list; `/blue-water-task-force` 404. Still hold |

### Eligible for a follow-up, held

Visit Carlsbad and Lost Coast Outpost from 10-30; Rincón and Space Coast from 11-01. WA Sea Grant and Surfrider
national unchanged (no hook). Coastal-business rows from 08-18/08-25, Odyssey, Barefoot Surf: unchanged, no hook.

### Coverage gaps

None new. Rye, NH and Long Beach Island, NJ remain open (Jersey Shore Online's Southern Ocean Times covers LBI).

## Run log — 2026-10-17 (reconciliation only, 0 drafts)

Off-schedule Saturday firing, one day after the completed 10-16 run (which already covered 10-09 → 10-16). Gmail
reconciled: 11 drafts on one page, `in:sent` and inbox since 10-15 read.

- **Visit Carlsbad, Lost Coast Outpost:** both 10-16 drafts were sent 10-16 17:08 PT. Rows set `sent` 10-16.
  Follow-ups eligible from 10-30.
- **Still unsent (10-09):** PR Sea Grant follow-up, Surfrider Rincón, Surfrider Space Coast. Not stacked on.
- **Inbound since 10-15 from outreach domains:** none. Three replies arrived to welcome/feedback mail (inbox owner's lane;
  two already have reply drafts from it). Not touched here.
- **Maui Now follow-up:** eligible 10-18, so not yet due today. Next scheduled run (10-23) picks it up.
- **No new cold drafts:** this week's run already researched and drafted; a second batch a day later would double the
  weekly pace. No research repeated.

## Run log — 2026-10-16 (2 cold drafts: Visit Carlsbad, Lost Coast Outpost)

Rotation: **week 3 → coastal businesses.** Digest `Brand-Vault/seo-audit/2026-10-16/OUTREACH-DIGEST.json` (Node 22):
89 rows, **0 candidates**. Research went to the content routine's 10-13 **Pitch** (Carlsbad visitor guides, shops and
schools for the new `/learn/beginner-breaks-carlsbad`, live on prod) and to local coastal news.

**This file's 10-02 and 10-09 edits had been lost from the working tree.** They survived only in `stash@{0}`
("pre-one-surf-call-ranking 2026-10-11", another session's stash on `feat/regional-surf-seasons`). The committed copy
ends at 09-25. Restored this run with `git show stash@{0}:docs/seo/outreach-tracker.md`; the stash's base copy of this
file equals HEAD's, so nothing committed was overwritten. **Do not drop that stash until this file is committed.** No
10-09 receipt directory exists either.

### Gmail reconciliation (Step 0)

Drafts: 38, one page, no continuation. SEO drafts: the three from 10-09 (PR Sea Grant follow-up, Surfrider Rincón,
Surfrider Space Coast), **all still unsent**. Inbox-owned Monterey reply (10-08) still unsent. The other 32 are welcome,
win-back and SDSI/Springboard drafts belonging to other routines. Sent since 10-02: no SEO sends after 10-04. Inbound
from every contacted outreach domain since 10-08: none. Bounces: none SEO.

| Finding | Correction |
|---|---|
| Nothing changed since 10-09 | No row corrections needed |
| Ken Merrill links rechecked 10-16 (home, surf-report, hanging-ten-with-ken, surf-shops, uncached): **still zero `quiversurf`** | Still with the inbox owner; no Ken draft exists in Gmail |
| October | Still **2 sent**, 1 response; unsent SEO drafts now **5** |

### Drafted (2), both never contacted (Gmail `in:anywhere` + Drafts by exact address and domain: zero hits)

| Target | Email (on their own site) | Page(s) offered (200, in sitemap, embeds render) | Hook |
|---|---|---|---|
| Visit Carlsbad (tourism board) | maria@visitcarlsbad.com: Maria Riley, PR and Communications Manager (`/press-media/`) | `/ca/carlsbad` hub (Tamarack, Carlsbad State Beach, Ponto, Terramar), `/learn/beginner-breaks-carlsbad` | Their `/beaches/carlsbad-surf-report/` page walks through all four beaches but its only conditions widget is a third-party one for South Carlsbad State Beach |
| Lost Coast Outpost (Humboldt local news) | news@lostcoastoutpost.com ("news tips and editorial correspondence", `/about/`) | `/ca/mckinleyville/clam-beach-ca`, `/ca/samoa/samoa-dunes-surf-area-ca` | They repost NWS Eureka beach hazards statements on big swells (2025-01-09, 2025-10-01) and covered El Niño prep 2026-10-03. Offer: swell numbers before the next sneaker-wave warning |

Created with `htmlBody` anchors; Visit Carlsbad read back RAW: the HTML part shows the clean URL as visible text (href
wrapped by Gmail, as documented). **The `text/plain` alternative part carries the `google.com/url?q=` wrapper as text**,
so a plain-text-only mail client would see it. Signed "Steve". No dashes in prose, no competitor named, no ML/AI/accuracy
claim, no `/forecast-accuracy`, no campaign parameters. Openings, asks and closings differ. No test drafts. Third slot
left open: nothing else passed the gates.

### Checked, not drafted

| Target | Reason |
|---|---|
| SoCal Surf Lessons (socalsurflessons.com, North Carlsbad) | Wix site, no email anywhere in the HTML; no-email guard |
| Offshore Surf Shop (offshoresurfshop.com) | Only a `user@domain.com` template placeholder; no real email |
| Carlsbad Pipelines / California Surf Shop | Shopify sites, no email on home or contact page |
| Surf Ride Adventure Lounge (surfride.com, Cape Rey) | Placeholder email only |
| Cape Rey Carlsbad (Hilton) | Only generic hotel `info@`; not a content contact. Hold |
| Carlsbad Village Association | Only `farmersmarket@` published; wrong role |
| The Coast News (thecoastnews.com) | 403 to a browser UA on every page; unverifiable |
| Carlsbad Magazine | No response (connection failed) |
| Surfrider Maine `/learn`, `/beachaccess`; Humboldt `/marine-protected-areas` | Rechecked as last week's "best next candidates": no conditions or beach list to attach a page to. Hold |

### Eligible for a follow-up, held

Maui Now eligible 2026-10-18 (next run). WA Sea Grant and Surfrider national unchanged (no hook). Coastal-business
rows from 08-18/08-25, Odyssey, Barefoot Surf: unchanged, no hook.

### Coverage gaps

None new. Rye, NH and Long Beach Island, NJ remain open.

---

## Run log — 2026-10-09 (3 drafts: one Sea Grant follow-up, two Surfrider chapters)

Friday run; no 10-05 run happened (previous receipt is 10-02). Rotation: **week 2 → surf-bloggers**. Digest
`Brand-Vault/seo-audit/2026-10-09/OUTREACH-DIGEST.json`: 85 rows, **0 candidates**. The bloggers lane is still
exhausted (Ben Gravy's address unverified, Barefoot Surf 403, Kale Brock spent, Surf Simply inbox-owned), so research
went to Surfrider chapters, the kind that replied last week. Codex's 10-05 brief (`CLAUDE-OUTREACH-RESEARCH-BRIEF.md`)
offered one thing: a verified address for North Shore Surf Girls, re-verified here and recorded on its row.

### Gmail reconciliation (Step 0)

Drafts: 6, one page, none SEO (two inbox replies 10-09, the inbox owner's Monterey reply 10-08, SDSI, Springboard, one
welcome). Sent since 08-10 paged to exhaustion (two pages). Inbound from every contacted outreach domain over 30 days:
**one** (Monterey). Bounces: none SEO (one Google Groups bounce 10-05, unrelated).

| Finding | Correction |
|---|---|
| Both 10-02 drafts **went out 2026-10-04 16:45 PT** (Maui Now, Surfrider Monterey) | Rows → `sent`, now in a status table under New Sources |
| **Surfrider Monterey replied 2026-10-07.** Chair Peter Adame: "This is very cool… checking out the various forecasts for a potential surf this weekend." | Row → `responded`. The inbox owner holds the thread and drafted a reply 10-08 (unsent, already past its own one-day clock). Not touched here |
| **Ken Merrill's Quiver links are gone.** Every page of capecodsurfrider.org fetched uncached 10-09: zero `quiversurf` references. The Surf Report page is "Posted Sept 7th 2026" and links MagicSeaweed/Surfline for Cape Cod. Live 09-14 and 09-25, absent 10-09 | Row and metrics corrected. Ken replied on his thread, so a note to him belongs to the inbox owner; handed off, not drafted. The inbox state's "Placement and thank-you complete" is now wrong |
| October | **2 sent** (10-04), **1 response** (10-07), recounted from `in:sent` |

### Drafted (3)

| Target | Page(s) offered (200, in live sitemap, embed renders) | Kind | Why this one |
|---|---|---|---|
| Puerto Rico Sea Grant | `/pr/rincon` hub (Marías, Domes, Indicators, Sandy Beach, The Point at Sandy, Tres Palmas) | the one permitted follow-up, threaded into the 08-31 original | Their "Surfeando PR" map lists surf beaches with CARICOOS forecast links; a page per break fits beside it |
| Surfrider Rincón chapter | `/pr/rincon/tres-palmas`, `/pr/rincon/domes` | cold | Chapter was founded to create the Tres Palmas reserve and is campaigning for the stretch past Domes |
| Surfrider Space Coast chapter | `/fl/cocoa-beach/cocoa-beach-pier-cocoa-beach-fl` | cold | Beach Guardians volunteers each adopt a Brevard beach and document storms |

Each exact address was searched in Drafts and `in:anywhere` (trash included) immediately before creation: no draft to
any of them; the chapters have never been contacted; PR Sea Grant has exactly one prior send and no reply. Created with
`htmlBody` anchors; the PR Sea Grant create returned the original threadId and all three were read back. Signed "Steve"
per the routines contract. No dashes in prose, no ML/AI/spot-count/competitor claim, no `/forecast-accuracy`, no
campaign parameters, no reuse of the 08-31 email's "no strings" lines. Openings and closings all differ. No test drafts.
Draft IDs are in the private run state only.

### Eligible for a follow-up, held

- **Washington Sea Grant** (08-25) and **Surfrider national** (08-25): one send each, no reply. Both sites rechecked
  10-09; neither has a beach conditions or resource list to attach a page to (details on their rows). Held.
- **Maui Now** (10-04): eligible 2026-10-18.
- Coastal-business rows from 08-18/08-25, Odyssey, Barefoot Surf: unchanged, no hook.

### Checked, not drafted (Surfrider chapters, all 10-09; none has any Gmail history)

Every chapter below sits next to existing Quiver pages, so none is a coverage gap. The chapter sites share one template
(campaigns, Blue Water Task Force, Ocean Friendly Restaurants, volunteer); a draft needs a page-specific hook like the
three above, not just a `chair@` address.

| Chapter | Email on site | Nearby Quiver pages | Disposition |
|---|---|---|---|
| Humboldt | chair@humboldt.surfrider.org | Samoa, Clam Beach, four Trinidad breaks | hold; has a `/marine-protected-areas` page, best next candidate |
| Maine | chair@maine.surfrider.org | seven ME beaches (York, Ogunquit, Scarborough, Old Orchard) | hold; `/beachaccess` and `/learn` pages, good next candidate |
| Santa Barbara | chair@santabarbara.surfrider.org | Leadbetter, Mesa Lane, El Capitan | hold; no surf-facing page |
| North OC (newportbeach.surfrider.org redirects here) | chair@northoc.surfrider.org | Huntington and Newport pages | hold |
| Cape Fear | chair@capefear.surfrider.org | Wrightsville, Carolina Beach, Kure | hold |
| Jersey Shore | chair@jerseyshore.surfrider.org | Asbury Park, Belmar, Manasquan, Spring Lake… | hold; has `/beach-replenishment` and a BWTF page |
| Eastern Long Island | chair@easternli.surfrider.org | Ditch Plains, Turtle Cove, Main Beach | hold |
| South Jersey | chair@southjersey.surfrider.org | Ocean City, Sea Isle City, Cape May | hold |
| Long Beach (CA) | chair@longbeach.surfrider.org | 72nd Place, Seal Beach Pier | hold |
| Galveston | chair@galveston.surfrider.org | two Galveston piers, Crystal Beach, Surfside | hold |
| First Coast | vicechair@firstcoast.surfrider.org | Jacksonville Beach, Atlantic Beach, St Augustine | hold |
| Coos Bay | chair@coosbay.surfrider.org | Bastendorff, Sunset Bay, Bandon | hold |
| South Bay | info@southbay.surfrider.org (generic) | Manhattan, Hermosa, Redondo | hold |
| Massachusetts | chair@ma.surfrider.org | Lynn, Nantasket; Cape Cod is Ken's chapter | hold, overlaps Ken |
| Siuslaw | treasurer@ only | Florence South Jetty | not an editorial contact; no-email guard |
| Outer Banks, Ventura, Oahu, Kauai, Maui, Newport OR, Portland, San Diego, Ocean City MD, Delaware, NYC, Volusia/Flagler, Charleston, Grand Strand, Seattle, Olympia | **none published** (homepage 200, form or HubSpot contact only) | covered | no-email guard |
| Sebastian Inlet | site 502 | covered | unverifiable today |
| San Luis Obispo, Rhode Island, Virginia Beach, New Hampshire, Palm Beach, Texas Coastal Bend, Monterey Bay (guessed subdomains) | no DNS | | not real subdomains; find their actual sites before retrying |

### Coverage gaps

None new. Rye, NH and Long Beach Island, NJ remain open.

---

## Run log — 2026-10-02 (2 cold drafts, new targets only)

Week of 2026-09-28 directive (Steven, 09-25): new-target research and first emails only, **no follow-ups**.
Overdue Washington Sea Grant, Puerto Rico Sea Grant and Surfrider national follow-ups were not drafted.

### Gmail reconciliation (Step 0)

Drafts: 3, none SEO (SD Sport Innovators, Springboard, one welcome). Sent since 09-20 paged and read.
Inbound from contacted outreach domains since 09-24: none. Bounces: none SEO.

| Finding | Correction |
|---|---|
| The 09-25 follow-ups to Hans Hedemann, Ron Jon and Skudin **went out 09-26 ~08:43 PT** | Follow-ups exhausted for all three |
| September sends | 14 + 3 = **17 sent**, 16 delivered (recounted from `in:sent`) |

### Drafted (2), both never contacted (Gmail searched by domain, all folders, plus Drafts: zero hits)

| Target | Email (on their own site) | Slug (200, in sitemap, embed renders) | Hook |
|---|---|---|---|
| Maui Now (local news, PMG Hawaii) | newsdesk@mauinow.com (listed for News Tip and General Inquiry on `/contact`) | `hi/paia/hookipa` | Runs a Maui Surf Forecast section at `/surf/`; no per-break live page linked |
| Surfrider Monterey chapter | chair@monterey.surfrider.org (`/contact-us`: "Any inquiries can be emailed to") | `ca/monterey/del-monte-beach-monterey-ca` | Chapter volunteer Jeff White gives a weekday surf report on KRML 94.7 |

**Both drafts went out 2026-10-04 16:45 PT, and Surfrider Monterey replied 2026-10-07** (found in the 10-09 reconciliation; see that run log).

### Checked, not drafted

- **Surfrider Santa Cruz**: communications@santacruz.surfrider.org verified, Quiver has Pleasure Point, Cowell, 38th Ave. Their site is water quality (BWTF) and cleanups, lists no surf resources. No honest hook; revisit if a surf-facing page appears.
- **Surfrider San Diego**: only info@surfridersd.org (generic). Hold.
- **Sea Grant**: SC (info@scseagrant.org), Florida (fsg@ifas.ufl.edu), Maine (umseagrant@maine.edu), Delaware (rosemary@udel.edu, role unconfirmed): generic or unconfirmed roles, no resource page to attach to. California Sea Grant: only sioweb@ucsd.edu. Texas, NH, URI contact pages 404 or gmail address. Hold.
- **Santa Cruz Waves**: ceased publication. **Half Moon Bay Review**: only customerservice@coastsidenews.com, not editorial. **Outer Banks Voice**: site 403s a browser UA. Rejected.
- Sibling PMG outlets (Big Island Now, Kauai Now) deliberately not pitched alongside Maui Now.

### Coverage gaps

None new.

---

## Run log — 2026-09-25 12:10 PT (3 follow-up drafts, off-schedule)

Rotation: **week 4 → publications.** Digest `Brand-Vault/seo-audit/2026-09-25/OUTREACH-DIGEST.json`
(regenerated from this file, Node 22): 85 rows, **0 candidates**. The publication lane is exhausted:
every verified address has had its initial and follow-up, replied, or is rejected for cause. No new
publication was researched; the three-draft cap went to overdue follow-ups, which outrank cold outreach.

### Gmail reconciliation (Step 0)

Drafts: 12, one page, none SEO (welcome and inbox drafts only). Sent since 09-20: one page, 21 threads.
Inbound from every contacted outreach domain since 09-20: **none** (positive control on Ken / Oregon
Coast Today / Island Free Press returned all three). Bounces since 09-20: none.

| Finding | Correction |
|---|---|
| All three 09-21 follow-ups (Nor Cal Surf Shop, Shoreline OBX, Inn at Cocoa Beach) **went out 09-21 10:19 PT** | Notes updated; follow-up exhausted |
| The Coastal Review rewrite **went out 09-21 10:19 PT**; the superseded 08-31 draft is gone | Row → `follow-up`, exhausted |
| HPR and Stab drafts deleted by Steven (inbox owner, 09-23) | Nothing left on any hand-deletion list |
| September count said 10 | Recounted from `in:sent`: **14 sent, 13 delivered** |

### Drafted (3), each the one permitted follow-up, threaded into its original

| Target | Page offered (200, in live sitemap, embed renders) | Why this one |
|---|---|---|
| Hans Hedemann Surf School | `/hi/honolulu/waikiki-queens`, `/hi/honolulu/waikiki-canoes` | Their Oahu surf spots page describes Queens and Canoes with no conditions link |
| Ron Jon Surf School | `/fl/cocoa-beach/cocoa-beach-pier-cocoa-beach-fl` | The 09-07 email's visible link went out as a `google.com/url?q=` wrapper |
| Skudin Surf | `/embed/conditions/long-beach-long-beach-ny` | Their surf cam page has two cams and no swell, wind or tide |

Every recipient was rechecked immediately before creation: no draft, exactly one prior message, no
inbound. Created with `htmlBody` anchors; each create returned the original threadId.

### Eligible for a follow-up but not drafted

- **Barefoot Surf** (sent 09-07): the domain now redirects to `tutorials.barefootsurftravel.com`, which
  returns 403 to a browser UA, so there is no verifiable hook and the address cannot be re-confirmed.
  The 09-07 email carried no link. Low value; hold.
- Unchanged from 09-21 with no concrete hook: Surf N' Wear, Glide, Corolla Surf Shop, HSS Surf,
  Whalebone, Cape Hatteras Surf School, Padre Island, Safari Town, Cannon Beach Surf Lessons, Ho Stevie!,
  Odyssey Surf School.

### Warm leads / agreed links

- **Ken Merrill (capecodsurfrider.org):** both Quiver links still live 09-25. Not in GSC's linking-sites
  list (Claude backlink report, 09-24). Ahrefs credit check still **blocked**: newest per-domain export is
  2026-08-25 (`AUDIT-FRESHNESS.md`, 09-25).
- No outreach target has replied since 09-07.

### Coverage gaps

None new. Rye, NH and Long Beach Island, NJ remain open.

---

## Run log — 2026-09-21 09:10 PT (3 follow-up drafts)

Rotation: **week 3 → coastal businesses.** Digest `Brand-Vault/seo-audit/2026-09-21/OUTREACH-DIGEST.json`:
85 rows, **0 candidates**, 0 blocked on contact research. No new cold targets; the three-draft cap went
to overdue coastal-business follow-ups, each with a concrete, verified problem on the target's own site.

**The first digest run today read a stale tracker.** The primary `quiver` checkout was on
`fix/signup-intel-rating-required-benign`, whose copy of this file stops at 2026-08-31. The canonical
file lives on `fix/seo-outreach-digest-contact-guard` (commits `f9504beeb`, `b3a7c0b39`). This run
edited it in a worktree on that branch and regenerated the digest from it. Codex's 2026-09-21 research
brief and its audit copy of this file came from the same stale checkout (its digest showed 15
`drafted`); its "canonical tracker" claim is wrong for today.

### Gmail reconciliation (Step 0)

Drafts: 4 total, one page, no continuation. Sent since 09-13: one page (47 threads), exhausted.
Inbound from every contacted outreach domain since 09-13: **none** (positive control on the known
Ken / Oregon Coast Today / Island Free Press threads returned all three). Bounces since 09-13: none.

| Finding | Correction |
|---|---|
| UMass Lowell follow-up **went out 09-14 09:32 PT**; both 09-14 UML drafts are gone | → `follow-up`, exhausted |
| The Whatever Sportfishing duplicate draft was deleted unsent (one 09-14 send only) | Nothing left on the hand-deletion list |
| MagicSeaweed replacement table still said `drafted` for UML and Whatever | → `follow-up` |
| September count said 9 | Recounted from `in:sent`: 10 sent, 9 delivered |

### Drafted (3), each the one permitted follow-up, threaded into its original

| Target | Page offered (200, in live sitemap, embed renders) | Why this one |
|---|---|---|
| Nor Cal Surf Shop | `/ca/pacifica/linda-mar-pacifica-ca` | Their "Surf Report" nav link goes to MagicSeaweed Linda Mar, which 301s to Surfline |
| Shoreline OBX | `/nc/corolla/corolla-corolla-nc` | Their Corolla Surf Report page still shows October 2015 |
| The Inn at Cocoa Beach | `/embed/conditions/cocoa-beach-pier-cocoa-beach-fl` | Their webcam page carries no conditions at all |

Every recipient was rechecked immediately before creation: no draft, exactly one prior message, no
inbound. Created with `htmlBody` anchors; the Shoreline draft was read back RAW and shows the clean URL
as visible text (href wrapped by Gmail, as documented). No test drafts.

### Eligible for a follow-up but not drafted (cap of three)

No concrete hook found on the homepage this run: Surf N' Wear (site unreachable from curl), Glide,
Corolla Surf Shop (08-18); HSS Surf (08-20); Whalebone (unreachable), Skudin, Cape Hatteras Surf School,
Padre Island, Safari Town, Cannon Beach Surf Lessons (403) (08-25); Ho Stevie! (08-10). Hans Hedemann,
Ron Jon and Barefoot Surf became eligible today. Each still has exactly one delivered email (Gmail,
09-21). Skudin runs its own cam page (`/surf-cam`, a Surfer's View embed), the best hook for next time.

### Not drafted, with cause

- **Codex coastal research (Secret Spot, Freeline, Bird's Surf Shed):** not drafted; the cap went to
  follow-ups on people already contacted. **Bird's Surf Shed is not new:** Gmail shows a 2026-02-07 send
  to its `info@` address from Steven's personal account, with no row here. Treat it as contacted once.
  Secret Spot and Freeline have no Gmail history (searched by domain and every address on their
  contact pages, trash included). Freeline was offered a town hub (`/ca/santa-cruz`), not a beach page;
  pick a specific break before pitching. Secret Spot is Nags Head, where Whalebone and OBX Surf School
  were already pitched the same page.

### Warm leads / agreed links

- **Ken Merrill (capecodsurfrider.org):** both Quiver links still live 09-21. The Ahrefs credit check is
  blocked: no referring-domain export newer than 2026-08-25 exists.
- Inbox-owned drafts (Hawaii Public Radio, Stab, both 08-31) remain unsent; Coastal Review's 08-31
  follow-up draft remains unsent and still needs Steven's rewrite or deletion.

### Coverage gaps

None new. Rye, NH and Long Beach Island, NJ remain open.

---

## Run log — 2026-09-14 09:20 PT (3 follow-up drafts)

Rotation: **week 2 → surf-bloggers.** Digest `Brand-Vault/seo-audit/2026-09-14/OUTREACH-DIGEST.json`:
82 rows, **0 candidates**, 1 blocked on contact research (Ben Gravy). The Codex brief for 09-14
agrees nothing new is ready. The bloggers category is exhausted: Kale Brock's follow-up is spent,
Surf Simply belongs to the inbox owner, Barefoot Surf's follow-up is not due until 09-21, and Ben
Gravy turns out to have been emailed in July (below). No new blogger research was done. The
three-draft cap went to eligible follow-ups, each with a verified, still-broken page to fix, which
rank above cold research.

### Gmail reconciliation (Step 0)

Drafts: every page read (one page, no continuation token). Sent: `in:sent newer_than:60d`
(welcome subjects excluded) paged to exhaustion (3 pages), plus a July recount. Inbound from every
contacted outreach domain over 30 days: only the three known threads (Ken Merrill, Oregon Coast
Today, Island Free Press). Bounces over 21 days: one.

| Finding | Correction |
|---|---|
| **Ken Merrill's links are live.** capecodsurfrider.org carries both Cape Cod pages. The first agreed link outreach has ever collected. | Row updated; the Sites-wrapped hrefs are flagged for the 09-21 backlink check |
| OBX Surf School and Rincon Surf School follow-ups **went out 09-08 19:03 PT** | `follow-up drafted` → `follow-up`, exhausted |
| The Oregon Surf Adventures follow-up **bounced** (`550`, recipient rejected) | → `bounced`; address dead. Handed over by the inbox owner |
| The Surf Simply and Oregon Coast Today 09-07 reply drafts were **deleted unsent**, including the duplicates flagged for hand deletion | Rows corrected. Both threads are inbox-owned `waiting_for_contact` |
| The duplicate Ken draft and both `[TEST - delete me]` drafts are gone | Nothing left on last week's hand-deletion list |
| **Ben Gravy was emailed 2026-07-08** (address of unverified origin) and had no row | `queued` → `sent` |
| **Surf Diva had a fourth email** (07-08) | Row corrected |
| **BeachGrit (07-28) and a first Eos pitch (07-28, news@eos.org)** were never recorded | Rows annotated; Eos follow-up now exhausted |
| **Coastal Review's "follow-up 2026-08-24" never went out.** The thread holds only the 06-23 pitch; the follow-up is the 08-31 draft, still unsent | → `sent` 2026-06-23, follow-up drafted and unsent |
| July was recorded as 4 sends; Gmail shows at least 9 | Metrics recounted |
| Rows said "set `declined` if silent by …" | Per the current routine, silence after the one follow-up keeps its sent status with "follow-up exhausted; no response"; `declined` is for explicit refusals. Applied to Surf Diva, Pacific, Corky Carroll's, Cleanline, Kale Brock, Moment |
| **Status cells the digest cannot read.** `buildRow` maps any value outside its status set to `queued`, so `sent 2026-08-31`, `follow-up drafted` and (briefly, this run) `bounced` all parsed as queued | Every Status cell set to a canonical value, dates moved to Notes; hard bounce recorded as `rejected`; rule added under the Status Legend. These rows sit in category `other`, which never rotates, so no one was re-offered, but the counts were wrong |

### Drafted (3), each the one permitted follow-up, threaded into its 08-31 original

| Target | Page offered (200, in live sitemap) | Why this one |
|---|---|---|
| UMass Lowell Outdoor Adventure | `/nh/hampton/hampton-beach-hampton-nh`, `/ri/narragansett/narragansett-town-beach-narragansett-ri` | `.edu`. `surfing.aspx` still links both MagicSeaweed pages, which now forward to Surfline: the same swap Ken made |
| Whatever Sportfishing | `/embed/conditions/cape-hatteras-lighthouse-buxton-nc` (embed 200, renders) | Their `/magicseaweed` page still iframes the dead MSW chart; the embed is a drop-in iframe src |
| NJ Sea Grant Consortium | `/nj/asbury-park/asbury-park-asbury-park-nj` (embed renders) | `.org`. Their `/ripcurrents/` page links the NWS surf zone forecast and no per-beach resource. NJ coverage is now 28 beaches across 15 towns |

Voice: signed "Steve", matching the routines contract and Steve's own 09-10 note on the Ken thread.
One ask each, no dashes in prose, no ML/AI/accuracy/competitor-superiority claim, no
`/forecast-accuracy`, bare URLs. No opening or closing is shared across the three.

**One wording flaw, left for Steven:** the UML draft names `magicseaweed.com` in plain text and Gmail
autolinked it (as `http://`). Harmless, but if unwanted, change it to "MagicSeaweed" in Gmail before
sending. An edit in Gmail keeps the thread; the connector's `update_draft` would detach it.

### Eligible for a follow-up but not drafted (cap of three)

Nor Cal Surf Shop and Puerto Rico Sea Grant (08-31); Odyssey (08-31, skipped: nothing concrete to
swap); UW Sea Grant and Surfrider national (08-25); Whalebone, Skudin, Cape Hatteras Surf School,
Padre Island, Safari Town, Cannon Beach Surf Lessons (08-24 PT); HSS Surf (08-20); Surf N' Wear, Glide,
Corolla, Inn at Cocoa Beach (08-18); Shoreline OBX and Ho Stevie! (08-10). Next week is week 3
(coastal businesses), where most of these sit. **Before drafting any of them, confirm in Gmail that no
follow-up already went out:** this run found five untracked sends.

### Addendum 09:40 PT: wrapped links, and two follow-ups already sent

Steven asked for the `google.com/url` text to be stripped from the drafts. The raw MIME showed the
wrapper was in the **visible** link text, not just the href. The plain `body` path does that; see the
correction in the URL section above.

- **NJ Sea Grant and Whatever Sportfishing had already gone out at 09:28 PT**, before the clean
  replacements existed, both with wrapped visible links. They cannot be recalled, and the links still
  land correctly. There is one send each: no duplicate.
- **UMass Lowell was not yet sent.** A replacement was created at 09:30 PT with `htmlBody` anchors
  (clean visible links, "MagicSeaweed" instead of an autolinked domain). The 09:18 PT draft is
  superseded.
- **Hand deletion needed**, because the connector has no trash permission (confirmed again today): the
  superseded UML draft (09:18 PT) and the Whatever Sportfishing replacement (09:31 PT). The second is
  now a duplicate of a sent email, so **do not send it**. The NJ replacement is already gone.

### Coverage gaps

- **Rye, NH**: no page (new, logged above).
- **Long Beach Island, NJ**: still open.

---

## Run log — 2026-09-07 20:20 PT (3 drafts — backlog stop removed by Steven)

**Steven removed the backlog stop.** The rule that three unsent SEO drafts block new cold drafts is
struck from `~/.claude/scheduled-tasks/weekly-seo-outreach/SKILL.md` (Step 4 bullet and the Limits
section). It had blocked three consecutive runs while eligible follow-ups went undrafted for weeks
and the Drafts folder never cleared. A standing backlog is now **reported, not treated as a stop.**

What did *not* change, and still binds absolutely: never stack a second draft on an unsent one to the
same address, and never exceed one follow-up per target, ever.

### Drafted

| Target | Beach page (200 + renders, this run) | Thread |
|---|---|---|
| OBX Surf School | `https://www.quiversurf.app/nc/nags-head/nags-head-nags-head-nc` | replied into the 08-03 thread |
| Oregon Surf Adventures | `https://www.quiversurf.app/or/seaside/seaside-cove-oregon-seaside-or` | replied into the 08-03 thread |
| Rincon Surf School | `https://www.quiversurf.app/pr/rincon` | replied into the 08-03 thread |

All three are the one permitted follow-up to an unanswered 08-03 email, threaded into the original
conversation rather than sent as a fresh cold mail. Each was written to its own recipient: OBX opens
on a correction (the 08-03 mail handed Chris a bare `/embed/conditions/` frame), Oregon Surf
Adventures opens on the beach and closes by saying it is the last time, Rincón opens on the fact that
Quiver covers six of their breaks rather than the single one pitched. No opening or closing is shared.

### Skipped, with cause

- **Moment Surf Co** — not eligible. Gmail shows sends on **2026-06-29 and 2026-08-03**; the 08-03
  mail was already the one permitted follow-up. The row claimed a single 08-03 contact. Corrected.
- The five `blockedOnContactResearch` surf-school rows — no verified email, all previously rejected
  for cause, nothing about them has changed.
- The six existing unsent drafts (Ken Merrill, Surf Simply ×2, Oregon Coast Today ×2, Coastal
  Review, Hawaii Public Radio, Stab) — reported below, not stacked on.

### A row that was wrong in two ways

Oregon Surf Adventures was recorded against `pacific-city-cape-kiwanda`. The 08-03 email actually
used `seaside-cove-oregon-seaside-or`, and oregonsurfadventures.com names **Seaside five times and
no other town at all.** Had the row been trusted, this follow-up would have pitched a beach roughly
70 miles down the coast in a different town: the Cleanline mistake, again. The row carried a standing
warning to confirm the town from their own site, and that warning is what caught it.

### The retraction question — settled, do not re-raise

All four 08-03 emails linked `/forecast-accuracy`, and the OBX and Oregon Surf Adventures ones stated
**"Quiver's wave-height error is 55% lower than the NOAA baseline."** That claim is unsupportable and
that page was pulled from outreach for exactly this reason. The three follow-ups drafted tonight do
not repeat it.

**Steven's call, 2026-09-07: do not retract it.** The drafts stand exactly as written. A retraction
is not owed to a cold recipient who never engaged, and rewriting would have cost three fresh drafts
plus three hand deletions for no return.

This closes the question for the 08-03 batch. **A future run must not re-open it, redraft these three,
or append a correction to any of them.** The rule that still binds is forward looking: no new copy
may claim ML, AI, a spot count, or superiority over a named competitor, and no draft may link
`/forecast-accuracy`. Correcting a claim inside a *live* conversation, as the Surf Simply reply did
on 2026-09-07, remains right; chasing down cold sends to retract old copy does not.

### Verification run before drafting

DNS and homepage for all four domains (obxsurfschool.com 403 to automated requests, known and
recorded; the other three 200). Beach pages 200. `/embed/conditions/<slug>` 200 **and** body grepped
for "No conditions available" — all render. Slugs taken from the live sitemap, 1,787 URLs. Gmail
re-checked for each exact address immediately before creation: zero existing drafts, exactly one
prior send each, no inbound reply. All three creates read back after the fact and confirmed on the
correct thread with clean visible URLs.

---

## Run log — 2026-09-07 09:00 PT (0 drafts — reconciliation only)

The scheduled Monday 09:00 run. **A full manual run of this same routine had already executed at
~06:41–06:46 PT and committed its tracker update as `c0fa2bfd8`.** This run did not repeat it; it
reconciled the ~2.5 hours of Gmail activity that the commit could not have seen, and created nothing.

**No drafts were created.** Three independent reasons, any one of which is disqualifying:

1. **Backlog stop (Step 4).** Eight unsent SEO outreach drafts across six targets are sitting in
   Drafts — Ken Merrill, Surf Simply ×2, Oregon Coast Today ×2, Coastal Review, Hawaii Public Radio,
   Stab. The ownership contract caps this at three.
2. **The rotation category is empty.** Week 1 → surf-schools. The digest offered exactly one
   draftable candidate, Ron Jon Surf School, **and it was sent at 07:10 PT.** The remaining five are
   all `blockedOnContactResearch` and all five were already researched and rejected for cause.
3. **Warm replies are not this routine's to draft.** Per `.quiver/CLAUDE-ROUTINES.md`, incoming
   replies belong to the daily inbox heartbeat. Oregon Coast Today's 09-04 reply already has a draft
   from the 06:46 run; nothing was stacked on it.

### What Gmail showed that the 06:46 commit could not

| Finding | Detail |
|---|---|
| **Ken Merrill was sent, then re-drafted** | The links went out **06:52:39 PT** — the pre-rewrite copy ("Long overdue on my end… that's on me, not you"). A rewritten draft was then created at **06:55:03 PT**, after the send. The agreed link is collected; **the surviving draft is a duplicate.** |
| **Surf Simply has two drafts on one thread** | 06:44 PT (pre-rewrite) and 06:55 PT (rewrite). Both unsent. |
| **Oregon Coast Today has two drafts on two threads** | 06:54 PT landed on a brand-new thread `1a07c25e7b590dc0`; 06:55 PT is correctly on `1a0368fec83cd33d`. This is the documented `update_draft` threading-detach failure, caught in the wild. Identical bodies. |
| **Four outreach emails went out this morning** | Barefoot Surf 06:35, Hans Hedemann 06:35, Ken Merrill 06:52, Ron Jon 07:10. Three of those rows were still `drafted` here. |
| **A fourth consecutive metrics drift** | August was recorded as 34. Gmail shows **43**: the 08-31 recount was written before that morning's own 9-send batch went out (NJ Sea Grant, Whatever Sportfishing, UMass Lowell, Kale Brock follow-up, PR Sea Grant, Oregon Coast Today, Island Free Press, Odyssey, Nor Cal). Nine rows were still `drafted` here as a result. |

### Verified this run

- `https://www.quiversurf.app/ma/eastham/coast-guard-beach-eastham-ma` → 200
- `https://www.quiversurf.app/ma/orleans/nauset-beach-orleans-ma` → 200
- `https://www.quiversurf.app/tide/lincoln-city` → 200
- `capecodsurfrider.org` → 200, **0 `quiversurf` references, 1 `surfline` link.** Ken's email is
  hours old, so this is the expected baseline, not a failure. Re-check 2026-09-21.
- Inbound mail since 09-04: **no new outreach replies.** The two September replies (Oregon Coast
  Today intrigued, Island Free Press passed) are both already recorded.

### Needs Steven — hand deletion

The Gmail connector has no trash permission. Three drafts must be deleted by hand, and **none of
them may be sent**:

| Draft | Why |
|---|---|
| Ken Merrill rewrite (06:55 PT) | The email already went at 06:52. Sending this repeats the same two links. |
| Surf Simply original (06:44 PT) | Superseded by the 06:55 rewrite on the same thread. Carries the "nudge rather than a pitch" / "no expectation of a mention" copy the voice rules forbid. |
| Oregon Coast Today copy on the detached thread (06:54 PT) | Off the real conversation. Sending it starts a second thread with Gretchen. |

Also still present from 08-24: the two `[TEST - delete me]` drafts to `stcha0004@gmail.com`.

**No coverage gaps found this run** — no new beach was named, so none could be substituted. Long
Beach Island, NJ remains open and unfixed.

### First thing for the next run with a clear Drafts folder

The four untracked 08-03 follow-ups — OBX Surf School, Moment Surf Co, Oregon Surf Adventures,
Rincon Surf School — are all months past the 14-day mark and sit in the surf-schools rotation. One
follow-up each, then `declined`. They have been deferred by the backlog stop three runs running.

---

## Run log — 2026-09-07 (4 drafts — warm leads first)

Rotation: week 1 → surf-schools. Digest at `Brand-Vault/seo-audit/2026-09-07/OUTREACH-DIGEST.json`.
82 rows, **1 draftable candidate, 5 blocked on contact research** — the digest now separates the two
(see the fix below), so the candidate count finally means what it says.

**The 08-31 backlog cleared.** Steven sent the batch on 08-31 and 09-07. Only three outreach drafts
remain unsent — Stab, Hawaii Public Radio, Coastal Review — all warm-lead replies that predate this
run, so they were left alone rather than stacked on.

**The two defective 08-31 drafts were rewritten before sending, not sent as generated.** Gmail shows
Nor Cal Surf Shop went out 08-31 as "Free Linda Mar conditions page, if it's useful to you" and Hans
Hedemann went out 09-07 as "Free Waikiki Beach conditions page, and a thought about your cam" — the
cam angle the row had always asked for. Neither carries the ML claim. That decision is closed.

**Two replies arrived and both were actioned this run:**

- **Oregon Coast Today** (09-04) — publisher evaluating it for the regular format, *"similar to the
  tide table… we are both intrigued."* Replied to, pointing at `/tide/lincoln-city` as the nearest
  existing analogue and offering a weekly summary they can paste into their own layout.
- **Island Free Press** (09-02) — polite pass. Row set to `declined`, closed.

Drafted this run, in expected-value order: **Ken Merrill** (already agreed, ~4 months uncollected,
and the previous draft turned out to have been deleted rather than sent), **Oregon Coast Today**
(hottest live lead), **Surf Simply** (warm reply unanswered 58 days), **Ron Jon Surf School** (the
rotation's only draftable row; own cam, verified email, no prior contact).

Every URL used was re-verified 200 this run, and the Cocoa Beach Pier embed was checked for the
"No conditions available" body, not just its status code.

**Two digest bugs fixed this run** (`lib/seo/agent-workflow/outreach-digest.ts`):

1. **`contact` was read with an exact header match.** The live surf-school tables head that column
   "Contact channel (verified)", which normalizes to `contactchannelverified` and never matched
   `contact` — so **every surf-school row parsed as having no email at all**, and
   `requiresContactResearch` was reported `true` even for rows with a perfectly good address. The
   beach column had already been given a prefix match for exactly this reason; the contact column
   had not. Now uses the same prefix match.
2. **The no-email guard is enforced in the digest, not just in prose.** Queued rows without a
   verified email are routed to a new `blockedOnContactResearch` list instead of being offered as
   candidates, and `missing` says so when a category has none left that are draftable.

Bug 1 mattered more than bug 2: fixing the guard alone would have suppressed every surf-school row,
including Ron Jon. The guard is only safe because the parser now sees the addresses.

**Node:** `yarn seo:outreach-digest` needs Node 22 on `PATH` (repo `.nvmrc` says `22`); the default
`node` here is v14 and yarn refuses on the `engines` check before the script ever runs.

---

## Run log — 2026-08-31 (0 drafts — backlog stop + category exhausted)

Rotation: `buildOutreachDigest` reported **week 1 → surf-schools**. Digest written to
`Brand-Vault/seo-audit/2026-08-31/OUTREACH-DIGEST.json`. 78 rows, 3 candidates.

**No drafts were created.** Two independent reasons, either of which alone is disqualifying:

1. **Backlog stop (Step 4).** 15 unsent outreach drafts are already in Drafts, from 08-20, 08-25 and
   08-31. The routine treats a standing backlog as a stop signal for the whole run.
2. **The category is exhausted.** All 3 surf-schools candidates the digest offered are flagged
   `requiresContactResearch` and all 3 were already investigated and documented here as unusable:
   Santa Cruz Surf School (JS-rendered site, no address in raw HTML), North Shore Surf Girls
   (phone/contact form only), Hawaiian Surfing Adventures (phone only). Nothing about them has
   changed, so no research time was spent re-deriving the same rejections. Per Step 3, five usable
   rows is a trigger for research, not a quota for drafts — so this run drafted nothing rather than
   manufacturing targets.

**The digest re-offers rejected rows.** It selects on `status`, and these rows are `queued` because
the no-email guard holds them there. That is working as designed, but it means the digest's candidate
count overstates what is actually draftable — 3 candidates, 0 draftable. Worth teaching the digest to
read the no-email guard so a future run isn't re-tempted.

**Node trap hit again.** `yarn seo:outreach-digest` fails with
`The engine "node" is incompatible ... Expected >=22.0.0 <23.0.0. Got 14.19.3` unless Node 22 is on
`PATH` first. Prepend a v22 bin dir before running.

**Digest re-run after the template fix**, with Node 22 on `PATH`. It now emits real beach names and
no ML claim — end-to-end confirmation, not just a green unit test:

| Row | Subject before (05:08) | Subject after |
|---|---|---|
| Santa Cruz Surf School | Free ML surf forecasts for your your local breaks crew | Free surf forecasts for Steamer Lane Santa Cruz |
| North Shore Surf Girls | Free ML surf forecasts for your your local breaks crew | Free surf forecasts for Haleiwa |
| Hawaiian Surfing Adventures | Free ML surf forecasts for your your local breaks crew | Free surf forecasts for Hanalei Bay Kauai |

Row count moved 78 → 82 and `sent` 16 → 20 with the four recovered 08-03 rows.

**Third finding, from the same Gmail diff: an entire 2026-08-03 batch of 7 sends was uncounted, and
four of those targets had no row at all.** Recorded under "Untracked 08-03 sends". All four are
past the 14-day follow-up mark and sit in this week's own rotation category, so the backlog stop is
the only thing holding them — they are the first thing to draft once Drafts is clear.

**No coverage gaps found this run.** Every beach named in a repaired draft or a recovered row
resolved to a live slug in the sitemap and rendered conditions; no proximity substitution was
needed. The Long Beach Island, NJ gap logged on 08-24 is still open and still unfixed.

Also still sitting in Drafts: **two throwaway test drafts** from the 08-24 URL experiment
(`[TEST - delete me]` and `[TEST 2 - delete me]`, both to stcha0004@gmail.com). The Gmail connector
has no trash permission, so Steven has to delete them by hand.

---

## Run log — 2026-08-25 (validation re-run, 0 drafts)

The routine was re-run the same day to test the rewritten process. **It created zero drafts, which
is the correct outcome**, and Step 0 caught real drift: between the two runs Steven sent 20 messages,
including 12 outreach emails.

Newly sent 2026-08-25 and reconciled above: Eos; The Inertia and Outside Online follow-ups; the six
2026-08-20 shop/school drafts; Cleanline's third email; and second follow-ups to Surf Diva, Pacific
Surf School and Corky Carroll's.

**Two rows are now past the routine's contact ceiling.** The three CA schools have had three emails
each, and Cleanline three in fifteen days. Those were flagged for deletion on 08-24 and sent instead.
Not a process failure — Steven's call — but the rows are marked so no future run adds a fourth.

Still unsent and waiting: the Stab and Hawaii Public Radio warm replies, the Coastal Review follow-up,
Ken Merrill's link handoff, and all six new-source drafts.

### Gap this re-run exposed

`buildOutreachDigest` re-offers rows that have already been investigated and rejected. On 2026-08-25
it surfaced Adventure Journal, Weatherwise and REI Co-op Journal as this week's only publication
candidates — all three were researched and rejected on 08-24 with reasons recorded below. The digest
reads `status`, and "rejected for cause" is not a status, so they will resurface every week 4 forever.

**Fix:** add a `rejected` status to the legend and to `buildOutreachDigest`'s filter, and move those
three rows to it. Until that lands, a run must check the rejection tables before researching a
candidate. Logged as a follow-up, not fixed here — this run was a process test, not a code change.

---

## New Sources — researched and verified 2026-08-24

> Every row below was verified this run: DNS resolves, homepage 200, a **real email confirmed on the
> target's own site** (Cloudflare `data-cfemail` and HTML-entity `mailto:` decoded), and where a beach
> is named, `embed/conditions/<slug>` returned 200 **and** the body did not contain
> "No conditions available". Slugs were taken from the live sitemap (338 beach pages), not from memory.

### Drafted 2026-08-24

| Target | Type | Contact (verified, role confirmed) | Beach slug (200 + renders) | Status | Why this one |
|--------|------|-----------------------------------|---------------------------|--------|--------------|
| Island Free Press | Local news, Hatteras & Ocracoke NC | donna@islandfreepress.org, cc joy@islandfreepress.org | `cape-hatteras-lighthouse-buxton-nc`, `s-turns-rodanthe-nc` | declined | Their entire coverage area is Hatteras Island, where Quiver has Buxton, Rodanthe, Nags Head, Kill Devil Hills, Corolla. Closest geographic fit in the file. **Sent 2026-08-31; Donna Barnett replied 2026-09-02 declining politely** ("we'll pass for now"). Closed — do not contact again. |
| Oregon Coast Today | Local news, Central OR coast | gammerman@oregoncoasttoday.com — **Gretchen Ammerman, editor** (confirmed on their About page) | `nelscott-reef-lincoln-city-or` | responded | Based in Lincoln City; Quiver has Nelscott Reef there plus 15 other OR towns. Publisher Patrick Alexander is at palexander@oregoncoasttoday.com if the editor doesn't bite. **Sent 2026-08-31. Gretchen replied 2026-09-04: her publisher is evaluating it for the regular format, "similar to the tide table — we are both intrigued."** This is the warmest lead in the file. **Reply drafted 2026-09-07** pointing at `/tide/lincoln-city` as the closest existing analogue to that format and offering a short weekly swell/wind/tide summary they can drop into their own layout, free and uncredited. Do not let this one go quiet like the last three. **Two reply drafts exist.** Keep `1a0368fec83cd33d` (the real conversation thread); the 06:54 PT copy landed on a *new* thread `1a07c25e7b590dc0` — the `update_draft` threading-detach failure — and **must be deleted by hand.** Bodies are identical. `https://www.quiversurf.app/tide/lincoln-city` re-verified 200 in the 09:00 run. Still unsent as of 2026-09-07 09:00 PT. **2026-09-14: both reply drafts are gone, deleted unsent.** No send on the thread after Gretchen's 09-04 note ("I'll keep you posted"). The inbox owner holds it as `waiting_for_contact` and will not regenerate the reply; this routine does not draft to it. |
| Surfrider Foundation (national) | NGO / media | media@surfrider.org | n/a | sent | High-authority `.org`. See the Cape Cod chapter row below — chapter-level is where the links actually live. Sent 2026-08-25; follow-up eligible since 09-08; **held 2026-10-09**: `media@` is a press address and surfrider.org has no resource list to attach to. Chapter-level outreach replaced it: Monterey (sent 10-04, **replied 10-07**), Rincón and Space Coast (drafted 10-09). |
| Puerto Rico Sea Grant (UPRM) | `.edu` research/extension | seagrant@uprm.edu | `tres-palmas` (Rincón) | follow-up | Sent 2026-08-31. Quiver has 19 PR beaches across 8 towns. Tres Palmas is a designated marine reserve — squarely Sea Grant's subject matter, not a commercial pitch. **2026-10-09: follow-up drafted** into the 08-31 thread (the one permitted; Gmail shows exactly one prior send, no reply, no draft). Hook: their "Surfeando PR" surf-beach map (seagrantpr.org, Dec 2023, Spanish and English pages, both 200) lists surf beaches with CARICOOS forecast links; the draft offers the `/pr/rincon` hub (six breaks, 200, embeds render) to sit alongside. **Follow-up SENT 2026-10-18 14:24 UTC** (Gmail, 10-23 reconciliation; thread has exactly 2 sends, no reply). Follow-up exhausted; do not contact again. |
| NJ Sea Grant Consortium | `.org` research/extension | skreisler@njseagrant.org — **Samantha Kreisler, Director of Communications** (confirmed on their staff page) | `asbury-park-asbury-park-nj` | follow-up | Sent 2026-08-31; **follow-up SENT 2026-09-14 09:28 PT**, with its visible link as Gmail's `google.com/url?q=` wrapper (lands correctly). Exactly one 09-14 send on the thread; the clean replacement draft was removed unsent. 26 NJ beaches across 13 towns at send time; **28 across 15** in the 09-14 sitemap. The 09-14 follow-up points at their `/ripcurrents/` page, which links the NWS surf zone forecast but no per-beach resource. Follow-up exhausted after it. They publish rip-current and coastal-safety material. |
| Washington Sea Grant (UW) | `.edu` research/extension | seagrant@uw.edu | `westport-beach` | sent | Sent 2026-08-25. 13 WA beaches. Westport is the state's main surf town. Follow-up eligible since 09-08; **held 2026-10-09**: waseagrant.uw.edu (now the canonical host) rechecked, programs are coastal hazards, king tides, tsunami preparedness and sea-level rise; no beach conditions or resource list to attach a page to. Same reason Barefoot Surf was held 09-25.  **2026-11-27: follow-up held again.** Allowed category, one follow-up left. Their own king tides calendar already lists the Westport highs for Dec 22 to 26 and Jan 20 to 24 (times and heights), so a tide table gives them nothing to publish. |

### Added 2026-10-02 through 2026-11-13 (local news, tourism, Surfrider chapters, SC surf schools, King Tides Project)

| Target | Type | Contact (verified on their own site) | Beach slug (200 + renders) | Status | Date | Notes |
|--------|------|--------------------------------------|----------------------------|--------|------|-------|
| Maui Now (PMG Hawaii) | Local news, Maui | newsdesk@mauinow.com | `hookipa` (Paia) | follow-up | 2026-10-25 | Drafted 10-02, **sent 2026-10-04 16:45 PT**. Runs a Maui Surf Forecast section at `/surf/`. No reply through 10-23. Follow-up drafted 10-23, **sent 2026-10-25 07:05 PT**. No reply through 10-30. Follow-up exhausted; do not contact again unless they reply. |
| Surfrider Foundation Monterey chapter | `.org` chapter | chair@monterey.surfrider.org | `del-monte-beach-monterey-ca` | responded | 2026-10-07 | Drafted 10-02, **sent 2026-10-04 16:45 PT**. Chair Peter Adame **replied 2026-10-07**: "This is very cool… checking out the various forecasts for a potential surf this weekend." No link ask was made; the email asked him to pass the page to Jeff White for the KRML report. **Inbox-owned** from here: a reply draft exists (10-08, unsent). This routine does not draft to it.  **2026-11-27: still unanswered.** The thread ends at Peter Adame's 10-07 reply (51 days); the 10-08 inbox-owned reply draft is not in Drafts and was not sent. Reported as `[SEND EMAIL] OVERDUE`. Still inbox-owned; not drafted here. **2026-12-04: still unanswered, 58 days.** No inbox-owner draft in Drafts. `[SEND EMAIL] OVERDUE` again. |
| Surfrider Foundation Rincón chapter | `.org` chapter, Puerto Rico | chair@rincon.surfrider.org (`/about`) | `tres-palmas`, `domes` (`/pr/rincon` hub, six breaks) | follow-up | 2026-11-06 | Never contacted (Gmail by address and domain, trash included: zero). Their About page: chapter formed 2001 to create the Reserva Marina Tres Palmas; current goal a natural reserve "beginning at Little Malibu and going past Domes". Draft shares the Tres Palmas and Domes pages and asks for a pass-along to whoever runs the site. **Sent 2026-10-18; no reply through 11-06. Follow-up drafted 2026-11-06** into the 10-18 thread (the one permitted): the `/pr/rincon` hub. A first version claimed a "clean link" fix and was superseded the same run; delete the 10:37Z draft by hand. **Follow-up SENT 2026-11-06 06:12 PT** (the corrected 10:39Z draft). The superseded 10:37Z draft is gone from Drafts and was not sent (thread has two messages). No reply through 11-13. Follow-up exhausted. |
| Surfrider Foundation Space Coast chapter | `.org` chapter, Brevard County FL | chair@spacecoast.surfrider.org (`/about`, `/beach-guardians`; a named program lead's address is also on `/beach-guardians`) | `cocoa-beach-pier-cocoa-beach-fl` (nine Brevard pages: Cocoa Beach ×2, Cherie Down Park, Indialantic, Satellite Beach ×3, Sebastian Inlet, Spanish House) | follow-up | 2026-11-06 | Never contacted. Their Beach Guardians program: volunteers each adopt a Brevard beach for monthly/quarterly cleanups, habitat monitoring and "extreme weather event documentation". Draft offers the Cocoa Beach Pier page as a resource for that page. **Sent 2026-10-18; no reply through 11-06. Follow-up drafted 2026-11-06** into the 10-18 thread (the one permitted): adds Satellite Beach. A first version claimed a "clean link" fix and was superseded the same run; delete the 10:37Z draft by hand. Ron Jon, the Inn at Cocoa Beach and Cocoa Beach Surf School are separate organisations already in this file. **TWO follow-ups SENT 2026-11-06**, 17 s apart: 06:12:31 PT the corrected draft, then 06:12:48 PT the **superseded** draft whose first line falsely says the last link "came through as a Google redirect". One over the limit. No reply through 11-13. Follow-up exhausted; do not contact again. **Settled 2026-11-13 (Steven): no correction. Do not re-raise or draft one.** |
| Visit Carlsbad | Tourism board, Carlsbad CA | maria@visitcarlsbad.com (Maria Riley, PR and Communications Manager, `/press-media/`) | `/ca/carlsbad` hub; `/learn/beginner-breaks-carlsbad` | follow-up | 2026-11-06 | Never contacted. Their Weather & Surf Report page lists Tamarack, State Beach, Ponto and Terramar but embeds only a third-party South Carlsbad widget. Fits the 10-13 content Pitch. No reply through 10-30. **Follow-up drafted 2026-10-30** into the 10-16 thread (the one permitted; the surf report page still embeds only the South Carlsbad widget). Follow-up exhausted once sent. **Follow-up SENT 2026-11-06 06:14 PT**; no reply through 11-13. Follow-up exhausted; do not contact again unless they reply. |
| Lost Coast Outpost | Local news, Humboldt County CA | news@lostcoastoutpost.com (editorial inbox, `/about/`; editor Hank Sims at hank@ if needed) | `clam-beach-ca` (McKinleyville), `samoa-dunes-surf-area-ca` | follow-up | 2026-11-06 | Never contacted. Reposts NWS beach hazards statements on big swells; El Niño prep story 2026-10-03. Draft offers swell numbers ahead of the next sneaker-wave warning. No reply through 10-30. **Follow-up drafted 2026-10-30** into the 10-16 thread (the one permitted, a plain nudge; no swell hook on their front page this week). Follow-up exhausted once sent. **Follow-up SENT 2026-11-06 06:14 PT**; no reply through 11-13. Follow-up exhausted. |
| OCNJ Daily (Fideri News Network) | Local news, Ocean City NJ | news@fiderinews.com ("For news and editorial info", Cloudflare-decoded on `ocnjdaily.com/about/`) | `7th-street-beach-ocean-city-nj`, `1st-street-jetty-ocean-city-nj`, `12th-street-jetty-sea-isle-city-nj` | follow-up | 2026-11-20 | **Sent 2026-10-25 07:07 PT**; no reply through 10-30; follow-up eligible 2026-11-08. Never contacted before (Gmail by address and domain, trash included: zero). Hook: their 2026-10-20 "Minor coastal flooding expected in Ocean City" weather story. Same inbox serves sister site Sea Isle News, so it is one target; do not pitch Sea Isle News separately. Offer: link the pages from weather coverage, swell numbers for storm stories. **2026-11-13: follow-up drafted** into the 10-25 thread (the one permitted): `/tide/ocean-city-nj` and `/tide/sea-isle-city` (both 200, in sitemap, titles say New Jersey) for flood stories. Follow-up exhausted once sent. **Follow-up SENT 2026-11-20** (Steven's chat request). Follow-up exhausted; do not contact again unless they reply. |
| Jersey Shore Online (Micromedia Publications) | Local news, Ocean County NJ (Toms River Times, Berkeley, Brick, Manchester and other weeklies) | news@jerseyshoreonline.com (`/contact/`: newsroom address for "feedback or story ideas") | `ortley-beach-toms-river-nj`, `seaside-park-seaside-park-nj`; `/learn/can-you-surf-in-new-jersey` | follow-up | 2026-11-20 | **Sent 2026-10-25 08:01 PT**; no reply through 10-30; follow-up eligible 2026-11-08. Never contacted before. Covers rough-surf and surf-contest stories (Seaside Park, 2026-06-06). Carries the 10-20 content Pitch: the new NJ guide (live, in sitemap). Draft asks for a mention or a link from a beach story. **2026-11-13: follow-up drafted** into the 10-25 thread (the one permitted): the NJ guide again, framed for a fall, winter or nor'easter story (the guide says fall is best, winter most consistent). No Ocean County tide page exists (`/tide/seaside` is Seaside, Oregon). Follow-up exhausted once sent. **Follow-up SENT 2026-11-20** (Steven's chat request). Follow-up exhausted; do not contact again unless they reply. |
| Shaka Surf School | Surf school, Folly Beach SC | follybeach@shakasurfschool.com (site contact email in its own schema.org and footer, `/` and `/about`) | `washout-north-folly-beach-sc`, `folly-beach-pier-northside-folly-beach-sc`; `/learn/can-you-surf-in-south-carolina` | follow-up | 2026-11-20 | Never contacted (Gmail `in:anywhere` + Drafts by address and domain, trash included: zero). Lessons at 6th Street East, between the pier and the Washout. Their `/about` FAQ answers "Where can I find more information on current surf conditions?" with a list of third-party forecast and cam links; the draft offers the Washout and pier pages for that list plus the new SC guide (10-27 content Pitch). Follow-up eligible 14 days after it is sent. **Sent 2026-11-06 06:14 PT**; no reply through 11-20. **2026-11-20: follow-up drafted** into the 11-06 thread (the one permitted): the Washout and pier tide pages (200, in sitemap). Their `/about` FAQ conditions list still has zero `quiversurf` references. Follow-up exhausted once sent. **Follow-up SENT 2026-11-20** (Steven's chat request). Follow-up exhausted. |
| Isla Surf School | Surf school, Folly Beach and Isle of Palms SC | peter@ and shane@islasurfschool-charleston.com (on `/` and `/contact`, 200) | Folly pages | sent | 2026-06-29 | **Untracked send found 2026-10-30:** "Free surf conditions widget for Isla Surf School" went to peter@ on 2026-06-29 from the personal Gmail address, no reply. Never had a row. Over four months old with no reply; not a follow-up candidate. Do not cold pitch shane@ as if new. |
| Visit Pacifica | Tourism site, Pacifica CA | info@visitpacifica.com (the site's Contact address on its homepage, 2026-11-20) | `linda-mar-pacifica-ca`, `rockaway-beach-pacifica-ca`, `sharp-park-beach-pacifica-ca`; `/learn/what-is-a-rogue-wave` | queued | | Never contacted (Gmail `in:anywhere` by domain, trash included: zero). Has Beaches and Surfing pages. Verified and draftable; held 11-20 because the cap went to North Shore Surf Girls and two due follow-ups. **First in line for the next cold slot**, with the 11-17 rogue wave Pitch (sneaker waves on Pacifica beaches). Nor Cal Surf Shop (Linda Mar) is a separate, exhausted row.  **Category stopped 2026-11-24** (Steven: no cold email and no follow-up to surf schools, shops, hotels, tourism businesses or bloggers). Not drafted; no longer first in line. |
| California King Tides Project (California Coastal Commission) | `.gov` statewide program | kingtides@coastal.ca.gov (project contact, `mailto:` twice on `coastal.ca.gov/kingtides/`, 2026-11-13) | `/learn/what-is-a-king-tide`; `/tide/la-jolla`, `/tide/san-francisco` | declined | 2026-12-04 | Never contacted (Gmail `in:anywhere` + Drafts by address and domain, trash included: zero). Their page lists the same three statewide runs the guide uses (Nov 24-26, Dec 23-25, Jan 21-22), links NOAA tide predictions, and asks participants to prioritize safety. Carries the 11-10 content Pitch. Cold draft offers the guide plus city tide charts for picking a time and a safe spot. No proximity gate (statewide). Follow-up eligible 14 days after it is sent. **Still unsent 2026-11-20.** Time-sensitive: the first king tide run it names starts Nov 24; after Nov 26 its timing hook is weaker. **SENT 2026-11-20 by Steven's chat request** (Gmail), before the Nov 24 run. Follow-up eligible 2026-12-04. No reply through 11-27. Follow-up eligible 2026-12-04 (allowed category). **2026-12-04: follow-up drafted** into the 11-20 thread (the one permitted; thread has one message, no reply in 14 days). Their page already sends people to a tide map for local dates and times, so the draft quotes no heights and links nothing: it offers swell and wind for the Dec 23 to 25 mornings at four named spots around Dec 17. One ask. **Send by 2026-12-11.** Not an editor pitch; not counted in the stop rule. Follow-up exhausted once sent. **Follow-up SENT 2026-12-04 07:50 PT at Steven's chat request.** Follow-up exhausted; contact again only if they reply (then send the Dec 23 to 25 swell and wind numbers around Dec 17). **DECLINED 2026-12-04 08:50 PT**, one hour after the follow-up. Annie Kohut Frankel, Public Education Program Manager, California Coastal Commission: "We're not interested in partnering at this time." Explicit refusal; closed. Do not contact again. No answer is owed. The four California spots (La Jolla Shores, Huntington Beach Pier, Steamer Lane, Ocean Beach SF) no longer need swell numbers. |
| Chinook Observer | Local news, Long Beach WA (Pacific County) | matthew.winters@chinookobserver.com (Matt Winters, Publisher & Editor, on `/services/contact-us/`, 2026-11-27) | `/tide/long-beach-wa`; `long-beach-boardwalk` (200, embed renders) | sent | 2026-11-27 | Never contacted (Gmail `in:anywhere` by address, domain and name, trash included: zero; no draft). Hook: their 2026-11-22 story "King tides threaten coastal flooding". Dated pitch: NOAA predicted highs at Tarlatt Slough (TWC0933, the station the Quiver page uses, no adjustment) for Dec 22 to 26, peak 11.8 ft at 1:05 p.m. Dec 24 against 11.6 ft on Nov 25. Offers swell and wind numbers around Dec 16. One ask: is this useful. **Send by 2026-12-04.** Editor pitch; counts toward the stop rule when sent. **SENT 2026-11-27 05:56 PT** (Gmail, 12-04 reconciliation). No reply and no bounce through 12-04. Homepage has zero `quiversurf` (homepage check only). Follow-up eligible 2026-12-11, but **hold the one follow-up for the 2026-12-18 run**, when the forecast reaches Dec 22 to 26 and it can carry the promised swell and wind numbers. |
| Lincoln County Leader (Country Media; newportnewstimes.com) | Local news, Newport and Lincoln City OR | jruark@countrymedia.net (Jeremy Ruark, Editor, on `/site/contact.html`, 2026-11-27) | `/or/newport/agate-beach` (200, embed renders); Nelscott Reef named | sent | 2026-11-27 | Never contacted (Gmail: zero; no draft). Hook: Ruark's own king tide photo story (11-23, which gives the Oregon runs as Nov 23 to 27, Dec 22 to 26, Jan 20 to 24) and the Cutler City flooding update (11-26). Dated pitch: NOAA predicted highs at Yaquina USCG station (9435385) for Dec 22 to 26, peak 10.8 ft at 11:24 a.m. Dec 24 against 10.4 ft on Nov 25. **The numbers are NOAA's, named as NOAA's: the Quiver Newport tide page adds 1.5 ft, so the draft links the Agate Beach page, not the tide page.** Offers swell and wind for those mornings around Dec 16. **Send by 2026-12-04.** Country Media also owns the Tillamook Headlight Herald and Cannon Beach Gazette: do not pitch those while this is open. Do not confuse with Oregon Coast Today (Lincoln City, `responded`). **SENT 2026-11-27 05:56 PT** (Gmail, 12-04 reconciliation). No reply and no bounce through 12-04. Homepage has zero `quiversurf` (homepage check only). Follow-up eligible 2026-12-11, but **hold the one follow-up for the 2026-12-18 run**, when the forecast reaches Dec 22 to 26 and it can carry the promised swell and wind numbers. |
| Noozhawk | Local news, Santa Barbara County CA (independent) | gmagnoli@noozhawk.com (Giana Magnoli, executive editor, on `/contact_noozhawk/`, 2026-12-04; the same page gives news@noozhawk.com for tips and names Tom Bolton as editor in chief) | `/ca/santa-barbara/leadbetter-santa-barbara-ca` (200, in sitemap, embed renders) | sent | 2026-12-04 | Never contacted (Gmail `in:anywhere` by address and domain, trash included: zero; no draft). Hook: Daniel Green's 2026-11-25 story "King Tides Pound Santa Barbara County Coast" (record 8.21 ft water level, per NWS). Dated pitch: NOAA predicted highs at Santa Barbara (9411340, MLLW) for Dec 23 to 25: 7.1 ft 7:59 a.m., 7.2 ft 8:46 a.m., 7.0 ft 9:35 a.m.; the Nov 25 prediction was 7.05 ft. The draft says the ocean ran more than a foot over the table on Nov 25: checked, NOAA's observed water level at 9411340 peaked at 8.21 ft MLLW at 9:00 a.m. that day. **`/tide/santa-barbara` uses the Gaviota gauge plus 1.5 ft, so the draft names NOAA and links the Leadbetter page, not the tide page.** Offers swell and wind for the three mornings around Dec 17. One ask. **Send by 2026-12-11.** Editor pitch; counts toward the stop rule when sent. Coastal View News (Carpinteria) covers the same county: do not pitch it while this is open. **SENT 2026-12-04 07:50 PT at Steven's chat request** (the draft, unchanged). Follow-up eligible 2026-12-18: it carries the promised swell and wind numbers. |
| Laguna Beach Independent (Times Local Media) | Local news, Laguna Beach CA | aventer@timeslocalmedia.com (Alicia Venter, Editorial Supervisor, on `/site/contact.html`, 2026-12-04; Editor@LBIndy.com on `/about/` is labelled for letters to the editor only) | `/ca/laguna-beach/brooks-street` (200, in sitemap, embed renders); Thalia Street named | sent | 2026-12-04 | Never contacted (Gmail: zero by address and domain; no draft). Hook: Ella Boyd's 2026-11-27 story "King Tides, a Missing Ring and an El Niño Thanksgiving", which gives the next runs as Dec 23 to 25 and Jan 21 to 22. Dated pitch: NOAA predicted highs at Newport Bay Entrance (9410580, the station the Quiver Laguna tide page uses) for Dec 23 to 25: 7.1 ft 7:38 a.m., 7.2 ft 8:26 a.m., 7.0 ft 9:15 a.m.; Nov 25 was predicted at 7.0 ft. **`/tide/laguna-beach` adds 1.5 ft, so the draft names NOAA and links the Brooks Street page.** Offers a swell forecast by Dec 17. One ask. **Send by 2026-12-11.** Times Local Media also owns the Newport Beach Independent and VC Reporter (same editorial supervisor): do not pitch those while this is open. Stu News Laguna is a different owner in the same town: hold. **SENT 2026-12-04 07:50 PT at Steven's chat request** (the draft, unchanged). Follow-up eligible 2026-12-18: it carries the promised swell and wind numbers. |

`.edu` and `.org` links from Sea Grant and Surfrider are worth materially more than a surf-shop
footer link, and these organisations publish "coastal resources" pages that already link out to
third-party tools. The pitch is a safety/conditions resource, not a product.

### Re-engage — someone already said yes and it was never collected

| Target | Contact | What happened |
|--------|---------|---------------|
| Ken Merrill — Cape Cod Surfrider | ken.merrillcc@gmail.com | **Drafted 2026-08-24** into the original thread, with Coast Guard Beach (Eastham) and Nauset Beach (Orleans) links — both verified 200 and rendering. On **2026-05-13** Ken replied *"I'll reset with your new links. Sounds great."* — agreeing to swap Magicseaweed/Surfline links for Quiver on the chapter's surf report page. **Verified 2026-08-24: it never happened.** capecodsurfrider.org still links Surfline, and the site contains zero Quiver references (the one "quiver" hit is a surfer describing his board quiver). An agreed-to `.org` backlink has been sitting uncollected for 3½ months. Cheapest win in this entire file. **Re-verified 2026-08-31: still uncollected.** capecodsurfrider.org returns 200, contains zero `quiversurf` references, and still links `surfline.com/surf-report/long-sands-beach` for the report/cam. **Re-checked 2026-09-07: the 08-24 reply draft was deleted, not sent** — the Gmail thread still ends at Steven's 2026-05-13 "No worries at all." So the agreed link is uncollected after ~4 months and no draft existed. **Re-drafted 2026-09-07** into the original thread; both beach URLs re-verified 200 this run. This is the highest-expected-value email in the file: the target already said yes. **SENT 2026-09-07 06:52 PT** — collected after ~4 months. Both URLs re-verified 200 again in the 09:00 run. **A second, rewritten Ken draft (created 06:55 PT, after the send) is still sitting in Drafts and is now a duplicate — it must be deleted by hand, not sent.** Sending it would put the same two links in front of Ken twice in one morning. capecodsurfrider.org re-checked 2026-09-07 09:00 PT: still zero `quiversurf` references, still one `surfline` link — expected, the email is hours old. Re-check 2026-09-21. **LINKS LIVE, verified 2026-09-14.** Ken replied 09-07 ("I'll take care of it"), the inbox owner saw both links up on 09-09, and Steve thanked him on 09-10. capecodsurfrider.org now links `coast-guard-beach-eastham-ma` and `nauset-beach-orleans-ma`. It is a Google Sites page, so each href goes through Google's `google.com/url?q=...&sa=D` outbound wrapper rather than pointing straight at quiversurf.app. The Surfline Long Sands cam link is still there too. Not yet in the Codex backlink proxy; whether Ahrefs credits a Sites-wrapped link is the question for the 2026-09-21 backlink check. First agreed link ever collected from outreach. **2026-10-09: THE LINKS ARE GONE.** Fetched uncached with a browser UA: home, surf-report, hanging-ten-with-ken, surf-shops, longboard-club, surfrider-museum and history-of-surfing-cape-cod all return 200 with **zero `quiversurf` references** (a Google-Sites `google.com/url?q=` wrapper would still match). The Surf Report page now reads "Posted Sept 7th 2026 KTM" and its Local Surf links are magicseaweed.com/Cape-Cod-Surf-Report/373/ (forwards to Surfline) and surfline.com/surf-forecasts/cape-cod, plus the Ships Knees Inn Nauset cam. Live 09-14 and 09-25; absent 10-09. Whether Ken reverted a page version or re-posted from an older draft is unknown. **Handed to the daily inbox owner** (Ken replied on this thread, so a note to him is theirs to draft; the inbox state still says "Placement and thank-you complete" and needs correcting). Not re-drafted here. Re-check 2026-10-16. **2026-10-23:** capecodsurfrider.org home 200, still zero `quiversurf`; `/surf-report` now returns **404** (200 on 10-09), so the page may have been moved or removed rather than reverted. Still inbox-owned; no Ken draft in Gmail.  **2026-11-27: Ken link question drafted** (rule 5 of 2026-11-24, one time only). One short reply in his thread, on his 09-07 message: the two Quiver links are gone, did something not work? No pitch, no URL. capecodsurfrider.org home 200, zero `quiversurf`, one `surfline`; `/surf-report` 404. **Do not draft to him again.** **2026-12-04: the link question was SENT 2026-11-27 10:59 PT** (Gmail). No reply in 7 days. capecodsurfrider.org home 200, zero `quiversurf`. Note: Ken link question drafted and sent; this routine does not draft to him again. |

### MagicSeaweed replacement drafts — 2026-08-25

| Target | Contact | Status | Replacement offered | Notes |
|--------|---------|--------|---------------------|-------|
| Odyssey Surf School | info@odysseysurfschool.com | sent | `/learn/how-to-read-surf-conditions` | Sent 2026-08-31. Address and source page re-verified live. **2026-09-14: follow-up eligible, skipped.** The post (titled "Magicseaweed Surf Forecast") names MagicSeaweed 14 times but carries no MagicSeaweed href and no outbound forecast link at all, so there is nothing concrete to swap. Lower value than the three drafted. |
| UMass Lowell Outdoor Adventure | OutdoorAdventure@uml.edu | follow-up | Hampton Beach and Narragansett Town Beach | Sent 2026-08-31; **follow-up SENT 2026-09-14 09:32 PT** (Gmail, 09-21 reconciliation); both 09-14 drafts are gone, exactly one follow-up on the thread, no reply through 09-21. Follow-up exhausted; do not contact again. Prior note: follow-up drafted 2026-09-14. **Two drafts exist: send the 09:30 PT one** (clean visible links, "MagicSeaweed" instead of an autolinked `magicseaweed.com`). The 09:18 PT draft is superseded and must be deleted by hand. Rye is not covered; the draft explicitly excludes it. **09-14:** `surfing.aspx` still links `magicseaweed.com/Hampton-Beach-Surf-Report/2074/` and `magicseaweed.com/Narragansett-Beach-Surf-Guide/1103/`, both of which now forward to Surfline. One follow-up drafted into the 08-31 thread; follow-up exhausted after it. |
| Whatever Sportfishing | freddy@foxwatersports.com | follow-up | Cape Hatteras Lighthouse embed | Sent 2026-08-31; **follow-up SENT 2026-09-14 09:28 PT.** That was the first 09-14 draft, so its visible link went out as Gmail's `google.com/url?q=` wrapper; it still lands on the embed. A clean replacement draft created at 09:31 PT is now a **duplicate of a sent email: delete it by hand, do not send it.** Whatever's own page publishes the cross-domain address (re-confirmed 09-14). **09-14:** `whatevercharters.com/magicseaweed` still iframes `magicseaweed.com/Mid-Atlantic-Surf-Chart/22/`, which forwards to a Surfline chart. The follow-up offers `/embed/conditions/cape-hatteras-lighthouse-buxton-nc` (200, renders) as a drop-in iframe src. Follow-up exhausted after it. |

### Rejected this run — with the specific reason

| Target | Reason |
|--------|--------|
| Honolulu Civil Beat | **Already pitched twice** — 2026-04-29 and 2026-06-23, both to news@civilbeat.org, both linking `/forecast-accuracy`. Zero response to either. That is the initial plus its one permitted follow-up. Marked `declined`; do not contact again. |
| The SandPaper (Long Beach Island, NJ) | **Quiver has no LBI coverage.** No Ship Bottom, Beach Haven, Harvey Cedars, or Barnegat Light slug exists. The nearest NJ beach is Seaside Park, on a different barrier island across Barnegat Inlet. This is the Cleanline mistake waiting to happen — it is a **coverage gap to fix**, not a target to email. |
| NC Sea Grant, Oregon Sea Grant, Hawaii Sea Grant | Contact pages render but publish no email address. No-email guard. |
| Hakai Magazine, Yale Climate Connections, Adventure Journal | Contact form only |
| The Surfer's Journal | Subscriptions address only, no editorial |
| BeachGrit, Surfer.com, Weatherwise/tandfonline | 403 to all automated requests; contact unverifiable |

### Coverage gaps surfaced by this research

Worth a product ticket, not an email:

- **Long Beach Island, NJ** — zero coverage. LBI is one of the most-surfed stretches in NJ and has its
  own newspaper. Adding it unlocks The SandPaper as a target.
- Beware `surf-city`: the existing slug `surf-city-surf-city-nc` is **Surf City, North Carolina**.
  Surf City, NJ (on LBI) does not exist in the sitemap. Easy to confuse when picking a slug.
- **Rye, NH** (logged 2026-09-14) — no page. The only NH beach page is Hampton Beach. UMass Lowell's
  surfing trip page lists "Hampton/Rye" together, so the 09-14 follow-up had to tell them to keep
  their Rye link pointing elsewhere.

---

## Directory Submissions (Playbook Section 1.1)

### Priority A
| Directory | URL | Status | Date | Notes |
|-----------|-----|--------|------|-------|
| Wannasurf | wannasurf.com | queued | | Community surf directory |
| Surf-Forecast.com | surf-forecast.com | queued | | Links to related tools |
| BeachReviews.org | beachreviews.org | queued | | Beach info directories |
| Surfer Today | surfertoday.com/resources | queued | | Surf education resources |
| SurfingMagazine.com | surfingmagazine.com | queued | | Contact about tools page |

### Priority B
| Directory | URL | Status | Date | Notes |
|-----------|-----|--------|------|-------|
| OutdoorProject | outdoorproject.com | queued | | Water sports section |
| Recreation.gov | recreation.gov | queued | | Coastal recreation tools |
| American Canoe Association | americancanoe.org | queued | | Marine conditions tools |
| US Sailing | ussailing.org/resources | queued | | Weather/conditions tools |
| NOAA CoastWatch | coastwatch.noaa.gov | queued | | Academic credibility signal |

---

## Publication Pitches (Playbook Sections 2.1-2.2)

> **Contacts verified 2026-08-24.** Every address below was confirmed on the publication's own
> site (Cloudflare-obfuscated addresses decoded from `data-cfemail` / HTML-entity `mailto:`),
> except where the row says otherwise.

| Publication | DA | Contact (verified) | Angle | Status | Date |
|-------------|----|--------------------|-------|--------|------|
| The Inertia | 65 | contribute@theinertia.com | Transparency + ML angle | follow-up | 2026-08-25 |
| Outside Online | 90 | adventure@outsideinc.com | Outdoor sports + data | follow-up | 2026-08-25 |
| Eos (AGU) | 88 | eos@agu.org | Surfer-logged sessions as nearshore ground truth. **Two emails, not one:** a 2026-07-28 pitch to news@eos.org (ML vs NOAA accuracy data; found in Gmail 2026-09-14) came first. Follow-up exhausted; no response. | follow-up | 2026-08-25 |
| Coastal Review | 55 | markh@coastalreview.org | NC coast: buoy distance vs. what surfers report. **Corrected 2026-09-14:** the only email ever sent is the 2026-06-23 pitch, which linked `/forecast-accuracy`. The "follow-up" is a draft from 08-31 that is still unsent. Its copy breaks the current voice rules ("I should have circled back sooner", "rather than a plug", "with no expectation of a mention", "a one-line no is fine") and its "we can show where the model and the beach disagree" line is thin for the NC coast. Needs Steven: rewrite it in Gmail before sending, or delete it. Not stacked on. **2026-09-25: resolved.** The rewritten follow-up (drafted 09-21 on Steven's instruction) was **SENT 2026-09-21 10:19 PT** into the June thread; the 08-31 draft is gone. No reply through 09-25. Follow-up exhausted. | follow-up | 2026-09-21 |
| Stab Magazine | 70 | michael@stabmag.com (editorial), buck@stabmag.com | AI / user-generated surf forecasting | responded | 2026-07-29 |
| Hawaii Public Radio | 72 | ccruz@hawaiipublicradio.org | HI wave models vs. observed conditions | responded | 2026-06-23 |
| Honolulu Civil Beat | 76 | news@civilbeat.org | HI forecast accuracy by break | declined | 2026-06-23 |
| Adventure Journal | 45 | **contact form only** — no email published on adventure-journal.com | Surf data story | rejected | |
| Weatherwise | 50 | **unverified** — `margaret.benner@taylorandfrancis.com` per a third-party writer's-market listing; weatherwise.org redirects to tandfonline.com, which returns 403 to automated requests, so this could not be confirmed on the publication's own site | Wave forecast methodology | rejected | |
| REI Co-op Journal | 80 | **unreachable** — rei.com/blog returns no response to automated requests; no editorial address found | Water sports safety | rejected | |

### Publications rejected this run (2026-08-24)

| Target | Reason |
|--------|--------|
| Hakai Magazine | Contact form only; no email, no submission address on hakaimagazine.com |
| The Surfer's Journal | Only `membership@surfersjournal.com` (subscriptions). No editorial address published |
| BeachGrit | beachgrit.com returns 403 to every automated request; could not verify. **It had already been pitched, though:** Gmail shows a 2026-07-28 send to derek@beachgrit.com ("Data: which surf forecasts got it most wrong in 2025", ML accuracy framing). No reply. Found 2026-09-14. |
| Surfer.com | surfer.com returns 403; could not verify |
| Yale Climate Connections | Contact form only; no email on the contact page |
| SurferToday | No email on `/contact`; already listed under Directory Submissions |

### Warm leads that went cold (needs Steven)

Three publication-lane targets replied and were never answered. These are worth more than any
cold pitch in this file:

| Target | Replied | Silent for | What they said |
|--------|---------|-----------|----------------|
| Stab Magazine | 2026-07-29 | 33 days (as of 08-31) | Michael: *"We're actually working on a piece about the user-generated, AI-based surf forecasting sites popping"* — and cc'd Buck to ask questions. Nobody replied. |
| Hawaii Public Radio | 2026-06-23 | 69 days (as of 08-31) | Catherine Cruz: *"Love to work something up!"* plus a cell number. Nobody replied. |
| Surf Simply | 2026-07-11 | 65 days as of 09-14; the 09-07 reply drafts were deleted unsent | Said they'd forward internally and have the team reach out. No follow-up from either side. Inbox-owned. |

Reply drafts for Stab and Hawaii Public Radio were created 2026-08-24. **Both are still unsent as of
2026-08-31** — a week later, with the silence a week longer. Surf Simply sits in the bloggers
rotation (week 2), not this one.

**2026-09-14:** the Stab and Hawaii Public Radio replies (re-drafted 08-31) are **still unsent**: Stab
47 days silent, HPR 83. The daily inbox owner tracks both as `draft_waiting_for_Steve`, overdue. This
routine does not touch them.

---

## HARO/Qwoted Platforms

| Platform | URL | Account Status | Notes |
|----------|-----|---------------|-------|
| Qwoted | qwoted.com | not registered | Journalists seeking expert quotes |
| Featured.com | featured.com | not registered | Expert roundups, links back |
| Help a B2B Writer | helpab2bwriter.com | not registered | Content creators |
| SourceBottle | sourcebottle.com | not registered | AU and US media requests |
| ProfNet | profnet.com | not registered | Larger media outlets |

---

## Weekly Rotation Schedule

**Changed 2026-09-25 (Steven): every run looks for new places to reach out to.** Runs had been
looping on the same exhausted targets, and those people aren't interested. The rotation below still
picks which existing rows get attention, but it no longer limits research. Every run must also find
outlets that have **never** been contacted (no row here, no Gmail history), whatever the week, and
record every candidate it checks, usable or rejected, in this file.

Start with the kinds that have actually replied: local coastal news, per-state Sea Grant programs,
Surfrider chapters, and coastal `.edu`/`.org` resource pages. National surf and outdoor magazines
have produced no replies.

The SEO Outreach Drafter agent follows this rotation:
- **Week 1** (of each month): Surf schools
- **Week 2**: Surf bloggers and micro-influencers
- **Week 3**: Coastal businesses (hotels, tourism boards, shops)
- **Week 4**: Publications, now meaning new outlets only: local coastal news, Sea Grant, Surfrider
  chapters. Every publication on the original list is exhausted (see the 2026-09-25 run log).
- **Week 5+**: Cycle back with new targets found via web search

---

## Monthly Metrics

| Month | Outreach Sent | Responses | Embeds Live | New Referring Domains |
|-------|--------------|-----------|-------------|----------------------|
| April 2026 | | | | |
| May 2026 | | | | |
| June 2026 | 3 (Coastal Review, Hawaii Public Radio, HSS — HSS bounced) | 1 (Hawaii Public Radio) | 0 | 0 |
| July 2026 | **at least 9** (recounted from Gmail 2026-09-14 — 07-08: Surf Diva, Ben Gravy, Kale Brock, Surf Simply; 07-28: The Inertia, Outside Online, Stab, BeachGrit, Eos) | 2 (Stab, Surf Simply) | 0 | 0 |
| August 2026 | **43 sent** (34 through 08-25 + a 9-send 08-31 batch the 08-31 recount pre-dated) | 2 (Oregon Coast Today, Island Free Press — both landed in September) | 0 | 0 |
| September 2026 | **17 sent, 16 delivered** (09-26 08:43 PT follow-ups: Hans Hedemann, Ron Jon, Skudin added; 10-02 drafts Maui Now and Surfrider Monterey unsent) · earlier: **14 sent, 13 delivered** (recounted from `in:sent` 2026-09-25 · 09-07: Barefoot Surf, Hans Hedemann, Ken Merrill, Ron Jon · 09-08 19:03 PT follow-ups: OBX Surf School, Rincon Surf School, and Oregon Surf Adventures, which **bounced** · 09-14 09:28 PT follow-ups: NJ Sea Grant, Whatever Sportfishing · 09-14 09:32 PT follow-up: UMass Lowell · 09-21 10:19 PT follow-ups: Nor Cal Surf Shop, Shoreline OBX, Inn at Cocoa Beach, Coastal Review) · unsent SEO drafts as of 12:10 PT 09-25: this run's 3 follow-ups (Hans Hedemann, Ron Jon, Skudin) | 3 (Island Free Press passed 09-02, Oregon Coast Today intrigued 09-04, Ken Merrill agreed 09-07); none since | **1 link placement, since lost** (capecodsurfrider.org, 2 links, live 09-09 through 09-25, **gone by 10-09**; links, not an embed) | 0 confirmed. Not in GSC Links (09-24 or 10-08); the Ahrefs credit check is **blocked**: newest per-domain export is still 2026-08-25 |
| October 2026 | **10 sent, final** (re-checked 2026-11-06: no outreach sent after 10-25), recounted from `in:sent` 2026-10-30 (10-25 07:05 to 08:01 PT: Maui Now follow-up, OCNJ Daily, Jersey Shore Online; 10-04 16:45 PT: Maui Now, Surfrider Monterey; 10-16 17:08 PT: Visit Carlsbad, Lost Coast Outpost; 10-18 07:08 PT: Surfrider Rincón, Surfrider Space Coast; 10-18 07:24 PT: PR Sea Grant follow-up) · unsent SEO drafts as of 10-30: this run's 3 (Visit Carlsbad follow-up, Lost Coast Outpost follow-up, Shaka Surf School) | 1 (Surfrider Monterey chair, 10-07: "This is very cool", exploring the forecasts; inbox-owned reply draft 10-08, unsent) | 0 | 0 |
| November 2026 | **7 sent** through 2026-11-13, recounted from `in:sent` (all 2026-11-06 06:12 to 06:14 PT: follow-ups to Visit Carlsbad, Lost Coast Outpost, Surfrider Rincón, Surfrider Space Coast ×2 (the second is the superseded draft); cold: Shaka Surf School, Ventura Surf School) · **13 sent as of 2026-11-20**: the 7 on 11-06 plus 6 sent 2026-11-20 at Steven's chat request (King Tides Project, North Shore Surf Girls; follow-ups to OCNJ Daily, Jersey Shore Online, Ventura Surf School, Shaka Surf School); none bounced at check time · at run time: 7 (recounted from `in:sent`; no outreach after 11-06) · unsent SEO drafts as of 11-20: the 3 from 11-13 (OCNJ Daily and Jersey Shore Online follow-ups, California King Tides Project) and the 3 from 11-20 (North Shore Surf Girls; Ventura Surf School and Shaka Surf School follow-ups) · **13 sent, final check 2026-11-27** (recounted from `in:sent`: nothing after 11-20; none bounced) · unsent SEO drafts as of 11-27: this run's 3 (Ken Merrill question, Chinook Observer, Lincoln County Leader) · **16 sent, final** (recounted from `in:sent` 2026-12-04: the 13 plus Chinook Observer and Lincoln County Leader at 05:56 PT and the Ken Merrill question at 10:59 PT, all 2026-11-27; none bounced) | 0 | 0 | 0 |
| December 2026 | **3 sent** through 2026-12-04 (07:50 PT, Steven's chat request: Noozhawk, Laguna Beach Independent, King Tides Project follow-up), recounted from the send results · unsent SEO drafts: none | 1 (California King Tides Project declined 12-04: "not interested in partnering at this time") | 0 | 0 |

**Recounted 2026-08-31 from Gmail**, not from this file. The 08-24 recount said 15; the real August
figure is **34**. Two independent omissions, in opposite directions in time:

- The 08-24 count was taken *before* the 08-25 batch went out and was never revised, so all 15 of
  those sends were missing.
- **A 2026-08-03 batch of 7 had never been counted at any point.** This file records the 08-03
  initials for the three California schools but has no row at all for the other four. They are
  added under "Untracked 08-03 sends" below.

Third consecutive recount that found drift. Recount from `in:sent`, never from the rows.

August sends by date (34):
- **08-03 (7):** Surf Diva, Pacific Surf School, Corky Carroll's (initials, already recorded);
  **OBX Surf School, Moment Surf Co, Oregon Surf Adventures, Rincon Surf School (untracked)**
- **08-10 (3):** Cleanline, Shoreline OBX, Ho Stevie!
- **08-18 (8):** Cleanline (Short Sands), Inn at Cocoa Beach, Corolla Surf Shop, Surf N' Wear,
  Glide Surf Co, plus first follow-ups to Pacific Surf School, Surf Diva, Corky Carroll's
- **08-20 (1):** HSS Surf
- **08-25 (15):** Cleanline, Cannon Beach Surf Lessons, Safari Town, Padre Island Surf Camp,
  Cape Hatteras Surf School, Skudin, Whalebone; second follow-ups to Pacific Surf School, Surf Diva,
  Corky Carroll's; follow-ups to The Inertia and Outside Online; and the org lane — UW Sea Grant,
  Surfrider national, Eos/AGU

**Still 0 responses to any August cold email**, now across 34 sends rather than 15. A Gmail search
for inbound mail from all 14 cold shop/school domains contacted this month returns nothing at all. Checked Gmail
inbound through 2026-08-31: no outreach target replied. The only inbound mail in the window is
product-user feedback, which is a different lane. The three warm publication leads remain the only
replies outreach has ever produced, and all three are still unanswered — the reply drafts written on
08-24 have now sat unsent for a week.

The signal is no longer ambiguous. 34 cold emails in one month produced zero replies, while every
reply outreach has ever produced came from a publication pitch or a warm relationship — and all
three of those are still sitting unanswered in Drafts. **Cold volume is not the constraint; sending
the warm replies is.** 15 drafts are written and waiting.

**On the 0% reply rate (2026-08-10):** cold email to surf schools is notoriously low-response, so this
alone isn't a signal to change tactics. Two things worth fixing before the next batch goes out:
1. The embed freshness bug (`quiver/.planning/embed-freshness-fix-and-refactor-20260805.md`) blanks the
   widget on stale data — any school that checked the link after getting the email likely saw nothing.
   Wait for that fix to ship before sending more of this batch.
2. A direct Instagram DM or a reply to a target's most recent post may convert better than cold email
   for this audience — worth trying alongside (not instead of) email once volume picks back up.
