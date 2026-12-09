# /// script
# requires-python = ">=3.10"
# ///
"""Build one labeled, de-duplicated dataset from every scraped day.

Reads data/rfqs/<YYYY-MM-DD>.json (one file per issue date) and the bulk
index files data/raw/bulk/inYYMMDD.txt, applies the rules in docs/data-model.md,
and writes:

  data/dataset/lines.json          every RFQ line, one per id, all labels
  data/dataset/solicitations.json  one row per solicitation (what the UI should list)
  data/dataset/summary.json        counts per day and per category, for sanity checks
  data/rfqs/latest.json            open item lines across all days (what the app reads)

No network access. Run: uv run scraper/build_dataset.py
"""
import json
import re
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RFQ_DIR = ROOT / "data" / "rfqs"
BULK_DIR = ROOT / "data" / "raw" / "bulk"
FSC_NAMES = ROOT / "data" / "reference" / "fsc-names.tsv"  # DIBBS "FSC ~ DLA Managed" list
OUT_DIR = ROOT / "data" / "dataset"
DAY_FILE = re.compile(r"^\d{4}-\d{2}-\d{2}\.json$")

SET_ASIDE = {  # grid icon text -> short label; most specific first
    "unrestricted": "unrestricted",
    "service disabled veteran": "sdvosb",
    "woman owned": "wosb",
    "hubzone": "hubzone",
    "small business": "small_business",
}

# Bulk inYYMMDD.txt fixed-width layout (scraper/README.md)
BULK_FIELDS = [
    ("solicitation", 13), ("nsnOrPart", 46), ("prNumber", 13), ("returnBy", 8),
    ("pdfFile", 19), ("quantity", 7), ("unitOfIssue", 2), ("nomenclature", 21),
    ("buyerCode", 5), ("amsc", 1), ("itemType", 1), ("setAsideCode", 1), ("setAsidePercent", 3),
]


def set_aside_label(text: str | None) -> str:
    t = (text or "").lower()
    for key, label in SET_ASIDE.items():
        if key in t:
            return label
    return "other" if t else "unknown"


def parse_bulk(path: Path) -> list[dict]:
    rows = []
    for line in path.read_text(errors="replace").splitlines():
        if len(line.strip()) < 30:
            continue
        rec, pos = {}, 0
        for name, width in BULK_FIELDS:
            rec[name] = line[pos:pos + width].strip()
            pos += width
        rows.append(rec)
    return rows


def label_line(r: dict, as_of: str) -> dict:
    sol = r["solicitation"]
    parts = sol.split("-")
    digits = re.sub(r"\D", "", r.get("nsn") or "")
    is_nsn = len(digits) == 13
    nomen = (r.get("nomenclature") or "").strip()
    pn = (r.get("partNumber") or r.get("nsn") or "").strip()
    # Pseudo part numbers 0001S... are requirements (first article, production lot testing), not items.
    line_kind = "requirement" if pn.startswith("0001S") or "FIRST ARTIC" in nomen.upper() else "item"
    status = (r.get("status") or "").strip().lower() or "unknown"
    out = dict(r)
    out.update(
        # One PR can hold several NSNs (e.g. 5 screw sizes) and several requirements, so key on the part too.
        id=f"{sol}:{r.get('prNumber', '')}:{pn}",
        lineKind=line_kind,
        itemType="nsn" if is_nsn else "partNumber",
        fsg=digits[:2] if is_nsn else "",
        fsc=digits[:4] if is_nsn else "",
        niin=digits[4:] if is_nsn else "",
        nomenclatureNoun=nomen.split(",")[0].strip(),
        solicitationType=parts[2][:1] if len(parts) > 2 else "",
        # FAR 4.1603(a)(3): Q = RFQ, U = RFQ once Q numbers run out. DFARS 204.1603(a)(3)(A)(3): T = automated RFQ.
        rfqKind={"T": "automated", "Q": "manual", "U": "manual"}.get(parts[2][:1] if len(parts) > 2 else "", "other"),
        status=status,
        # The date wins over the status text: past the deadline means closed.
        isOpen=status == "open" and r["returnByDate"] >= as_of,
        setAsideLabel=set_aside_label(r.get("setAside")),
        pdfUrl=f"https://dibbs2.bsm.dla.mil/Downloads/RFQ/{sol.replace('-', '')[-1]}/{sol.replace('-', '')}.PDF",
        source="html",
    )
    return out


