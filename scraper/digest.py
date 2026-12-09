# /// script
# requires-python = ">=3.10"
# dependencies = ["boto3"]
# ///
"""Morning digest: email a customer the open RFQs issued today that match their parts.

Reads data/dataset/solicitations.json and data/dataset/summary.json (built by
build_dataset.py) and a customer profile JSON:

  {"name": "...", "nsns": ["5305-01-644-5032", ...], "fscs": ["5306"], "keywords": ["BOLT"]}

Account profiles in data/profiles/<id>.json also work: "company" is used as the name,
"setAsideEligible" (e.g. ["unrestricted", "small_business", "wosb"]) drops RFQs whose
set-aside label the customer cannot bid on, and "notifyEmail" is the default --to.

A solicitation matches on exact NSN first, then FSC, then a whole-word keyword in
its nomenclature. Only open solicitations issued on --day are included.

  uv run scraper/digest.py --profile scraper/profiles/demo-fastener-supplier.json --dry-run
  uv run scraper/digest.py --profile p.json --from digest@example.com --to buyer@example.com

Sending uses AWS SES (sesv2) with credentials from the normal boto3 chain
(environment, ~/.aws, instance role). Nothing is sent with --dry-run.
"""
import argparse
import json
import os
import re
import sys
from datetime import date
from html import escape
from urllib.parse import quote
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATASET = ROOT / "data" / "dataset"
PREVIEW = ROOT / "data" / "digest-preview"
MAX_ROWS = 25
FOOTER = "Matched on exact NSN, FSC category or keyword. Open each RFQ on DIBBS to quote."
APP_URL = os.environ.get("APP_URL", "https://salespatriot-test-weld.vercel.app").rstrip("/")
LINK = "color:#0b57d0;text-decoration:none;"
BUTTON = ("display:inline-block;background:#0b57d0;color:#ffffff;text-decoration:none;font-weight:600;"
          "font-size:14px;padding:10px 16px;border-radius:6px;")
SET_ASIDE_TEXT = {
    "small_business": "Small business set-aside",
    "sdvosb": "SDVOSB set-aside",
    "wosb": "WOSB set-aside",
    "hubzone": "HUBZone set-aside",
    "other": "Set-aside",
}

# Shared inline styles (Gmail strips <style> blocks, so everything is inline).
FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;"
TH = f"{FONT}font-size:12px;font-weight:600;color:#555;text-align:left;padding:8px 10px;border-bottom:1px solid #ddd;background:#fafafa;"
TD = f"{FONT}font-size:13px;color:#222;padding:8px 10px;border-bottom:1px solid #eee;vertical-align:top;"
MUTED = "color:#777;font-size:12px;"


def nsn_key(nsn: str) -> str:
    return re.sub(r"[^0-9A-Z]", "", nsn.upper())


def load_profile(path: Path) -> dict:
    p = json.loads(path.read_text())
    out = {
        "name": p.get("name") or path.stem,
        "nsns": {nsn_key(n): n for n in p.get("nsns", []) if n.strip()},
        "fscs": [str(f).strip() for f in p.get("fscs", []) if str(f).strip()],
        "keywords": [k.strip().upper() for k in p.get("keywords", []) if k.strip()],
        "company": p.get("company"),
        "setAsideEligible": p.get("setAsideEligible"),  # None means no set-aside filter
        "notifyEmail": p.get("notifyEmail"),
    }
    if p.get("company"):
        out["name"] = p["company"]
    return out


def match(sol: dict, profile: dict) -> tuple[int, str] | None:
    """Return (rank, reason) for the strongest match, or None. Lower rank is stronger."""
    for nsn in sol.get("nsns", []):
        if nsn_key(nsn) in profile["nsns"]:
            return 0, "Exact NSN"
    fscs, names = sol.get("fscs", []), sol.get("fscNames", [])
    for fsc in profile["fscs"]:
        if fsc in fscs:
            name = names[fscs.index(fsc)] if fscs.index(fsc) < len(names) else ""
            return 1, f"FSC {fsc}" + (f" ({name})" if name else "")
    nomen = (sol.get("nomenclature") or "").upper()
    for kw in profile["keywords"]:
        if re.search(rf"\b{re.escape(kw)}\b", nomen):
            return 2, f'Keyword "{kw}"'
    return None


def select(solicitations: list[dict], profile: dict, day: str) -> tuple[list[dict], int]:
    issued = [s for s in solicitations if s.get("issueDate") == day and s.get("isOpen")]
    eligible = profile.get("setAsideEligible")
    if eligible is not None:
        issued = [s for s in issued if (s.get("setAsideLabel") or "unrestricted") in eligible]
    hits = []
    for s in issued:
        m = match(s, profile)
        if m:
            hits.append({**s, "matchRank": m[0], "why": m[1]})
    hits.sort(key=lambda s: (s["returnByDate"], s["matchRank"], s["solicitation"]))
    return hits, len(issued)


def app_link(profile: dict, sol: str | None = None) -> str:
    """SalesPatriot link: /login for account profiles (they sign in to see their matches)."""
    url = APP_URL + ("/login" if profile.get("company") else "/")
    return url + (f"?rfq={quote(sol)}" if sol else "")


