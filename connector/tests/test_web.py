import hashlib
import hmac
import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.db import DB, now
from app.security import hash_password
from app.web.main import create_app

SAMPLES = Path(__file__).resolve().parent.parent / "samples"


@pytest.fixture
def client(settings):
    db = DB(settings.db_path)
    db.exec("INSERT INTO users(username,pw_hash,role,created_at) VALUES (?,?,?,?)",
            ("admin", hash_password("admin-password-1"), "admin", now()))
    db.exec("INSERT INTO users(username,pw_hash,role,created_at) VALUES (?,?,?,?)",
            ("clerk", hash_password("clerk-password-1"), "clerk", now()))
    app = create_app(settings)
    return TestClient(app, follow_redirects=False)


def csrf(c, url="/login"):
    return re.search(r'name="csrf" value="([^"]+)"', c.get(url).text).group(1)


def login(c, user="admin", pw="admin-password-1"):
    r = c.post("/login", data={"username": user, "password": pw, "csrf": csrf(c)})
    assert r.status_code == 303 and r.headers["location"] == "/"


def test_requires_login(client):
    assert client.get("/").status_code == 303
    assert client.get("/orders/1/image").status_code == 303


def test_bad_password_and_csrf(client):
    r = client.post("/login", data={"username": "admin", "password": "nope", "csrf": csrf(client)})
    assert "שגויים" in r.text
    assert client.post("/login", data={"username": "admin", "password": "x", "csrf": "forged"}).status_code == 400


def test_clerk_cannot_open_admin(client):
    login(client, "clerk", "clerk-password-1")
    assert client.get("/admin").status_code == 403


def test_full_flow_upload_to_verified(client, form_jpeg):
    login(client)
    tok = csrf(client, "/admin")
    for kind, fname in (("catalog", "catalog_sample.csv"), ("customers", "customers_sample.csv")):
        r = client.post(f"/admin/{kind}", data={"csrf": tok},
                        files={"file": (fname, (SAMPLES / fname).read_bytes(), "text/csv")})
        assert "msg=" in r.headers["location"], r.headers["location"]

    r = client.post("/upload", data={"csrf": tok}, files={"image": ("form.jpg", form_jpeg, "image/jpeg")})
    assert r.status_code == 303
    oid = int(r.headers["location"].rsplit("/", 1)[1])
    page = client.get(f"/orders/{oid}").text
    assert "מוכנה לאישור" in page        # every line resolved against the sample catalog
    assert "שורה מחוקה" in page
    assert "MOCK" in page

    db = DB(client.app.state.settings.db_path)
    o = db.order(oid)
    assert o["account_key"] == "2058" and o["reference"] == "263"
    lines = {ln["item_key"]: ln for ln in db.lines(oid)}
    assert lines["2307"]["quantity"] == 30 and lines["2315"]["quantity"] == 24
    assert lines["488-9"]["status"] == "OK" and lines["7561"]["quantity"] == 6
    assert lines["964-12"]["quantity"] == 12 and lines["964-4"]["quantity"] == 12

    # approve is refused while anything needs review
    st = db.order(oid)["status"]
    if st == "NEEDS_REVIEW":
        r = client.post(f"/orders/{oid}/approve", data={"csrf": tok})
        assert "err=" in r.headers["location"]
        for ln in db.lines(oid):
            if ln["status"] == "NEEDS_REVIEW":
                client.post(f"/orders/{oid}/lines/{ln['id']}/delete", data={"csrf": tok})
    # a clerk edit is recorded in history
    l2307 = [ln for ln in db.lines(oid) if ln["item_key"] == "2307"][0]
    client.post(f"/orders/{oid}/lines/{l2307['id']}", data={"csrf": tok, "item_key": "2307", "quantity": "60",
                                                           "price": "", "discount": ""})
    assert db.one("SELECT COUNT(*) n FROM line_history WHERE order_id=? AND field='quantity'", (oid,))["n"] == 1
    assert db.order(oid)["status"] == "READY"

    r = client.post(f"/orders/{oid}/approve", data={"csrf": tok})
    assert "msg=" in r.headers["location"]
    # locked after approval
    assert client.post(f"/orders/{oid}/lines/{l2307['id']}", data={"csrf": tok, "item_key": "2307",
                                                                  "quantity": "1"}).status_code == 409

    r = client.post(f"/orders/{oid}/export", data={"csrf": tok})
    assert "msg=" in r.headers["location"], r.headers["location"]
    dl = client.get(f"/orders/{oid}/download")
    assert dl.status_code == 200
    out = Path(client.app.state.settings.exports_dir) / "2058_263.xlsx"
    ws = load_workbook(out)["AAA"]
    assert ws["D2"].value == "2307" and ws["E2"].value == 60 and ws["A2"].value == 6

    # Masofon2 is blocked (not enabled / not test / not windows)
    r = client.post(f"/orders/{oid}/masofon2", data={"csrf": tok})
    assert "err=" in r.headers["location"]
    assert db.order(oid)["status"] == "EXPORTED"

    client.post(f"/orders/{oid}/mark-submitted", data={"csrf": tok})
    assert db.order(oid)["status"] == "PENDING_VERIFICATION"
    r = client.post(f"/orders/{oid}/verify", data={"csrf": tok, "hash_doc_number": "210924", "result": "ok"})
    assert "err=" in r.headers["location"]             # checkboxes missing -> not imported
    assert db.order(oid)["status"] == "PENDING_VERIFICATION"
    client.post(f"/orders/{oid}/verify", data={"csrf": tok, "hash_doc_number": "210924", "confirm_account": "1",
                                               "confirm_reference": "1", "confirm_lines": "1", "result": "ok"})
    assert db.order(oid)["status"] == "IMPORTED"
    actions = [r["action"] for r in db.q("SELECT action FROM audit_log WHERE order_id=?", (oid,))]
    for a in ["upload", "parsed", "line_edit", "approve", "export", "manual_import_reported", "verified_imported"]:
        assert a in actions


