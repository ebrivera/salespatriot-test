# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "beautifulsoup4", "lxml", "boto3"]
# ///
"""Polite DIBBS RFQ scraper.

Accepts the DoD consent notice, pages through one day's "RFQs by issue date"
grid, saves raw HTML, and writes normalized JSON to data/rfqs/.

Usage:  uv run scraper/scrape_dibbs.py [--date MM-DD-YYYY] [--max-pages N]
                                       [--bulk-days N] [--parse-only]
"""
from __future__ import annotations

import argparse
import json
import random
import re
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

BASE = "https://www.dibbs.bsm.dla.mil"
BULK = "https://dibbs2.bsm.dla.mil/Downloads/RFQ/Archive"
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) dibbs-research-scraper/0.1"

MIN_DELAY = 2.5   # seconds between requests (plus jitter)
JITTER = 1.5
MAX_RETRIES = 4
MAX_CONSECUTIVE_FAILURES = 3


class Polite:
    """One-at-a-time HTTP with a floor delay, jitter and exponential backoff."""

    def __init__(self) -> None:
        self.s = requests.Session()
        self.s.headers["User-Agent"] = UA
        self.last = 0.0
        self.failures = 0

    def _wait(self) -> None:
        gap = MIN_DELAY + random.uniform(0, JITTER)
        sleep_for = self.last + gap - time.monotonic()
        if sleep_for > 0:
            time.sleep(sleep_for)

    def req(self, method: str, url: str, **kw) -> requests.Response:
        backoff = 5.0
        for attempt in range(1, MAX_RETRIES + 1):
            self._wait()
            try:
                r = self.s.request(method, url, timeout=60, **kw)
            except requests.RequestException as e:
                r, err = None, str(e)
            self.last = time.monotonic()
            if r is not None and r.status_code < 400:
                self.failures = 0
                return r
            status = r.status_code if r is not None else err
            retryable = r is None or r.status_code == 429 or r.status_code >= 500
            print(f"  ! {method} {url} -> {status} (attempt {attempt})", file=sys.stderr)
            if not retryable:
                break
            ra = r.headers.get("Retry-After") if r is not None else None
            time.sleep(float(ra) if ra and ra.isdigit() else backoff)
            backoff *= 2
        self.failures += 1
        if self.failures >= MAX_CONSECUTIVE_FAILURES:
            raise SystemExit("Stopping: 3 consecutive failed requests.")
        raise RuntimeError(f"request failed: {method} {url}")


def form_fields(soup: BeautifulSoup) -> tuple[dict, str]:
    form = soup.find("form")
    fields = {
        i["name"]: i.get("value", "")
        for i in form.find_all("input")
        if i.get("name") and i.get("type", "text") in ("hidden", "text")
    }
    return fields, form.get("action", "")


def accept_consent(h: Polite) -> None:
    r = h.req("GET", f"{BASE}/dodwarning.aspx?goto=%2fRFQ%2fRfqDates.aspx%3fcategory%3dissue")
    soup = BeautifulSoup(r.text, "lxml")
    if not soup.find("input", {"name": "butAgree"}):
        return  # already past it
    fields, action = form_fields(soup)
    fields["butAgree"] = "OK"
    h.req("POST", urljoin(r.url, action), data=fields)
    print("consent accepted")


def latest_issue_date(h: Polite) -> str:
    r = h.req("GET", f"{BASE}/RFQ/RfqDates.aspx?category=issue")
    dates = re.findall(r"RfqRecs\.aspx\?category=issue&amp;TypeSrch=dt&amp;Value=(\d\d-\d\d-\d{4})", r.text)
    if not dates:
        raise SystemExit("No issue dates found on RfqDates page.")
    return max(dates, key=lambda d: datetime.strptime(d, "%m-%d-%Y"))


def text(el) -> str:
    return re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip() if el else ""


def iso(d: str) -> str:
    try:
        return datetime.strptime(d.strip(), "%m-%d-%Y").date().isoformat()
    except ValueError:
        return d.strip()


