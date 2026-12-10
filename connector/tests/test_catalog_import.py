import io

from openpyxl import Workbook

from app.catalog import Customers, normalize_name, parse_catalog_file, parse_customers_file


def _xlsx(rows):
    wb = Workbook()
    for r in rows:
        wb.active.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_hashavshevet_item_report_with_title_rows():
    data = _xlsx([["אורגנזה פלוס"], ["דוח יתרות פריטים"], ["ללא הגבלת תאריכים"],
                  [None, None, None, None, "קוד מיון", "מפתח פריט", "שם פריט", "יתרה במלאי", 'י"מ'],
                  [None, None, None, None, 0, "/8058938-6", None, 0, "0"],   # nameless junk row
                  [None, None, None, None, 6, "936", "גלילי פשתן 24 יח' בקרטון", 46, None]])
    rows = parse_catalog_file(data, "items.xlsx")
    assert [r["item_key"] for r in rows] == ["936"]
    assert rows[0]["pack_qty"] is None   # the report has no carton column: never guessed


def test_carton_column_imported():
    data = _xlsx([["מפתח פריט", "שם פריט", "יחידות בקרטון"], ["936", "גלילי פשתן", 24]])
    assert parse_catalog_file(data, "map.xlsx")[0]["pack_qty"] == 24


def test_hashavshevet_customer_report_header():
    data = _xlsx([["אורגנזה פלוס"], ["אלפון לקוחות"],
                  ["שם החשבון", "מפתח חשבון", "קוד מיון", "טלפון", "מס' ע.מורשה", "כתובת", "עיר"],
                  [None, "\x7f\x7f", 0, None, None, None, None],
                  ["כלי סטייל רחלי", 814, 600, None, None, "זכריה 3", "בני ברק"],
                  ["ספק כלשהו", 5000, 500, None, None, None, None],            # supplier: excluded
                  ["נוצר בעקבות קליטת תנועות יומן", 6998, 0, None, None, None, None]])
    rows = parse_customers_file(data, "c.xlsx")
    assert [(r["account_key"], r["name"], r["city"]) for r in rows] == [("814", "כלי סטייל רחלי", "בני ברק")]


CUST = [{"account_key": "814", "name": "כלי סטייל רחלי", "active": 1},
        {"account_key": "2044", "name": "13 אבניו ביתר", "active": 1},
        {"account_key": "5597", "name": "13 אבניו ביתר", "active": 1},
        {"account_key": "1592", "name": "13 אבניו מיכאל דן גרליץ", "active": 1},
        {"account_key": "5354", "name": "Paperific לא פעיל", "active": 0}]


def test_exact_name_with_other_spelling_matches():
    r = Customers(CUST).resolve('כלי-סטייל  "רחלי"')
    assert (r.account_key, r.note) == ("814", "")


def test_same_name_on_two_accounts_is_never_auto_matched():
    r = Customers(CUST).resolve("13 אבניו ביתר")
    assert r.account_key == "" and {c.account_key for c in r.candidates} == {"2044", "5597"}


def test_similar_name_only_suggested():
    r = Customers(CUST).resolve("13 אבניו גרליץ")
    assert r.account_key == "" and r.candidates and "לא זוהה בוודאות" in r.note


def test_alias_matches_and_inactive_flagged():
    cs = Customers(CUST, [{"alias": "רחלי סטייל", "account_key": "814"}])
    assert cs.resolve("רחלי סטייל").account_key == "814"
    r = cs.resolve("paperific")
    assert r.account_key == "5354" and "לא פעיל" in r.note


def test_normalize_keeps_words():
    assert normalize_name('סלברשיין סוכניות בע"מ') == "סלברשיין סוכניות"
