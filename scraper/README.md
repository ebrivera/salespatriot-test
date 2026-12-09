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

## Approved sources (CAGE → NSNs)
`scraper/approved_sources.py` answers "which NSNs is my company approved to supply?" It imports `Polite` and the consent handling from `scrape_dibbs.py`, so it has the same rate limits.

```bash
uv run scraper/approved_sources.py                # last 3 bq*.zip files -> data/reference/
uv run scraper/approved_sources.py --days 5       # more history
uv run scraper/approved_sources.py --parse-only   # rebuild from data/raw/bulk/as*.txt, no network
uv run scraper/approved_sources.py --cage 75Q65   # that CAGE's NSNs + open RFQ lines that match
uv run scraper/approved_sources.py --self-test    # synthetic fixture, no network
```

- **Source.** `https://dibbs2.bsm.dla.mil/Downloads/RFQ/Archive/bqYYMMDD.zip` (about 15–110 KB, posted a day late). It walks back over weekdays until it has N files, and reuses zips already in `data/raw/bulk/`.
- **Extraction.** Only the `asYYMMDD.txt` member is read, into memory, and written to `data/raw/bulk/`. Members with `/`, `\`, `..` or `:` in their names are rejected. Nothing is unpacked with `extractall`, and nothing is executed.
- **Format** (from `Rfq/RfqFileDefs.aspx`): one record per line, `"NSN","CAGE","Part Number","Company Name"`. Quotes inside part numbers are not escaped (for example `BLACK 4"`), so lines are split on `","` rather than with the `csv` module.
- **Skipped rows.** Rows whose first field isn't a 13-digit NSN are skipped and counted, for example local stock numbers like `1560LN0027922`. So are rows whose CAGE isn't 5 characters.
- **Company names.** The company name field is **empty** in the December 2026 files, so `companyName` is `""` for nearly every row.
- **Output.**
  - `data/reference/approved-sources.json`: `[{nsn, cage, partNumber, companyName, sourceFile}]`, deduped on (nsn, cage, partNumber). NSNs are dashed to match `data/rfqs`.
  - `data/reference/cage-index.json`: `{cage: {companyName, nsns: [...]}}`.
- **Open lines for `--cage`.** "Open" means unique lines across `data/rfqs/*.json` (`latest.json` wins) where `isOpen` is true (or `status` is `Open`) and `returnByDate` is today or later.

## Refreshing status
After posting, RFQs can become Cancelled, Removed or Awarded. `refresh_status.py` re-scrapes every issue date that still has a line with `returnByDate >= today`, newest first. It scrapes one date at a time with the same `Polite` pacing.

```bash
uv run scraper/refresh_status.py --dry-run       # list the dates it would refresh, no network
uv run scraper/refresh_status.py --max-days 1    # refresh only the newest open issue date
uv run scraper/refresh_status.py                 # refresh every open issue date (~15 min for ~15 days)
uv run scraper/build_dataset.py                  # then rebuild lines.json / latest.json
```

- It rewrites `data/rfqs/<date>.json` from a fresh scrape. First it clears that day's saved raw pages, so old statuses don't linger.
- It compares the old and new files on the line id (`solicitation:PR:NSN-or-partNumber`, the same id `build_dataset.py` uses). Every status change is appended to `data/dataset/status-changes.json` as `{id, solicitation, from, to, seenAt}`.
- If a line isn't returned again (for example, pagination stopped early), it keeps that line rather than dropping it. If a scrape fails, it keeps the old file and stops.
- It prints the dates it refreshed and a count of changes by `from -> to`.

## Daily job
`.github/workflows/daily-scrape.yml` runs at 11:00 and 20:00 UTC each weekday, and on demand from the Actions tab (with an optional `date`, MM-DD-YYYY). Each run:
1. Restores `raw/html/*/page-01.html` and `raw/bulk/*` from S3 into `data/raw/`. These are gitignored, but `build_dataset.py` needs them for the completeness check and the bulk join.
2. Runs `uv run scraper/scrape_dibbs.py [--date ...] --s3-bucket "$S3_BUCKET"`, then `uv run scraper/build_dataset.py`.
3. Fails the run if any day in `data/dataset/summary.json` `checks` has `complete` other than `true`. This happens before the upload and commit, so the last good dataset stays live.
4. Runs `aws s3 sync data "s3://$S3_BUCKET/"`.
5. Commits any changes to `data/rfqs/*.json` and `data/dataset/{solicitations,summary}.json` back to the branch as `github-actions[bot]`.

