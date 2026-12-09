# Solicitation Browser

DIBBS RFQs, filtered down to what one vendor can actually supply, with a reason on every row.

> 50-minute take-home. This is a working MVP plus the design I would build next.
> Every item is marked **Built** or **Next**, so nothing here is claimed that isn't in the repo.
> Field-level detail lives in [docs/data-model.md](docs/data-model.md); scraper detail in [scraper/README.md](scraper/README.md).

## 1. Pitch

The Defense Logistics Agency posts roughly **1,000–2,700 RFQ lines every weekday** on DIBBS (we
scraped six issue dates, 12-01 to 12-08: between 1,007 and 2,702 a day). DIBBS shows them 50 per
page in no useful order, so a vendor's morning is **20–55 pages of eyeballing**, about 2 s and
430 KB per page, checked against an Excel list of the NSNs they can source. DIBBS has a search, but
it runs one query at a time: there is no "everything matching my 200 NSNs, 5 FSCs and a few
keywords", and no memory of who you are. We built that missing screen: a vendor enters what they
supply once (NSNs, FSC classes, keywords), and the app shows **only the open solicitations that
match**, one row per solicitation, soonest deadline first, each with a chip saying *why* it matched
and a link straight back to its DIBBS page. Behind it is a polite scraper that stores raw pages
first, a build step that de-duplicates and labels the data (9,909 lines → 8,669 solicitations), and
a row-count check against DIBBS's own total that passes on all six days.

## 2. Framing: a vendor's question is a filter, not a search

Search answers "show me the best few results for this query". A vendor asks something different:
**"of today's ~1,000 lines, which ones can I supply?"** That is a yes/no predicate over every row.

Two consequences drive the whole design:

- **A missed match is lost revenue; a false match costs five seconds.** So we optimize for recall,
  then make false positives cheap to dismiss.
- **The vendor has to trust the empty space.** If the list shows 14 rows, they need to believe the
  other 990 are truly irrelevant, or they go back to scrolling DIBBS. That requires rules they can
  read, not a score they can't.

So matching is **deterministic tiers, strongest first**, and every match carries its reason:

| Tier | Rule | Why it earns its place | Chip | Status |
|---|---|---|---|---|
| 1 | Exact NSN (digits only, so `5310-00-880-7744` and `5310008807744` both work) | The government's own normalized part ID; it is literally the vendor's Excel list | `NSN` | Built |
| 2 | Approved source: vendor's CAGE code is listed for the NSN in DLA's `as*.txt` file | DLA itself says this company may supply it | `Approved source` | Built as a lookup (`approved_sources.py --cage`; 2,116 CAGEs, 2,982 NSNs); not yet a UI tier |
| 3 | FSC class (first 4 NSN digits) | "I sell screws" without listing every screw NSN | `FSC 5305` | Built |
| 4 | Keyword on the nomenclature | Catches items outside the vendor's lists. Nomenclature is `NOUN, MODIFIER`, so the noun is the right target | `"bolt"` | Built as substring over nomenclature + FSC category name; noun-anchored next |
| 5 | AI "maybe" lane | Suggestions only, shown separately, never mixed into tiers 1–4 | `Suggested` | Left out |

The tiers are a union: a row shows if any tier hits, and shows all chips that hit. The keyword tier
is deliberately loose today (`screw` also hits `SCREWDRIVER`). That is the recall-first trade, and
the chip tells the vendor it was only a keyword hit. Noun-anchoring and exclude-keywords tighten it.

### Why no vector database (yet)

| | Deterministic tiers | Embeddings + vector DB |
|---|---|---|
| Result shape | Every row that satisfies the rule | Top-k, or everything above a similarity threshold |
| Failure mode | Vendor's list is incomplete (fixable: add an NSN) | A true match sits at rank k+1 or 0.01 under the threshold, silently |
| Explanation | "FSC 5305" | "0.83" |
| Fit to this data | IDs are already normalized by the government | Nomenclature is ≤21 characters of controlled vocabulary (`WEBBING, TEXTILE`); there is little meaning to embed |
| Scale need | ~15k–40k open lines; a hash lookup | Same; nothing here needs approximate nearest-neighbour |