def main() -> None:
    as_of = date.today().isoformat()
    day_files = sorted(p for p in RFQ_DIR.iterdir() if DAY_FILE.match(p.name))

    # 1. Every line from every day, keyed by id. Later days update earlier ones.
    lines: dict[str, dict] = {}
    raw_rows_per_day = {}
    for path in day_files:
        rows = json.loads(path.read_text())
        raw_rows_per_day[path.stem] = len(rows)
        for r in rows:
            rec = label_line(r, as_of)
            prev = lines.get(rec["id"])
            rec["firstSeenAt"] = prev["firstSeenAt"] if prev else path.stem
            rec["lastSeenAt"] = path.stem
            lines[rec["id"]] = rec

    # 2. Join the bulk index (unit of issue, set-aside %, buyer, AMSC) on solicitation + PR + part.
    # The part is in the key because one PR can hold several NSNs, each with its own unit and buyer.
    bulk = {}
    for path in sorted(BULK_DIR.glob("in*.txt")):
        for b in parse_bulk(path):
            part = re.sub(r"\W", "", b["nsnOrPart"]).upper()
            bulk[(b["solicitation"].replace("-", ""), b["prNumber"].lstrip("0"), part)] = b
    joined = 0
    for rec in lines.values():
        part = re.sub(r"\W", "", rec.get("nsn") or rec.get("partNumber") or "").upper()
        b = bulk.get((rec["solicitation"].replace("-", ""), (rec.get("prNumber") or "").lstrip("0"), part))
        if b and rec["lineKind"] == "item":
            rec["unitOfIssue"] = b["unitOfIssue"] or None
            rec["buyerCode"] = b["buyerCode"] or None
            rec["amsc"] = b["amsc"] or None
            rec["setAsideCode"] = b["setAsideCode"] or None
            rec["setAsidePercent"] = int(b["setAsidePercent"]) if b["setAsidePercent"].isdigit() else None
            joined += 1

    # 3. Fold requirement lines (first article, lot testing) into their item (same solicitation + PR).
    reqs = defaultdict(list)
    for r in lines.values():
        if r["lineKind"] == "requirement":
            reqs[(r["solicitation"], r.get("prNumber"))].append(r["nomenclature"])
    for rec in lines.values():
        rec["requirements"] = reqs.get((rec["solicitation"], rec.get("prNumber")), []) if rec["lineKind"] == "item" else []
        rec["firstArticle"] = any("FIRST ARTIC" in q for q in rec["requirements"])

    items = [r for r in lines.values() if r["lineKind"] == "item"]

    # Readable category name for each FSC.
    fsc_names = {}
    if FSC_NAMES.exists():
        for row in FSC_NAMES.read_text().splitlines()[2:]:
            code, _, title = row.partition("\t")
            if code.strip().isdigit():
                fsc_names[code.strip()] = title.strip()
    for r in lines.values():
        r["fscName"] = fsc_names.get(r["fsc"]) if r["fsc"] else None

    # 4. Same NSN in other open solicitations = real extra demand, labeled not merged.
    sols_by_nsn = defaultdict(set)
    for r in items:
        if r["nsn"] and r["isOpen"]:
            sols_by_nsn[r["nsn"]].add(r["solicitation"])
    for r in items:
        r["otherSolicitationsSameNsn"] = len(sols_by_nsn.get(r["nsn"], set()) - {r["solicitation"]}) if r["nsn"] else 0

    # 5. One row per solicitation: the thing a vendor actually quotes on.
    # "New" = first seen on the most recent issue date we have (what a vendor hasn't looked at yet).
    latest_day = max(raw_rows_per_day) if raw_rows_per_day else as_of
    grouped = defaultdict(list)
    for r in items:
        grouped[r["solicitation"]].append(r)
    solicitations = []
    for sol, rs in grouped.items():
        first = rs[0]
        solicitations.append({
            "solicitation": sol,
            "solicitationType": first["solicitationType"],
            "rfqKind": first["rfqKind"],
            "issueDate": min(r["issueDate"] for r in rs),
            "firstSeenAt": min(r["firstSeenAt"] for r in rs),
            "isNew": min(r["firstSeenAt"] for r in rs) == latest_day,
            "returnByDate": min(r["returnByDate"] for r in rs),
            "status": first["status"],
            "isOpen": any(r["isOpen"] for r in rs),
            "lineCount": len(rs),
            "totalQuantity": sum(r.get("quantity") or 0 for r in rs),
            "nsns": sorted({r["nsn"] for r in rs if r["nsn"]}),
            "partNumbers": sorted({r["partNumber"] for r in rs if r.get("partNumber")}),
            "fscs": sorted({r["fsc"] for r in rs if r["fsc"]}),
            "fscNames": sorted({r["fscName"] for r in rs if r.get("fscName")}),
            "fsgs": sorted({r["fsg"] for r in rs if r["fsg"]}),
            "nomenclature": first["nomenclature"],
            "nomenclatureNoun": first["nomenclatureNoun"],
            "firstArticle": any(r["firstArticle"] for r in rs),
            "requirements": sorted({q for r in rs for q in r["requirements"]}),
            "techDocs": any(r.get("techDocs") for r in rs),
            "milSpec": any(r.get("milSpec") for r in rs),
            "setAsideLabel": first["setAsideLabel"],
            "otherSolicitationsSameNsn": max(r["otherSolicitationsSameNsn"] for r in rs),
            "lineIds": [r["id"] for r in rs],
            "dibbsUrl": first["dibbsUrl"],
            "pdfUrl": first["pdfUrl"],
        })
    solicitations.sort(key=lambda s: (s["returnByDate"], s["solicitation"]))

    # Data-quality checks: did we get every row DIBBS says exists, and do the fields look right?
    checks = {}
    for day in raw_rows_per_day:
        page1 = ROOT / "data" / "raw" / "html" / day / "page-01.html"
        m = re.search(r"Records Found:\s*</?\w*[^>]*>?\s*([\d,]+)", page1.read_text(errors="replace")) if page1.exists() else None
        if not m and page1.exists():
            m = re.search(r"Records Found[^0-9]{0,80}([\d,]+)", page1.read_text(errors="replace"))
        expected = int(m.group(1).replace(",", "")) if m else None
        checks[day] = {"rowsParsed": raw_rows_per_day[day], "recordsFound": expected,
                       "complete": expected == raw_rows_per_day[day]}
    bad = {
        "badNsnFormat": sum(1 for r in items if r["itemType"] == "nsn" and not re.fullmatch(r"\d{4}-\d{2}-\d{3}-\d{4}", r["nsn"])),
        "missingReturnBy": sum(1 for r in items if not r.get("returnByDate")),
        "returnBeforeIssue": sum(1 for r in items if r["returnByDate"] < r["issueDate"]),
        "missingQuantity": sum(1 for r in items if not r.get("quantity")),
        "missingPr": sum(1 for r in items if not r.get("prNumber")),
        "missingFscName": sum(1 for r in items if r["fsc"] and not r.get("fscName")),
        "openButPastDue": sum(1 for r in items if r["status"] == "open" and r["returnByDate"] < as_of),
        "duplicateIds": sum(raw_rows_per_day.values()) - len(lines),
    }

    summary = {
        "checks": checks,
        "fieldProblems": bad,
        "asOf": as_of,
        "latestDay": latest_day,
        "days": raw_rows_per_day,
        "rawRows": sum(raw_rows_per_day.values()),
        "uniqueLines": len(lines),
        "itemLines": len(items),
        "requirementLines": len(lines) - len(items),
        "solicitations": len(solicitations),
        "openSolicitations": sum(s["isOpen"] for s in solicitations),
        "newSolicitations": sum(s["isNew"] for s in solicitations),
        "linesJoinedToBulk": joined,
        "byStatus": Counter(r["status"] for r in items),
        "bySetAside": Counter(r["setAsideLabel"] for r in items),
        "byItemType": Counter(r["itemType"] for r in items),
        "bySolicitationType": Counter(r["solicitationType"] for r in items),
        "topFsg": Counter(r["fsg"] for r in items if r["fsg"]).most_common(10),
        "topFsc": Counter(f"{r['fsc']} {r.get('fscName') or '?'}" for r in items if r["fsc"]).most_common(15),
        "itemsWithFscName": sum(1 for r in items if r.get("fscName")),
        "topNouns": Counter(r["nomenclatureNoun"] for r in items).most_common(15),
        "nsnsInMultipleOpenSolicitations": sum(1 for v in sols_by_nsn.values() if len(v) > 1),
    }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "lines.json").write_text(json.dumps(sorted(lines.values(), key=lambda r: r["id"]), indent=1))
    (OUT_DIR / "solicitations.json").write_text(json.dumps(solicitations, indent=1))
    (OUT_DIR / "summary.json").write_text(json.dumps(summary, indent=1))
    open_items = sorted((r for r in items if r["isOpen"]), key=lambda r: (r["returnByDate"], r["solicitation"]))
    (RFQ_DIR / "latest.json").write_text(json.dumps(open_items, indent=1))
    write_sqlite(sorted(lines.values(), key=lambda r: r["id"]), solicitations)
    print(json.dumps({k: v for k, v in summary.items() if not k.startswith("top")}, indent=1))


