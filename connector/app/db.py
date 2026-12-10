"""SQLite storage: orders, lines, edit history, audit log, users, agents, catalog, customers."""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','clerk')), active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS agents (
  id INTEGER PRIMARY KEY, phone TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  agent_code TEXT, active INTEGER NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS catalog_items (
  item_key TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  pack_qty REAL, price REAL);

CREATE TABLE IF NOT EXISTS customers (
  account_key TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT DEFAULT '', agent_code TEXT DEFAULT '');

-- alternate spellings of a customer name. source: import (from the register file) | manual (a clerk
-- confirmed it on an order). Manual aliases survive a customer re-import.
CREATE TABLE IF NOT EXISTS customer_aliases (
  alias TEXT NOT NULL, account_key TEXT NOT NULL, source TEXT NOT NULL, created_by TEXT, created_at TEXT,
  PRIMARY KEY (alias, account_key));

CREATE TABLE IF NOT EXISTS inbound_messages (
  message_id TEXT PRIMARY KEY, phone TEXT, received_at TEXT NOT NULL, image_sha256 TEXT);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  status TEXT NOT NULL,
  source TEXT NOT NULL,                 -- upload | whatsapp
  agent_phone TEXT, message_id TEXT,
  image_path TEXT, image_sha256 TEXT,
  customer_raw TEXT, account_key TEXT, customer_name TEXT,
  form_number TEXT, reference TEXT,
  ai_raw_json TEXT, notes TEXT,
  export_path TEXT,
  hash_doc_number TEXT,                 -- entered/verified after import
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  approved_by TEXT, approved_at TEXT);

CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_ref
  ON orders(account_key, reference) WHERE reference IS NOT NULL AND reference <> ''
  AND status IN ('APPROVED','EXPORTED','IMPORT_SUBMITTED','PENDING_VERIFICATION','IMPORTED');

