import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import state  # noqa: E402


def test_mark_sent_exactly_once(tmp_path):
    con = state.connect(tmp_path / "s.db")
    assert state.mark_sent("atlas", ["A", "B"], "new", con=con) == 2
    assert state.mark_sent("atlas", ["A", "B", "C"], "new", con=con) == 1
    assert con.execute("SELECT COUNT(*) FROM sent").fetchone()[0] == 3
    # different kind or profile is a separate key
    assert state.mark_sent("atlas", ["A"], "due-1", con=con) == 1
    assert state.mark_sent("rivera", ["A"], "new", con=con) == 1


def test_digest_skips_already_sent(tmp_path):
    con = state.connect(tmp_path / "s.db")
    hits = [{"solicitation": s} for s in ("A", "B", "C")]
    state.mark_sent("atlas", ["A", "C"], "new", con=con)
    seen = state.already_sent("atlas", [h["solicitation"] for h in hits], "new", con=con)
    assert [h["solicitation"] for h in hits if h["solicitation"] not in seen] == ["B"]
    assert state.already_sent("rivera", ["A"], "new", con=con) == set()


def test_pipeline_status(tmp_path):
    con = state.connect(tmp_path / "s.db")
    state.set_status("atlas", "A", "watching", con=con)
    state.set_status("atlas", "A", "bidding", con=con)
    state.set_status("atlas", "B", "no_bid", con=con)
    assert [r["solicitation"] for r in state.list_pipeline("atlas", ("drafting", "bidding"), con=con)] == ["A"]