**When I'd add one:** (a) once we parse the solicitation PDFs and tech-doc text, which is long free
text where exact rules run out; (b) for onboarding a vendor from a catalogue or website rather than
an NSN list. In both cases the AI should **propose profile entries** ("you probably also cover FSC
5306") that the vendor accepts into the deterministic rules, rather than score rows directly. At
this volume that is `pgvector` inside Postgres, not a separate system.

## 3. What the real data told us

Scraped 2026-12-08. "12-08" means that one issue date; "six days" means 12-01, -02, -03, -04, -07, -08.

| What we saw | Number | What we did about it |
|---|---|---|
| Rows are RFQ *lines*, not opportunities | 12-08: 1,007 rows = **885 solicitations**, up to 9 lines in one. Six days: 9,909 lines = 8,669 solicitations | UI lists **one row per solicitation** with line count and total quantity. One PDF, one quote, one row |
| Some lines aren't items at all | 12-08: 35 rows are first-article (32) or production-lot-testing (3) lines with pseudo part numbers `0001S…` and no quantity. Six days: 355 | Folded into their item (same solicitation + PR) as a flag. It signals extra cost and lead time, so it's a label, not a row |
| One purchase request can hold several NSNs | e.g. five screw sizes under one PR | The line key includes the part, not just solicitation + PR (see 5.3) |
| Status text lags reality | **174 lines say Open but are past their return-by date.** Within a week of posting, 9% of item lines (835 of 9,554) had moved to awarded, removed or cancelled | **Open = status is open AND return-by ≥ today. The date wins.** And status must be refreshed, not scraped once (5.6) |
| The same NSN appears in several solicitations | 191 NSNs are in more than one open solicitation; e.g. one battery NSN in 3 solicitations, 14 lines, 15 units, same deadline | Real, separate demand: **grouped and labeled ("+2 other solicitations same NSN"), never merged** |
| DIBBS publishes no dollar values | Quantities only, on list and detail pages | We don't invent a value. Ranking is by deadline, not by "size" |
| Solicitation type is in the number | Letter after the year: `Q`/`U` = manual RFQ (`U` once `Q` numbers run out, FAR 4.1603(a)(3)); `T` = automated RFQ (DFARS 204.1603(a)(3)(A)(3)) | Stored as `rfqKind`, filterable. Six days: **79% of item lines are T**, 14% U, 7% Q. Automated and buyer-run RFQs are probably triaged differently (see questions) |
| Set-asides are a hard eligibility gate | Six days: 17% of item lines are restricted (1,376 small business, 104 SDVOSB, 95 HUBZone, 45 WOSB) | Normalized to a short code on every row; a filter in the UI |
| The grid's status cell reads "Open uote" | The "Q" is an icon | Parser strips it. A reminder that this HTML was not built to be read by machines |
| A few rows carry a part number, not an NSN | 55 of 9,554 item lines (0.6%) | Kept in `partNumber`; no FSC can be derived, so only keyword and text search reach them |

## 4. Architecture

```
                 polite: 1 request at a time, 2.5 s + jitter, backoff
                                    |
  DIBBS  ───────────────────►  scraper (Python, uv)  ──────►  S3 + data/raw   (RAW, immutable)
  www.dibbs.bsm.dla.mil        scrape_dibbs.py                 raw/html/<date>/page-NN.html
   - consent page (cookie)      - accept consent per host      raw/bulk/inYYMMDD.txt
   - HTML grid, 50 rows/page    - GET page 1, POST pages 2..N
   - "Records Found: N"         - save raw BEFORE parsing
  dibbs2.bsm.dla.mil                    |
   - bulk inYYMMDD.txt                  v
     (next day)                 per-day JSON  rfqs/<date>.json
                                        |
                                        v
                               build step (build_dataset.py, no network)
                                - stable id, upsert across days
                                - fold first-article / lot-test lines into items
                                - join bulk file on solicitation + PR + NSN
                                - label: FSC name, set-aside, rfqKind, isOpen
                                - group: one row per solicitation
                                - check: rows parsed vs "Records Found"
                                        |
                                        v
     dataset/ solicitations.json · lines.json · summary.json · dibbs.db (SQLite + FTS5)
                          (PARSED, rebuildable from raw; copies in S3)
                                        |
                                        v
                          Next.js  GET /api/rfqs  ──►  UI (profile in localStorage,
                                   POST /api/match         matching runs in the browser)
```

Around that core: `refresh_status.py` re-scrapes issue dates that still have open lines,
`approved_sources.py` builds the CAGE → NSN index, `digest.py` emails a morning summary, and
`.github/workflows/daily-scrape.yml` runs scrape → build → check → publish every weekday.

Three layers, each rebuildable from the one before: **raw → parsed → matches**. Matches are never
stored; they are a pure function of (parsed rows, profile) and cost microseconds.

## 5. Component by component: options, choice, trade-off

### 5.1 Ingestion source

| Option | For | Against |
|---|---|---|
| **Bulk `inYYMMDD.txt`** (fixed-width, layout documented by DLA) | 3 small requests a day; built for vendors to download; adds unit of issue, buyer, set-aside % | **Posted one day late** (today's file returned 404 at 8:30 PM ET); no status column |
| **HTML grid** by issue date | Same-day; has status; has the "Records Found" total | ASP.NET WebForms: paging is a POST that echoes ~133 KB of encrypted ViewState split over ~1,300 hidden fields; any markup change breaks it |
| JSON/CSV/RSS API | | Does not exist. We checked the network log on every page |

**Choice:** the vendor checks *every morning*, so same-day data is the product; the MVP pages the
HTML grid (Built). The bulk file is the long-term **source of truth**, reconciled the next day. The
join for its extra fields is Built, keyed on solicitation + PR + NSN (3,725 of 9,554 item lines so
far, from three files); the nightly reconcile is Next.
**Trade-off:** we depend on the most fragile path for freshness, so it needs the validation in 5.5.

**One trap worth calling out:** the file calendar and the grid calendar disagree. Same nominal date,
different contents:

| Date | Grid "Records Found" (issue date) | `in` file lines (post date) |
|---|---|---|
| 12-03 | 1,291 | 2,818 |
| 12-04 | 2,702 | 317 |
| 12-07 | 2,035 | 1,355 |

So we **reconcile on `solicitation + PR + NSN`, never on date**. A date-keyed diff would report hundreds
of phantom missing rows every day.

### 5.2 Politeness and rate limits

- **Facts:** public data, no login needed to read. Every URL, including `/robots.txt`, redirects to
  the DoD consent page, so there is no published crawl policy to follow.
- **Choice (Built):** behave like one careful human. One request at a time; ≥2.5 s between requests
  plus up to 1.5 s jitter; exponential backoff (5/10/20 s) on 429, 5xx and timeouts; honour
  `Retry-After`; stop after 3 consecutive failures; generic User-Agent. A 21-page day takes ~2 min.
- **Trade-off:** slow on purpose. Nothing downstream needs it faster, and a blocked IP costs every
  customer their morning. We also skip the 299 MB daily PDF archive (`caYYMMDD.zip`) entirely.

### 5.3 Idempotency and de-duplication

- **Problem:** "duplicate" means four different things here (see the table in
  [docs/data-model.md](docs/data-model.md#duplicates-three-different-things)). Solicitation alone
  repeats (one row per line), and solicitation + PR repeats too: requirement lines share their
  item's PR, and one PR can hold several NSNs.
- **Choice (Built):** stable line id = `solicitation : PR : <NSN or part number>`. Requirement lines
  get their pseudo part number (`0001S…`) in the third slot, so they never collide with the item.
  The build step upserts on that id across every scraped day, so re-running a day changes nothing.
- **How we got there:** the first key stopped at solicitation + PR and silently collapsed 6 real
  lines out of 5,744. We only saw it because the build counts collapsed ids. With the part in the
  key, 9,909 rows in = 9,909 unique lines out.
- **Trade-off:** the key is derived from DIBBS fields, not issued by us. If DLA ever reuses a triple
  for a different line, we would overwrite; the same counter is what would tell us.

### 5.4 Raw-first storage

- **Options:** parse in memory and store rows only; or store the bytes we received, then parse.
- **Choice (Built):** every page is written to disk, and to S3 with `--s3-bucket`, the moment it
  arrives and before parsing. `--parse-only` rebuilds all JSON from saved HTML with no network.
- **Why:** parser bugs are certain (we already hit "Open uote", the PR/quantity shared cell, the
  pseudo part numbers and the key above). With raw kept, a fix is a replay, not a re-scrape of a
  site that may have changed since. It also keeps the load on DIBBS at one fetch per page, ever.
- **Trade-off:** storage. ~9–24 MB of HTML per issue date per pass. At S3 prices that is noise;
  re-scan copies (5.6) get a lifecycle expiry, first-seen copies are kept.

### 5.5 Data validation

- **Choice (Built):** DIBBS prints "Records Found: N" on page 1. The build step compares it to rows
  parsed per day and writes the result to `summary.json`. All six days match exactly: 1,529, 1,345,
  1,291, 2,702, 2,035, 1,007. It also counts field problems (bad NSN format, missing return-by,
  return-by before issue date, missing quantity or PR, open-but-past-due, collapsed ids).
- **Why this check and not a schema test:** the scary failure is not a crash, it is a run that
  "succeeds" with 600 of 1,007 rows. For this product a silently short list is the worst outcome,
  because the vendor reads absence as "nothing for me today".
- **Trade-off:** it only proves we parsed what the grid served. It can't prove the grid is complete;
  the next-day bulk reconcile is the independent second opinion.

### 5.6 Freshness and status refresh

- **Problem:** rows change after posting. In our six days, 9% of item lines left Open within a week
  and 174 more were past due while still labeled Open. Return-by is usually 6–14 days out, so a list
  scraped once goes stale in exactly the rows a vendor acts on.
- **Options:** (a) re-scan the issue-date lists for the last ~15 days on each run: 300–800 pages,
  roughly 15–45 min at our pace; (b) check detail pages only for solicitations that matched some
  vendor profile: far fewer requests, but needs server-side profiles; (c) `bqothers.zip`, which may
  be the full open backlog in one file (not yet verified).
- **Choice:** `isOpen` by date is Built and removes the most common staleness for free. (a) is
  Built as `scraper/refresh_status.py`: it finds every issue date with a line still in date,
  re-scrapes those lists one at a time at the same polite pace, rewrites their per-day JSON and
  appends each change to `data/dataset/status-changes.json`. It runs by hand today; adding it to the
  daily job is Next. Move to (b) once profiles live on the server.
- **Trade-off:** (a) spends the most requests on rows nobody is watching.

### 5.7 Scheduling (Built: GitHub Actions)

| Option | For | Against |
|---|---|---|
| **GitHub Actions cron** | Zero infrastructure, code is already there, free logs and failure emails | Shared runner IPs that DIBBS could block (untested); cron start times drift by minutes |
| **EventBridge Scheduler → Fargate task** | Same account as the bucket; retries, alarms, a stable egress IP | More setup. Lambda alone is risky: a 15-day re-scan can exceed its 15-minute cap, and fanning out one Lambda per day would break "one request at a time" |
| Vercel Cron | Lives next to the app | Function time limits; wrong tool for a multi-minute polite crawl |

**Choice (Built):** `.github/workflows/daily-scrape.yml` runs twice each weekday (11:00 and 20:00
UTC, early morning and mid-afternoon Eastern, because DIBBS posts through the day), plus a manual
trigger for any date. It restores raw files from S3, scrapes (grid plus the last 3 bulk files),
builds, **refuses to publish if any day fails the row-count check**, then uploads to S3 and commits
the dataset. It needs three repo secrets: `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.
**Next:** status refresh and the digest as steps in the job, a just-after-midnight bulk-file poll,
a `ScrapeRun` record per run, and EventBridge + Fargate when a customer depends on it.

### 5.8 Storage

**Volume:** ~1,000–2,700 lines per weekday is **~250k–650k rows a year**, about 1 KB each as JSON.
This is small data; the choice is about query shape, not scale.

| Option | For | Against | Status |
|---|---|---|---|
| **JSON files** (repo + S3) | No server; inspectable; the open set fits in the browser, so filtering is instant with no round trip | No queries, no history, one writer | Built; what the app reads |
| **SQLite file** (`dibbs.db`: `lines`, `solicitations`, indexes, FTS5 over nomenclature / FSC name / NSN / solicitation) | Real SQL and full-text search from the Python standard library; one file, mirrored to S3 | Rebuilt whole on each run; single writer | Built by the same build step; not yet wired into the API |
| **Postgres** | Many vendors, concurrent writes, status history, `pgvector` later | A service to run | Next |

**When Postgres:** the first time we need any of: a second vendor (profiles and matches per tenant),
status history, "new since your last visit", or an open set too big for one payload (15 days of
backlog is 15k–40k lines). SQLite is the cheap rehearsal: same tables and indexes, zero operations.

### 5.9 API and UI (Built)

| Decision | Why |
|---|---|
| One row per solicitation, with line count and total quantity | It is the unit a vendor quotes on. 9,909 lines became 8,669 rows with no information lost |
| Default view is **matches only**, with an "All" toggle one click away | The filter is the product; the toggle is how the vendor verifies we hid nothing |
| Sort by return-by, soonest first; highlighted when ≤3 days left | With no dollar values, the deadline is the only honest priority signal |
| "Why matched" chips on every row | Trust. Also lets the vendor see a weak keyword hit for what it is |
| Quiet fact chips: set-aside, first article / lot testing, tech docs, "+N other solicitations same NSN" | The things that turn a match into a no, visible before the click |
| Filters for the hard gates: set-aside, category, due within, automated vs manual, hide testing, has tech docs | These are eligibility and effort, not relevance, so they sit beside the profile, not inside it |
| Big number at the top: "N of M worth quoting" | The before/after of the product in one line |
| Profile is three paste-friendly text boxes, saved in `localStorage` | Their list already lives in Excel; pasting a column must just work. No auth needed for a demo |
| Parts list: paste or upload a `.csv`/`.txt`; `POST /api/match` pulls the NSNs out and returns matches with reasons | The vendor's real input is a spreadsheet export, not a typed list |
| "New since yesterday" chip; `GET /api/rfqs?new=1` returns only solicitations first seen on the latest issue date | The morning question is "what changed", not "what exists" |
| Pursue / Skip on every row, saved in `localStorage`; skipped rows hide, with a toggle to show them | Tomorrow the vendor only sees what is left to decide |
| The solicitation number links to DIBBS `rfqrec.aspx?sn=<solicitation, no dashes>` | Requirement 4; it's a plain GET so it is linkable. The user sees the consent page once per browser |
| One-line glossary hints (NSN, FSC, set-aside, first article) | A new hire at a distributor should be able to use it on day one |
| Sample-data fallback if no dataset is present | The demo never depends on DIBBS being up |

Matching runs client-side for the profile box, and server-side for a pasted parts list
(`POST /api/match`). Client-side is right for one vendor and a few thousand solicitations, and wrong
the moment profiles need to be shared, emailed or audited; it then moves fully behind the API.

### 5.10 Approved sources and the morning digest (Built)

- **CAGE lookup:** `scraper/approved_sources.py` downloads the recent `bqYYMMDD.zip` files, keeps
  only the approved-source member (`as*.txt`) and writes `data/reference/cage-index.json`: 2,116
  CAGE codes covering 2,982 NSNs. `--cage <code>` prints that company's NSNs and their open RFQ
  lines. DIBBS leaves the company-name column blank, so the index is keyed on CAGE alone.
- **Morning digest:** `scraper/digest.py` takes a profile JSON (NSNs, FSCs, keywords), picks the open
  solicitations issued that day that match, and emails them through AWS SES. The demo profile
  `scraper/profiles/demo-fastener-supplier.json` gets 22 matches on 12-08 (8 by NSN, 13 by FSC, 1 by
  keyword). `--dry-run` writes an HTML/text preview and sends nothing. While the SES account is in
  the sandbox, every recipient must be a verified address until production access is granted.

## 6. Failure modes and how we'd notice

| Failure | How we notice | What the user sees |
|---|---|---|
| DIBBS changes grid markup (`lblNsn`, `grdRfqSearch`…) | Rows parsed ≠ "Records Found", or zero rows; field-problem counts jump | Last good data stays up with its "data as of" date; run marked `partial` or `failed` |
| Consent page changes | Every response is the warning page; page 1 has no "Records Found" | Same as above. Raw HTML in S3 shows exactly what came back |
| IP blocked or rate limited | 403/429 after backoff; 3 consecutive failures abort the run | Stale-data banner. Fix is operational (slow down, change egress), not code |
| Partial run (network drop on page 14 of 21) | Row-count check fails; the paging loop also stops if a page doesn't advance | We never publish a short day as if it were complete: "612 of 1,007 rows" |
| Stale status (cancelled after we scraped) | Only via re-scan (5.6) | Date rule already hides expired rows; a cancelled-but-in-date row can linger until the next run. The DIBBS link is always the authority |
| Bulk file late or missing | 404 on poll past the expected time | Nothing; same-day grid data is already there, only the extra fields are delayed |
| Parser or key bug shipped | Field-problem and collapsed-id counts; a vendor reports a wrong row | Fix, replay from raw, no re-scrape |

Principle: **prefer visibly stale to silently incomplete.** The header shows "data as of" and how
many days are loaded today; "rows parsed of rows expected" is computed in `summary.json` and belongs
next to it. The daily job fails, and GitHub emails the owner, when any day is incomplete; Slack
alerting is Next.

## 7. What's next, and what we deliberately left out

**Next:**

- **Worth-quoting score:** a per-customer 0–100% on each match. Inputs: margin × quantity using past
  award prices; win odds from set-aside eligibility and the number of approved sources; deadline
  feasibility; first-article cost. Rules compute the inputs and AI explains the result; tuned by
  what the customer won, lost and skipped.
- **PDF enrichment with a small LLM:** pull delivery days, packaging, inspection, required part
  numbers and the full item name from each matched solicitation's PDF (DIBBS truncates names to
  21 characters).
- **CAGE as a matching tier:** feed `cage-index.json` into the profile, so typing a CAGE code adds
  every NSN DLA already approves that company for.

| Left out | Why not now | What it would take |
|---|---|---|
| Price / value estimates on their own | DIBBS has no dollar values. An estimate needs past award prices per NSN, a second scraper and its own correctness problems. A wrong dollar figure is worse than none | DIBBS Awards by NSN; folded into the worth-quoting score above, labeled as an estimate |
| LLM "maybe" lane | Rules had to be right first, and an unexplained suggestion mixed into a trusted list would poison the list | Separate lane, after PDFs are parsed |
| Auth and multi-tenant | One browser, one profile is enough to prove the idea | Postgres + any auth provider |
| Parsing PDFs for every row, and tech docs | 299 MB a day, and tech docs are access-restricted | PDF enrichment above covers matched solicitations only |
| Quoting | Needs a DIBBS login and is a different, much riskier product surface | |
| "New since your last visit" (per user), CSV export | "New since yesterday" is Built; per-visit needs server-side users | Small |

## 8. Questions I'd ask Antek and the customer

1. **Manufacturers vs distributors:** a manufacturer has a fixed NSN list; a distributor has a
   supplier network and thinks in categories. Do they need different default tiers (NSN-first vs
   FSC-first)?
2. **T vs Q/U:** 79% of lines are automated RFQs. Do vendors treat those as a separate, faster
   workflow from buyer-run ones? Should they be separate tabs?
3. **What makes a match worth quoting?** Quantity, deadline, first-article requirement, set-aside
   eligibility, tech docs: which of these do they use to say no fastest?
4. **How late is too late?** Is a 7 AM email built from yesterday's bulk file plus an early scrape
   good enough, or do people refresh through the day?
5. **How big and how clean are real NSN lists?** 50 rows or 50,000? With dashes, without, with
   part numbers mixed in?
6. **Is same-NSN-across-solicitations a signal?** Do vendors quote those together to get a better
   price from their supplier?
7. **Does DLA have a view on automated access?** Is there a contact, or an accepted pattern
   (the bulk files suggest yes), so we stay welcome?
8. **Where does SalesPatriot already get this data?** If there is an existing feed, the right
   answer to most of section 5 is "use that".

## 9. How to run

```bash
# App (falls back to bundled sample data if no dataset has been built)
npm install
npm run dev                      # http://localhost:3000

# Scrape one issue date; raw pages + per-day JSON go to data/ and, optionally, S3
uv run scraper/scrape_dibbs.py --date MM-DD-YYYY --s3-bucket <bucket>

# Build the labeled, de-duplicated dataset the app reads (no network); prints the checks
uv run scraper/build_dataset.py

# Re-scrape issue dates that still have open lines; log status changes
uv run scraper/refresh_status.py [--dry-run]

# Approved sources: build the CAGE index, then look one company up
uv run scraper/approved_sources.py
uv run scraper/approved_sources.py --cage <CAGE>

# Morning digest: preview without sending, then send via SES
uv run scraper/digest.py --profile scraper/profiles/demo-fastener-supplier.json --dry-run
uv run scraper/digest.py --profile <profile.json> --from <verified sender> --to <recipient>

# Unit tests (36)
uv run --with pytest pytest scraper/tests -q
```

- `--s3-bucket` is optional and uses the standard AWS credential chain. Nothing is hard-coded.
- The build writes `data/dataset/`: `solicitations.json` (what the app reads), `summary.json` (the
  checks), plus `lines.json` and `dibbs.db`, which are gitignored and rebuilt on demand.
- Other scraper flags (`--max-pages`, `--bulk-only`, `--parse-only`) are in [scraper/README.md](scraper/README.md).
- `GET /api/rfqs` returns the same feed the page renders; `?new=1` returns only today's new
  solicitations. `POST /api/match` takes `{nsns, fscs, keywords, text}` and returns matches.
- Everything downloaded from DIBBS is treated as untrusted data: parsed, never executed.

## 10. Demo script (about two minutes)

1. **The pain:** open DIBBS → RFQs by Issue Date → today. 1,007 rows, 21 pages, no useful order, page 2 is a 430 KB postback. "This is the vendor's morning."
2. **Our list, no profile:** six days in one view, 9,909 lines shown as 8,669 solicitations, open only, soonest deadline first, first-article lines folded into flags.
3. **Click "Try a fastener supplier":** the headline drops to "N of M worth quoting". Point at the chips: `NSN`, `FSC 5305`, `"bolt"`. "It's a filter with reasons, not a search with scores."
4. **Paste an NSN the way it comes out of Excel**, add a set-aside filter, then flip Matches only ↔ All: nothing is hidden, the vendor can always check our work.
5. **Click the solicitation number** on a due-soon row: lands on the exact DIBBS package page, where they quote.
6. **Why you can trust it:** `summary.json` matches DIBBS's own count on all six days, 174 "Open" rows were already past due, raw pages are in S3 for replay, the job runs itself every weekday, and the digest emails the matches; next is the worth-quoting score and PDF enrichment.
