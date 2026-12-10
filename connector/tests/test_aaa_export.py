import pytest
from openpyxl import load_workbook

from app.catalog import Customers
from app.hashavshevet_masofon2 import AAA_HEADERS, build_aaa_file, validate_order_for_export, verify_aaa_file

ORDER = {"account_key": "2058", "reference": "263", "status": "APPROVED"}
LINES = [
    {"item_key": "2307", "quantity": 30.0, "price": None, "discount": None, "status": "OK"},
    {"item_key": "2315", "quantity": 24.0, "price": 6.9, "discount": 15.0, "status": "OK"},
    {"item_key": "2308", "quantity": 30.0, "price": None, "discount": None, "status": "SKIPPED"},
]
CUST = Customers([{"account_key": "2058", "name": "טייבל טופ", "city": "", "agent_code": "2"}])


def test_file_structure(tmp_path, catalog):
    p = build_aaa_file(ORDER, LINES, tmp_path)
    assert p.name == "2058_263.xlsx"
    wb = load_workbook(p)
    assert "AAA" in wb.defined_names
    sheet, rng = list(wb.defined_names["AAA"].destinations)[0]
    assert rng == "$A$1:$G$3"
    ws = wb[sheet]
    rows = [[c.value for c in r] for r in ws["A1:G3"]]
    assert rows[0] == AAA_HEADERS
    assert rows[1] == ["6", "2058", "263", "2307", "30", None, None]
    assert rows[2] == ["6", "2058", "263", "2315", "24", 6.9, "15"]
    assert ws["A2"].number_format == "@" and ws["E2"].number_format == "@"
    assert ws["F3"].number_format == "0.00" and isinstance(ws["F3"].value, float)
    assert verify_aaa_file(p, 2) == []


def test_quantity_as_number_option(tmp_path):
    p = build_aaa_file(ORDER, LINES, tmp_path, quantity_as_text=False)
    ws = load_workbook(p)["AAA"]
    assert (ws["A2"].value, ws["C2"].value, ws["E2"].value) == (6, 263, 30.0)
    assert verify_aaa_file(p, 2) == []


def test_verify_detects_wrong_line_count(tmp_path):
    p = build_aaa_file(ORDER, LINES, tmp_path)
    assert verify_aaa_file(p, 5)


def test_validation_blocks_problems(catalog):
    bad_order = {"account_key": "", "reference": "abc", "status": "READY"}
    bad_lines = [{"item_key": "???", "quantity": 0, "price": -1, "discount": 200, "status": "NEEDS_REVIEW"}]
    p = validate_order_for_export(bad_order, bad_lines, catalog, CUST, "5")
    text = " ".join(p)
    for needle in ["לא אושרה", "סוג מסמך 5", "חסר מפתח חשבון", "אסמכתא", "ממתינה לבדיקה", "חסר מק", "כמות", "מחיר", "הנחה"]:
        assert needle in text, needle


def test_validation_unknown_account_and_sku(catalog):
    p = validate_order_for_export({"account_key": "999", "reference": "1", "status": "APPROVED"},
                                  [{"item_key": "NOPE", "quantity": 1, "status": "OK"}], catalog, CUST)
    assert any("999" in x for x in p) and any("NOPE" in x for x in p)


def test_validation_passes_clean_order(catalog):
    lines = [{"item_key": "2307", "quantity": 30, "price": None, "discount": None, "status": "OK"}]
    assert validate_order_for_export(ORDER, lines, catalog, CUST) == []