def write_sqlite(lines: list[dict], solicitations: list[dict]) -> None:
    """Same data as a queryable SQLite file with full-text search (stdlib only)."""
    import sqlite3

    db_path = OUT_DIR / "dibbs.db"
    db_path.unlink(missing_ok=True)
    db = sqlite3.connect(db_path)
    line_cols = ["id", "solicitation", "prNumber", "lineKind", "itemType", "nsn", "partNumber", "fsg", "fsc",
                 "fscName", "niin", "nomenclature", "nomenclatureNoun", "quantity", "unitOfIssue", "issueDate",
                 "returnByDate", "status", "isOpen", "rfqKind", "setAsideLabel", "setAsidePercent", "techDocs",
                 "milSpec", "firstArticle", "firstSeenAt", "lastSeenAt", "dibbsUrl", "pdfUrl"]
    db.execute(f"CREATE TABLE lines ({', '.join(line_cols)}, PRIMARY KEY (id))")
    db.executemany(f"INSERT INTO lines VALUES ({','.join('?' * len(line_cols))})",
                   [[r.get(c) for c in line_cols] for r in lines])
    sol_cols = ["solicitation", "rfqKind", "issueDate", "firstSeenAt", "isNew", "returnByDate", "status", "isOpen", "lineCount",
                "totalQuantity", "nomenclature", "setAsideLabel", "firstArticle", "techDocs",
                "otherSolicitationsSameNsn", "dibbsUrl", "pdfUrl"]
    db.execute(f"CREATE TABLE solicitations ({', '.join(sol_cols)}, PRIMARY KEY (solicitation))")
    db.executemany(f"INSERT INTO solicitations VALUES ({','.join('?' * len(sol_cols))})",
                   [[s.get(c) for c in sol_cols] for s in solicitations])
    for col in ["fsc", "nsn", "returnByDate", "setAsideLabel", "isOpen"]:
        db.execute(f"CREATE INDEX idx_lines_{col} ON lines ({col})")
    db.execute("CREATE VIRTUAL TABLE lines_fts USING fts5(id UNINDEXED, nomenclature, fscName, nsn, solicitation)")
    db.execute("INSERT INTO lines_fts SELECT id, nomenclature, fscName, nsn, solicitation FROM lines")
    db.commit()
    db.close()


if __name__ == "__main__":
    main()
