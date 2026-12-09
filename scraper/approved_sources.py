# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "beautifulsoup4", "lxml"]
# ///
"""DIBBS approved sources: which CAGE codes are approved to supply which NSNs.

Downloads the last few daily batch-quote zips (bqYYMMDD.zip) from dibbs2,
pulls out only the approved-source member (asYYMMDD.txt), parses it, and
writes:
  data/reference/approved-sources.json  [{nsn, cage, partNumber, companyName, sourceFile}]
  data/reference/cage-index.json        {cage: {companyName, nsns: [...]}}

File format (RfqFileDefs.aspx): comma delimited, double-quote enclosed,
  NSN, Approved Source CAGE, Part Number, Approved Source Company Name
  "6640014392807","08071","XX63 1K1 15","MILLIPORE CORPORATION"

Usage:  uv run scraper/approved_sources.py [--days 3]   # download + build
        uv run scraper/approved_sources.py --parse-only # rebuild from data/raw/bulk/as*.txt
        uv run scraper/approved_sources.py --cage 08071 # NSNs + open RFQ lines for a CAGE
        uv run scraper/approved_sources.py --self-test  # synthetic fixture, no network
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import zipfile
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urljoin

sys.path.insert(0, str(Path(__file__).resolve().parent))
from scrape_dibbs import BULK, DATA, Polite, form_fields  # noqa: E402

from bs4 import BeautifulSoup  # noqa: E402

RAW = DATA / "raw" / "bulk"
REF = DATA / "reference"
MAX_ZIP_BYTES = 20 * 1024 * 1024      # the real files are ~50 KB
MAX_MEMBER_BYTES = 50 * 1024 * 1024   # zip-bomb guard on the uncompressed member
ZIP_RE = re.compile(r"^bq(\d{6})\.zip$")
AS_RE = re.compile(r"^as(\d{6})\.txt$", re.I)
CAGE_RE = re.compile(r"^[A-Z0-9]{5}$")


# ---------- download ----------

def get_dibbs2(h: Polite, url: str):
    """GET a dibbs2 file, accepting dibbs2's own copy of the DoD consent page
    if it shows up (same handling as scrape_dibbs.fetch_bulk)."""
    r = h.req("GET", url)
    if b"butAgree" in r.content:
        fields, action = form_fields(BeautifulSoup(r.text, "lxml"))
        fields["butAgree"] = "OK"
        h.req("POST", urljoin(r.url, action), data=fields)
        print("  consent accepted on dibbs2")
        r = h.req("GET", url)
    return r


def fetch_zips(h: Polite, days: int) -> list[Path]:
    """Newest `days` available bq*.zip files, walking back over weekdays.
    Files already on disk are reused, not downloaded again."""
    RAW.mkdir(parents=True, exist_ok=True)
    got: list[Path] = []
    d, tries = date.today(), 0
    while len(got) < days and tries < days + 10:
        tries += 1
        d -= timedelta(days=1)
        if d.weekday() >= 5:
            continue
        name = f"bq{d:%y%m%d}.zip"
        dest = RAW / name
        if dest.exists() and zipfile.is_zipfile(dest):
            print(f"  {name}: already on disk")
            got.append(dest)
            continue
        try:
            r = get_dibbs2(h, f"{BULK}/{name}")
        except RuntimeError:
            continue
        body = r.content
        if not body.startswith(b"PK\x03\x04") or len(body) > MAX_ZIP_BYTES:
            print(f"  {name}: not a zip file ({len(body):,} bytes); skipping", file=sys.stderr)
            continue
        dest.write_bytes(body)
        got.append(dest)
        print(f"  {name}: {len(body):,} bytes")
    return got


def extract_as(zip_path: Path) -> Path | None:
    """Copy only the asYYMMDD.txt member out of the zip. Nothing else is read,
    nothing is executed, and members with path separators are rejected."""
    with zipfile.ZipFile(zip_path) as z:
        for info in z.infolist():
            n = info.filename
            if "/" in n or "\\" in n or ".." in n or ":" in n:
                print(f"  {zip_path.name}: rejected member {n!r} (path separator)", file=sys.stderr)
                continue
            if not AS_RE.match(n):
                continue
            if info.file_size > MAX_MEMBER_BYTES:
                print(f"  {zip_path.name}: {n} too large ({info.file_size:,}); skipping", file=sys.stderr)
                continue
            data = z.read(info)  # bytes in memory, never extractall
            out = RAW / n.lower()
            out.write_bytes(data)
            return out
    print(f"  {zip_path.name}: no as*.txt member", file=sys.stderr)
    return None


# ---------- parse ----------

def fmt_nsn(digits: str) -> str:
    return f"{digits[:4]}-{digits[4:6]}-{digits[6:9]}-{digits[9:]}"


def clean(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


# One record per line. Quotes inside a part number are not escaped in the real
# files (e.g. `"...","1JX75","W3B2(4X) 52/13 BLACK 4"",""`), which makes the csv
# module swallow the following lines, so split on the `","` delimiters instead:
# NSN and CAGE never contain quotes, the part number takes everything up to the
# last `","`, and the company name is what follows it.
LINE_RE = re.compile(r'^"([^"]*)","([^"]*)","(.*)","(.*?)"$')


def parse_as(text: str, source_file: str) -> tuple[list[dict], int]:
    """Parse one as*.txt. Returns (rows, skipped). NSNs are formatted with
    dashes to match data/rfqs (8305-00-242-6323). Rows whose first field is
    not a 13-digit NSN (local stock numbers like 1560LN0027922, part-number
    items) or whose CAGE is not 5 characters are skipped and counted."""
    rows, skipped = [], 0
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        m = LINE_RE.match(line)
        if not m:
            skipped += 1
            continue
        nsn_raw, cage, pn, name = (clean(f) for f in m.groups())
        digits = re.sub(r"\D", "", nsn_raw)
        cage = cage.upper()
        if len(digits) != 13 or not CAGE_RE.match(cage):
            skipped += 1
            continue
        rows.append({"nsn": fmt_nsn(digits), "cage": cage, "partNumber": pn,
                     "companyName": name, "sourceFile": source_file})
    return rows, skipped


def decode(b: bytes) -> str:
    try:
        return b.decode("utf-8-sig")
    except UnicodeDecodeError:
        return b.decode("cp1252", errors="replace")


def build(as_files: list[Path]) -> dict:
    """Newest file first, so a duplicate keeps its most recent sourceFile."""
    seen, rows, skipped, raw_rows = set(), [], 0, 0
    for p in sorted(as_files, key=lambda p: p.name, reverse=True):
        parsed, sk = parse_as(decode(p.read_bytes()), p.name)
        raw_rows += len(parsed)
        skipped += sk
        for r in parsed:
            key = (r["nsn"], r["cage"], r["partNumber"])
            if key in seen:
                continue
            seen.add(key)
            rows.append(r)
    rows.sort(key=lambda r: (r["cage"], r["nsn"], r["partNumber"]))

    names: dict[str, Counter] = {}
    nsns: dict[str, set] = {}
    for r in rows:
        names.setdefault(r["cage"], Counter())[r["companyName"]] += 1
        nsns.setdefault(r["cage"], set()).add(r["nsn"])
    index = {c: {"companyName": names[c].most_common(1)[0][0], "nsns": sorted(nsns[c])}
             for c in sorted(nsns)}

    REF.mkdir(parents=True, exist_ok=True)
    (REF / "approved-sources.json").write_text(json.dumps(rows, indent=1) + "\n")
    (REF / "cage-index.json").write_text(json.dumps(index, indent=1) + "\n")
    return {"files": [p.name for p in as_files], "rawRows": raw_rows, "skipped": skipped,
            "rows": len(rows), "cages": len(index), "nsns": len({r["nsn"] for r in rows})}


# ---------- CAGE lookup ----------

def open_rfq_lines() -> list[dict]:
    """Open RFQ lines across data/rfqs/*.json, deduped on the line id.
    latest.json is read last so its enriched fields (isOpen) win."""
    today = date.today().isoformat()
    files = sorted(p for p in (DATA / "rfqs").glob("*.json") if p.name != "latest.json")
    if (DATA / "rfqs" / "latest.json").exists():
        files.append(DATA / "rfqs" / "latest.json")
    lines: dict[str, dict] = {}
    for p in files:
        for r in json.loads(p.read_text()):
            key = r.get("id") or f"{r.get('solicitation')}:{r.get('prNumber')}:{r.get('nsn') or r.get('partNumber')}"
            lines[key] = r
    out = []
    for r in lines.values():
        is_open = r["isOpen"] if "isOpen" in r else str(r.get("status", "")).lower() == "open"
        if is_open and r.get("nsn") and r.get("returnByDate", "") >= today:
            out.append(r)
    return out


def lookup(cage: str) -> None:
    cage = cage.strip().upper()
    idx_path = REF / "cage-index.json"
    if not idx_path.exists():
        raise SystemExit("No data/reference/cage-index.json yet; run without --cage first.")
    entry = json.loads(idx_path.read_text()).get(cage)
    if not entry:
        raise SystemExit(f"CAGE {cage} is not in the approved-source files loaded.")
    nsns = set(entry["nsns"])
    name = entry["companyName"] or "(no company name in the DIBBS file)"
    print(f"{cage}  {name}  ({len(nsns)} NSNs)")
    for n in entry["nsns"]:
        print(f"  {n}")
    hits = [r for r in open_rfq_lines() if r["nsn"] in nsns]
    print(f"\n{len(hits)} open RFQ line(s) in data/rfqs/*.json match these NSNs")
    for r in sorted(hits, key=lambda r: (r.get("returnByDate", ""), r["solicitation"])):
        print(f"  {r['solicitation']}  {r['nsn']}  qty {r.get('quantity', '?')}  "
              f"due {r.get('returnByDate', '?')}  {r.get('nomenclature', '')}")


# ---------- self-test ----------

def self_test() -> None:
    import tempfile

    global RAW
    fixture = ('"6640014392807","08071","XX63 1K1 15","MILLIPORE CORPORATION"\r\n'
               '"5305001234567","1abc2","PN-1, REV A","ACME, INC."\r\n'
               '"5970014696323","1JX75","W3B2(4X) 52/13 BLACK 4"",""\r\n'
               '"1560LN0027922","97499","205-030-260-013",""\r\n'
               '"5305001234567","TOOLONG","X","Y"\r\n'
               'garbage line\r\n')
    rows, skipped = parse_as(fixture, "as261201.txt")
    assert skipped == 3, skipped
    assert len(rows) == 3, rows
    assert rows[0] == {"nsn": "6640-01-439-2807", "cage": "08071", "partNumber": "XX63 1K1 15",
                       "companyName": "MILLIPORE CORPORATION", "sourceFile": "as261201.txt"}, rows[0]
    assert rows[1]["cage"] == "1ABC2" and rows[1]["partNumber"] == "PN-1, REV A"
    assert rows[1]["companyName"] == "ACME, INC."
    assert rows[2]["partNumber"] == 'W3B2(4X) 52/13 BLACK 4"' and rows[2]["companyName"] == ""

    with tempfile.TemporaryDirectory() as tmp:
        RAW = Path(tmp)
        zp = RAW / "bq261201.zip"
        with zipfile.ZipFile(zp, "w") as z:
            z.writestr("../as261201.txt", "evil")
            z.writestr("sub/as261201.txt", "evil")
            z.writestr("bq261201.txt", "ignored")
            z.writestr("AS261201.TXT", fixture)
        out = extract_as(zp)
        assert out == RAW / "as261201.txt" and out.read_bytes() == fixture.encode()
        assert sorted(p.name for p in RAW.iterdir()) == ["as261201.txt", "bq261201.zip"]
    print("self-test passed")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=3, help="how many recent bq*.zip files to use")
    ap.add_argument("--parse-only", action="store_true", help="rebuild from data/raw/bulk/as*.txt, no network")
    ap.add_argument("--cage", help="print this CAGE's NSNs and matching open RFQ lines")
    ap.add_argument("--self-test", action="store_true", help="run the synthetic fixture test")
    a = ap.parse_args()

    if a.self_test:
        return self_test()
    if a.cage:
        return lookup(a.cage)

    if a.parse_only:
        as_files = sorted(RAW.glob("as*.txt"), key=lambda p: p.name, reverse=True)[: a.days]
    else:
        h = Polite()
        zips = fetch_zips(h, a.days)
        as_files = [p for p in (extract_as(z) for z in zips) if p]
    if not as_files:
        raise SystemExit("No as*.txt files available.")
    stats = build(as_files)
    print(json.dumps(stats, indent=1))


if __name__ == "__main__":
    main()
