import sys

from app.hashavshevet_masofon2 import Masofon2Runner, parse_err_text
from app.hashavshevet_masofon2.err_parser import ErrReport, decode, parse_err_files
from app.hashavshevet_masofon2.runner import RunResult, sha256_file


def test_blocked_by_default(settings):
    problems = Masofon2Runner(settings).preflight()
    joined = " ".join(problems)
    assert "כבוי" in joined and "חברת ניסיון" in joined and "BAT" in joined


def test_blocked_when_bat_changed(settings, tmp_path):
    bat = tmp_path / "import.bat"
    bat.write_text("echo hi")
    settings.masofon2_enabled = True
    settings.masofon2_environment = "test"
    settings.masofon2_bat_path = str(bat)
    settings.masofon2_bat_sha256 = sha256_file(bat)
    settings.masofon2_source_file = str(tmp_path / "src.xlsx")
    settings.masofon2_err_dir = str(tmp_path)
    settings.masofon2_company = "ORGANZA_DEMO"
    (tmp_path / "Masofon.ini").write_text(
        "[commandsV2]\nimport.bat=Company=ORGANZA_DEMO&ImportType= -118.4&User=1&Pull_Rates=1"
        "&DisqualificationOfDuplication=1;\n", encoding="cp1255")
    r = Masofon2Runner(settings)
    ok_problems = r.preflight()
    if not sys.platform.startswith("win"):
        assert ok_problems == ["הרצה אפשרית רק ב-Windows"]
    bat.write_text("echo changed")
    assert any("השתנה" in p for p in r.preflight())


def test_stage_archives_existing_file(settings, tmp_path):
    src = tmp_path / "in" / "orders.xlsx"
    src.parent.mkdir()
    src.write_bytes(b"old")
    new = tmp_path / "new.xlsx"
    new.write_bytes(b"new")
    settings.masofon2_source_file = str(src)
    Masofon2Runner(settings).stage(new)
    assert src.read_bytes() == b"new"
    assert [p.read_bytes() for p in (src.parent / "orderbot_archive").iterdir()] == [b"old"]


def test_err_parser_verdicts():
    assert parse_err_text("").verdict == "UNKNOWN"
    assert parse_err_text("קליטת תנועות מלאי הסתיימה בהצלחה").verdict == "CLEAN"
    assert parse_err_text("שורה 3: מפתח פריט לא קיים\nהסתיימה בהצלחה").verdict == "ERRORS"
    assert parse_err_text("מסמך זה כבר נקלט בעבר 263").verdict == "DUPLICATE"


def test_err_files_hebrew_encoding(tmp_path):
    f = tmp_path / "import.bat.err"
    f.write_bytes("שגיאה: חשבון לא קיים".encode("cp1255"))
    assert "שגיאה" in decode(f.read_bytes())
    assert parse_err_files([f]).verdict == "ERRORS"


def test_run_result_never_says_imported():
    clean = RunResult(0, "", "", parse_err_text("הסתיימה בהצלחה"), 0, 1)
    assert clean.verdict == "PENDING_VERIFICATION"
    assert RunResult(None, "", "", ErrReport(), 0, 1).verdict == "TIMEOUT"
    assert RunResult(0, "", "", parse_err_text("שגיאה"), 0, 1).verdict == "FAILED_ERRORS"
