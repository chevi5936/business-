"""Build the carton-units mapping table from the Hashavshevet item report (read-only).

Usage:  python -m tools.build_carton_map <items.xlsx> <out.xlsx> [invoice.pdf ...]

Never guesses. "יחידות בקרטון" is filled only when the item name says so explicitly
("24 יח' בקרטון"). "N יח'" in a name describes the sale unit (a pack of N), not a carton.
Invoice quantities (if PDFs are given) are listed as evidence only and are never used as a value.
The output sheet "טבלת התאמה" can be filled by hand and imported back as the catalog.
"""
from __future__ import annotations

import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.worksheet.table import Table

CARTON_RE = re.compile(r"(\d+)\s*יח['׳]?\s*ב(?:קרטון|ארגז)")
PACK_RE = re.compile(r"(\d+)\s*יח(?:['׳]|ידות)?(?![א-ת])")
SKU_RE = re.compile(r"^\d+(?:-\d+)?$")
BIDI = re.compile("[‎‏‪-‮]")


def read_items(path: Path) -> list[dict]:
    ws = load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows = list(ws.iter_rows(values_only=True))
    hdr_i = next(i for i, r in enumerate(rows[:20]) if "מפתח פריט" in [str(c or "").strip() for c in r])
    hdr = [str(c or "").strip() for c in rows[hdr_i]]
    col = {h: hdr.index(h) for h in ("מפתח פריט", "שם פריט", "קוד מיון", "יתרה במלאי") if h in hdr}
    out = []
    for r in rows[hdr_i + 1:]:
        key, name = r[col["מפתח פריט"]], r[col["שם פריט"]]
        if key in (None, "") or not name:
            continue
        out.append({"key": str(key).strip(), "name": str(name).strip(),
                    "sort": r[col["קוד מיון"]] if "קוד מיון" in col else None,
                    "stock": r[col["יתרה במלאי"]] if "יתרה במלאי" in col else None})
    return out


def invoice_quantities(pdfs: list[Path], known: set[str]) -> dict[str, list[int]]:
    """SKU -> quantities sold, from 'pdftotext -raw' of Hashavshevet invoices (sku / name / qty)."""
    seen: dict[str, list[int]] = defaultdict(list)
    for pdf in pdfs:
        try:
            txt = subprocess.run(["pdftotext", "-raw", str(pdf), "-"], capture_output=True,
                                 text=True, check=True).stdout
        except (OSError, subprocess.CalledProcessError):
            continue
        lines = [BIDI.sub("", l).strip() for l in txt.splitlines()]
        for i in range(len(lines) - 2):
            if SKU_RE.match(lines[i]) and lines[i] in known and re.fullmatch(r"\d+", lines[i + 2]):
                seen[lines[i]].append(int(lines[i + 2]))
    return seen


def classify(item: dict) -> dict:
    name = item["name"]
    m = CARTON_RE.search(name)
    carton = int(m.group(1)) if m else None
    packs = PACK_RE.findall(CARTON_RE.sub("", name))
    if len(set(packs)) == 1:
        sale = f"מארז {packs[0]} יח'"
        sale_src = "שם הפריט"
    elif packs:
        sale, sale_src = "לא ברור", f"בשם כמה מספרי יחידות: {', '.join(packs)}"
    else:
        sale, sale_src = "יחידה (לא צוין)", "לא צוין בשם"
    if carton:
        src, status = "שם הפריט (\"יח' בקרטון\")", "מאומת מהשם"
    else:
        src, status = "אין נתון בדוח חשבשבת", "חסר - לבדיקה"
    return {"carton": carton, "sale": sale, "sale_src": sale_src, "src": src, "status": status}


def build(items_path: Path, out_path: Path, pdfs: list[Path]) -> dict:
    items = read_items(items_path)
    inv = invoice_quantities(pdfs, {i["key"] for i in items})
    wb = Workbook()
    ws = wb.active
    ws.title = "טבלת התאמה"
    ws.sheet_view.rightToLeft = True
    head = ["מפתח פריט", "שם פריט", "יחידות בקרטון", "יחידת מכירה", "מקור הנתון", "סטטוס",
            "מקור יחידת מכירה", "כמויות בחשבוניות (ראיה בלבד)", "קוד מיון", "יתרה במלאי"]
    ws.append(head)
    stats = defaultdict(int)
    priority = []
    for it in items:
        c = classify(it)
        q = inv.get(it["key"], [])
        row = [it["key"], it["name"], c["carton"], c["sale"], c["src"], c["status"], c["sale_src"],
               ", ".join(map(str, q)), it["sort"], it["stock"]]
        ws.append(row)
        stats["total"] += 1
        stats["carton_known"] += c["carton"] is not None
        stats["sale_pack"] += c["sale"].startswith("מארז")
        stats["sale_unclear"] += c["sale"] == "לא ברור"
        if c["carton"] is None and (q or (it["stock"] or 0) != 0):
            priority.append(row)
    ws.add_table(Table(displayName="CartonMap", ref=f"A1:J{ws.max_row}"))
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for w, letter in zip((12, 60, 14, 16, 26, 16, 26, 22, 9, 11), "ABCDEFGHIJ"):
        ws.column_dimensions[letter].width = w
    yellow = PatternFill("solid", fgColor="FFF2CC")
    for r in ws.iter_rows(min_row=2):
        if r[2].value is None:
            r[2].fill = yellow

    p = wb.create_sheet("לבדיקה בעדיפות")
    p.sheet_view.rightToLeft = True
    p.append(head)
    for r in sorted(priority, key=lambda r: (not r[7], -(abs(r[9] or 0)))):
        p.append(r)
    stats["priority"] = len(priority)
    stats["invoice_skus"] = len(inv)

    s = wb.create_sheet("סיכום")
    s.sheet_view.rightToLeft = True
    for k, label in (("total", "פריטים עם שם בדוח"), ("carton_known", "יחידות בקרטון ידוע (מהשם)"),
                     ("sale_pack", "יחידת מכירה = מארז N יח' (מהשם)"), ("sale_unclear", "יחידת מכירה לא ברורה"),
                     ("priority", "חסר נתון קרטון ויש מלאי/מכירה - לבדיקה בעדיפות"),
                     ("invoice_skus", "מק\"טים שנמצאו בחשבוניות")):
        s.append([label, stats[k]])
    s.append([])
    s.append(["הערה", "דוח יתרות הפריטים מחשבשבת לא כולל שדה 'יחידות בקרטון'. אין לנחש: ממלאים ידנית את "
              "העמודה הצהובה ומייבאים את הגיליון הראשון כקטלוג."])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out_path)
    return dict(stats)


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    print(build(Path(sys.argv[1]), Path(sys.argv[2]), [Path(p) for p in sys.argv[3:]]))
