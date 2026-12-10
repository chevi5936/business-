"""Order pipeline: image -> AI reading -> catalog rules -> order waiting for a person."""
from __future__ import annotations

import json
import re
from dataclasses import asdict
from pathlib import Path

from . import imaging
from .ai.base import FormReader, ParsedForm
from .catalog import Catalog, Customers
from .db import DB
from .rules import REVIEW, resolve_lines

# order statuses
RECEIVED, PROCESSING, NEEDS_REVIEW, READY = "RECEIVED", "PROCESSING", "NEEDS_REVIEW", "READY"
APPROVED, EXPORTED = "APPROVED", "EXPORTED"
PENDING_VERIFICATION, IMPORTED, IMPORT_FAILED = "PENDING_VERIFICATION", "IMPORTED", "IMPORT_FAILED"
FAILED, CANCELLED = "FAILED", "CANCELLED"

STATUS_HE = {
    RECEIVED: "התקבלה", PROCESSING: "בפענוח", NEEDS_REVIEW: "דורשת בדיקה", READY: "מוכנה לאישור",
    APPROVED: "אושרה", EXPORTED: "קובץ AAA מוכן", PENDING_VERIFICATION: "ממתינה לאימות בחשבשבת",
    IMPORTED: "נקלטה ואומתה", IMPORT_FAILED: "קליטה נכשלה", FAILED: "פענוח נכשל", CANCELLED: "בוטלה",
}
EDITABLE = {NEEDS_REVIEW, READY, FAILED}


def load_refdata(db: DB) -> tuple[Catalog, Customers]:
    return Catalog.from_rows(db.catalog_rows()), Customers(db.customer_rows(), db.alias_rows())


def store_image(settings, jpeg: bytes, sha: str) -> Path:
    path = settings.images_dir / f"{sha}.jpg"
    if not path.exists():
        path.write_bytes(jpeg)
    return path


def reference_from_form(form_number: str) -> str:
    digits = re.sub(r"\D", "", form_number or "")
    return str(int(digits)) if digits else ""


def _customer(parsed: ParsedForm, customers: Customers, agent_code: str | None) -> tuple[str, str, list[str]]:
    notes: list[str] = []
    if parsed.account_key and customers.by_key(parsed.account_key):
        c = customers.by_key(parsed.account_key)
        return c["account_key"], c["name"], notes
    if parsed.account_key:
        notes.append(f"מספר חשבון {parsed.account_key} שנכתב בטופס לא נמצא")
    res = customers.resolve(parsed.customer_name, agent_code)
    if res.note:
        notes.append(res.note)
    return res.account_key, res.name, notes


def process_order(db: DB, settings, reader: FormReader, order_id: int, agent_code: str | None = None) -> None:
    order = db.order(order_id)
    db.update_order(order_id, status=PROCESSING)
    try:
        jpeg = Path(order["image_path"]).read_bytes()
        parsed = reader.read(imaging.enhance(jpeg))
    except Exception as e:  # AI/network failure: keep the order, a person can retry
        db.update_order(order_id, status=FAILED, notes=f"פענוח נכשל: {type(e).__name__}: {e}")
        db.audit("ai_failed", order_id=order_id, details=str(e))
        return
    catalog, customers = load_refdata(db)
    lines = resolve_lines(parsed.lines, catalog, settings.low_confidence)
    acc, name, notes = _customer(parsed, customers, agent_code)
    if len(catalog) == 0:
        notes.append("קטלוג ריק — יש לייבא קטלוג מחשבשבת")
    if parsed.model == "MOCK":
        notes.append("פענוח לדוגמה (MOCK) — לא נקרא מהתמונה")
    needs = (not acc) or any(ln["status"] == REVIEW for ln in lines) or not lines
    db.replace_lines(order_id, lines)
    db.update_order(order_id, status=NEEDS_REVIEW if needs else READY,
                    customer_raw=parsed.customer_name, account_key=acc or None, customer_name=name or None,
                    form_number=parsed.form_number, reference=reference_from_form(parsed.form_number) or None,
                    ai_raw_json=json.dumps(parsed.raw or {"lines": [asdict(x) for x in parsed.lines]},
                                           ensure_ascii=False),
                    notes="\n".join(notes) or None)
    db.audit("parsed", order_id=order_id, details={"lines": len(lines), "model": parsed.model})


def recompute_status(db: DB, order_id: int) -> str:
    """After edits: READY only if customer, reference and every line are clean."""
    o = db.order(order_id)
    if o["status"] not in EDITABLE:
        return o["status"]
    lines = db.lines(order_id)
    bad = (not o["account_key"]) or (not o["reference"]) or not lines or \
        any(ln["status"] == REVIEW for ln in lines)
    st = NEEDS_REVIEW if bad else READY
    db.update_order(order_id, status=st)
    return st


def recover_interrupted(db: DB) -> int:
    """On startup: orders stuck mid-processing (power/internet loss) go back to RECEIVED."""
    rows = db.q("SELECT id FROM orders WHERE status IN (?,?)", (PROCESSING, RECEIVED))
    for r in rows:
        db.update_order(r["id"], status=RECEIVED)
    return len(rows)
