# /// script
# requires-python = ">=3.10"
# dependencies = ["boto3"]
# ///
"""Deadline reminders: one email per customer when RFQs they are bidding on are 5, 3, 2 or 1 days from due.

For each data/profiles/<id>.json, take pipeline rows with status drafting or bidding (never
watching, submitted or no_bid) whose returnByDate is exactly 5/3/2/1 days after --day, drop any
already reminded for that due-N, and send ONE combined email. Each (profile, RFQ, due-N) is
sent at most once, so a customer gets at most one reminder email per day.

  uv run scraper/reminders.py --seed-demo --dry-run
  uv run scraper/reminders.py --from reminders@example.com
"""
import argparse
import json
import sys
from datetime import date, timedelta
from html import escape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import state  # noqa: E402
from digest import DATASET, ROOT, app_link, pretty_day, send  # noqa: E402

PROFILES = ROOT / "data" / "profiles"
PREVIEW = ROOT / "data" / "reminder-preview.html"
REMIND_DAYS = (5, 3, 2, 1)
ACTIVE = ("drafting", "bidding")


def due_soon(pid: str, by_sol: dict, day: str, con=None) -> list[dict]:
    rows = state.list_pipeline(pid, ACTIVE, con=con)
    out = []
    for r in rows:
        s = by_sol.get(r["solicitation"])
        if not s or not s.get("returnByDate"):
            continue
        left = (date.fromisoformat(s["returnByDate"]) - date.fromisoformat(day)).days
        if left in REMIND_DAYS:
            out.append({**s, "daysLeft": left, "kind": f"due-{left}", "pipelineStatus": r["status"]})
    keep = []
    for kind in {h["kind"] for h in out}:
        done = state.already_sent(pid, [h["solicitation"] for h in out if h["kind"] == kind], kind, con=con)
        keep += [h for h in out if h["kind"] == kind and h["solicitation"] not in done]
    return sorted(keep, key=lambda h: (h["daysLeft"], h["solicitation"]))


def subject_line(hits: list[dict]) -> str:
    n = len(hits)
    first = hits[0]
    when = "tomorrow" if first["daysLeft"] == 1 else f"in {first['daysLeft']} days"
    lead = f"{first['solicitation']} due {when}"
    return f"{n} bid{'' if n == 1 else 's'} due soon: {lead}" + (f" (+{n - 1} more)" if n > 1 else "")


def render_text(profile: dict, hits: list[dict], day: str) -> str:
    out = [f"Bid deadline reminder for {profile.get('company') or profile['id']} - {pretty_day(day)}", ""]
    for h in hits:
        out += [
            f"- {h['solicitation']}  {h.get('nomenclature') or ''}",
            f"  Due {h['returnByDate']} ({h['daysLeft']} day{'' if h['daysLeft'] == 1 else 's'} left) | you marked: {h['pipelineStatus']}",
            f"  DIBBS: {h['dibbsUrl']}",
            "",
        ]
    out.append("You get this because you marked these RFQs drafting/bidding. Mark them submitted or no-bid "
               f"in SalesPatriot to stop reminders: {app_link(profile)}")
    return "\n".join(out) + "\n"