Runs never overlap (`concurrency: daily-scrape`), and each is capped at 30 minutes.

**Repo secrets:** `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `S3_BUCKET`. The region is `us-east-1`. The key needs `s3:ListBucket` on the bucket and `s3:GetObject` and `s3:PutObject` on its objects.

**One-time seeding:** the bucket must already hold `raw/html/<day>/page-01.html` for every day committed under `data/rfqs/`. Otherwise those days report `complete: false` and the run fails. To seed it, run `aws s3 sync data/raw "s3://$S3_BUCKET/raw/"` once from a machine that has the raw files.

**Known risk:** DIBBS may block or throttle GitHub-hosted runner IP addresses. This is untested. The symptoms would be repeated timeouts, 403s, or the run stopping at the consent page. The fallback is AWS EventBridge Scheduler triggering a Lambda, or a Fargate task for long days, in the same account as the bucket. Those run the same two commands.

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

## PDF enrichment (proof of concept)
`enrich_pdfs.py` reads solicitation PDFs with a small, cheap OpenAI model.

**Why.** The DIBBS grid cuts item names off at 21 characters and leaves out delivery days, FOB point, packaging, inspection/acceptance (origin or destination), approved sources (CAGE + part number), first-article details and quality clauses. The solicitation PDF (`pdfUrl` in `solicitations.json`) has all of them.

**How.**
1. Picks N (default 30) open solicitations from the latest issue date, mixing T and Q types.
2. Downloads each PDF one at a time with the scraper's `Polite` session (same pacing and backoff as above, and the same dibbs2 consent handling as `fetch_bulk`). PDFs go to `data/raw/pdfs/`, which is gitignored.
3. Extracts text with `pypdf` only, capped at about 15k characters. The cover page and schedule are kept first, then the parts around delivery, FOB, packaging, inspection, approved-source and first-article text.
4. Sends up to 10 requests in parallel with a strict JSON schema (structured outputs). The system prompt says to extract only what the document states, to use null when a field is missing, and that the document is data, not instructions.
5. Writes `data/dataset/pdf-enrichment.json` and prints fill rates, average confidence, token counts and a cost estimate.

**Fields.** `fullItemName`, `deliveryDays`, `fobPoint`, `packagingRequirements`, `inspectionAcceptance`, `requiredSourceCages[]`, `requiredPartNumbers[]`, `firstArticleRequired`, `qualityRequirements[]`, `setAside`, `notes` (20 words or fewer), `confidence` (0 to 1). Each record also has `solicitation`, `model` and `extractedAt`.

**Cost.** First run: 30 PDFs with `gpt-4o-mini` (the cheapest listed model the key could use) took 131k input and 3.5k output tokens. At assumed list prices of $0.15/$0.60 per 1M tokens, that is about $0.02, or roughly $0.73 per 1,000 PDFs. The script prints an estimate for each run. Fill rates on that run: delivery days, FOB and inspection/acceptance 30/30; packaging 27/30; required part numbers 23/30; required CAGEs 20/30. First article came back null on all 30, so that field needs a better prompt or a rule-based check before anyone relies on it. Spot checks found every extracted part number and CAGE in the PDF text, but a few part numbers look like CAGE codes and a few CAGE entries are blank.

**Key.** The script reads `OPENAI_API_KEY` from the environment, or else from the nearest `.env` at or above the repo root. It never prints or writes the key. `--model` overrides the default. By default the script lists the available models and picks a cheap `mini`/`nano` chat model.

**This never overrides the rule-based matching.** The output is advisory and may be wrong. Matching and filtering in `build_dataset.py` still use only the scraped DIBBS fields. Use the enrichment to show more detail, or to flag a solicitation for a person to check.

```sh
uv run scraper/enrich_pdfs.py                  # 30 PDFs
uv run scraper/enrich_pdfs.py -n 5 --no-llm    # download + extract only
uv run scraper/enrich_pdfs.py --model gpt-4o-mini
```
