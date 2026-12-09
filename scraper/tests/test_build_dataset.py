"""Unit tests for the data rules in scraper/build_dataset.py (see docs/data-model.md).

Small hand-written fixtures only: no network, no real data files.
Run: uv run --with pytest pytest scraper/tests -q
"""
import importlib.util
import json
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "build_dataset.py"


def _load():
    spec = importlib.util.spec_from_file_location("build_dataset", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


bd = _load()

AS_OF = "2026-12-08"


def row(**over):
    """One grid row shaped like data/rfqs/<day>.json, with every key main() reads."""
    sol = over.get("solicitation", "SPE1C1-27-Q-0247")
    r = {
        "solicitation": sol,
        "nsn": "8305-00-242-6323",
        "fsc": "8305",
        "nomenclature": "WEBBING, TEXTILE",
        "issueDate": "2026-12-01",
        "returnByDate": "2026-12-22",
        "dibbsUrl": f"https://www.dibbs.bsm.dla.mil/rfq/rfqrec.aspx?sn={sol.replace('-', '')}",
        "quantity": 3000,
        "status": "Open",
        "prNumber": "7019395310",
        "techDocs": False,
        "setAside": "Unrestricted/Not Set Aside",
    }
    r.update(over)
    return r


def first_article(nomenclature="GOVERNMENT FIRST ARTIC", **over):
    """A requirement line as DIBBS lists it: pseudo part 0001S..., no NSN, no quantity."""
    r = row(nsn="", fsc="", nomenclature=nomenclature, partNumber="0001S00000052", **over)
    del r["quantity"]
    return r


# ---------- label_line: id ----------

def test_id_uses_nsn_when_present():
    rec = bd.label_line(row(), AS_OF)
    assert rec["id"] == "SPE1C1-27-Q-0247:7019395310:8305-00-242-6323"


def test_id_uses_part_number_when_no_nsn():
    rec = bd.label_line(row(nsn="", fsc="", partNumber="MS35206-245"), AS_OF)
    assert rec["id"] == "SPE1C1-27-Q-0247:7019395310:MS35206-245"
    assert rec["itemType"] == "partNumber"


def test_two_nsns_on_one_pr_get_distinct_ids():
    a = bd.label_line(row(nsn="5305-00-001-0001"), AS_OF)
    b = bd.label_line(row(nsn="5305-00-001-0002"), AS_OF)
    assert a["id"] != b["id"]


# ---------- label_line: lineKind ----------

@pytest.mark.parametrize("nomen", ["GOVERNMENT FIRST ARTIC", "CONTRACTOR FIRST ARTIC", "PRODUCTION LOT TESTING"])
def test_requirement_lines(nomen):
    rec = bd.label_line(first_article(nomenclature=nomen), AS_OF)
    assert rec["lineKind"] == "requirement"
    assert rec["id"] == "SPE1C1-27-Q-0247:7019395310:0001S00000052"


def test_pseudo_part_number_alone_marks_requirement():
    rec = bd.label_line(first_article(nomenclature="MISCELLANEOUS"), AS_OF)
    assert rec["lineKind"] == "requirement"


def test_first_artic_nomenclature_alone_marks_requirement():
    rec = bd.label_line(row(nsn="", fsc="", nomenclature="CONTRACTOR FIRST ARTIC", partNumber="X123"), AS_OF)
    assert rec["lineKind"] == "requirement"


def test_particulate_is_still_an_item():
    # "PARTICULATE" contains "ARTIC" but is a real part.
    rec = bd.label_line(row(nsn="6515-01-234-5678", nomenclature="NEEDLE, PARTICULATE FIL"), AS_OF)
    assert rec["lineKind"] == "item"


# ---------- label_line: NSN derivation ----------

def test_fsg_fsc_niin_from_nsn():
    rec = bd.label_line(row(nsn="8305-00-242-6323"), AS_OF)
    assert rec["itemType"] == "nsn"
    assert (rec["fsg"], rec["fsc"], rec["niin"]) == ("83", "8305", "002426323")
    assert rec["nomenclatureNoun"] == "WEBBING"


def test_no_nsn_means_no_class():
    rec = bd.label_line(row(nsn="", fsc="", partNumber="ABC-1"), AS_OF)
    assert (rec["fsg"], rec["fsc"], rec["niin"]) == ("", "", "")


# ---------- label_line: rfqKind ----------

@pytest.mark.parametrize("sol,stype,kind", [
    ("SPE4A1-27-T-0468", "T", "automated"),
    ("SPE1C1-27-Q-0247", "Q", "manual"),
    ("SPE7M1-27-U-0001", "U", "manual"),
    ("SPE7M1-27-R-0001", "R", "other"),
])
def test_rfq_kind(sol, stype, kind):
    rec = bd.label_line(row(solicitation=sol), AS_OF)
    assert rec["solicitationType"] == stype
    assert rec["rfqKind"] == kind


# ---------- label_line: isOpen ----------

def test_open_before_deadline():
    assert bd.label_line(row(status="Open", returnByDate="2026-12-22"), AS_OF)["isOpen"] is True


def test_open_on_deadline_day():
    assert bd.label_line(row(status="Open", returnByDate=AS_OF), AS_OF)["isOpen"] is True


def test_date_beats_status():
    rec = bd.label_line(row(status="Open", returnByDate="2026-12-07"), AS_OF)
    assert rec["status"] == "open"
    assert rec["isOpen"] is False


@pytest.mark.parametrize("status", ["Cancelled", "Removed", "Awarded", ""])
def test_not_open_status_is_closed(status):
    assert bd.label_line(row(status=status, returnByDate="2026-12-22"), AS_OF)["isOpen"] is False


# ---------- set_aside_label ----------

@pytest.mark.parametrize("text,label", [
    ("Service Disabled Veteran Owned Small Business (SDVosb) Set-Aside", "sdvosb"),
    ("Woman Owned Small Business (WOSB) Set-Aside", "wosb"),
    ("HubZone Set-Aside", "hubzone"),
    ("Unrestricted/Not Set Aside", "unrestricted"),
    ("Small Business Set-Aside", "small_business"),
    ("Something New", "other"),
    ("", "unknown"),
    (None, "unknown"),
])
def test_set_aside_label(text, label):
    assert bd.set_aside_label(text) == label


# ---------- parse_bulk ----------

def bulk_line(**vals):
    defaults = {
        "solicitation": "SPE1C127Q0247", "nsnOrPart": "8305002426323", "prNumber": "0007019395310",
        "returnBy": "12/22/26", "pdfFile": "SPE1C127Q0247.PDF", "quantity": "0003000", "unitOfIssue": "EA",
        "nomenclature": "WEBBING, TEXTILE", "buyerCode": "PF1AB", "amsc": "C", "itemType": "1",
        "setAsideCode": "N", "setAsidePercent": "000",
    }
    defaults.update(vals)
    return "".join(defaults[name].ljust(width)[:width] for name, width in bd.BULK_FIELDS)


def test_bulk_widths_total_140():
    assert sum(w for _, w in bd.BULK_FIELDS) == 140
    assert len(bulk_line()) == 140


def test_parse_bulk(tmp_path):
    p = tmp_path / "in261208.txt"
    p.write_bytes((bulk_line() + "\r\n" + "short line\r\n" + bulk_line(unitOfIssue="BX", setAsidePercent="100") + "\r\n").encode())
    rows = bd.parse_bulk(p)
    assert len(rows) == 2  # the short line is skipped
    r = rows[0]
    assert r["solicitation"] == "SPE1C127Q0247"
    assert r["nsnOrPart"] == "8305002426323"
    assert r["prNumber"] == "0007019395310"
    assert r["returnBy"] == "12/22/26"
    assert r["quantity"] == "0003000"
    assert r["unitOfIssue"] == "EA"
    assert r["nomenclature"] == "WEBBING, TEXTILE"
    assert r["buyerCode"] == "PF1AB"
    assert (r["amsc"], r["itemType"], r["setAsideCode"], r["setAsidePercent"]) == ("C", "1", "N", "000")
    assert rows[1]["unitOfIssue"] == "BX" and rows[1]["setAsidePercent"] == "100"


# ---------- main() end to end ----------

SOL = "SPE1C1-27-Q-0234"
PR = "7019000001"
FAR = "2099-01-15"  # far future, so isOpen doesn't depend on the day the test runs


@pytest.fixture
def tmp_root(tmp_path, monkeypatch):
    root = tmp_path
    rfq = root / "data" / "rfqs"
    bulk = root / "data" / "raw" / "bulk"
    ref = root / "data" / "reference"
    for d in (rfq, bulk, ref):
        d.mkdir(parents=True)
    (ref / "fsc-names.tsv").write_text("DLA Managed FSCs\nFSC\tTitle\n5305\tScrews\n5340\tHardware, Commercial\n")
    monkeypatch.setattr(bd, "ROOT", root)
    monkeypatch.setattr(bd, "RFQ_DIR", rfq)
    monkeypatch.setattr(bd, "BULK_DIR", bulk)
    monkeypatch.setattr(bd, "OUT_DIR", root / "data" / "dataset")
    monkeypatch.setattr(bd, "FSC_NAMES", ref / "fsc-names.tsv")
    return root


def run_main(root, days, bulk_lines=()):
    for day, rows in days.items():
        (root / "data" / "rfqs" / f"{day}.json").write_text(json.dumps(rows))
    if bulk_lines:
        (root / "data" / "raw" / "bulk" / "in261202.txt").write_text("\r\n".join(bulk_lines) + "\r\n")
    bd.main()
    out = root / "data" / "dataset"
    return (
        json.loads((out / "lines.json").read_text()),
        json.loads((out / "solicitations.json").read_text()),
        json.loads((out / "summary.json").read_text()),
        json.loads((root / "data" / "rfqs" / "latest.json").read_text()),
    )


def two_days():
    common = dict(solicitation=SOL, prNumber=PR, returnByDate=FAR)
    day1 = [
        row(nsn="5305-00-001-0001", fsc="5305", nomenclature="SCREW, CAP", quantity=100, issueDate="2026-12-01", **common),
        first_article(issueDate="2026-12-01", **common),
    ]
    day2 = [
        row(nsn="5305-00-001-0002", fsc="5305", nomenclature="SCREW, CAP", quantity=50, issueDate="2026-12-02", **common),
        row(solicitation="SPE4A1-27-T-0001", prNumber="7019000002", nsn="5340-00-111-2222", fsc="5340",
            nomenclature="BRACKET, ANGLE", quantity=4, issueDate="2026-12-02", returnByDate=FAR,
            setAside="Small Business Set-Aside"),
    ]
    return {"2026-12-01": day1, "2026-12-02": day2}


def test_main_end_to_end(tmp_root):
    days = two_days()
    lines, sols, summary, latest = run_main(tmp_root, days)
    raw = sum(len(v) for v in days.values())

    # No lines lost: every raw row has its own id.
    assert len(lines) == raw == 4
    assert len({r["id"] for r in lines}) == raw
    assert summary["rawRows"] == summary["uniqueLines"] == raw
    assert summary["itemLines"] + summary["requirementLines"] == summary["uniqueLines"]
    assert summary["requirementLines"] == 1
    assert summary["fieldProblems"]["duplicateIds"] == 0

    # One solicitation row for the PR with two NSNs; the requirement is folded in, not counted.
    mine = [s for s in sols if s["solicitation"] == SOL]
    assert len(mine) == 1
    s = mine[0]
    assert s["lineCount"] == 2
    assert s["nsns"] == ["5305-00-001-0001", "5305-00-001-0002"]
    assert s["totalQuantity"] == 150
    assert s["requirements"] == ["GOVERNMENT FIRST ARTIC"]
    assert s["firstArticle"] is True
    assert s["rfqKind"] == "manual"
    assert s["issueDate"] == "2026-12-01"
    assert s["fscNames"] == ["Screws"]
    assert len(sols) == 2

    # Both items carry the requirement; the requirement line itself does not.
    by_id = {r["id"]: r for r in lines}
    for nsn in ("5305-00-001-0001", "5305-00-001-0002"):
        item = by_id[f"{SOL}:{PR}:{nsn}"]
        assert item["lineKind"] == "item"
        assert item["firstArticle"] is True
        assert item["requirements"] == ["GOVERNMENT FIRST ARTIC"]
    req = by_id[f"{SOL}:{PR}:0001S00000052"]
    assert req["lineKind"] == "requirement"
    assert req["requirements"] == [] and req["firstArticle"] is False

    # Provenance per day.
    assert by_id[f"{SOL}:{PR}:5305-00-001-0001"]["firstSeenAt"] == "2026-12-01"
    assert by_id[f"{SOL}:{PR}:5305-00-001-0002"]["firstSeenAt"] == "2026-12-02"

    # The other solicitation is separate and automated.
    other = next(x for x in sols if x["solicitation"] == "SPE4A1-27-T-0001")
    assert other["rfqKind"] == "automated" and other["firstArticle"] is False
    assert other["setAsideLabel"] == "small_business"

    # latest.json lists open items only, never requirement lines.
    assert sorted(r["id"] for r in latest) == sorted(r["id"] for r in lines if r["lineKind"] == "item")
    assert (tmp_root / "data" / "dataset" / "dibbs.db").exists()


def test_main_rescrape_same_day_upserts(tmp_root):
    """Re-scraping a day overwrites its file; the same rows must not double up."""
    days = two_days()
    run_main(tmp_root, days)
    lines, sols, summary, _ = run_main(tmp_root, days)
    assert len(lines) == 4
    assert summary["fieldProblems"]["duplicateIds"] == 0


def test_main_bulk_join_skips_requirements(tmp_root):
    days = two_days()
    bulk = [bulk_line(solicitation="SPE4A127T0001", nsnOrPart="5340001112222", prNumber="0007019000002",
                      unitOfIssue="EA", setAsidePercent="100", setAsideCode="Y")]
    lines, _, summary, _ = run_main(tmp_root, days, bulk)
    bracket = next(r for r in lines if r["solicitation"] == "SPE4A1-27-T-0001")
    assert bracket["unitOfIssue"] == "EA"
    assert bracket["setAsidePercent"] == 100
    assert bracket["setAsideCode"] == "Y"
    assert summary["linesJoinedToBulk"] == 1


@pytest.mark.xfail(strict=True, reason=(
    "Bug: the bulk join in main() is keyed on (solicitation, PR) only, so when one PR holds several "
    "NSNs the last bulk row wins and every line on that PR gets its unit of issue. The key should "
    "include the NSN/part number, like the line id does."
))
def test_main_bulk_join_two_nsns_same_pr(tmp_root):
    days = two_days()
    bulk = [
        bulk_line(solicitation="SPE1C127Q0234", nsnOrPart="5305000010001", prNumber="0007019000001", unitOfIssue="EA"),
        bulk_line(solicitation="SPE1C127Q0234", nsnOrPart="5305000010002", prNumber="0007019000001", unitOfIssue="BX"),
    ]
    lines, _, _, _ = run_main(tmp_root, days, bulk)
    by_id = {r["id"]: r for r in lines}
    assert by_id[f"{SOL}:{PR}:5305-00-001-0001"]["unitOfIssue"] == "EA"
    assert by_id[f"{SOL}:{PR}:5305-00-001-0002"]["unitOfIssue"] == "BX"
