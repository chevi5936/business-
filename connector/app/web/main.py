"""FastAPI app: Hebrew RTL admin UI + WhatsApp webhook."""
from __future__ import annotations

import json
import secrets
from pathlib import Path

from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.sessions import SessionMiddleware

from .. import imaging, service
from ..ai.base import AIConfigError, gemini_needs_test_confirmation, get_reader
from ..catalog import parse_catalog_file, parse_customers_file
from ..config import Settings, load_settings
from ..db import DB
from ..hashavshevet_masofon2 import (ExportError, Masofon2Runner, PreflightError, build_aaa_file,
                                     validate_order_for_export, verify_aaa_file)
from ..rules import OK, REVIEW
from ..security import RateLimiter, csrf_ok, new_csrf_token, verify_password
from ..whatsapp import CloudAPI, normalize_phone, parse_webhook, verify_signature

HERE = Path(__file__).resolve().parent


def create_app(settings: Settings | None = None, reader=None) -> FastAPI:
    settings = settings or load_settings()
    if not settings.session_secret:
        raise RuntimeError("חסר ORDERBOT_SESSION_SECRET בקובץ .env")
    db = DB(settings.db_path)
    service.recover_interrupted(db)
    app = FastAPI(title="OrderBot", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(SessionMiddleware, secret_key=settings.session_secret, same_site="strict",
                       max_age=12 * 3600, session_cookie="orderbot_session")
    app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
    tpl = Jinja2Templates(directory=HERE / "templates")
    tpl.env.globals["STATUS_HE"] = service.STATUS_HE
    login_limiter = RateLimiter(5, 300)
    webhook_limiter = RateLimiter(30, 60)
    app.state.db, app.state.settings = db, settings

    def get_reader_safe(test_form_confirmed: bool = False):
        if reader is not None:
            if gemini_needs_test_confirmation(settings) and not test_form_confirmed:
                raise AIConfigError("מפתח Gemini חינמי: יש לאשר שזה טופס בדיקה")
            return reader
        return get_reader(settings, test_form_confirmed=test_form_confirmed)

    # ------------------------------------------------------------ auth helpers
    def current_user(request: Request) -> dict:
        u = request.session.get("user")
        if not u:
            raise HTTPException(status_code=303, headers={"Location": "/login"})
        row = db.one("SELECT username, role, active FROM users WHERE username=?", (u,))
        if not row or not row["active"]:
            request.session.clear()
            raise HTTPException(status_code=303, headers={"Location": "/login"})
        return {"username": row["username"], "role": row["role"]}

    def admin_user(user: dict = Depends(current_user)) -> dict:
        if user["role"] != "admin":
            raise HTTPException(403, "נדרשת הרשאת מנהל")
        return user

    async def check_csrf(request: Request) -> None:
        form = await request.form()
        if not csrf_ok(request.session.get("csrf"), form.get("csrf")):
            raise HTTPException(400, "בקשה לא תקינה (CSRF)")

    def render(request: Request, name: str, **ctx) -> HTMLResponse:
        if "csrf" not in request.session:
            request.session["csrf"] = new_csrf_token()
        ctx.update(request=request, csrf=request.session["csrf"], user=request.session.get("user"),
                   role=request.session.get("role"))
        return tpl.TemplateResponse(request, name, ctx)

    def back(order_id: int, msg: str | None = None, err: str | None = None) -> RedirectResponse:
        q = ""
        if msg:
            q = "?msg=" + msg
        if err:
            q = "?err=" + err
        return RedirectResponse(f"/orders/{order_id}{q}", status_code=303)

    @app.exception_handler(HTTPException)
    async def http_exc(request: Request, exc: HTTPException):
        if exc.status_code == 303:
            return RedirectResponse(exc.headers["Location"], status_code=303)
        return HTMLResponse(f"<p dir='rtl'>{exc.detail}</p>", status_code=exc.status_code)

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        resp = await call_next(request)
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["Referrer-Policy"] = "no-referrer"
        resp.headers["Content-Security-Policy"] = "default-src 'self'; img-src 'self' data:; style-src 'self'"
        return resp

    # ------------------------------------------------------------ login
    @app.get("/login", response_class=HTMLResponse)
    def login_page(request: Request):
        return render(request, "login.html")

    @app.post("/login")
    async def login(request: Request, username: str = Form(...), password: str = Form(...)):
        await check_csrf(request)
        ip = request.client.host if request.client else "?"
        if not login_limiter.allow(ip):
            db.audit("login_rate_limited", username, details=ip)
            return render(request, "login.html", error="יותר מדי ניסיונות. נסה שוב בעוד 5 דקות")
        row = db.one("SELECT * FROM users WHERE username=? AND active=1", (username,))
        if not row or not verify_password(password, row["pw_hash"]):
            db.audit("login_failed", username, details=ip)
            return render(request, "login.html", error="שם משתמש או סיסמה שגויים")
        request.session.clear()
        request.session.update(user=row["username"], role=row["role"], csrf=new_csrf_token())
        db.audit("login", row["username"])
        return RedirectResponse("/", status_code=303)

    @app.post("/logout")
    async def logout(request: Request):
        request.session.clear()
        return RedirectResponse("/login", status_code=303)

    # ------------------------------------------------------------ orders
    @app.get("/", response_class=HTMLResponse)
    def orders(request: Request, status: str | None = None, user=Depends(current_user)):
        sql, args = "SELECT * FROM orders", ()
        if status:
            sql, args = sql + " WHERE status=?", (status,)
        rows = db.q(sql + " ORDER BY id DESC LIMIT 300", args)
        counts = {r["status"]: r["n"] for r in db.q("SELECT status, COUNT(*) n FROM orders GROUP BY status")}
        return render(request, "orders.html", orders=rows, counts=counts, current=status)

    @app.get("/upload", response_class=HTMLResponse)
    def upload_page(request: Request, user=Depends(current_user)):
        return render(request, "upload.html", ai=settings.ai_provider,
                      free_test=gemini_needs_test_confirmation(settings))

    @app.post("/upload")
    async def upload(request: Request, bg: BackgroundTasks, image: UploadFile = File(...),
                     user=Depends(current_user)):
        await check_csrf(request)
        form = await request.form()
        test_ok = form.get("test_form_confirm") == "yes"
        data = await image.read(settings.max_image_bytes + 1)
        try:
            jpeg, sha = imaging.sanitize(data, settings.max_image_bytes)
        except imaging.ImageRejected as e:
            return render(request, "upload.html", error=str(e), ai=settings.ai_provider,
                          free_test=gemini_needs_test_confirmation(settings))
        try:
            rdr = get_reader_safe(test_form_confirmed=test_ok)
        except AIConfigError as e:
            return render(request, "upload.html", error=str(e), ai=settings.ai_provider,
                          free_test=gemini_needs_test_confirmation(settings))
        path = service.store_image(settings, jpeg, sha)
        oid = db.create_order(source="upload", image_path=str(path), image_sha256=sha)
        db.audit("upload", user["username"], oid)
        if test_ok and gemini_needs_test_confirmation(settings):
            db.audit("free_tier_test_form_confirmed", user["username"], oid)
        bg.add_task(service.process_order, db, settings, rdr, oid)
        return RedirectResponse(f"/orders/{oid}", status_code=303)

    @app.get("/orders/{oid}", response_class=HTMLResponse)
    def order_page(request: Request, oid: int, msg: str | None = None, err: str | None = None,
                   user=Depends(current_user)):
        o = db.order(oid)
        if not o:
            raise HTTPException(404, "לא נמצא")
        lines = [dict(ln, issues=json.loads(ln["issues"])) for ln in db.lines(oid)]
        attempts = db.q("SELECT * FROM import_attempts WHERE order_id=? ORDER BY id DESC", (oid,))
        history = db.q("SELECT * FROM line_history WHERE order_id=? ORDER BY id DESC LIMIT 50", (oid,))
        return render(request, "order.html", o=o, lines=lines, attempts=attempts, history=history,
                      editable=o["status"] in service.EDITABLE, msg=msg, err=err,
                      masofon_problems=Masofon2Runner(settings).preflight())

    @app.get("/orders/{oid}/image")
    def order_image(oid: int, user=Depends(current_user)):
        o = db.order(oid)
        if not o or not o["image_path"] or not Path(o["image_path"]).is_file():
            raise HTTPException(404, "אין תמונה")
        return FileResponse(o["image_path"], media_type="image/jpeg")

    def _require_editable(oid: int):
        o = db.order(oid)
        if not o:
            raise HTTPException(404, "לא נמצא")
        if o["status"] not in service.EDITABLE:
            raise HTTPException(409, "ההזמנה נעולה לעריכה. יש לפתוח אותה מחדש")
        return o

    def _validate_line(item_key: str, quantity: float | None) -> tuple[str, list[str], str | None]:
        catalog, _ = service.load_refdata(db)
        issues, name = [], None
        item = catalog.get(item_key) if item_key else None
        if not item_key:
            issues.append("חסר מק\"ט")
        elif not item:
            issues.append(f"מק\"ט {item_key} לא קיים בקטלוג")
        else:
            name = item.name
            if not item.active:
                issues.append("פריט לא פעיל בקטלוג")
        if quantity is None or quantity <= 0:
            issues.append("כמות חייבת להיות גדולה מ-0")
        return (REVIEW if issues else OK), issues, name

    def _num(v: str | None) -> float | None:
        v = (v or "").strip().replace(",", "")
        if not v:
            return None
        try:
            return float(v)
        except ValueError:
            return None

    @app.post("/orders/{oid}/lines/{lid}")
    async def edit_line(request: Request, oid: int, lid: int, item_key: str = Form(""),
                        quantity: str = Form(""), price: str = Form(""), discount: str = Form(""),
                        user=Depends(current_user)):
        await check_csrf(request)
        _require_editable(oid)
        ln = db.one("SELECT * FROM order_lines WHERE id=? AND order_id=?", (lid, oid))
        if not ln:
            raise HTTPException(404, "שורה לא נמצאה")
        new = {"item_key": item_key.strip(), "quantity": _num(quantity), "price": _num(price),
               "discount": _num(discount)}
        status, issues, name = _validate_line(new["item_key"], new["quantity"])
        for f, v in new.items():
            if ln[f] != v:
                db.record_line_change(oid, lid, user["username"], f, ln[f], v)
        if status == OK:
            issues = ["אושר ידנית"]
        db.exec("UPDATE order_lines SET item_key=?, item_name=?, quantity=?, price=?, discount=?, status=?,"
                " issues=? WHERE id=?", (new["item_key"], name, new["quantity"], new["price"],
                                        new["discount"], status, json.dumps(issues, ensure_ascii=False), lid))
        db.audit("line_edit", user["username"], oid, {"line": lid, **new})
        service.recompute_status(db, oid)
        return back(oid)

    @app.post("/orders/{oid}/lines/{lid}/delete")
    async def delete_line(request: Request, oid: int, lid: int, user=Depends(current_user)):
        await check_csrf(request)
        _require_editable(oid)
        db.exec("UPDATE order_lines SET deleted=1 WHERE id=? AND order_id=?", (lid, oid))
        db.record_line_change(oid, lid, user["username"], "deleted", 0, 1)
        db.audit("line_delete", user["username"], oid, {"line": lid})
        service.recompute_status(db, oid)
        return back(oid)

    @app.post("/orders/{oid}/lines")
    async def add_line(request: Request, oid: int, item_key: str = Form(...), quantity: str = Form(...),
                       price: str = Form(""), discount: str = Form(""), user=Depends(current_user)):
        await check_csrf(request)
        _require_editable(oid)
        q = _num(quantity)
        status, issues, name = _validate_line(item_key.strip(), q)
        pos = (db.one("SELECT COALESCE(MAX(position),0)+1 p FROM order_lines WHERE order_id=?", (oid,)))["p"]
        lid = db.exec("INSERT INTO order_lines(order_id,position,raw_text,raw_sku,item_key,item_name,quantity,"
                      "price,discount,confidence,status,issues) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                      (oid, pos, "נוסף ידנית", "", item_key.strip(), name, q, _num(price), _num(discount),
                       None, status, json.dumps(issues or ["נוסף ידנית"], ensure_ascii=False)))
        db.record_line_change(oid, lid, user["username"], "added", None, f"{item_key} x {quantity}")
        db.audit("line_add", user["username"], oid, {"line": lid})
        service.recompute_status(db, oid)
        return back(oid)

    @app.post("/orders/{oid}/header")
    async def edit_header(request: Request, oid: int, account_key: str = Form(""), reference: str = Form(""),
                          user=Depends(current_user)):
        await check_csrf(request)
        o = _require_editable(oid)
        _, customers = service.load_refdata(db)
        acc = account_key.strip()
        c = customers.by_key(acc) if acc else None
        if acc and not c:
            return back(oid, err=f"מפתח חשבון {acc} לא קיים ברשימת הלקוחות")
        for f, v in (("account_key", acc or None), ("reference", reference.strip() or None)):
            if o[f] != v:
                db.record_line_change(oid, None, user["username"], f, o[f], v)
        db.update_order(oid, account_key=acc or None, customer_name=c["name"] if c else None,
                        reference=reference.strip() or None)
        if c and o["customer_raw"] and acc != o["account_key"]:
            # a clerk chose the account for the name the agent wrote: remember that spelling
            db.add_alias(o["customer_raw"], acc, user["username"])
        db.audit("header_edit", user["username"], oid, {"account_key": acc, "reference": reference})
        service.recompute_status(db, oid)
        return back(oid)

    @app.post("/orders/{oid}/retry")
    async def retry(request: Request, oid: int, bg: BackgroundTasks, user=Depends(current_user)):
        await check_csrf(request)
        _require_editable(oid)
        confirmed = bool(db.q("SELECT 1 FROM audit_log WHERE order_id=? AND action='free_tier_test_form_confirmed'",
                              (oid,)))
        try:
            rdr = get_reader_safe(test_form_confirmed=confirmed)
        except AIConfigError as e:
            return back(oid, err=str(e))
        db.audit("retry_parse", user["username"], oid)
        bg.add_task(service.process_order, db, settings, rdr, oid)
        return back(oid, msg="הפענוח הופעל מחדש")

    @app.post("/orders/{oid}/approve")
    async def approve(request: Request, oid: int, user=Depends(current_user)):
        await check_csrf(request)
        st = service.recompute_status(db, oid)
        if st != service.READY:
            return back(oid, err="אי אפשר לאשר: יש שורות או פרטי לקוח שדורשים בדיקה")
        try:
            db.update_order(oid, status=service.APPROVED, approved_by=user["username"], approved_at=_now())
        except Exception:
            return back(oid, err="כבר קיימת הזמנה מאושרת עם אותו חשבון ואותה אסמכתא")
        db.audit("approve", user["username"], oid)
        return back(oid, msg="ההזמנה אושרה")

    @app.post("/orders/{oid}/reopen")
    async def reopen(request: Request, oid: int, user=Depends(current_user)):
        await check_csrf(request)
        o = db.order(oid)
        if o["status"] not in (service.APPROVED, service.EXPORTED, service.IMPORT_FAILED, service.CANCELLED):
            return back(oid, err="אפשר לפתוח מחדש רק הזמנה שאושרה, יוצאה, נכשלה או בוטלה")
        db.update_order(oid, status=service.NEEDS_REVIEW)
        service.recompute_status(db, oid)
        db.audit("reopen", user["username"], oid, {"from": o["status"]})
        return back(oid, msg="ההזמנה נפתחה לעריכה")

    @app.post("/orders/{oid}/cancel")
    async def cancel(request: Request, oid: int, user=Depends(current_user)):
        await check_csrf(request)
        o = db.order(oid)
        if o["status"] in (service.PENDING_VERIFICATION, service.IMPORTED):
            return back(oid, err="ההזמנה כבר נשלחה לחשבשבת. יש לטפל בה בחשבשבת")
        db.update_order(oid, status=service.CANCELLED)
        db.audit("cancel", user["username"], oid)
        return back(oid, msg="בוטלה")

    @app.post("/orders/{oid}/export")
    async def export(request: Request, oid: int, user=Depends(current_user)):
        await check_csrf(request)
        o = dict(db.order(oid))
        lines = [dict(ln) for ln in db.lines(oid)]
        catalog, customers = service.load_refdata(db)
        problems = validate_order_for_export(o, lines, catalog, customers, settings.aaa_doc_type)
        if problems:
            return back(oid, err=" | ".join(problems[:6]))
        path = build_aaa_file(o, lines, settings.exports_dir, settings.aaa_doc_type,
                              settings.aaa_quantity_as_text)
        active = [ln for ln in lines if ln["status"] != "SKIPPED"]
        file_problems = verify_aaa_file(path, len(active), settings.aaa_doc_type)
        if file_problems:
            db.audit("export_verify_failed", user["username"], oid, file_problems)
            return back(oid, err="בדיקת הקובץ נכשלה: " + " | ".join(file_problems))
        db.update_order(oid, status=service.EXPORTED, export_path=str(path))
        db.audit("export", user["username"], oid, {"file": path.name, "lines": len(active)})
        return back(oid, msg=f"נוצר {path.name}. הקובץ תקין, אבל עדיין לא נקלט בחשבשבת")

    @app.get("/orders/{oid}/download")
    def download(oid: int, user=Depends(current_user)):
        o = db.order(oid)
        if not o or not o["export_path"] or not Path(o["export_path"]).is_file():
            raise HTTPException(404, "אין קובץ")
        db.audit("download", user["username"], oid)
        return FileResponse(o["export_path"], filename=Path(o["export_path"]).name,
                            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

    @app.post("/orders/{oid}/masofon2")
    async def run_masofon(request: Request, oid: int, user=Depends(admin_user)):
        await check_csrf(request)
        o = db.order(oid)
        if o["status"] != service.EXPORTED:
            return back(oid, err="אפשר לשלוח למסופון 2 רק הזמנה עם קובץ AAA תקין")
        dup = db.one("SELECT id FROM orders WHERE id<>? AND account_key=? AND reference=? AND status IN (?,?)",
                     (oid, o["account_key"], o["reference"], service.PENDING_VERIFICATION, service.IMPORTED))
        if dup:
            return back(oid, err=f"הזמנה {dup['id']} עם אותו חשבון ואסמכתא כבר נשלחה. לא שולחים שוב")
        runner = Masofon2Runner(settings)
        aid = db.exec("INSERT INTO import_attempts(order_id, started_at) VALUES (?,?)", (oid, _now()))
        try:
            res = runner.run(Path(o["export_path"]))
        except PreflightError as e:
            db.exec("UPDATE import_attempts SET verdict=?, details=? WHERE id=?",
                    ("PREFLIGHT_BLOCKED", json.dumps(e.problems, ensure_ascii=False), aid))
            return back(oid, err="לא הורץ: " + " | ".join(e.problems))
        db.exec("UPDATE import_attempts SET finished_at=?, exit_code=?, stdout=?, stderr=?, err_files=?,"
                " verdict=?, details=? WHERE id=?",
                (_now(), res.exit_code, res.stdout[-5000:], res.stderr[-5000:], json.dumps(res.err.files),
                 res.verdict, json.dumps({"errors": res.err.error_lines[:50],
                                          "success": res.err.success_lines[:10]}, ensure_ascii=False), aid))
        new_status = service.PENDING_VERIFICATION if res.verdict == "PENDING_VERIFICATION" else service.IMPORT_FAILED
        db.update_order(oid, status=new_status)
        db.audit("masofon2_run", user["username"], oid, {"verdict": res.verdict, "exit": res.exit_code})
        return back(oid, msg=f"מסופון 2 הסתיים ({res.verdict}). יש לאמת בחשבשבת לפני סימון כנקלטה")

    @app.post("/orders/{oid}/mark-submitted")
    async def mark_submitted(request: Request, oid: int, user=Depends(current_user)):
        """Manual import (employee imported the AAA file in Hashavshevet himself)."""
        await check_csrf(request)
        o = db.order(oid)
        if o["status"] != service.EXPORTED:
            return back(oid, err="רק הזמנה עם קובץ AAA")
        db.update_order(oid, status=service.PENDING_VERIFICATION)
        db.audit("manual_import_reported", user["username"], oid)
        return back(oid, msg="סומן כנשלח לקליטה ידנית. עכשיו יש לאמת בחשבשבת")

    @app.post("/orders/{oid}/verify")
    async def verify(request: Request, oid: int, hash_doc_number: str = Form(""),
                     confirm_account: str = Form(""), confirm_reference: str = Form(""),
                     confirm_lines: str = Form(""), result: str = Form("ok"), user=Depends(current_user)):
        await check_csrf(request)
        o = db.order(oid)
        if o["status"] != service.PENDING_VERIFICATION:
            return back(oid, err="ההזמנה לא ממתינה לאימות")
        if result == "failed":
            db.update_order(oid, status=service.IMPORT_FAILED)
            db.audit("verify_failed", user["username"], oid)
            return back(oid, msg="סומן: לא נקלט כראוי")
        if not (hash_doc_number.strip() and confirm_account and confirm_reference and confirm_lines):
            return back(oid, err="לאימות צריך מספר מסמך בחשבשבת ולסמן את שלוש הבדיקות")
        db.update_order(oid, status=service.IMPORTED, hash_doc_number=hash_doc_number.strip())
        db.audit("verified_imported", user["username"], oid, {"doc": hash_doc_number.strip()})
        return back(oid, msg="אומת: ההזמנה קיימת בחשבשבת")

    # ------------------------------------------------------------ admin pages
    @app.get("/admin", response_class=HTMLResponse)
    def admin(request: Request, msg: str | None = None, err: str | None = None, user=Depends(admin_user)):
        return render(request, "admin.html", msg=msg, err=err,
                      n_items=db.one("SELECT COUNT(*) n FROM catalog_items")["n"],
                      n_customers=db.one("SELECT COUNT(*) n FROM customers")["n"],
                      agents=db.q("SELECT * FROM agents ORDER BY name"),
                      masofon_problems=Masofon2Runner(settings).preflight(), settings=settings)

    @app.post("/admin/catalog")
    async def upload_catalog(request: Request, file: UploadFile = File(...), user=Depends(admin_user)):
        await check_csrf(request)
        try:
            items = parse_catalog_file(await file.read(), file.filename or "")
        except Exception as e:
            return RedirectResponse(f"/admin?err=קטלוג: {e}", status_code=303)
        db.replace_catalog(items)
        db.audit("catalog_import", user["username"], details={"items": len(items)})
        return RedirectResponse(f"/admin?msg=יובאו {len(items)} פריטים", status_code=303)

    @app.post("/admin/customers")
    async def upload_customers(request: Request, file: UploadFile = File(...), user=Depends(admin_user)):
        await check_csrf(request)
        try:
            rows = parse_customers_file(await file.read(), file.filename or "")
        except Exception as e:
            return RedirectResponse(f"/admin?err=לקוחות: {e}", status_code=303)
        db.replace_customers(rows)
        db.audit("customers_import", user["username"], details={"rows": len(rows)})
        return RedirectResponse(f"/admin?msg=יובאו {len(rows)} לקוחות", status_code=303)

    @app.post("/admin/agents")
    async def add_agent(request: Request, phone: str = Form(...), name: str = Form(...),
                        agent_code: str = Form(""), user=Depends(admin_user)):
        await check_csrf(request)
        p = normalize_phone(phone)
        db.exec("INSERT INTO agents(phone,name,agent_code) VALUES (?,?,?) ON CONFLICT(phone) DO UPDATE SET "
                "name=excluded.name, agent_code=excluded.agent_code, active=1", (p, name.strip(), agent_code.strip()))
        db.audit("agent_add", user["username"], details={"phone": p})
        return RedirectResponse("/admin?msg=הסוכן נשמר", status_code=303)

    @app.post("/admin/agents/{aid}/disable")
    async def disable_agent(request: Request, aid: int, user=Depends(admin_user)):
        await check_csrf(request)
        db.exec("UPDATE agents SET active=0 WHERE id=?", (aid,))
        db.audit("agent_disable", user["username"], details={"id": aid})
        return RedirectResponse("/admin?msg=הסוכן הושבת", status_code=303)

    @app.get("/audit", response_class=HTMLResponse)
    def audit(request: Request, user=Depends(admin_user)):
        return render(request, "audit.html", rows=db.q("SELECT * FROM audit_log ORDER BY id DESC LIMIT 500"))

    # ------------------------------------------------------------ WhatsApp webhook
    @app.get("/webhook")
    def wa_verify(request: Request):
        p = request.query_params
        if (p.get("hub.mode") == "subscribe" and settings.wa_verify_token
                and secrets.compare_digest(p.get("hub.verify_token", ""), settings.wa_verify_token)):
            return PlainTextResponse(p.get("hub.challenge", ""))
        raise HTTPException(403, "forbidden")

    @app.post("/webhook")
    async def wa_receive(request: Request, bg: BackgroundTasks):
        body = await request.body()
        if not verify_signature(settings.wa_app_secret, body, request.headers.get("X-Hub-Signature-256")):
            db.audit("webhook_bad_signature")
            raise HTTPException(401, "bad signature")
        if not webhook_limiter.allow("global"):
            return Response(status_code=429)
        for m in parse_webhook(json.loads(body)):
            if db.seen_message(m.message_id, m.phone):
                continue                         # Meta re-delivery: already handled
            agent = db.one("SELECT * FROM agents WHERE phone=? AND active=1", (m.phone,))
            if not agent and m.phone not in settings.allowed_agent_phones:
                db.audit("whatsapp_unknown_sender", details={"phone": m.phone})
                continue
            if m.kind != "image":
                continue
            bg.add_task(_handle_wa_image, m, agent["agent_code"] if agent else None)
        return PlainTextResponse("ok")

    def _handle_wa_image(m, agent_code):
        api = CloudAPI(settings.wa_access_token, settings.wa_phone_number_id, settings.wa_graph_version)
        try:
            raw = api.download_media(m.media_id, settings.max_image_bytes)
            jpeg, sha = imaging.sanitize(raw, settings.max_image_bytes)
        except Exception as e:
            db.audit("whatsapp_image_rejected", details={"phone": m.phone, "error": str(e)})
            _safe_send(api, m.phone, "לא הצלחתי לקבל את התמונה. נא לשלוח שוב תמונת JPEG ברורה.")
            return
        path = service.store_image(settings, jpeg, sha)
        oid = db.create_order(source="whatsapp", agent_phone=m.phone, message_id=m.message_id,
                              image_path=str(path), image_sha256=sha)
        try:
            service.process_order(db, settings, get_reader_safe(), oid, agent_code)
        except AIConfigError as e:
            db.update_order(oid, status=service.FAILED, notes=str(e))
        o = db.order(oid)
        _safe_send(api, m.phone, f"הזמנה {oid} התקבלה ({service.STATUS_HE.get(o['status'], o['status'])}). "
                                 "עובד המשרד יבדוק ויאשר.")

    def _safe_send(api, to, text):
        try:
            api.send_text(to, text)
        except Exception as e:
            db.audit("whatsapp_send_failed", details=str(e))

    return app


def _now() -> str:
    from ..db import now
    return now()
