"""Build the central customer register from the Hashavshevet customer list (read-only).

Usage:  python -m tools.build_customer_register <customers.xlsx> <out.xlsx> [invoice.pdf ...]

Keys are copied exactly from Hashavshevet; nothing is invented and no two accounts are merged.
Alternate names come only from documents (invoice "לכבוד" name next to its "מפתח חשבון").
Sheet "מאגר לקוחות" can be imported in the admin page (customers import).
"""
from __future__ import annotations

import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.worksheet.table import Table

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.catalog import CUSTOMER_SORT_CODES, PLACEHOLDER_NAMES, normalize_name  # noqa: E402

BIDI = re.compile("[‎‏‪-‮]")


def read_accounts(path: Path) -> list[dict]:
    ws = load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows = list(ws.iter_rows(values_only=True))
    hi = next(i for i, r in enumerate(rows[:20]) if "מפתח חשבון" in [str(c or "").strip() for c in r])
    hdr = [str(c or "").strip() for c in rows[hi]]
    out = []
    for r in rows[hi + 1:]:
        d = dict(zip(hdr, r))
        if not d.get("שם החשבון") or d.get("מפתח חשבון") in (None, ""):
            continue
        out.append({"key": str(d["מפתח חשבון"]).strip(), "name": str(d["שם החשבון"]).strip(),
                    "sort": str(d.get("קוד מיון") or "0").strip(), "phone": d.get("טלפון") or "",
                    "city": d.get("עיר") or "", "vat": d.get("מס' ע.מורשה") or ""})
    return out


def document_names(pdfs: list[Path]) -> list[tuple[str, str, str]]:
    """(account_key, name as printed, file) from Hashavshevet invoices/receipts."""
    found = []
    for pdf in pdfs:
        try:
            txt = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], capture_output=True,
                                 text=True, check=True).stdout
        except (OSError, subprocess.CalledProcessError):
            continue
        txt = BIDI.sub("", txt)
        name = re.search(r"לכבוד\s*:\s*(.+)", txt)
        key = re.search(r"(\S+)\s+מפתח חשבון\s*:", txt) or re.search(r"מפתח חשבון\s*:\s*(\S+)", txt)
        if name and key:
            found.append((key.group(1).strip(), name.group(1).strip(), pdf.name))
    return found


def build(cust_path: Path, out_path: Path, pdfs: list[Path]) -> dict:
    accounts = read_accounts(cust_path)
    customers = [a for a in accounts if a["sort"] in CUSTOMER_SORT_CODES
                 and not a["name"].startswith(PLACEHOLDER_NAMES)]
    by_key = {a["key"]: a for a in customers}
    review: list[list] = []

    aliases: dict[str, list[str]] = defaultdict(list)
    alias_src: dict[str, list[str]] = defaultdict(list)
    for key, printed, fname in document_names(pdfs):
        if key not in by_key:
            review.append([key, printed, "מסמך מציג מפתח שאינו ברשימת הלקוחות", fname])
        elif normalize_name(printed) != normalize_name(by_key[key]["name"]):
            if printed not in aliases[key]:
                aliases[key].append(printed)
                alias_src[key].append(fname)
        else:
            alias_src[key].append(fname)

    names = defaultdict(list)
    for a in customers:
        names[normalize_name(a["name"])].append(a)
    for alias_key, al in aliases.items():
        for x in al:
            names[normalize_name(x)].append(by_key[alias_key])
    for n, group in names.items():
        keys = sorted({a["key"] for a in group})
        if len(keys) > 1:
            review.append([", ".join(keys), group[0]["name"],
                           "אותו שם בכמה חשבונות — לא מאוחד, ייבחר ידנית בכל הזמנה", ""])
    for a in customers:
        if "לא פעיל" in a["name"] or "לא ברור" in a["name"]:
            review.append([a["key"], a["name"], "מסומן בשם כלא פעיל / לא ברור", ""])
        if not re.fullmatch(r"\d+", a["key"]):
            review.append([a["key"], a["name"], "מפתח חשבון לא מספרי", ""])
    unclassified = [a for a in accounts if a["sort"] in ("0", "") and not a["name"].startswith(PLACEHOLDER_NAMES)
                    and len(a["name"]) > 2]
    for a in unclassified:
        review.append([a["key"], a["name"], "קוד מיון 0 (לא מסווג) — לא נכלל במאגר. לקוח?", a["city"]])

    wb = Workbook()
    ws = wb.active
    ws.title = "מאגר לקוחות"
    ws.sheet_view.rightToLeft = True
    ws.append(["מפתח חשבון", "שם החשבון", "עיר", "טלפון", "קוד מיון", "סטטוס", "שמות חלופיים", "מקור"])
    for a in sorted(customers, key=lambda a: a["name"]):
        status = "לא פעיל" if "לא פעיל" in a["name"] else "פעיל"
        src = "אלפון לקוחות חשבשבת 3/12/2026"
        if alias_src.get(a["key"]):
            src += "; מסמכים: " + ", ".join(sorted(set(alias_src[a["key"]])))
        ws.append([a["key"], a["name"], a["city"], a["phone"], a["sort"], status,
                   "; ".join(aliases.get(a["key"], [])), src])
    ws.add_table(Table(displayName="Customers", ref=f"A1:H{ws.max_row}"))
    for w, col in zip((12, 40, 14, 16, 9, 9, 30, 40), "ABCDEFGH"):
        ws.column_dimensions[col].width = w

    rv = wb.create_sheet("לבדיקה ידנית")
    rv.sheet_view.rightToLeft = True
    rv.append(["מפתח חשבון", "שם", "סיבה", "פרט נוסף"])
    for r in review:
        rv.append(r)
    for ws_ in (ws, rv):
        for c in ws_[1]:
            c.font = Font(bold=True)

    stats = {"accounts_in_file": len(accounts), "customers": len(customers),
             "with_aliases": len(aliases), "review_rows": len(review), "unclassified": len(unclassified),
             "same_name_groups": sum(1 for g in names.values() if len({a['key'] for a in g}) > 1)}
    sm = wb.create_sheet("סיכום")
    sm.sheet_view.rightToLeft = True
    for k, v in stats.items():
        sm.append([k, v])
    sm.append(["כלל", "לקוח = קוד מיון 600/601/602. ספקים, הוצאות ובנקים לא נכללים. שום חשבון לא אוחד."])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out_path)
    return stats


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    print(build(Path(sys.argv[1]), Path(sys.argv[2]), [Path(p) for p in sys.argv[3:]]))