def parse_page(html: str) -> tuple[list[dict], int | None, str | None]:
    soup = BeautifulSoup(html, "lxml")
    m = re.search(r"Records Found:\s*(?:<[^>]+>\s*)*([\d,]+)", html)
    total = int(m.group(1).replace(",", "")) if m else None
    rows = []
    first_rownum = None
    for span in soup.select("span[id$='_lblNsn']"):
        prefix = span["id"][: -len("lblNsn")]
        get = lambda name: soup.find(id=prefix + name)

        nsn_a = span.find("a")
        nsn_raw = text(nsn_a) if nsn_a else text(span).replace("Mil-Spec", "").strip()
        digits = re.sub(r"\D", "", nsn_raw)
        is_nsn = len(digits) == 13 and re.fullmatch(r"\d{4}-\d{2}-\d{3}-\d{4}", nsn_raw) is not None

        sol_span = get("lblSolicitation")
        sol = ""
        set_aside = None
        if sol_span:
            for a in sol_span.find_all("a"):
                t = text(a)
                if re.fullmatch(r"[A-Z0-9]{6}-\d{2}-[A-Z]-[A-Z0-9]{4}", t):
                    sol = t
                    break
            for img in sol_span.find_all("img"):
                alt = img.get("alt", "")
                if "aside" in alt.lower():
                    set_aside = alt
        sol = sol or text(sol_span).split(" ")[0]

        pr_text = text(get("lblPr"))
        pr_m = re.match(r"(\S+)", pr_text)
        qty_m = re.search(r"QTY:\s*([\d,]+)", pr_text)

        status_span = get("lblStatus")
        status = ""
        if status_span:
            colored = status_span.find("span")
            status = text(colored) if colored else text(status_span)
            status = re.sub(r"\buote\b", "", status).strip()

        techdocs = text(get("lblTechnicalDocuments"))
        rownum = text(get("lblRowNum"))
        first_rownum = first_rownum or rownum

        rfq = {
            "solicitation": sol,
            "nsn": nsn_raw if is_nsn else "",
            "fsc": digits[:4] if is_nsn else "",
            "nomenclature": text(get("lblNomenclature")),
            "issueDate": iso(text(get("lblIssued"))),
            "returnByDate": iso(text(get("lblReturnBy"))),
            "dibbsUrl": f"{BASE}/rfq/rfqrec.aspx?sn={sol.replace('-', '')}",
        }
        if not is_nsn and nsn_raw:
            rfq["partNumber"] = nsn_raw
        if qty_m:
            rfq["quantity"] = int(qty_m.group(1).replace(",", ""))
        if status:
            rfq["status"] = status
        if pr_m:
            rfq["prNumber"] = pr_m.group(1)
        rfq["techDocs"] = "tech docs" in techdocs.lower()
        if set_aside:
            rfq["setAside"] = set_aside
        if span.find(string=re.compile("Mil-Spec")):
            rfq["milSpec"] = True
        rows.append(rfq)
    return rows, total, first_rownum


S3_BUCKET: str | None = None  # set by --s3-bucket


def to_s3(path: Path) -> None:
    """Upload a file the moment it is written; key mirrors its path under data/."""
    if not S3_BUCKET:
        return
    import boto3

    key = path.relative_to(DATA).as_posix()
    boto3.client("s3").upload_file(str(path), S3_BUCKET, key)


