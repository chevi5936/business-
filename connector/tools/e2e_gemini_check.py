"""End-to-end check with the REAL AI on the made-up test form (no customer data).
Uses a temporary data folder, so the real OrderBot database is not touched.
Run:  .venv\\Scripts\\python -m tools.e2e_gemini_check
"""
import dataclasses
import re
import sys
import tempfile
import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import load_settings
from app.db import DB, now
from app.security import hash_password
from app.web.main import create_app

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    s = load_settings()
    tmp = Path(tempfile.mkdtemp(prefix="orderbot_e2e_"))
    s = dataclasses.replace(s, data_dir=tmp, db_path=tmp / "e2e.sqlite3", images_dir=tmp / "images",
                            exports_dir=tmp / "exports")
    for d in (s.images_dir, s.exports_dir):
        d.mkdir(parents=True, exist_ok=True)
    db = DB(s.db_path)
    db.exec("INSERT INTO users(username,pw_hash,role,created_at) VALUES (?,?,?,?)",
            ("e2e", hash_password("e2e-password-123"), "admin", now()))
    c = TestClient(create_app(s), follow_redirects=False)
    tok = lambda url: re.search(r'name="csrf" value="([^"]+)"', c.get(url).text).group(1)
    c.post("/login", data={"username": "e2e", "password": "e2e-password-123", "csrf": tok("/login")})
    t = tok("/admin")
    for kind, f in (("catalog", "catalog_sample.csv"), ("customers", "customers_sample.csv")):
        c.post(f"/admin/{kind}", data={"csrf": t}, files={"file": (f, (ROOT / "samples" / f).read_bytes(), "text/csv")})
    img = (ROOT / "samples" / "test_forms" / "test_form_0999.jpg").read_bytes()
    t0 = time.time()
    r = c.post("/upload", data={"csrf": tok("/upload"), "test_form_confirm": "yes"},
               files={"image": ("test_form_0999.jpg", img, "image/jpeg")})
    if r.status_code != 303:
        print("UPLOAD FAILED", r.status_code, re.findall(r'class="flash bad">([^<]+)', r.text))
        return 1
    oid = int(r.headers["location"].rsplit("/", 1)[1])
    o = db.order(oid)
    print(f"order {oid}: status={o['status']} customer_raw={o['customer_raw']!r} account={o['account_key']!r} "
          f"form={o['form_number']!r} notes={o['notes']!r} seconds={time.time() - t0:.0f}")
    for ln in db.q("SELECT * FROM order_lines WHERE order_id=? ORDER BY position", (oid,)):
        print("  ", {k: ln[k] for k in ("raw_text", "raw_sku", "item_key", "quantity", "status", "issues", "deleted")})
    print("data folder (temporary):", tmp)
    return 0 if o["status"] not in ("FAILED", "RECEIVED", "PARSING") else 2


if __name__ == "__main__":
    sys.exit(main())
