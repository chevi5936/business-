"""AAA file exactly as described in 'הוראות מערכת':
columns  סוג מסמך | מפתח חשבון | מס אסמכתא | מק"ט | כמות | מחיר | הנחה
all text except price (number); named range AAA covers header + data; file <account>_<reference>.xlsx
"""
from __future__ import annotations

import re
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.workbook.defined_name import DefinedName

AAA_HEADERS = ["סוג מסמך", "מפתח חשבון", "מס אסמכתא", 'מק"ט', "כמות", "מחיר", "הנחה"]
RANGE_NAME = "AAA"
SHEET_TITLE = "AAA"
TEXT_FMT = "@"


class ExportError(ValueError):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


def _fmt_num(v: float | None) -> str:
    if v is None:
        return ""
    return f"{v:g}" if float(v) != int(v) else str(int(v))


def validate_order_for_export(order: dict, lines: list[dict], catalog, customers,
                              doc_type: str = "6") -> list[str]:
    """Every problem that would make Hashavshevet reject a row (per the official ODBC guide)
    or that breaks our own rules. Empty list = file may be created."""
    p: list[str] = []
    acc = (order.get("account_key") or "").strip()
    ref = (order.get("reference") or "").strip()
    if order.get("status") not in ("APPROVED", "EXPORTED"):
        p.append("ההזמנה לא אושרה על ידי עובד")
    if doc_type != "6":
        p.append(f"סוג מסמך {doc_type} לא אומת. מותר רק 6 (הזמנת סוכן)")
    if not acc:
        p.append("חסר מפתח חשבון")
    elif len(acc) > 15:
        p.append("מפתח חשבון ארוך מ-15 תווים")
    elif customers is not None and customers.by_key(acc) is None:
        p.append(f"מפתח חשבון {acc} לא קיים ברשימת הלקוחות")
    if not ref:
        p.append("חסר מספר אסמכתא")
    elif not re.fullmatch(r"\d{1,9}", ref) or int(ref) <= 0:
        p.append("אסמכתא חייבת להיות מספר שלם חיובי (עד 9 ספרות)")
    active = [ln for ln in lines if not ln.get("deleted") and ln.get("status") != "SKIPPED"]
    if not active:
        p.append("אין שורות לייבוא")
    seen: dict[str, int] = {}
    for i, ln in enumerate(active, 1):
        key = (ln.get("item_key") or "").strip()
        if ln.get("status") == "NEEDS_REVIEW":
            p.append(f"שורה {i}: עדיין ממתינה לבדיקה")
        if not key or "?" in key:
            p.append(f"שורה {i}: חסר מק\"ט")
        elif len(key) > 20:
            p.append(f"שורה {i}: מק\"ט ארוך מ-20 תווים")
        elif catalog is not None and not catalog.exists(key):
            p.append(f"שורה {i}: מק\"ט {key} לא קיים בקטלוג")
        q = ln.get("quantity")
        if q is None or q <= 0:
            p.append(f"שורה {i}: כמות חייבת להיות גדולה מ-0")
        pr = ln.get("price")
        if pr is not None and pr <= 0:
            p.append(f"שורה {i}: מחיר חייב להיות חיובי או ריק")
        d = ln.get("discount")
        if d is not None and not (-100 <= d <= 100):
            p.append(f"שורה {i}: הנחה מחוץ לטווח")
        if key:
            seen[key] = seen.get(key, 0) + 1
    # duplicates are allowed only if a person approved them (status OK after review)
    return p


def build_aaa_file(order: dict, lines: list[dict], out_dir: Path, doc_type: str = "6",
                   quantity_as_text: bool = True) -> Path:
    acc = order["account_key"].strip()
    ref = order["reference"].strip()
    wb = Workbook()
    ws = wb.active
    ws.title = SHEET_TITLE
    ws.sheet_view.rightToLeft = True
    ws.append(AAA_HEADERS)
    active = [ln for ln in lines if not ln.get("deleted") and ln.get("status") != "SKIPPED"]
    for ln in active:
        qty = ln["quantity"]
        numeric = not quantity_as_text  # format verified in the practice company on 3/12/2026
        ws.append([
            int(doc_type) if numeric else str(doc_type), acc,
            int(ref) if numeric and ref.isdigit() else ref, str(ln["item_key"]).strip(),
            _fmt_num(qty) if quantity_as_text else float(qty),
            float(ln["price"]) if ln.get("price") is not None else None,
            _fmt_num(ln["discount"]) if ln.get("discount") is not None else None,
        ])
    last_row = ws.max_row
    for row in ws.iter_rows(min_row=1, max_row=last_row, max_col=7):
        for cell in row:
            if cell.column == 6:              # מחיר = number
                cell.number_format = "0.00" if cell.row > 1 else TEXT_FMT
            elif cell.column in (1, 3, 5) and not quantity_as_text and cell.row > 1 \
                    and isinstance(cell.value, (int, float)):
                cell.number_format = "General"
            else:
                cell.number_format = TEXT_FMT
    ref_str = f"'{SHEET_TITLE}'!$A$1:$G${last_row}"
    wb.defined_names[RANGE_NAME] = DefinedName(RANGE_NAME, attr_text=ref_str)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{acc}_{ref}.xlsx"
    tmp = path.with_suffix(".tmp.xlsx")
    wb.save(tmp)
    tmp.replace(path)
    return path


def verify_aaa_file(path: Path, expected_lines: int, doc_type: str = "6") -> list[str]:
    """Re-open the file and check what Hashavshevet will see. This proves the FILE is correct,
    not that it was imported."""
    p: list[str] = []
    wb = load_workbook(path)
    if RANGE_NAME not in wb.defined_names:
        return ["הטווח AAA לא מוגדר בקובץ"]
    dests = list(wb.defined_names[RANGE_NAME].destinations)
    if len(dests) != 1:
        return ["הטווח AAA לא מצביע על טווח יחיד"]
    sheet, rng = dests[0]
    ws = wb[sheet]
    cells = ws[rng.replace("$", "")]
    rows = [[c.value for c in r] for r in cells]
    if rows[0] != AAA_HEADERS:
        p.append(f"כותרות שגויות: {rows[0]}")
    if len(rows) - 1 != expected_lines:
        p.append(f"מספר שורות בטווח {len(rows) - 1} במקום {expected_lines}")
    if ws.max_row != len(rows):
        p.append("יש נתונים מחוץ לטווח AAA")
    for i, r in enumerate(rows[1:], 2):
        if str(r[0]) != doc_type:
            p.append(f"שורה {i}: סוג מסמך {r[0]}")
        if any(v in (None, "") for v in r[:5]):
            p.append(f"שורה {i}: שדה חובה ריק")
        if any(isinstance(v, str) and "???" in v for v in r):
            p.append(f"שורה {i}: מכיל ???")
        if r[5] is not None and not isinstance(r[5], (int, float)):
            p.append(f"שורה {i}: מחיר אינו מספר")
    return p
