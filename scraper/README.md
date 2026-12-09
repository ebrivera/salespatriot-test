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