def days_left(return_by: str, day: str) -> int:
    return (date.fromisoformat(return_by) - date.fromisoformat(day)).days


def flags(s: dict) -> list[str]:
    out = []
    label = s.get("setAsideLabel")
    if label in SET_ASIDE_TEXT:
        out.append(SET_ASIDE_TEXT[label])
    if s.get("firstArticle"):
        out.append("First article")
    if s.get("techDocs"):
        out.append("Tech docs")
    return out


def pretty_day(day: str) -> str:
    d = date.fromisoformat(day)
    return f"{d:%a}, {d:%b} {d.day}, {d.year}"


def completeness(summary: dict, day: str) -> str:
    check = (summary.get("checks") or {}).get(day)
    if not check:
        return "data complete: unknown"
    return f"data complete: {check.get('rowsParsed', 0):,} of {check.get('recordsFound', 0):,} rows"


def subject_line(n: int, day: str, company: str | None = None) -> str:
    rfqs = f"{n} new RFQ{'' if n == 1 else 's'}"
    if company:
        return f"DIBBS: {rfqs} for {company} — {pretty_day(day)}"
    return f"DIBBS: {rfqs} match your parts — {pretty_day(day)}"


def reason_counts(hits: list[dict]) -> str:
    counts = [sum(h["matchRank"] == r for h in hits) for r in range(3)]
    parts = [f"{c} by {label}" for c, label in zip(counts, ("NSN", "FSC", "keyword")) if c]
    return ", ".join(parts)


def qty_text(s: dict) -> str:
    lines = s.get("lineCount") or 1
    return f"{s.get('totalQuantity') or 0:,} / {lines} line{'' if lines == 1 else 's'}"


def return_text(s: dict, day: str) -> tuple[str, str]:
    left = days_left(s["returnByDate"], day)
    return s["returnByDate"], f"{left} day{'' if left == 1 else 's'} left"


def render_html(profile: dict, hits: list[dict], issued: int, day: str, summary: dict) -> str:
    shown, more = hits[:MAX_ROWS], len(hits) - MAX_ROWS
    header = (
        f"<strong>{escape(pretty_day(day))}</strong> &middot; {len(hits)} match{'' if len(hits) == 1 else 'es'}"
        f" of {issued:,} open RFQs issued that day"
        + (f" ({escape(reason_counts(hits))})" if hits else "")
        + f" &middot; {escape(completeness(summary, day))}"
    )
    cols = ["Solicitation", "Item", "NSN", "Qty / lines", "Return by", "Why matched", "Flags"]
    rows = []
    for s in shown:
        fsc_name = ", ".join(s.get("fscNames") or [])
        ret, left = return_text(s, day)
        rows.append(
            "<tr>"
            f'<td style="{TD}white-space:nowrap;"><a href="{escape(s["dibbsUrl"])}" style="{LINK}font-weight:600;">{escape(s["solicitation"])}</a>'
            f'<br><span style="{MUTED}">'
            + (f'<a href="{escape(s["pdfUrl"])}" style="{LINK}">PDF</a> &middot; ' if s.get("pdfUrl") else "")
            + f'<a href="{escape(app_link(profile, s["solicitation"]))}" style="{LINK}">View in app</a></span></td>'
            f'<td style="{TD}">{escape(s.get("nomenclature") or "")}'
            + (f'<br><span style="{MUTED}">{escape(fsc_name)}</span>' if fsc_name else "")
            + "</td>"
            f'<td style="{TD}white-space:nowrap;">{"<br>".join(escape(n) for n in s.get("nsns") or []) or "&mdash;"}</td>'
            f'<td style="{TD}white-space:nowrap;">{escape(qty_text(s))}</td>'
            f'<td style="{TD}white-space:nowrap;">{escape(ret)}<br><span style="{MUTED}">{escape(left)}</span></td>'
            f'<td style="{TD}">{escape(s["why"])}</td>'
            f'<td style="{TD}{MUTED}">{"<br>".join(escape(f) for f in flags(s))}</td>'
            "</tr>"
        )
    if more > 0:
        rows.append(f'<tr><td colspan="{len(cols)}" style="{TD}{MUTED}">+{more} more</td></tr>')
    if hits:
        table = (
            '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" '
            'style="border-collapse:collapse;border:1px solid #ddd;">'
            "<tr>" + "".join(f'<th style="{TH}">{c}</th>' for c in cols) + "</tr>"
            + "".join(rows) + "</table>"
        )
    else:
        table = f'<p style="{FONT}font-size:14px;color:#222;">No new open RFQs matched your parts on this day.</p>'
    return (
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
        f"<title>{escape(subject_line(len(hits), day, profile.get('company')))}</title></head>"
        '<body style="margin:0;padding:0;background:#ffffff;">'
        '<div style="max-width:960px;margin:0 auto;padding:20px 16px;background:#ffffff;">'
        f'<p style="{FONT}font-size:13px;color:#555;margin:0 0 4px;">DIBBS morning digest for {escape(profile["name"])}</p>'
        f'<p style="{FONT}font-size:14px;color:#222;margin:0 0 16px;padding-bottom:12px;border-bottom:1px solid #ddd;">{header}</p>'
        f'<p style="{FONT}margin:0 0 16px;"><a href="{escape(app_link(profile))}" style="{FONT}{BUTTON}">Open your matches in SalesPatriot &rarr;</a></p>'
        f"{table}"
        f'<p style="{FONT}{MUTED}margin:16px 0 0;padding-top:12px;border-top:1px solid #ddd;">'
        'Matched on exact NSN, FSC category or keyword. '
        f'<a href="https://www.dibbs.bsm.dla.mil/" style="{LINK}">Open each RFQ on DIBBS to quote</a> &middot; '
        f'<a href="{escape(app_link(profile))}" style="{LINK}">Manage your parts list in SalesPatriot</a></p>'
        "</div></body></html>"
    )


