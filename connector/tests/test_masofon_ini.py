import os

from app.hashavshevet_masofon2.err_parser import collect_new_err_files, parse_err_text
from app.hashavshevet_masofon2.masofon_ini import check_definition, read_definition

INI = ("[general]\r\nErrDataPath=x\r\n[commands]\r\norderbot_drafts.bat=ORGANZA_DEMO -118.4 -c:\\a.wpr\r\n"
       "[commandsV2]\r\norderbot_drafts.bat=Company=ORGANZA_DEMO&ImportType= -118.4&InputFile=c:\\a.wpr"
       "&User=1&Station=&Round_Total=0&Batch_Number=&DisqualificationOfDuplication=&Pull_Rates=;   \r\n")


def test_reads_real_ini_line(tmp_path):
    p = tmp_path / "Masofon.ini"
    p.write_bytes(INI.encode("cp1255"))
    d = read_definition(p, "ORDERBOT_DRAFTS.BAT")
    assert d["Company"] == "ORGANZA_DEMO" and d["User"] == "1" and d["Pull_Rates"] == ""
    block, warn = check_definition(d, "ORGANZA_DEMO")
    assert block == [] and len(warn) == 1
    assert read_definition(p, "other.bat") is None


def test_blocks_real_company_and_issued_import():
    d = {"Company": "ORGANZA_PLUS", "ImportType": " -118", "User": "1", "Pull_Rates": "1",
         "DisqualificationOfDuplication": "1"}
    block, warn = check_definition(d, "ORGANZA_DEMO")
    assert len(block) == 2 and warn == []
    assert check_definition(None, "ORGANZA_DEMO")[0]
    assert check_definition({**d, "Company": "ORGANZA_DEMO", "ImportType": "-118.4"}, "")[0]


def test_err_explanation_and_bat_filter(tmp_path):
    r = parse_err_text("[07/12/26 14:23:16] #1#   ERROR קוד עובד לא קיים")
    assert r.verdict == "ERRORS" and "קוד הקולט" in r.explanations[0]
    (tmp_path / "orderbot_drafts.bat.err.DMY-1.LOG").write_text("x")
    (tmp_path / "orderbot_drafts.bat.ok.DMY-2.LOG").write_text("x")
    (tmp_path / "other.bat.err.DMY-1.LOG").write_text("x")
    old = tmp_path / "orderbot_drafts.bat.err.old.LOG"
    old.write_text("x")
    os.utime(old, (1, 1))
    names = [p.name for p in collect_new_err_files(tmp_path, 100, "orderbot_drafts.bat")]
    assert sorted(names) == ["orderbot_drafts.bat.err.DMY-1.LOG", "orderbot_drafts.bat.ok.DMY-2.LOG"]