def render_html(profile: dict, hits: list[dict], day: str) -> str:
    F = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;"
    INK, NAVY, BLUE, RED, MUTE, LINE = "#12171a", "#24366C", "#1E4974", "#ac0000", "#5f666b", "#e3e5e8"
    who = profile.get("company") or profile["id"]
    rows = []
    for h in hits:
        due = date.fromisoformat(h["returnByDate"])
        left = h["daysLeft"]
        color = RED if left <= 2 else NAVY
        rows.append(
            f'<tr><td style="padding:14px 22px;border-bottom:1px solid {LINE};border-left:1px solid {LINE};border-right:1px solid {LINE};">'
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
            f'<td style="{F}vertical-align:top;">'
            f'<div style="font-size:15px;font-weight:600;color:{INK};">{escape((h.get("nomenclature") or "").strip().capitalize())}</div>'
            f'<div style="font-size:12px;color:{MUTE};margin-top:2px;">You marked: {escape(h["pipelineStatus"])}</div>'
            f'<div style="font-size:12px;margin-top:8px;"><a href="{escape(h["dibbsUrl"])}" style="color:{BLUE};font-weight:600;text-decoration:none;">'
            f'{escape(h["solicitation"])} on DIBBS &#8599;</a> &nbsp;<a href="{escape(app_link(profile, h["solicitation"]))}" style="color:{MUTE};">View in app</a></div></td>'
            f'<td style="{F}vertical-align:top;text-align:right;white-space:nowrap;padding-left:16px;">'
            f'<div style="font-size:13px;font-weight:600;color:{color};">Due {due:%b} {due.day}</div>'
            f'<div style="font-size:12px;color:{MUTE};margin-top:2px;">{left} day{"" if left == 1 else "s"} left</div>'
            "</td></tr></table></td></tr>"
        )
    n = len(hits)
    return (
        '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
        f"<title>{escape(subject_line(hits))}</title></head><body style=\"margin:0;padding:0;background:#ffffff;\">"
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 16px;">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;">'
        f'<tr><td style="{F}padding:22px 22px 20px;background:{NAVY};border-radius:8px 8px 0 0;">'
        f'<div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#aab6d3;">Bid deadline reminder &middot; {escape(pretty_day(day))}</div>'
        f'<div style="font-size:22px;font-weight:600;color:#ffffff;margin-top:6px;">{n} bid{"" if n == 1 else "s"} due soon for {escape(who)}</div>'
        '<div style="font-size:13px;color:#d5dcec;margin-top:6px;line-height:1.5;">RFQs you marked drafting or bidding, soonest deadline first.</div>'
        "</td></tr>" + "".join(rows) +
        f'<tr><td style="{F}padding-top:16px;font-size:11px;color:{MUTE};line-height:1.6;">'
        "Reminders go out 5, 3, 2 and 1 days before a deadline, at most one email a day. "
        f'Mark an RFQ submitted or no-bid in <a href="{escape(app_link(profile))}" style="color:{MUTE};">SalesPatriot</a> to stop its reminders.</td></tr>'
        "</table></td></tr></table></body></html>"
    )


def seed_demo(solicitations: list[dict], con=None) -> None:
    latest = max(s["issueDate"] for s in solicitations)
    d0 = date.fromisoformat(latest)
    picks: dict[int, list[str]] = {}
    for s in sorted(solicitations, key=lambda s: s["solicitation"]):
        if not s.get("isOpen") or not s.get("returnByDate"):
            continue
        left = (date.fromisoformat(s["returnByDate"]) - d0).days
        if 1 <= left <= 5:
            picks.setdefault(left, []).append(s["solicitation"])
    flat = [sol for left in sorted(picks) for sol in picks[left][:2]]
    plan = {
        "atlas": [(flat[0], "bidding"), (flat[2 % len(flat)], "drafting"), (flat[-1], "watching")],
        "rivera": [(flat[1 % len(flat)], "drafting"), (flat[3 % len(flat)], "no_bid")],
    }
    for pid, rows in plan.items():
        for sol, status in rows:
            state.set_status(pid, sol, status, con=con)
    print(f"seeded pipeline as of {latest}: " + "; ".join(f"{p}: {', '.join(f'{s}={st}' for s, st in r)}" for p, r in plan.items()))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--day", help="as-of date YYYY-MM-DD (default: latest issueDate in the data)")
    ap.add_argument("--from", dest="sender", help="verified SES sender address")
    ap.add_argument("--dry-run", action="store_true", help="write data/reminder-preview.html and print subjects; send nothing")
    ap.add_argument("--seed-demo", action="store_true", help="seed demo pipeline rows for atlas and rivera")
    ap.add_argument("--region", default="us-east-1")
    args = ap.parse_args()

    solicitations = json.loads((DATASET / "solicitations.json").read_text())
    by_sol = {s["solicitation"]: s for s in solicitations}
    day = args.day or max(s["issueDate"] for s in solicitations)
    con = state.connect()
    if args.seed_demo:
        seed_demo(solicitations, con)

    previews = []
    for path in sorted(PROFILES.glob("*.json")):
        profile = json.loads(path.read_text())
        profile.setdefault("id", path.stem)
        pid = profile["id"]
        hits = due_soon(pid, by_sol, day, con)
        if not hits:
            continue
        subject, html, text = subject_line(hits), render_html(profile, hits, day), render_text(profile, hits, day)
        if args.dry_run:
            print(f"[{pid}] {subject}")
            previews.append(html)
            continue
        to = profile.get("notifyEmail")
        if not args.sender or not to:
            print(f"[{pid}] skipped: need --from and notifyEmail")
            continue
        send(args.sender, [to], subject, html, text, args.region)
        for kind in {h["kind"] for h in hits}:
            state.mark_sent(pid, [h["solicitation"] for h in hits if h["kind"] == kind], kind, con=con)
        print(f"[{pid}] sent: {subject} -> {to}")
    if args.dry_run:
        PREVIEW.write_text("<hr>".join(previews) or "<p>No reminders due.</p>")
        print(f"preview: {PREVIEW.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
