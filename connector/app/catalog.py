"""Product catalog and customer list: import from a Hashavshevet Excel/CSV export, and lookups."""
from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass
from pathlib import Path

from openpyxl import load_workbook
from rapidfuzz import fuzz, process

# Accepted column headers (Hebrew export names and English fallbacks)
ITEM_COLS = {
    "item_key": ["מפתח פריט", "מק\"ט", "מקט", "item_key", "sku"],
    "name": ["שם פריט", "שם", "name"],
    "active": ["פעיל", "active"],
    # units in one carton; the Hashavshevet balance report has no such column
    "pack_qty": ["יחידות בקרטון", "כמות בקרטון", "כמות במארז", "כמות באריזה", "מארז", "pack_qty"],
    "price": ["מחיר", "price"],
}
CUST_COLS = {
    "account_key": ["מפתח חשבון", "מפתח", "account_key"],
    "name": ["שם החשבון", "שם חשבון", "שם", "name"],
    "city": ["עיר", "city"],
    "agent_code": ["סוכן", "agent", "agent_code"],
    "sort_code": ["קוד מיון", "sort_code"],
    "aliases": ["שמות חלופיים", "aliases"],
}
# Hashavshevet sort codes ("קוד מיון") of customer accounts (600 = customers, 601 = abroad, 602 = other).
# Suppliers (500), expenses (300...) and banks are not customers. Rows with no sort code are kept.
CUSTOMER_SORT_CODES = {"600", "601", "602"}
PLACEHOLDER_NAMES = ("נוצר בעקבות",)

_KEY_HEADERS = {"מפתח פריט", "מפתח חשבון", "item_key", "account_key", "sku"}


def _norm_header(h: object) -> str:
    return re.sub(r"\s+", " ", str(h or "")).strip().replace("״", '"')


def _read_table(data: bytes, filename: str) -> list[dict[str, object]]:
    if filename.lower().endswith((".xlsx", ".xlsm")):
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        ws = wb.worksheets[0]
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            return []
        # Hashavshevet reports put a title block above the header row: find the header row
        start = next((i for i, r in enumerate(rows[:20])
                      if any(_norm_header(h) in _KEY_HEADERS for h in r)), 0)
        headers = [_norm_header(h) for h in rows[start]]
        return [dict(zip(headers, r)) for r in rows[start + 1:] if any(v not in (None, "") for v in r)]
    for enc in ("utf-8-sig", "cp1255"):
        try:
            text = data.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError("קידוד קובץ לא נתמך")
    reader = csv.DictReader(io.StringIO(text))
    return [{_norm_header(k): v for k, v in row.items()} for row in reader]


def _pick(row: dict[str, object], names: list[str]) -> object:
    for n in names:
        if n in row and row[n] not in (None, ""):
            return row[n]
    return None


def _clean_key(v: object) -> str:
    s = str(v).strip()
    if re.fullmatch(r"\d+\.0", s):  # Excel turned a text key into a float
        s = s[:-2]
    return s


def _num(v: object) -> float | None:
    if v in (None, ""):
        return None
    try:
        return float(str(v).replace(",", "").replace("₪", "").strip())
    except ValueError:
        return None


def parse_catalog_file(data: bytes, filename: str) -> list[dict]:
    out = []
    for row in _read_table(data, filename):
        key = _pick(row, ITEM_COLS["item_key"])
        if key is None or _pick(row, ITEM_COLS["name"]) is None:
            continue  # rows without a name are leftover/garbage keys in the export
        active_raw = _pick(row, ITEM_COLS["active"])
        active = 0 if str(active_raw).strip() in {"0", "לא", "False", "false", "N"} else 1
        out.append({"item_key": _clean_key(key), "name": str(_pick(row, ITEM_COLS["name"]) or ""),
                    "active": active, "pack_qty": _num(_pick(row, ITEM_COLS["pack_qty"])),
                    "price": _num(_pick(row, ITEM_COLS["price"]))})
    if not out:
        raise ValueError("לא נמצאה עמודת 'מפתח פריט' או שהקובץ ריק")
    return out


