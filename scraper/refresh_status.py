# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "beautifulsoup4", "lxml", "boto3"]
# ///
"""Refresh the status of RFQs that may have changed since they were posted.

RFQs get Cancelled, Removed or Awarded after posting. This finds every issue
date in data/rfqs/<YYYY-MM-DD>.json that still has a line with
returnByDate >= today, re-scrapes those issue-date lists one at a time (same
polite pacing as scrape_dibbs.py, never in parallel), rewrites their per-day
JSON, and appends every status change to data/dataset/status-changes.json:

  [{"id", "solicitation", "from", "to", "seenAt"}]

The id is the same as build_dataset.py's: solicitation:PR:NSN-or-partNumber.
Run build_dataset.py afterwards so lines.json and latest.json pick it up.

Usage:  uv run scraper/refresh_status.py [--max-days N] [--dry-run] [--s3-bucket B]
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import scrape_dibbs  # noqa: E402
from scrape_dibbs import DATA, Polite, accept_consent, build_json, scrape_day  # noqa: E402

RFQ_DIR = DATA / "rfqs"
LOG = DATA / "dataset" / "status-changes.json"


def line_id(r: dict) -> str:
    # Must match label_line() in build_dataset.py so the log joins to lines.json.
    pn = (r.get("partNumber") or r.get("nsn") or "").strip()
    return f"{r['solicitation']}:{r.get('prNumber', '')}:{pn}"


def by_id(rows: list[dict]) -> dict[str, dict]:
    # An id can repeat within a day (dedup upstream is on the full row); the last copy wins.
    return {line_id(r): r for r in rows}


def open_days(today: str) -> list[tuple[str, int]]:
    """(issue date, open line count) for days with any returnByDate >= today, newest first."""
    days = []
    for p in RFQ_DIR.glob("????-??-??.json"):
        rows = json.loads(p.read_text())
        n_open = sum(1 for r in rows if (r.get("returnByDate") or "") >= today)
        if n_open:
            days.append((p.stem, n_open))
    return sorted(days, reverse=True)


def refresh_day(h: Polite, day_iso: str, seen_at: str) -> tuple[list[dict], int, int]:
    """Re-scrape one issue date. Returns (changes, new lines, lines not seen again)."""
    path = RFQ_DIR / f"{day_iso}.json"
    old_rows = json.loads(path.read_text())
    old = by_id(old_rows)

    # build_json merges every saved page; drop stale ones so old statuses don't linger.
    raw = DATA / "raw" / "html" / day_iso
    for p in raw.glob("page-*.html"):
        p.unlink()

    pages = scrape_day(h, datetime.strptime(day_iso, "%Y-%m-%d").strftime("%m-%d-%Y"), None)
    if not pages or build_json(day_iso) == 0:
        path.write_text(json.dumps(old_rows, indent=1))
        raise RuntimeError(f"{day_iso}: re-scrape returned no rows; kept the old file")

    new_rows = json.loads(path.read_text())
    new = by_id(new_rows)

    # A short scrape (pagination stopped early) must not drop lines: carry them forward.
    missing = [r for i, r in old.items() if i not in new]
    if missing:
        path.write_text(json.dumps(new_rows + missing, indent=1))
        scrape_dibbs.to_s3(path)

    changes = []
    for i, r in new.items():
        if i in old and old[i].get("status") != r.get("status"):
            changes.append({"id": i, "solicitation": r["solicitation"],
                            "from": old[i].get("status"), "to": r.get("status"), "seenAt": seen_at})
    added = sum(1 for i in new if i not in old)
    return changes, added, len(missing)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-days", type=int, default=None, help="refresh at most N issue dates (newest first)")
    ap.add_argument("--dry-run", action="store_true", help="list the dates that would be refreshed; no network")
    ap.add_argument("--s3-bucket", help="also upload refreshed raw pages and JSON to this S3 bucket")
    a = ap.parse_args()

    today = date.today().isoformat()
    days = open_days(today)
    if a.max_days is not None:
        days = days[: a.max_days]

    if a.dry_run:
        print(f"today {today}: {len(days)} issue date(s) would be refreshed")
        for d, n in days:
            rows = len(json.loads((RFQ_DIR / f"{d}.json").read_text()))
            print(f"  {d}  {n} open of {rows} lines, ~{-(-rows // 50)} pages")
        return
    if not days:
        print("Nothing to refresh: no lines with returnByDate >= today.")
        return

    scrape_dibbs.S3_BUCKET = a.s3_bucket
    seen_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    h = Polite()
    accept_consent(h)

    refreshed, changes, added, not_seen = [], [], 0, 0
    for d, _ in days:  # strictly one at a time
        try:
            c, n_new, n_missing = refresh_day(h, d, seen_at)
        except (RuntimeError, SystemExit) as e:
            print(f"  ! {d}: {e}; stopping", file=sys.stderr)
            break
        refreshed.append(d)
        changes += c
        added += n_new
        not_seen += n_missing
        print(f"{d}: {len(c)} status change(s), {n_new} new line(s), {n_missing} not seen again")

    if changes:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        log = json.loads(LOG.read_text()) if LOG.exists() else []
        LOG.write_text(json.dumps(log + changes, indent=1))
        scrape_dibbs.to_s3(LOG)

    print(f"\nRefreshed {len(refreshed)} date(s): {', '.join(refreshed) or 'none'}")
    print(f"Status changes: {len(changes)}; new lines: {added}; not seen again (kept): {not_seen}")
    for (f, t), n in Counter((c["from"], c["to"]) for c in changes).most_common():
        print(f"  {f} -> {t}: {n}")
    if changes:
        print(f"Logged to {LOG.relative_to(DATA.parent)}. Run build_dataset.py to update lines.json and latest.json.")


if __name__ == "__main__":
    main()
