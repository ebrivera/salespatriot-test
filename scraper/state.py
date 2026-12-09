"""Small SQLite store for what we've already emailed and which RFQs each customer is bidding on.

  sent(profile_id, solicitation, kind, sent_at)   kind: new | due-5 | due-3 | due-2 | due-1
  pipeline(profile_id, solicitation, status, updated_at)

Default file: data/state/state.db (override with STATE_DB). In production these are the
same two tables in Postgres, shared by the web app and the hourly job.
"""
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATUSES = ("watching", "drafting", "bidding", "submitted", "no_bid")
KINDS = ("new", "due-5", "due-3", "due-2", "due-1")

SCHEMA = f"""
CREATE TABLE IF NOT EXISTS sent (
  profile_id   TEXT NOT NULL,
  solicitation TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ({",".join(repr(k) for k in KINDS)})),
  sent_at      TEXT NOT NULL,
  PRIMARY KEY (profile_id, solicitation, kind)
);
CREATE TABLE IF NOT EXISTS pipeline (
  profile_id   TEXT NOT NULL,
  solicitation TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ({",".join(repr(s) for s in STATUSES)})),
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (profile_id, solicitation)
);
"""


def db_path() -> Path:
    return Path(os.environ.get("STATE_DB") or ROOT / "data" / "state" / "state.db")


def connect(path: Path | str | None = None) -> sqlite3.Connection:
    p = Path(path) if path else db_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(p)
    con.executescript(SCHEMA)
    return con


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def already_sent(pid: str, sols, kind: str, con: sqlite3.Connection | None = None) -> set[str]:
    sols = list(sols)
    if not sols:
        return set()
    con = con or connect()
    q = f"SELECT solicitation FROM sent WHERE profile_id=? AND kind=? AND solicitation IN ({','.join('?' * len(sols))})"
    return {r[0] for r in con.execute(q, [pid, kind, *sols])}


def mark_sent(pid: str, sols, kind: str, con: sqlite3.Connection | None = None) -> int:
    """Record sends exactly once per (profile, solicitation, kind). Returns rows newly inserted."""
    con = con or connect()
    now = _now()
    with con:  # one transaction
        cur = con.executemany("INSERT OR IGNORE INTO sent VALUES (?, ?, ?, ?)", [(pid, s, kind, now) for s in sols])
    return cur.rowcount


def set_status(pid: str, sol: str, status: str, con: sqlite3.Connection | None = None) -> None:
    if status not in STATUSES:
        raise ValueError(f"status must be one of {STATUSES}")
    con = con or connect()
    with con:
        con.execute(
            "INSERT INTO pipeline VALUES (?, ?, ?, ?) ON CONFLICT(profile_id, solicitation) "
            "DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at",
            (pid, sol, status, _now()),
        )


def list_pipeline(pid: str, statuses=None, con: sqlite3.Connection | None = None) -> list[dict]:
    con = con or connect()
    q, args = "SELECT solicitation, status, updated_at FROM pipeline WHERE profile_id=?", [pid]
    if statuses:
        q += f" AND status IN ({','.join('?' * len(statuses))})"
        args += list(statuses)
    return [{"solicitation": s, "status": st, "updated_at": u} for s, st, u in con.execute(q + " ORDER BY solicitation", args)]