def normalize_name(name: str) -> str:
    """Spelling-only normalization: quotes, punctuation, spaces, 'בע"מ', 'לא פעיל'. Never drops words."""
    s = str(name or "").lower()
    s = re.sub(r"[\"'״׳`]", "", s)
    s = re.sub(r"[-_.,/\\()|+:;]", " ", s)
    s = re.sub(r"\bבעמ\b|\bלא פעיל\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def parse_customers_file(data: bytes, filename: str) -> list[dict]:
    out = []
    for row in _read_table(data, filename):
        key = _pick(row, CUST_COLS["account_key"])
        name = _pick(row, CUST_COLS["name"])
        if key is None or name is None or str(name).strip().startswith(PLACEHOLDER_NAMES):
            continue
        sort_code = _clean_key(_pick(row, CUST_COLS["sort_code"]) or "")
        if sort_code and sort_code not in CUSTOMER_SORT_CODES:
            continue  # supplier / expense / bank account
        name = str(name).strip()
        aliases = [a.strip() for a in str(_pick(row, CUST_COLS["aliases"]) or "").split(";") if a.strip()]
        out.append({"account_key": _clean_key(key), "name": name,
                    "city": str(_pick(row, CUST_COLS["city"]) or ""),
                    "agent_code": _clean_key(_pick(row, CUST_COLS["agent_code"]) or ""),
                    "sort_code": sort_code, "active": 0 if "לא פעיל" in name else 1, "aliases": aliases})
    if not out:
        raise ValueError("לא נמצאו עמודות 'מפתח חשבון' ו'שם חשבון'")
    return out


@dataclass
class Item:
    key: str
    name: str
    active: bool
    pack_qty: float | None
    price: float | None


class Catalog:
    def __init__(self, items: list[Item]):
        self.items = {i.key: i for i in items}

    @classmethod
    def from_rows(cls, rows) -> "Catalog":
        return cls([Item(r["item_key"], r["name"], bool(r["active"]), r["pack_qty"], r["price"])
                    for r in rows])

    def get(self, key: str) -> Item | None:
        return self.items.get(key)

    def exists(self, key: str) -> bool:
        return key in self.items

    def family(self, base: str) -> list[str]:
        prefix = f"{base}-"
        return sorted(k for k in self.items if k.startswith(prefix))

    def __len__(self) -> int:
        return len(self.items)


@dataclass
class CustomerMatch:
    account_key: str
    name: str
    score: float


@dataclass
class CustomerResolution:
    account_key: str = ""          # set only when the written name matches exactly one customer
    name: str = ""
    candidates: list[CustomerMatch] | None = None
    note: str = ""


class Customers:
    def __init__(self, rows, aliases=()):
        self.rows = [dict(r) for r in rows]
        self._by_key = {r["account_key"]: r for r in self.rows}
        # normalized name/alias -> set of account keys. Several keys = ambiguous, never auto-matched.
        self.index: dict[str, set[str]] = {}
        for r in self.rows:
            self.index.setdefault(normalize_name(r["name"]), set()).add(r["account_key"])
        for a in aliases:
            a = dict(a)
            if a["account_key"] in self._by_key:
                self.index.setdefault(normalize_name(a["alias"]), set()).add(a["account_key"])

    def by_key(self, key: str) -> dict | None:
        return self._by_key.get(key)

    def match(self, written_name: str, agent_code: str | None = None, limit: int = 5,
              min_score: float = 70) -> list[CustomerMatch]:
        pool = [r for r in self.rows if not agent_code or r.get("agent_code") in ("", agent_code)]
        if not pool or not written_name:
            return []
        names = {i: r["name"] for i, r in enumerate(pool)}
        res = process.extract(written_name, names, scorer=fuzz.WRatio, limit=limit)
        return [CustomerMatch(pool[i]["account_key"], pool[i]["name"], float(score))
                for _, score, i in res if score >= min_score]

    def resolve(self, written_name: str, agent_code: str | None = None) -> CustomerResolution:
        """Exact (normalized) name or known alias of exactly one customer -> matched.
        Anything else (similar names, same name on several accounts) -> suggestions for manual review."""
        keys = self.index.get(normalize_name(written_name), set())
        if agent_code:
            keys = {k for k in keys if self._by_key[k].get("agent_code") in ("", None, agent_code)}
        if len(keys) == 1:
            c = self._by_key[next(iter(keys))]
            note = "" if c.get("active", 1) else f"הלקוח {c['name']} מסומן 'לא פעיל' — לבדוק"
            return CustomerResolution(c["account_key"], c["name"], None, note)
        if len(keys) > 1:
            cands = [CustomerMatch(k, self._by_key[k]["name"], 100.0) for k in sorted(keys)]
            return CustomerResolution(candidates=cands, note="השם תואם כמה חשבונות — לבחור ידנית: " +
                                      ", ".join(f"{m.name} ({m.account_key})" for m in cands[:5]))
        cands = self.match(written_name, agent_code)
        if cands:
            return CustomerResolution(candidates=cands, note="לקוח לא זוהה בוודאות. הצעות לבדיקה: " +
                                      ", ".join(f"{m.name} ({m.account_key}) {m.score:.0f}%" for m in cands[:4]))
        return CustomerResolution(note=f"לקוח \"{written_name}\" לא זוהה")


def load_file(path: Path) -> bytes:
    return Path(path).read_bytes()
