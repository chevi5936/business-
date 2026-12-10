"""Folder import: drop an Excel order into the inbox folder, and it is imported into
Hashavshevet as an UNISSUED draft (temporary store), through the Masofon 2 BAT.

Flow for each .xlsx in the inbox:
  1. Read the rows (header row must contain: מפתח חשבון, מק"ט, כמות. Optional: סוג מסמך,
     מס אסמכתא, מחיר, הנחה). Missing doc type = 6 (agent order). Missing reference = next
     number from a counter file.
  2. Build a clean AAA file per order (account + reference) with the verified format.
  3. Run the Masofon 2 BAT through Masofon2Runner (all its safety checks apply:
     test environment only, pinned BAT SHA-256).
  4. Move the source file to "נקלטו" or "שגיאות" (with a .txt that explains why).

Usage (on the PC, from the orderbot folder):
  python -m tools.folder_import            # one pass
  python -m tools.folder_import --loop     # check every 60 seconds
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import time
from collections import OrderedDict
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.config import load_settings  # noqa: E402
from app.hashavshevet_masofon2.aaa_export import build_aaa_file  # noqa: E402
from app.hashavshevet_masofon2.runner import Masofon2Runner, PreflightError  # noqa: E402

DEFAULT_INBOX = Path.home() / "Documents" / "OrderBot" / "הזמנות לקליטה"
DONE, FAILED, WORK = "נקלטו", "שגיאות", "_work"
REQUIRED = {"מפתח חשבון": "account", 'מק"ט': "item", "כמות": "qty"}
OPTIONAL = {"סוג מסמך": "doc_type", "מס אסמכתא": "ref", "אסמכתא": "ref",
            "מחיר": "price", "הנחה": "discount"}
REF_START = 990100
LEDGER = "imported_ledger.json"
FORCE_PREFIX = "כפול_"     # a person renames a file with this prefix to import a repeated order on purpose
REPEAT_DAYS = 7


def _norm(v) -> str:
    return str(v).strip() if v is not None else ""


def _num_str(v) -> str:
    s = _norm(v)
    if s.endswith(".0"):
        s = s[:-2]
    return s


def read_orders(path: Path) -> "OrderedDict[tuple[str,str,str], list[dict]]":
    """Return {(doc_type, account, ref): [lines]}. Raises ValueError with a Hebrew reason."""
    wb = load_workbook(path, data_only=True, read_only=True)
    try:
        rows = list(wb.active.iter_rows(values_only=True))
    finally:
        wb.close()  # read_only keeps the file open on Windows until closed
    header_idx, cols = None, {}
    for i, row in enumerate(rows[:20]):
        names = {_norm(c): j for j, c in enumerate(row) if _norm(c)}
        if all(h in names for h in REQUIRED):
            header_idx = i
            for h, key in {**REQUIRED, **OPTIONAL}.items():
                if h in names and key not in cols:
                    cols[key] = names[h]
            break
    if header_idx is None:
        raise ValueError("לא נמצאה שורת כותרות עם: מפתח חשבון, מק\"ט, כמות")
    orders: OrderedDict = OrderedDict()
    for n, row in enumerate(rows[header_idx + 1:], start=header_idx + 2):
        get = lambda k: row[cols[k]] if k in cols and cols[k] < len(row) else None  # noqa: E731
        acc, item, qty = _num_str(get("account")), _num_str(get("item")), get("qty")
        if not (acc or item or _norm(qty)):
            continue
        if not acc or not item or _norm(qty) == "":
            raise ValueError(f"שורה {n}: חסר מפתח חשבון, מק\"ט או כמות")
        try:
            q = float(qty)
        except (TypeError, ValueError):
            raise ValueError(f"שורה {n}: כמות לא מספרית ({qty})")
        if q <= 0:
            raise ValueError(f"שורה {n}: כמות חייבת להיות גדולה מ-0")
        price = get("price")
        line = {"item_key": item, "quantity": q,
                "price": float(price) if _norm(price) not in ("",) else None,
                "discount": get("discount") if _norm(get("discount")) else None}
        key = (_num_str(get("doc_type")) or "6", acc, _num_str(get("ref")))
        orders.setdefault(key, []).append(line)
    if not orders:
        raise ValueError("אין שורות הזמנה בקובץ")
    return orders


class Ledger:
    """What was already sent to Hashavshevet, so the same order is never imported twice.
    Three checks: the same file (SHA-256), the same doc type+account+reference, and the same
    account with exactly the same lines within REPEAT_DAYS (an order sent again as a new file)."""

    def __init__(self, path: Path):
        self.path = path
        self.data = {"files": {}, "orders": {}, "contents": {}}
        if path.exists():
            self.data.update(json.loads(path.read_text(encoding="utf-8")))

    @staticmethod
    def file_hash(path: Path) -> str:
        return hashlib.sha256(path.read_bytes()).hexdigest()

    @staticmethod
    def content_key(acc: str, lines: list[dict]) -> str:
        items = sorted(f"{ln['item_key']}x{ln['quantity']:g}" for ln in lines)
        return acc + "|" + ",".join(items)

    def seen_file(self, h: str):
        return self.data["files"].get(h)

    def seen_order(self, doc_type: str, acc: str, ref: str):
        return self.data["orders"].get(f"{doc_type}|{acc}|{ref}") if ref else None

    def seen_content(self, acc: str, lines: list[dict], now: float):
        rec = self.data["contents"].get(self.content_key(acc, lines))
        if rec and now - rec["ts"] < REPEAT_DAYS * 86400:
            return rec
        return None

    def add(self, h: str, doc_type: str, acc: str, ref: str, lines: list[dict], src: str, now: float):
        rec = {"ts": now, "when": time.strftime("%d/%m/%Y %H:%M", time.localtime(now)),
               "file": src, "account": acc, "reference": ref}
        self.data["files"][h] = rec
        self.data["orders"][f"{doc_type}|{acc}|{ref}"] = rec
        self.data["contents"][self.content_key(acc, lines)] = rec
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.path)


def duplicate_reason(ledger: Ledger, path: Path, orders, now: float) -> str:
    if path.name.startswith(FORCE_PREFIX):
        return ""
    rec = ledger.seen_file(Ledger.file_hash(path))
    if rec:
        return f"הקובץ הזה כבר נשלח לחשבשבת ב-{rec['when']} (לקוח {rec['account']}, אסמכתא {rec['reference']})."
    for (doc_type, acc, ref), lines in orders.items():
        rec = ledger.seen_order(doc_type, acc, ref)
        if rec:
            return f"לקוח {acc} עם אסמכתא {ref} כבר נשלח לחשבשבת ב-{rec['when']}."
        rec = ledger.seen_content(acc, lines, now)
        if rec:
            return (f"הזמנה זהה ללקוח {acc} (אותם פריטים וכמויות) כבר נשלחה ב-{rec['when']}, "
                    f"אסמכתא {rec['reference']}.")
    return ""


def price_notes(lines: list[dict]) -> list[str]:
    missing = [ln["item_key"] for ln in lines if ln.get("price") is None]
    if not missing:
        return []
    return [f"  בלי מחיר בקובץ ({len(missing)} שורות). לבדוק ולתקן מחיר במאגר הזמני לפני הפקה: "
            f"{', '.join(missing[:10])}"]


def next_ref(counter: Path) -> str:
    n = int(counter.read_text().strip()) + 1 if counter.exists() else REF_START
    counter.write_text(str(n))
    return str(n)


def _move(src: Path, folder: Path, note: str) -> Path:
    """Write the note first, then move. A locked source is retried, never left in the inbox."""
    folder.mkdir(exist_ok=True)
    dest = folder / f"{time.strftime('%Y%m%d_%H%M%S')}_{src.name}"
    dest.with_suffix(".txt").write_text(note, encoding="utf-8")
    for attempt in range(10):
        try:
            src.replace(dest)
            return dest
        except PermissionError:
            time.sleep(2)
    shutil.copy2(src, dest)
    try:
        src.unlink()
    except PermissionError:
        src.rename(src.with_suffix(".done_locked"))  # keeps it out of the next pass
    return dest


VERDICT_HE = {"PENDING_VERIFICATION": "נשלח לחשבשבת, ממתין לבדיקה במאגר הזמני",
              "FAILED_ERRORS": "נכשל", "FAILED_DUPLICATE": "נפסל ככפול", "TIMEOUT": "לא הסתיים בזמן"}


def process_file(path: Path, inbox: Path, runner: Masofon2Runner, now: float | None = None) -> str:
    work = inbox / WORK
    work.mkdir(exist_ok=True)
    now = time.time() if now is None else now
    try:
        orders = read_orders(path)
    except Exception as e:  # unreadable / bad format
        _move(path, inbox / FAILED, f"הקובץ לא נקלט: {e}\n")
        return f"שגיאה: {path.name}: {e}"
    ledger = Ledger(work / LEDGER)
    dup = duplicate_reason(ledger, path, orders, now)
    if dup:
        _move(path, inbox / FAILED, f"לא נשלח (מניעת כפילות): {dup}\n"
              f"אם זו באמת הזמנה נוספת, לשנות את שם הקובץ כך שיתחיל ב-{FORCE_PREFIX} ולהחזיר לתיקייה.\n")
        return f"כפילות: {path.name}"
    fhash = Ledger.file_hash(path)
    notes = [f"אזהרה: {w}" for w in runner.warnings]
    for (doc_type, acc, ref), lines in orders.items():
        if not ref:
            ref = next_ref(inbox / WORK / "last_reference.txt")
        aaa = build_aaa_file({"account_key": acc, "reference": ref}, lines, work,
                             doc_type=doc_type, quantity_as_text=False)
        res = runner.run(aaa)
        notes.append(f"לקוח {acc}, אסמכתא {ref}, {len(lines)} שורות: {VERDICT_HE.get(res.verdict, res.verdict)}")
        for ln in res.err.error_lines[:20]:
            notes.append(f"  {ln}")
        for ex in res.err.explanations:
            notes.append(f"  הסבר: {ex}")
        if not (res.verdict.startswith("FAILED") or res.verdict == "TIMEOUT"):
            ledger.add(fhash, doc_type, acc, ref, lines, path.name, now)
            notes.extend(price_notes(lines))
        if res.verdict.startswith("FAILED") or res.verdict == "TIMEOUT":
            _move(path, inbox / FAILED, "\n".join(notes) + "\n")
            return f"שגיאה: {path.name}"
    _move(path, inbox / DONE, "\n".join(notes) + "\nלבדוק בחשבשבת במאגר הזמני ולהפיק ידנית.\n")
    return f"נקלט כטיוטה: {path.name}"


def run_once(inbox: Path) -> list[str]:
    runner = Masofon2Runner(load_settings())
    problems = runner.preflight()
    if problems:
        raise PreflightError(problems)
    inbox.mkdir(parents=True, exist_ok=True)
    out = []
    files = [f for f in sorted(inbox.glob("*.xlsx")) if not f.name.startswith("~$")]
    if files:
        out += [f"אזהרה: {w}" for w in runner.warnings]
    for f in files:  # "~$..." = Excel lock file: the file is still open
        try:
            out.append(process_file(f, inbox, runner))
        except Exception as e:  # never let one file stop the loop
            out.append(f"שגיאה לא צפויה בקובץ {f.name}: {e!r}")
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--inbox", default=str(DEFAULT_INBOX))
    ap.add_argument("--loop", action="store_true")
    ap.add_argument("--interval", type=int, default=60)
    a = ap.parse_args(argv)
    inbox = Path(a.inbox)
    while True:
        try:
            for msg in run_once(inbox):
                print(time.strftime("%H:%M:%S"), msg, flush=True)
        except PreflightError as e:
            print("לא מריצים:", *e.problems, sep="\n  ", flush=True)
            return 2
        if not a.loop:
            return 0
        time.sleep(a.interval)


if __name__ == "__main__":
    sys.exit(main())