def render_text(profile: dict, hits: list[dict], issued: int, day: str, summary: dict) -> str:
    out = [
        f"DIBBS morning digest for {profile['name']}",
        f"Open your matches in SalesPatriot: {app_link(profile)}",
        f"{pretty_day(day)} - {len(hits)} match{'' if len(hits) == 1 else 'es'} of {issued:,} open RFQs issued that day"
        + (f" ({reason_counts(hits)})" if hits else "")
        + f" - {completeness(summary, day)}",
        "",
    ]
    if not hits:
        out.append("No new open RFQs matched your parts on this day.")
    for i, s in enumerate(hits[:MAX_ROWS], 1):
        ret, left = return_text(s, day)
        fl = flags(s)
        out += [
            f"{i}. {s['solicitation']}  {s.get('nomenclature') or ''}",
            f"   NSN {', '.join(s.get('nsns') or []) or '-'} | FSC {', '.join(s.get('fscNames') or s.get('fscs') or [])}",
            f"   Qty {qty_text(s)} | Return by {ret} ({left})",
            f"   Why: {s['why']}" + (f" | {', '.join(fl)}" if fl else ""),
            f"   DIBBS: {s['dibbsUrl']}" + (f" | PDF: {s['pdfUrl']}" if s.get("pdfUrl") else ""),
            f"   View in app: {app_link(profile, s['solicitation'])}",
            "",
        ]
    if len(hits) > MAX_ROWS:
        out += [f"+{len(hits) - MAX_ROWS} more", ""]
    out.append(FOOTER)
    out.append(f"Manage your parts list in SalesPatriot: {app_link(profile)}")
    return "\n".join(out) + "\n"


def send(sender: str, to: list[str], subject: str, html: str, text: str, region: str) -> str:
    import boto3  # only needed when sending, so --dry-run works without it

    resp = boto3.client("sesv2", region_name=region).send_email(
        FromEmailAddress=sender,
        Destination={"ToAddresses": to},
        Content={"Simple": {
            "Subject": {"Data": subject, "Charset": "UTF-8"},
            "Body": {"Html": {"Data": html, "Charset": "UTF-8"}, "Text": {"Data": text, "Charset": "UTF-8"}},
        }},
    )
    return resp.get("MessageId", "")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--profile", required=True, type=Path, help="customer profile JSON {name, nsns, fscs, keywords}")
    ap.add_argument("--to", action="append", default=[], help="recipient address (repeatable)")
    ap.add_argument("--from", dest="sender", help="verified SES sender address")
    ap.add_argument("--day", help="issue date YYYY-MM-DD (default: latest issueDate in the data)")
    ap.add_argument("--dry-run", action="store_true", help="write data/digest-preview.html/.txt and print the subject; send nothing")
    ap.add_argument("--region", default="us-east-1", help="SES region (default us-east-1)")
    args = ap.parse_args()

    solicitations = json.loads((DATASET / "solicitations.json").read_text())
    summary = json.loads((DATASET / "summary.json").read_text())
    profile = load_profile(args.profile)
    day = args.day or max(s["issueDate"] for s in solicitations)

    hits, issued = select(solicitations, profile, day)
    subject = subject_line(len(hits), day, profile.get("company"))
    html = render_html(profile, hits, issued, day, summary)
    text = render_text(profile, hits, issued, day, summary)

    if args.dry_run:
        PREVIEW.with_suffix(".html").write_text(html)
        PREVIEW.with_suffix(".txt").write_text(text)
        print(subject)
        print(f"{len(hits)} matches ({reason_counts(hits) or 'none'}); preview: "
              f"{PREVIEW.with_suffix('.html').relative_to(ROOT)}, {PREVIEW.with_suffix('.txt').relative_to(ROOT)}")
        return 0

    if not args.to and profile.get("notifyEmail"):
        args.to = [profile["notifyEmail"]]
    if not args.sender or not args.to:
        ap.error("--from and at least one --to are required unless --dry-run")
    message_id = send(args.sender, args.to, subject, html, text, args.region)
    print(f"sent: {subject} -> {', '.join(args.to)} (SES MessageId {message_id})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
