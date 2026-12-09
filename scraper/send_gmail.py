# /// script
# requires-python = ">=3.10"
# ///
"""Send an HTML email from your own Gmail (no recipient verification needed).

Needs GMAIL_ADDRESS and GMAIL_APP_PASSWORD (a Google "app password") in the
environment or in the repo's .env. Never commit them.

  uv run scraper/send_gmail.py --to someone@example.com --subject "..." \
      --intro-file intro.txt --html data/digest-preview.html [--at 18:16] [--dry-run]
"""
import argparse
import os
import smtplib
import time
from datetime import datetime
from email.message import EmailMessage
from html import escape
from pathlib import Path


def load_env() -> None:
    for d in [Path.cwd(), *Path.cwd().parents]:
        env = d / ".env"
        if env.exists():
            for line in env.read_text().splitlines():
                k, _, v = line.partition("=")
                if k.strip() and not k.startswith("#") and v.strip() and k.strip() not in os.environ:
                    os.environ[k.strip()] = v.strip()
            return


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--to", required=True, action="append")
    ap.add_argument("--subject", required=True)
    ap.add_argument("--intro-file", required=True, help="plain-text note placed above the HTML")
    ap.add_argument("--html", help="HTML file appended below the note (e.g. the digest preview)")
    ap.add_argument("--at", help="local time HH:MM to send (waits until then)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    load_env()
    sender = os.environ.get("GMAIL_ADDRESS")
    intro = Path(a.intro_file).read_text()
    body_html = "".join(f"<p>{escape(p).replace(chr(10), '<br>')}</p>" for p in intro.strip().split("\n\n"))
    if a.html:
        body_html += "<hr style='border:0;border-top:1px solid #e5e5e5;margin:24px 0'>" + Path(a.html).read_text()

    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = sender or "(unset)", ", ".join(a.to), a.subject
    msg.set_content(intro)
    msg.add_alternative(f"<div style='font-family:-apple-system,Segoe UI,Arial,sans-serif'>{body_html}</div>", subtype="html")

    if a.dry_run:
        Path("data/email-preview.html").write_text(msg.get_body(("html",)).get_content())
        print(f"dry run: {a.subject} -> {msg['To']} (preview: data/email-preview.html)")
        return
    if not sender or not os.environ.get("GMAIL_APP_PASSWORD"):
        raise SystemExit("Set GMAIL_ADDRESS and GMAIL_APP_PASSWORD in .env first.")
    if a.at:
        h, m = map(int, a.at.split(":"))
        target = datetime.now().replace(hour=h, minute=m, second=0, microsecond=0)
        wait = (target - datetime.now()).total_seconds()
        print(f"waiting {max(0, int(wait))}s until {a.at}", flush=True)
        if wait > 0:
            time.sleep(wait)
    with smtplib.SMTP_SSL("smtp.gmail.com", 465) as s:
        s.login(sender, os.environ["GMAIL_APP_PASSWORD"])
        s.send_message(msg)
    print(f"sent at {datetime.now():%H:%M:%S}: {a.subject} -> {msg['To']}")


if __name__ == "__main__":
    main()
