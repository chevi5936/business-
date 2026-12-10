"""Reads the Masofon2 definition that belongs to our BAT, from Masofon.ini (read only).

Masofon2 saves every definition in <Hashavshevet folder>\\Masofon.ini. Seen on the PC (7/12/2026):
  [commandsV2]
  orderbot_drafts.bat=Company=ORGANZA_DEMO&ImportType= -118.4&InputFile=...wpr&User=1&...
      &DisqualificationOfDuplication=&Pull_Rates=;
Pull_Rates = "שליפת שערים" (currency rates), NOT prices. Price pulling is an option of the
ODBC import screen and is saved in the .wpr mapping, not here.
ImportType 118.4 = stock moves into the TEMPORARY store (מאגר זמני): documents stay unissued.
We never write this file. Masofon2 is the only thing that changes it.
"""
from __future__ import annotations

from pathlib import Path

TEMP_STORE_IMPORT = "118.4"


def read_definition(ini_path: Path, bat_name: str) -> dict[str, str] | None:
    p = Path(ini_path)
    if not p.is_file():
        return None
    text = p.read_bytes().decode("cp1255", "replace")
    section = ""
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1].lower()
            continue
        if section != "commandsv2" or "=" not in line:
            continue
        name, _, value = line.partition("=")
        if name.strip().lower() != bat_name.lower():
            continue
        out: dict[str, str] = {}
        for part in value.strip().rstrip(";").split("&"):
            k, _, v = part.partition("=")
            out[k.strip()] = v.strip()
        return out
    return None


def check_definition(defn: dict[str, str] | None, expected_company: str) -> tuple[list[str], list[str]]:
    """Returns (blocking problems, warnings)."""
    if defn is None:
        return ["לא נמצאה הגדרת מסופון 2 ל-BAT הזה בקובץ Masofon.ini"], []
    block, warn = [], []
    company = defn.get("Company", "")
    if not expected_company:
        block.append("לא הוגדרה החברה המותרת (MASOFON2_COMPANY)")
    elif company.upper() != expected_company.upper():
        block.append(f"מסופון 2 מוגדר לחברה {company} ולא ל-{expected_company}. לא מריצים")
    if defn.get("ImportType", "").lstrip(" -") != TEMP_STORE_IMPORT:
        block.append(f"סוג היבוא במסופון 2 הוא {defn.get('ImportType')!r} ולא מאגר זמני (118.4). לא מריצים")
    if not defn.get("User", "").strip():
        block.append("לא הוגדר קוד קולט במסופון 2")
    if defn.get("DisqualificationOfDuplication", "") in ("", "0"):
        warn.append("פסילת מסמכים כפולים כבויה במסופון 2 (OrderBot בודק כפילות בעצמו)")
    return block, warn
