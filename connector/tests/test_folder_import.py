from pathlib import Path

import pytest
from openpyxl import Workbook

from tools.folder_import import read_orders


def _xlsx(tmp_path: Path, rows) -> Path:
    wb = Workbook()
    ws = wb.active
    for r in rows:
        ws.append(r)
    p = tmp_path / "o.xlsx"
    wb.save(p)
    return p


def test_reads_orders_with_title_rows(tmp_path):
    p = _xlsx(tmp_path, [["הזמנה"], [], ["מפתח חשבון", 'מק"ט', "כמות", "מס אסמכתא"],
                         [6464, "1043-1", 5, 990005], [6464, "150-91", 7, 990005]])
    orders = read_orders(p)
    assert list(orders) == [("6", "6464", "990005")]
    assert [ln["quantity"] for ln in orders[("6", "6464", "990005")]] == [5.0, 7.0]


def test_missing_reference_left_empty(tmp_path):
    p = _xlsx(tmp_path, [["מפתח חשבון", 'מק"ט', "כמות"], ["6464", "1043-1", 2]])
    assert list(read_orders(p)) == [("6", "6464", "")]


@pytest.mark.parametrize("row,msg", [(["6464", "1043-1", "x"], "לא מספרית"),
                                     (["6464", "", 3], "חסר"), (["6464", "1043-1", 0], "גדולה")])
def test_bad_rows_rejected(tmp_path, row, msg):
    p = _xlsx(tmp_path, [["מפתח חשבון", 'מק"ט', "כמות"], row])
    with pytest.raises(ValueError, match=msg):
        read_orders(p)


def test_no_header(tmp_path):
    with pytest.raises(ValueError, match="כותרות"):
        read_orders(_xlsx(tmp_path, [["a", "b"], [1, 2]]))


# --- duplicate prevention and notes (fake runner, no Hashavshevet) ---
from app.hashavshevet_masofon2.err_parser import parse_err_text  # noqa: E402
from app.hashavshevet_masofon2.runner import RunResult  # noqa: E402
from tools.folder_import import DONE, FAILED, process_file  # noqa: E402


class FakeRunner:
    def __init__(self, err_text=""):
        self.err_text, self.calls, self.warnings = err_text, [], ["שליפת מחיר כבויה"]

    def run(self, aaa):
        self.calls.append(aaa)
        return RunResult(0, "", "", parse_err_text(self.err_text), 0, 1)


def _order(tmp_path, name, rows):
    wb = Workbook()
    ws = wb.active
    ws.append(["מפתח חשבון", 'מק"ט', "כמות", "מס אסמכתא"])
    for r in rows:
        ws.append(r)
    inbox = tmp_path / "inbox"
    inbox.mkdir(exist_ok=True)
    p = inbox / name
    wb.save(p)
    return inbox, p


def _note(folder):
    return next(folder.glob("*.txt")).read_text(encoding="utf-8")


def test_same_reference_not_imported_twice(tmp_path):
    inbox, p = _order(tmp_path, "a.xlsx", [["6464", "1043-1", 3, 990010]])
    r = FakeRunner()
    process_file(p, inbox, r, now=1000)
    assert len(r.calls) == 1 and "בלי מחיר" in _note(inbox / DONE)
    inbox, p2 = _order(tmp_path, "b.xlsx", [["6464", "150-91", 9, 990010]])
    assert process_file(p2, inbox, r, now=2000).startswith("כפילות")
    assert len(r.calls) == 1 and "כבר נשלח" in _note(inbox / FAILED)


def test_same_lines_new_file_blocked_then_forced(tmp_path):
    inbox, p = _order(tmp_path, "a.xlsx", [["6464", "1043-1", 3, None]])
    r = FakeRunner()
    process_file(p, inbox, r, now=1000)
    inbox, p2 = _order(tmp_path, "b.xlsx", [["6464", "1043-1", 3, None]])
    assert process_file(p2, inbox, r, now=2000).startswith("כפילות")
    inbox, p3 = _order(tmp_path, "כפול_b.xlsx", [["6464", "1043-1", 3, None]])
    process_file(p3, inbox, r, now=3000)
    assert len(r.calls) == 2


def test_failed_import_is_not_recorded(tmp_path):
    inbox, p = _order(tmp_path, "a.xlsx", [["6464", "1043-1", 3, 990011]])
    r = FakeRunner("[07/12/26 14:23:16] #1#   ERROR קוד עובד לא קיים")
    assert process_file(p, inbox, r, now=1000).startswith("שגיאה")
    note = _note(inbox / FAILED)
    assert "קוד הקולט" in note and "נכשל" in note
    inbox, p2 = _order(tmp_path, "a.xlsx", [["6464", "1043-1", 3, 990011]])
    r.err_text = ""
    assert process_file(p2, inbox, r, now=2000).startswith("נשלח")
