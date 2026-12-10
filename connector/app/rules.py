"""Business rules: turn what the AI *read* into order lines checked against the catalog.

The AI never decides anything here. Every SKU must exist in the catalog, every quantity
must come from the form or from the catalog pack size. Anything uncertain becomes
NEEDS_REVIEW with a Hebrew explanation; nothing is invented and duplicates are never merged.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from .catalog import Catalog

OK, REVIEW, SKIPPED = "OK", "NEEDS_REVIEW", "SKIPPED"


@dataclass
class Suffix:
    suffix: str
    quantity: float | None = None


@dataclass
class ParsedLine:
    """One row as read from the form (output of the AI layer)."""
    raw_text: str = ""
    raw_sku: str = ""
    sku_base: str | None = None
    suffixes: list[Suffix] = field(default_factory=list)
    suffix_position: str = "unknown"      # right | left | unknown
    ditto_sku: bool = False               # "||" or '"' in the SKU column
    mark: str = "none"                    # none | check | line | ditto (quantity column)
    packs: int | None = None              # "2X" -> 2
    quantity: float | None = None         # explicit units ("6 יח'")
    price: float | None = None
    discount_percent: float | None = None
    crossed_out: str = "none"             # none | full | partial
    confidence: float = 1.0
    column: str = "right"

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "ParsedLine":
        sfx = [Suffix(str(s.get("suffix", "")).strip(), s.get("quantity"))
               for s in (d.get("suffixes") or []) if str(s.get("suffix", "")).strip()]
        return cls(
            raw_text=d.get("raw_text") or "", raw_sku=d.get("raw_sku") or "",
            sku_base=(str(d["sku_base"]).strip() if d.get("sku_base") not in (None, "") else None),
            suffixes=sfx, suffix_position=d.get("suffix_position") or "unknown",
            ditto_sku=bool(d.get("ditto_sku")), mark=d.get("mark") or "none",
            packs=d.get("packs"), quantity=d.get("quantity"), price=d.get("price"),
            discount_percent=d.get("discount_percent"), crossed_out=d.get("crossed_out") or "none",
            confidence=float(d.get("confidence", 1.0) or 0.0), column=d.get("column") or "right")


# ---------------------------------------------------------------- raw SKU text parsing
_TOKEN = re.compile(r"^\s*(\d+[A-Za-z]?)\s*(?:[xX×*]\s*(\d+(?:\.\d+)?))?\s*$")


def _tokens(part: str) -> list[Suffix] | None:
    out = []
    for t in part.split("/"):
        m = _TOKEN.match(t)
        if not m:
            return None
        out.append(Suffix(m.group(1), float(m.group(2)) if m.group(2) else None))
    return out


def sku_readings(raw: str) -> list[tuple[str, list[Suffix]]]:
    """All plausible (base, suffixes) readings of a raw SKU string, without using the catalog.

    "3245/5" and "3245|5" -> 3245 + [5]
    "2431-5/2/3"          -> 2431 + [5,2,3]
    "2431-5X24/2X60"      -> 2431 + [5 (24), 2 (60)]
    "9-488"               -> 9 + [488]  or  488 + [9]   (suffix written on the left)
    "12/4-964"            -> 964 + [12, 4]
    """
    s = (raw or "").strip().replace("|", "/").replace("\\", "/").replace("–", "-").replace(" ", "")
    if not s:
        return []
    if re.fullmatch(r"\d+[A-Za-z]?", s):
        return [(s, [])]
    readings: list[tuple[str, list[Suffix]]] = []
    if "-" in s:
        left, _, right = s.partition("-")
        lt, rt = _tokens(left), _tokens(right)
        if lt and rt:
            if len(lt) == 1 and lt[0].quantity is None:
                readings.append((lt[0].suffix, rt))           # base on the left (normal)
            if len(rt) == 1 and rt[0].quantity is None:
                readings.append((rt[0].suffix, lt))           # base on the right (suffix written left)
    else:
        toks = _tokens(s)
        if toks and len(toks) >= 2 and toks[0].quantity is None:
            readings.append((toks[0].suffix, toks[1:]))
    return readings


# ---------------------------------------------------------------- resolution
@dataclass
class Candidate:
    keys: list[tuple[str, Suffix | None]]
    existing: int


def _candidates(line: ParsedLine, prev_base: str | None) -> list[list[tuple[str, Suffix | None]]]:
    readings: list[tuple[str, list[Suffix]]] = []
    if line.sku_base:
        base = line.sku_base
        if line.suffixes:
            readings.append((base, line.suffixes))
            if line.suffix_position in ("left", "unknown") and len(line.suffixes) == 1 \
                    and line.suffixes[0].quantity is None:
                readings.append((line.suffixes[0].suffix, [Suffix(base)]))
        else:
            readings.append((base, []))
    elif line.raw_sku:
        readings = sku_readings(line.raw_sku)
    elif line.ditto_sku and prev_base and line.suffixes:
        readings.append((prev_base, line.suffixes))
    out = []
    for base, sfx in readings:
        if sfx:
            out.append([(f"{base}-{s.suffix}", s) for s in sfx])
        else:
            out.append([(base, None)])
    return out


def _new_line(line: ParsedLine) -> dict[str, Any]:
    return {"raw_text": line.raw_text, "raw_sku": line.raw_sku or _render_raw(line),
            "item_key": None, "item_name": None, "quantity": None, "price": line.price,
            "discount": line.discount_percent, "confidence": line.confidence,
            "status": OK, "issues": [], "_base": None}


def _render_raw(line: ParsedLine) -> str:
    if not line.sku_base:
        return ""
    if not line.suffixes:
        return line.sku_base
    return line.sku_base + "-" + "/".join(
        s.suffix + (f"X{s.quantity:g}" if s.quantity else "") for s in line.suffixes)


def _flag(row: dict, msg: str) -> None:
    row["status"] = REVIEW if row["status"] != SKIPPED else SKIPPED
    if msg not in row["issues"]:
        row["issues"].append(msg)


def resolve_lines(parsed: list[ParsedLine], catalog: Catalog, low_confidence: float = 0.8
                  ) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    prev_base: str | None = None
    prev_suffix: str | None = None
    prev_qty: float | None = None

    for line in parsed:
        # 1. crossed-out rows
        if line.crossed_out == "full":
            row = _new_line(line)
            row["status"] = SKIPPED
            row["issues"].append("שורה מחוקה בטופס — לא תיובא")
            result.append(row)
            continue

        cands = _candidates(line, prev_base)
        rows_for_line: list[dict[str, Any]] = []

        if not cands and line.ditto_sku and prev_base:
            # "||" with no suffix written: suggest the next suffix in sequence, but only if it exists
            row = _new_line(line)
            sugg = None
            if prev_suffix and prev_suffix.isdigit():
                k = f"{prev_base}-{int(prev_suffix) + 1}"
                if catalog.exists(k):
                    sugg = k
            if sugg:
                row["item_key"] = sugg
                row["_base"], row["_suffix"] = prev_base, sugg.split("-")[-1]
                _flag(row, f"סימן העתקה בלי סיומת: הוצע {sugg} לפי רצף — חובה לאשר")
            else:
                _flag(row, "סימן העתקה בלי סיומת — לא ניתן לקבוע מק\"ט")
            rows_for_line.append(row)
        elif not cands:
            row = _new_line(line)
            _flag(row, "לא נקרא מק\"ט")
            rows_for_line.append(row)
        else:
            scored = [Candidate(c, sum(1 for k, _ in c if catalog.exists(k))) for c in cands]
            full = [c for c in scored if c.existing == len(c.keys)]
            if len(full) == 1:
                chosen, note = full[0], None
            elif len(full) > 1:
                chosen = max(full, key=lambda c: len(c.keys))
                note = "קריאה דו-משמעית: " + " / ".join(",".join(k for k, _ in c.keys) for c in full)
            else:
                chosen = max(scored, key=lambda c: c.existing)
                note = None
            for key, sfx in chosen.keys:
                row = _new_line(line)
                row["_base"] = key.rsplit("-", 1)[0] if sfx else key
                row["_suffix"] = sfx.suffix if sfx else None
                item = catalog.get(key)
                if item:
                    row["item_key"], row["item_name"] = key, item.name
                    if not item.active:
                        _flag(row, "פריט לא פעיל בקטלוג")
                else:
                    fam = catalog.family(key) if not sfx else []
                    if fam:
                        _flag(row, f"מק\"ט בסיס בלי סיומת. וריאציות קיימות: {', '.join(fam[:12])}")
                    else:
                        _flag(row, f"מק\"ט {key} לא קיים בקטלוג")
                if note:
                    _flag(row, note)
                if sfx and sfx.quantity is not None:
                    row["quantity"] = float(sfx.quantity)
                rows_for_line.append(row)

        # 2. quantities (shared by every row created from this line)
        for row in rows_for_line:
            if row["quantity"] is not None:
                continue
            item = catalog.get(row["item_key"]) if row["item_key"] else None
            if line.quantity is not None:
                row["quantity"] = float(line.quantity)
            elif line.packs:
                if item and item.pack_qty:
                    row["quantity"] = float(line.packs) * item.pack_qty
                else:
                    _flag(row, f"{line.packs}X: אין יחידות בקרטון בקטלוג")
            elif line.mark in ("check", "line"):
                if item and item.pack_qty:
                    row["quantity"] = float(item.pack_qty)
                else:
                    _flag(row, "סימון וי/קו: אין יחידות בקרטון בקטלוג")
            elif line.mark == "ditto":
                if prev_qty is not None:
                    row["quantity"] = prev_qty
                else:
                    _flag(row, "סימן העתקת כמות בלי שורה קודמת")
            else:
                _flag(row, "לא נמצאה כמות")
            if row["quantity"] is not None and row["quantity"] <= 0:
                _flag(row, "כמות חייבת להיות גדולה מ-0")

        # 3. line-level flags
        for row in rows_for_line:
            if line.crossed_out == "partial":
                _flag(row, "מחיקה חלקית — לבדוק מה נשאר")
            if line.confidence < low_confidence:
                _flag(row, f"ודאות קריאה נמוכה ({line.confidence:.0%})")
            if row["discount"] is not None and not (0 <= row["discount"] <= 100):
                _flag(row, "אחוז הנחה מחוץ לטווח")

        if rows_for_line:
            last = rows_for_line[-1]
            if last.get("_base"):
                prev_base = last["_base"]
                prev_suffix = last.get("_suffix")
            if last["quantity"] is not None:
                prev_qty = last["quantity"]
        result.extend(rows_for_line)

    flag_duplicates(result)
    for r in result:
        r.pop("_base", None)
        r.pop("_suffix", None)
    return result


def flag_duplicates(rows: list[dict[str, Any]]) -> None:
    """Same SKU twice → both rows go to review. Never merged automatically."""
    seen: dict[str, list[dict]] = {}
    for r in rows:
        if r["status"] != SKIPPED and r.get("item_key"):
            seen.setdefault(r["item_key"], []).append(r)
    for key, group in seen.items():
        if len(group) > 1:
            for r in group:
                _flag(r, f"כפילות: {key} מופיע {len(group)} פעמים — לא אוחד")