def test_duplicate_reference_cannot_be_approved_twice(client, form_jpeg):
    login(client)
    tok = csrf(client, "/admin")
    db = DB(client.app.state.settings.db_path)
    ids = []
    for _ in range(2):
        ids.append(db.create_order(source="upload", status="READY", account_key="2058", reference="263"))
    for i in ids:
        db.exec("INSERT INTO order_lines(order_id,position,item_key,quantity,status) VALUES (?,?,?,?,?)",
                (i, 0, "2307", 30, "OK"))
    assert "msg=" in client.post(f"/orders/{ids[0]}/approve", data={"csrf": tok}).headers["location"]
    r = client.post(f"/orders/{ids[1]}/approve", data={"csrf": tok})
    assert "err=" in r.headers["location"]


def _signed(body: bytes, secret="appsecret"):
    return {"X-Hub-Signature-256": "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest(),
            "Content-Type": "application/json"}


def test_webhook_verification_and_signature(client):
    ok = client.get("/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "vt", "hub.challenge": "42"})
    assert ok.text == "42"
    assert client.get("/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "bad"}).status_code == 403
    body = json.dumps({"entry": []}).encode()
    assert client.post("/webhook", content=body, headers=_signed(body, "wrong")).status_code == 401
    assert client.post("/webhook", content=body, headers=_signed(body)).status_code == 200


def test_webhook_ignores_unknown_sender_and_duplicates(client):
    msg = {"entry": [{"changes": [{"value": {"messages": [
        {"id": "wamid.X", "from": "972500000000", "type": "image", "image": {"id": "M1", "mime_type": "image/jpeg"}}]}}]}]}
    body = json.dumps(msg).encode()
    assert client.post("/webhook", content=body, headers=_signed(body)).status_code == 200
    assert client.post("/webhook", content=body, headers=_signed(body)).status_code == 200
    db = DB(client.app.state.settings.db_path)
    assert db.one("SELECT COUNT(*) n FROM orders")["n"] == 0
    assert db.one("SELECT COUNT(*) n FROM inbound_messages")["n"] == 1
    assert db.one("SELECT COUNT(*) n FROM audit_log WHERE action='whatsapp_unknown_sender'")["n"] == 1


def test_upload_rejects_non_image(client):
    login(client)
    tok = csrf(client, "/upload")
    r = client.post("/upload", data={"csrf": tok}, files={"image": ("x.jpg", b"not an image", "image/jpeg")})
    assert "סוג קובץ לא נתמך" in r.text


def test_free_gemini_key_requires_test_form_confirmation(settings, form_jpeg):
    import dataclasses

    from app.ai.base import AIConfigError, get_reader
    from app.ai.mock import MockReader

    s = dataclasses.replace(settings, ai_provider="gemini", gemini_api_key="k",
                            gemini_paid_tier_confirmed=False, gemini_free_test_mode=True)
    with pytest.raises(AIConfigError):
        get_reader(s)                                   # no confirmation -> blocked
    off = dataclasses.replace(s, gemini_free_test_mode=False)
    with pytest.raises(AIConfigError):
        get_reader(off, test_form_confirmed=True)       # free key without test mode -> blocked

    db = DB(s.db_path)
    db.exec("INSERT INTO users(username,pw_hash,role,created_at) VALUES (?,?,?,?)",
            ("admin", hash_password("admin-password-1"), "admin", now()))
    c = TestClient(create_app(s, reader=MockReader()), follow_redirects=False)
    login(c)
    page = c.get("/upload").text
    assert "test_form_confirm" in page
    tok = csrf(c, "/upload")
    r = c.post("/upload", data={"csrf": tok}, files={"image": ("f.jpg", form_jpeg, "image/jpeg")})
    assert r.status_code == 200 and "טופס בדיקה" in r.text
    assert db.q("SELECT COUNT(*) n FROM orders")[0]["n"] == 0
    r = c.post("/upload", data={"csrf": tok, "test_form_confirm": "yes"},
               files={"image": ("f.jpg", form_jpeg, "image/jpeg")})
    assert r.status_code == 303
    oid = int(r.headers["location"].rsplit("/", 1)[1])
    assert db.q("SELECT 1 FROM audit_log WHERE order_id=? AND action='free_tier_test_form_confirmed'", (oid,))
