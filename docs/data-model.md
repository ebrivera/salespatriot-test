# Data model

How we name and label every piece of DIBBS data, so the scraper, the database and the UI
all speak the same language. JSON fields are camelCase; database columns would be the
snake_case of the same name.

## Where the data comes from

| Source | URL | What it gives | When |
|---|---|---|---|
| **Daily list** (the page Antek walked through) | `https://www.dibbs.bsm.dla.mil/RFQ/RfqRecs.aspx?category=issue&TypeSrch=dt&Value=MM-DD-YYYY` (menu: RFQs → RFQs by Issue Date → a date) | One row per RFQ line, 50 per page, ~1,000/day. Shows "Records Found: N" | Same day |
| **Bulk index file** | `https://dibbs2.bsm.dla.mil/Downloads/RFQ/Archive/inYYMMDD.txt` | Same RFQs as fixed-width text, plus unit, buyer, set-aside % | One day late |
| **Approved sources** | `bqYYMMDD.zip` → `asYYMMDD.txt` | Which companies (CAGE codes) are approved to supply each NSN | One day late |
| **Detail page** | `https://www.dibbs.bsm.dla.mil/rfq/rfqrec.aspx?sn=<solicitation without dashes>` | The link back to DIBBS for each row | Same day |

## Entities

### 1. `Rfq` — one line of a solicitation (the main row)

**Unique key:** `id = solicitation + ":" + prNumber + ":" + lineKind`. Verified on 2026-12-08 (1,007 rows):
the same solicitation appears on several rows (82 cases), and even solicitation + PR repeats 32 times:
each repeat is a `GOVERNMENT/CONTRACTOR FIRST ARTICLE` line (sample-testing requirement, no NSN)
attached to the real part line.

| Field | Example | From | Meaning |
|---|---|---|---|
| `id` | `SPE1C1-27-Q-0247:7019395310:item` | derived | Stable key; re-scraping the same day must not create duplicates |
| `lineKind` | `item` | derived (nomenclature contains `FIRST ARTIC`) | `item` or `firstArticle`. Match on `item` lines; show first-article as a flag on its item (it adds cost/effort) |
| `solicitation` | `SPE1C1-27-Q-0247` | grid | The contract's ID |
| `solicitationType` | `Q` | derived (letter after the year) | `T` = small automated RFQ, `Q` = manually handled |
| `prNumber` | `7019395310` | grid (shares a cell with qty) | Purchase request number; second ID for the line |
| `itemType` | `nsn` | grid / bulk | `nsn` or `partNumber` (some rows list a part number instead) |
| `nsn` | `8305-00-242-6323` | grid | National Stock Number, the government's normalized part ID |
| `fsg` | `83` | derived (NSN digits 1–2) | Federal Supply Group: broadest category |
| `fsc` | `8305` | derived (NSN digits 1–4) | Federal Supply Class: "screws" level |
| `niin` | `002426323` | derived (NSN last 9) | The item itself, regardless of class |
| `partNumber` | | grid | Only when the row has no NSN |
| `nomenclature` | `WEBBING, TEXTILE` | grid | Item name, written `NOUN, MODIFIER` |
| `nomenclatureNoun` | `WEBBING` | derived (text before the comma) | The best keyword-match target |
| `quantity` | `3000` | grid | Total requested quantity |
| `unitOfIssue` | `EA` | bulk | Each, box, foot, … |
| `issueDate` | `2026-12-08` | grid | Date posted (stored ISO, DIBBS shows MM-DD-YYYY) |
| `returnByDate` | `2026-12-22` | grid | Quote deadline; sort by this |
| `status` | `open` | grid (clean the "uote" icon text) | `open`, `removed`, `canceled`, `expired`, `ordered` |
| `techDocs` | `true` | grid | Drawings exist (restricted; distributors can see them) |
| `milSpec` | `true` | grid | Row carries a Mil-Spec tag |
| `setAside` | `Small Business Set-Aside` | grid (text) / bulk (code Y/H/R/L/A/E/N) | Who may bid. 2026-12-08: 867 unrestricted, 123 small business, 8 HUBZone, 6 SDVOSB, 3 WOSB. Normalize to a short code |
| `setAsidePercent` | `100` | bulk | |
| `buyerCode` | | bulk | DLA buyer |
| `amsc` | | bulk | Acquisition method suffix code |
| `dibbsUrl` | `…/rfq/rfqrec.aspx?sn=SPE1C127Q0247` | derived | "Open on DIBBS" link |
| `pdfUrl` | `https://dibbs2.bsm.dla.mil/Downloads/RFQ/7/SPE1C127Q0247.PDF` | derived (folder = last character; some solicitations end in a letter, e.g. `…-238W`, unverified) | Solicitation PDF |

Computed when read, never stored: `daysLeft` (from `returnByDate`).

### 2. Provenance on every `Rfq` (what makes it trustworthy day to day)

| Field | Meaning |
|---|---|
| `source` | `html` or `bulk`: which feed this row came from |
| `firstSeenAt` / `lastSeenAt` | When we first and last saw the row; powers "new since yesterday" |
| `statusHistory` | List of `{status, seenAt}` so we know when something was canceled or ordered |
| `rawKey` | S3 path of the raw page or file it was parsed from, so any row can be re-parsed |
| `parserVersion` | Which version of the scraper produced it |

### 3. `ScrapeRun` — one run of the daily job (the reliability check)

| Field | Meaning |
|---|---|
| `runId`, `startedAt`, `finishedAt` | |
| `issueDate` | Which day was scraped |
| `rowsExpected` | DIBBS's own "Records Found" number |
| `rowsParsed` | What we got. **If this ≠ `rowsExpected`, the run is flagged** |
| `pagesFetched`, `httpErrors` | |
| `status` | `ok`, `partial`, `failed` |

The UI shows "Data as of <finishedAt> · <rowsParsed> of <rowsExpected>".

### 4. `ApprovedSource` — who can supply what (from `asYYMMDD.txt`)

| Field | Meaning |
|---|---|
| `nsn` | |
| `cage` | 5-character company ID (Commercial and Government Entity code) |
| `partNumber` | That company's own part number for the NSN |
| `companyName` | |

This joins a vendor to NSNs: enter a CAGE code → every NSN that company is approved for.

### 5. `VendorProfile` — what a vendor can supply

| Field | Meaning |
|---|---|
| `nsns` | Exact NSNs (often their existing Excel list) |
| `fscs` | Whole classes they cover |
| `keywords` | Matched against `nomenclatureNoun` / `nomenclature` |
| `cages` | Their own CAGE codes → expands to approved NSNs |
| `excludeKeywords` | Things they never want to see |

### 6. `Match` — why an RFQ was shown to a vendor

| Field | Meaning |
|---|---|
| `rfqId`, `profileId` | |
| `matchedBy` | `nsn`, `approvedSource`, `fsc`, `keyword`, or `ai` (in that order of trust) |
| `matchReason` | Human-readable, e.g. `FSC 5305 (Screws)` or `keyword "BOLT"` |
| `confidence` | `exact` for rules, `suggested` for AI |

## Storage layers

1. **Raw** (S3, never modified): `raw/html/<issueDate>/page-NN.html`, `raw/bulk/inYYMMDD.txt`
2. **Parsed** (S3 JSON now, Postgres later): `rfqs/<issueDate>.json`, `rfqs/latest.json`, `runs/<runId>.json`
3. **Matches**: computed from parsed rows plus a profile; cheap to recompute