def scrape_day(h: Polite, day: str, max_pages: int | None) -> list[Path]:
    url = f"{BASE}/RFQ/RfqRecs.aspx?category=issue&TypeSrch=dt&Value={day}"
    out = DATA / "raw" / "html" / iso(day)
    out.mkdir(parents=True, exist_ok=True)
    r = h.req("GET", url)
    if "butAgree" in r.text:
        raise SystemExit("Still on the consent page; aborting.")
    pages = [out / "page-01.html"]
    pages[0].write_text(r.text)
    to_s3(pages[0])
    _, total, first = parse_page(r.text)
    n_pages = -(-total // 50) if total else 1
    if max_pages:
        n_pages = min(n_pages, max_pages)
    print(f"{day}: {total} records, fetching {n_pages} page(s)")
    html = r.text
    seen_first = {first}
    for n in range(2, n_pages + 1):
        fields, action = form_fields(BeautifulSoup(html, "lxml"))
        fields["__EVENTTARGET"] = "ctl00$cph1$grdRfqSearch"
        fields["__EVENTARGUMENT"] = f"Page${n}"
        try:
            r = h.req("POST", urljoin(r.url, action), data=fields)
        except RuntimeError as e:
            print(f"  page {n} failed: {e}; stopping pagination", file=sys.stderr)
            break
        rows, _, first = parse_page(r.text)
        if not rows or first in seen_first:
            print(f"  page {n} did not advance; stopping", file=sys.stderr)
            break
        seen_first.add(first)
        html = r.text
        p = out / f"page-{n:02d}.html"
        p.write_text(html)
        to_s3(p)
        pages.append(p)
        print(f"  page {n}/{n_pages}: {len(rows)} rows")
    return pages


def build_json(day_iso: str) -> int:
    rows, seen = [], set()
    for p in sorted((DATA / "raw" / "html" / day_iso).glob("page-*.html")):
        for r in parse_page(p.read_text())[0]:
            key = json.dumps(r, sort_keys=True)
            if key in seen:
                continue
            seen.add(key)
            rows.append(r)
    out = DATA / "rfqs"
    out.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(rows, indent=1)
    (out / f"{day_iso}.json").write_text(payload)
    to_s3(out / f"{day_iso}.json")
    # latest.json is written by build_dataset.py (all days), so parallel runs don't clash.
    return len(rows)


def fetch_bulk(h: Polite, days: int) -> list[str]:
    out = DATA / "raw" / "bulk"
    out.mkdir(parents=True, exist_ok=True)
    got, d, tries = [], date.today(), 0
    while len(got) < days and tries < days + 7:
        tries += 1
        d -= timedelta(days=1)
        if d.weekday() >= 5:
            continue
        name = f"in{d:%y%m%d}.txt"
        try:
            r = h.req("GET", f"{BULK}/{name}")
        except RuntimeError:
            continue
        if b"butAgree" in r.content:  # dibbs2 has its own copy of the DoD consent page
            fields, action = form_fields(BeautifulSoup(r.text, "lxml"))
            fields["butAgree"] = "OK"
            h.req("POST", urljoin(r.url, action), data=fields)
            print("  consent accepted on dibbs2")
            r = h.req("GET", f"{BULK}/{name}")
        body = r.content
        if b"butAgree" in body or b"<html" in body[:500].lower():
            print(f"  bulk {name}: got an HTML page, not a file; skipping", file=sys.stderr)
            continue
        (out / name).write_bytes(body)
        to_s3(out / name)
        got.append(name)
        print(f"  bulk {name}: {len(body):,} bytes")
    return got


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", help="issue date MM-DD-YYYY (default: latest on DIBBS)")
    ap.add_argument("--max-pages", type=int, default=None)
    ap.add_argument("--bulk-days", type=int, default=3, help="daily in*.txt files to fetch (0 = skip)")
    ap.add_argument("--bulk-only", action="store_true", help="only fetch bulk in*.txt files")
    ap.add_argument("--parse-only", action="store_true", help="rebuild JSON from saved HTML, no network")
    ap.add_argument("--s3-bucket", help="also upload every raw page and JSON file to this S3 bucket as it is written")
    a = ap.parse_args()
    global S3_BUCKET
    S3_BUCKET = a.s3_bucket

    if a.parse_only:
        day_iso = iso(a.date) if a.date else max(p.name for p in (DATA / "raw" / "html").iterdir())
        print(f"{build_json(day_iso)} rows -> data/rfqs/{day_iso}.json")
        return

    h = Polite()
    if a.bulk_only:
        print(f"bulk files: {fetch_bulk(h, a.bulk_days or 3) or 'none'}")
        return
    accept_consent(h)
    day = a.date or latest_issue_date(h)
    pages = scrape_day(h, day, a.max_pages)
    n = build_json(iso(day))
    print(f"{n} rows from {len(pages)} page(s) -> data/rfqs/{iso(day)}.json")
    if a.bulk_days:
        got = fetch_bulk(h, a.bulk_days)
        print(f"bulk files: {got or 'none'}")


if __name__ == "__main__":
    main()
