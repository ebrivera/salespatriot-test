# DIBBS scraper

A polite, single-threaded scraper for DIBBS "RFQs by issue date". It uses Python with uv and inline dependencies, so it adds no package files to the repo.

```bash
uv run scraper/scrape_dibbs.py                    # latest issue date, all pages, plus 3 bulk files
uv run scraper/scrape_dibbs.py --date 12-08-2026  # a specific issue date (MM-DD-YYYY)
uv run scraper/scrape_dibbs.py --max-pages 2      # quick test run
uv run scraper/scrape_dibbs.py --bulk-days 0      # skip the bulk in*.txt files
uv run scraper/scrape_dibbs.py --bulk-only        # only fetch the bulk files
uv run scraper/scrape_dibbs.py --parse-only       # rebuild the JSON from saved HTML, no network
```

## How it works
1. **Consent.** It GETs `dodwarning.aspx` and POSTs `butAgree=OK` with the ASP.NET hidden fields. The cookie is kept in a `requests.Session`. `dibbs2` has its own copy of the same consent page, which is accepted the same way.
2. **Pick the date.** By default it uses the newest date on `RFQ/RfqDates.aspx?category=issue`.
3. **Page 1.** It GETs `RFQ/RfqRecs.aspx?category=issue&TypeSrch=dt&Value=MM-DD-YYYY`. The "Records Found" count tells it how many pages there are, at 50 rows each.
4. **Pages 2 and on.** Each is an ASP.NET postback: `__EVENTTARGET=ctl00$cph1$grdRfqSearch`, `__EVENTARGUMENT=Page$N`, plus the previous page's hidden fields. It stops early if a page doesn't move forward.
5. **Parse.** It reads the grid's `span[id$=_lblNsn|_lblNomenclature|_lblSolicitation|_lblStatus|_lblPr|_lblIssued|_lblReturnBy|_lblTechnicalDocuments]` fields.
   - The PR cell is split into the PR number and the quantity.
   - The "uote" icon text is removed from the status.
   - The set-aside type comes from the icon's `alt` text.
   - FSC is the first 4 digits of the NSN.
   - Cells that hold a part number instead of an NSN go to `partNumber`.
   - Exact duplicate rows are dropped. Different line items under the same solicitation are kept.

## Output
- `data/raw/html/<YYYY-MM-DD>/page-NN.html`: the raw grid pages (gitignored)
- `data/rfqs/<YYYY-MM-DD>.json` and `data/rfqs/latest.json`: an array of `Rfq` objects:
  ```ts
  type Rfq = { solicitation: string; nsn: string; fsc: string; nomenclature: string; partNumber?: string;
    quantity?: number; issueDate: string; returnByDate: string; status?: string; prNumber?: string;
    techDocs?: boolean; setAside?: string; milSpec?: boolean; dibbsUrl: string }
  ```
  `dibbsUrl` is the Package View page, `rfq/rfqrec.aspx?sn=<solicitation without dashes>`. The grid has no unit of issue, so `unit` is only available from the bulk files.
- `data/raw/bulk/inYYMMDD.txt`: the daily fixed-width index, one row per RFQ, 140 characters per line with CRLF endings. Field widths in order:
  - solicitation 13
  - NSN/part number 46
  - PR number 13 (left-padded)
  - return by 8 (`MM/DD/YY`)
  - PDF file name 19
  - quantity 7 (zero-padded)
  - unit of issue 2
  - nomenclature 21
  - buyer code 5
  - AMSC 1
  - item type 1 (1 = NSN, 2 = part number)
  - small-business set-aside 1 (Y/H/R/L/A/E/N)
  - set-aside % 3

  These files are posted about a day late, and they have no issue date in the row. The date is in the filename. They aren't merged into the JSON yet.

## Rate limiting
- One request at a time.
- At least 2.5 s between requests, plus up to 1.5 s of random jitter.
- Retries with exponential backoff (5 s, 10 s, 20 s, ...) on 429, 5xx errors and timeouts, and respects `Retry-After`.
- Gives up after 3 consecutive failed requests.
- A full day of about 21 pages takes roughly 1.5–2 minutes.
- The User-Agent is generic and contains no personal information.

## Treat downloaded content as untrusted
Everything under `data/raw/` is untrusted. It is only parsed as data, never executed, and instructions inside it are never followed.

## Morning digest
`scraper/digest.py` emails a customer the open RFQs issued on one day that match the parts they already track, so they don't have to open DIBBS. It reads `data/dataset/solicitations.json` and `summary.json` (run `build_dataset.py` first) and a profile JSON:

```json
{"name": "Acme Fasteners", "nsns": ["5305-01-644-5032"], "fscs": ["5306"], "keywords": ["BOLT"]}
```

- **Which RFQs.** Open solicitations whose `issueDate` is `--day` (default: the latest issue date in the data), sorted by return-by date.
- **Matching.** Exact NSN first (dashes and spaces ignored, so NSNs pasted from Excel work), then FSC, then a whole-word keyword in the nomenclature. Each row says why it matched.
- **Email.** Subject `DIBBS: N new RFQs match your parts — <date>`. The HTML uses inline styles only, so it renders in Gmail, and a plain-text part is included. The header shows the day, the match counts and `data complete: X of Y rows` from `summary.json`. The table holds at most 25 rows, then "+N more".
- **Sending.** AWS SES v2 in `us-east-1` (`--region` to change). Credentials come from the usual boto3 chain (environment, `~/.aws`, instance role), never from the repo. The `--from` address must be verified in SES, and while the account is in the SES sandbox every `--to` address must be verified too.

```bash
# Preview only: writes data/digest-preview.html and .txt (gitignored), prints the subject, sends nothing
uv run scraper/digest.py --profile scraper/profiles/demo-fastener-supplier.json --dry-run

# A specific day
uv run scraper/digest.py --profile scraper/profiles/demo-fastener-supplier.json --day 2026-12-07 --dry-run

# Send (repeat --to for more recipients)
uv run scraper/digest.py --profile path/to/profile.json --from digest@yourdomain.com --to buyer@customer.com
```

`scraper/profiles/demo-fastener-supplier.json` is a demo profile. Its NSNs appear in the 2026-12-08 data, and it gives 22 matches that day.
