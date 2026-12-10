from app.rules import OK, REVIEW, SKIPPED, ParsedLine, Suffix, resolve_lines, sku_readings


def L(**kw):
    return ParsedLine.from_dict(kw)


def one(rows):
    assert len(rows) == 1, rows
    return rows[0]


def test_check_mark_uses_pack_qty(catalog):
    r = one(resolve_lines([L(raw_sku="2307", sku_base="2307", mark="check")], catalog))
    assert (r["item_key"], r["quantity"], r["status"]) == ("2307", 30, OK)


def test_line_mark_same_as_check(catalog):
    r = one(resolve_lines([L(raw_sku="2307", sku_base="2307", mark="line")], catalog))
    assert r["quantity"] == 30


def test_nx_means_n_packs(catalog):
    assert one(resolve_lines([L(raw_sku="2315", sku_base="2315", packs=2)], catalog))["quantity"] == 24


def test_explicit_units(catalog):
    assert one(resolve_lines([L(raw_sku="7561", sku_base="7561", quantity=6)], catalog))["quantity"] == 6


def test_left_written_suffix_resolved_by_catalog(catalog):
    r = one(resolve_lines([L(raw_sku="124-7842", mark="check")], catalog))
    assert r["item_key"] == "7842-124" and r["status"] == OK


def test_left_number_is_suffix_not_quantity(catalog):
    r = one(resolve_lines([L(raw_sku="7-7699", packs=2)], catalog))
    assert r["item_key"] == "7699-7" and r["quantity"] == 24


def test_multiple_left_suffixes(catalog):
    rows = resolve_lines([L(raw_sku="12/4-964", mark="check")], catalog)
    assert [r["item_key"] for r in rows] == ["964-12", "964-4"]
    assert all(r["quantity"] == 12 and r["status"] == OK for r in rows)


def test_both_readings_exist_goes_to_review(catalog):
    r = resolve_lines([L(raw_sku="9-488", mark="check")], catalog)
    assert all(x["status"] == REVIEW for x in r)
    assert any("דו-משמעית" in i for x in r for i in x["issues"])


def test_slash_and_pipe_mean_dash(catalog):
    assert one(resolve_lines([L(raw_sku="3245/5", mark="check")], catalog))["item_key"] == "3245-5"
    assert one(resolve_lines([L(raw_sku="3245|5", mark="check")], catalog))["item_key"] == "3245-5"


def test_per_suffix_quantities(catalog):
    rows = resolve_lines([L(raw_sku="2431-5X24/2X60/3X20")], catalog)
    assert [(r["item_key"], r["quantity"]) for r in rows] == [("2431-5", 24), ("2431-2", 60), ("2431-3", 20)]


def test_family_only_existing_suffixes_and_missing_flagged(catalog):
    rows = resolve_lines([L(sku_base="5426", suffixes=[{"suffix": "120"}, {"suffix": "911"}, {"suffix": "56"}],
                            mark="check")], catalog)
    by = {r["raw_sku"]: r for r in rows}
    keys = [r["item_key"] for r in rows]
    assert "5426-120" in keys and "5426-56" in keys
    missing = [r for r in rows if r["item_key"] is None]
    assert len(missing) == 1 and missing[0]["status"] == REVIEW
    assert any("5426-911" in i for i in missing[0]["issues"])
    assert by  # raw kept


def test_base_without_suffix_lists_family(catalog):
    r = one(resolve_lines([L(raw_sku="2431", sku_base="2431", mark="check")], catalog))
    assert r["status"] == REVIEW and r["item_key"] is None
    assert "2431-2" in " ".join(r["issues"])


def test_crossed_out_row_skipped(catalog):
    r = one(resolve_lines([L(raw_sku="2307", sku_base="2307", mark="check", crossed_out="full")], catalog))
    assert r["status"] == SKIPPED


def test_partially_crossed_needs_review(catalog):
    r = one(resolve_lines([L(raw_sku="2307", sku_base="2307", mark="check", crossed_out="partial")], catalog))
    assert r["status"] == REVIEW


def test_unknown_sku_never_invented(catalog):
    r = one(resolve_lines([L(raw_sku="123456", sku_base="123456", quantity=3)], catalog))
    assert r["item_key"] is None and r["status"] == REVIEW


def test_missing_pack_qty_goes_to_review(catalog):
    r = one(resolve_lines([L(raw_sku="9999", sku_base="9999", mark="check")], catalog))
    assert r["quantity"] is None and r["status"] == REVIEW


def test_no_quantity_goes_to_review(catalog):
    assert one(resolve_lines([L(raw_sku="2307", sku_base="2307")], catalog))["status"] == REVIEW


def test_inactive_item_review(catalog):
    assert one(resolve_lines([L(raw_sku="1111", sku_base="1111", quantity=5)], catalog))["status"] == REVIEW


def test_duplicates_flagged_not_merged(catalog):
    rows = resolve_lines([L(raw_sku="2307", sku_base="2307", mark="check"),
                          L(raw_sku="2307", sku_base="2307", quantity=5)], catalog)
    assert len(rows) == 2 and all(r["status"] == REVIEW for r in rows)
    assert [r["quantity"] for r in rows] == [30, 5]


def test_low_confidence_review(catalog):
    r = one(resolve_lines([L(raw_sku="2307", sku_base="2307", mark="check", confidence=0.5)], catalog, 0.8))
    assert r["status"] == REVIEW


def test_ditto_quantity_copies_previous(catalog):
    rows = resolve_lines([L(raw_sku="7561", sku_base="7561", quantity=6),
                          L(raw_sku="2307", sku_base="2307", mark="ditto")], catalog)
    assert rows[1]["quantity"] == 6


def test_ditto_sku_with_suffix(catalog):
    rows = resolve_lines([L(raw_sku="3451-2", mark="check"),
                          L(ditto_sku=True, suffixes=[{"suffix": "3"}], mark="check")], catalog)
    assert rows[1]["item_key"] == "3451-3" and rows[1]["status"] == OK


def test_ditto_sku_without_suffix_is_suggestion_only(catalog):
    rows = resolve_lines([L(raw_sku="3451-2", mark="check"), L(ditto_sku=True, mark="check")], catalog)
    assert rows[1]["item_key"] == "3451-3" and rows[1]["status"] == REVIEW


def test_sku_readings_parser():
    assert sku_readings("2431-5/2/3")[0] == ("2431", [Suffix("5"), Suffix("2"), Suffix("3")])
    assert ("964", [Suffix("12"), Suffix("4")]) in sku_readings("12/4-964")
    assert sku_readings("") == []


def test_enhance_handles_the_test_form_and_real_size_photos():
    from pathlib import Path

    from app import imaging
    root = Path(__file__).resolve().parent.parent / "samples" / "test_forms"
    jpeg, _ = imaging.sanitize((root / "test_form_0999.jpg").read_bytes(), 10_000_000)
    assert imaging.enhance(jpeg)[:2] == b"\xff\xd8"


def test_deskew_accepts_both_opencv_line_shapes():
    import numpy as np

    from app import imaging
    gray = np.full((400, 800), 255, np.uint8)
    import cv2
    for y in range(50, 400, 50):
        cv2.line(gray, (20, y), (780, y + 10), 0, 2)
    a = imaging._deskew_angle(gray)
    assert 0.3 < a < 1.5