CREATE TABLE IF NOT EXISTS order_lines (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  raw_text TEXT, raw_sku TEXT, item_key TEXT, item_name TEXT,
  quantity REAL, price REAL, discount REAL,
  confidence REAL, status TEXT NOT NULL,   -- OK | NEEDS_REVIEW | SKIPPED
  issues TEXT NOT NULL DEFAULT '[]', deleted INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS line_history (
  id INTEGER PRIMARY KEY, line_id INTEGER, order_id INTEGER NOT NULL, username TEXT,
  field TEXT, old_value TEXT, new_value TEXT, at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS import_attempts (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  started_at TEXT NOT NULL, finished_at TEXT, exit_code INTEGER,
  stdout TEXT, stderr TEXT, err_files TEXT, verdict TEXT, details TEXT);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, username TEXT, action TEXT NOT NULL,
  order_id INTEGER, details TEXT);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class DB:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.conn() as c:
            c.executescript(SCHEMA)
            cols = {r["name"] for r in c.execute("PRAGMA table_info(customers)")}
            for col, ddl in (("sort_code", "TEXT DEFAULT ''"), ("active", "INTEGER NOT NULL DEFAULT 1")):
                if col not in cols:  # migrate databases created before 2026-12-03
                    c.execute(f"ALTER TABLE customers ADD COLUMN {col} {ddl}")

    @contextmanager
    def conn(self) -> Iterator[sqlite3.Connection]:
        c = sqlite3.connect(self.path, timeout=30)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        try:
            yield c
            c.commit()
        except Exception:
            c.rollback()
            raise
        finally:
            c.close()

    # ---------------------------------------------------------------- generic
    def q(self, sql: str, args: tuple = ()) -> list[sqlite3.Row]:
        with self.conn() as c:
            return list(c.execute(sql, args))

    def one(self, sql: str, args: tuple = ()) -> sqlite3.Row | None:
        rows = self.q(sql, args)
        return rows[0] if rows else None

    def exec(self, sql: str, args: tuple = ()) -> int:
        with self.conn() as c:
            cur = c.execute(sql, args)
            return cur.lastrowid

    def audit(self, action: str, username: str | None = None, order_id: int | None = None,
              details: Any = None) -> None:
        self.exec("INSERT INTO audit_log(at,username,action,order_id,details) VALUES (?,?,?,?,?)",
                  (now(), username, action, order_id,
                   json.dumps(details, ensure_ascii=False) if details is not None else None))

    # ---------------------------------------------------------------- orders
    def create_order(self, **fields: Any) -> int:
        fields.setdefault("status", "RECEIVED")
        fields["created_at"] = fields["updated_at"] = now()
        cols = ",".join(fields)
        marks = ",".join("?" for _ in fields)
        return self.exec(f"INSERT INTO orders({cols}) VALUES ({marks})", tuple(fields.values()))

    def update_order(self, order_id: int, **fields: Any) -> None:
        fields["updated_at"] = now()
        sets = ",".join(f"{k}=?" for k in fields)
        self.exec(f"UPDATE orders SET {sets} WHERE id=?", (*fields.values(), order_id))

    def order(self, order_id: int) -> sqlite3.Row | None:
        return self.one("SELECT * FROM orders WHERE id=?", (order_id,))

    def lines(self, order_id: int, include_deleted: bool = False) -> list[sqlite3.Row]:
        extra = "" if include_deleted else " AND deleted=0"
        return self.q(f"SELECT * FROM order_lines WHERE order_id=?{extra} ORDER BY position, id",
                      (order_id,))

    def replace_lines(self, order_id: int, lines: list[dict]) -> None:
        with self.conn() as c:
            c.execute("DELETE FROM order_lines WHERE order_id=?", (order_id,))
            for i, ln in enumerate(lines):
                c.execute(
                    "INSERT INTO order_lines(order_id,position,raw_text,raw_sku,item_key,item_name,"
                    "quantity,price,discount,confidence,status,issues) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (order_id, i, ln.get("raw_text"), ln.get("raw_sku"), ln.get("item_key"),
                     ln.get("item_name"), ln.get("quantity"), ln.get("price"), ln.get("discount"),
                     ln.get("confidence"), ln.get("status", "NEEDS_REVIEW"),
                     json.dumps(ln.get("issues", []), ensure_ascii=False)))

    def record_line_change(self, order_id: int, line_id: int | None, username: str, field: str,
                           old: Any, new: Any) -> None:
        self.exec("INSERT INTO line_history(line_id,order_id,username,field,old_value,new_value,at)"
                  " VALUES (?,?,?,?,?,?,?)",
                  (line_id, order_id, username, field,
                   None if old is None else str(old), None if new is None else str(new), now()))

    # ---------------------------------------------------------------- reference data
    def catalog_rows(self) -> list[sqlite3.Row]:
        return self.q("SELECT * FROM catalog_items")

    def customer_rows(self) -> list[sqlite3.Row]:
        return self.q("SELECT * FROM customers")

    def replace_catalog(self, items: list[dict]) -> None:
        with self.conn() as c:
            c.execute("DELETE FROM catalog_items")
            c.executemany("INSERT INTO catalog_items(item_key,name,active,pack_qty,price) VALUES (?,?,?,?,?)",
                          [(i["item_key"], i.get("name", ""), int(i.get("active", 1)),
                            i.get("pack_qty"), i.get("price")) for i in items])

    def replace_customers(self, rows: list[dict]) -> None:
        with self.conn() as c:
            c.execute("DELETE FROM customers")
            c.executemany("INSERT INTO customers(account_key,name,city,agent_code,sort_code,active) "
                          "VALUES (?,?,?,?,?,?)",
                          [(r["account_key"], r["name"], r.get("city", ""), r.get("agent_code", ""),
                            r.get("sort_code", ""), int(r.get("active", 1))) for r in rows])
            c.execute("DELETE FROM customer_aliases WHERE source='import'")
            c.executemany("INSERT OR IGNORE INTO customer_aliases(alias,account_key,source,created_at) "
                          "VALUES (?,?,'import',?)",
                          [(a, r["account_key"], now()) for r in rows for a in r.get("aliases", [])])

    def alias_rows(self) -> list[sqlite3.Row]:
        return self.q("SELECT * FROM customer_aliases")

    def add_alias(self, alias: str, account_key: str, username: str | None) -> None:
        with self.conn() as c:
            c.execute("INSERT OR IGNORE INTO customer_aliases(alias,account_key,source,created_by,created_at) "
                      "VALUES (?,?,'manual',?,?)", (alias.strip(), account_key, username, now()))

    def seen_message(self, message_id: str, phone: str, image_sha256: str | None = None) -> bool:
        """Returns True if the message was already processed (duplicate delivery)."""
        try:
            self.exec("INSERT INTO inbound_messages(message_id,phone,received_at,image_sha256) VALUES (?,?,?,?)",
                      (message_id, phone, now(), image_sha256))
            return False
        except sqlite3.IntegrityError:
            return True
