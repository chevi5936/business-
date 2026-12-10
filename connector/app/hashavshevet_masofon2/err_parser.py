"""Reading Masofon2 ERR logs.

The official guide says a log is written to <shared>\\ERR, named after the BAT file with an
'err' extension, copied with a timestamp after each run, and lists the import steps and errors.
The exact line format is NOT documented, so this parser is deliberately conservative:
it only reports "clean" when it finds an explicit success phrase and no error phrase.
Everything else is UNKNOWN and needs a person.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

ERROR_PATTERNS = [r"שגי", r"לא קיים", r"לא נקלט", r"נדח", r"כבר נקלט", r"חסר", r"error", r"fail",
                  r"invalid", r"לא תקין", r"נכשל"]
SUCCESS_PATTERNS = [r"הסתיימה בהצלחה", r"נקלט(ו)? בהצלחה", r"completed successfully"]
DUPLICATE_PATTERNS = [r"כבר נקלט בעבר", r"כפילות"]

# Known Masofon2 errors -> plain-Hebrew explanation of what the person must do.
# Seen on the PC (ERR files 7/12/2026): "[07/12/26 14:23:16] #1#   ERROR קוד עובד לא קיים"
KNOWN_ERRORS = {
    "קוד עובד לא קיים": "קוד הקולט (משתמש) שמוגדר במסופון 2 לא קיים בחברה הקולטת. "
                        "לפי המדריך חובה להגדיר לפחות משתמש אחד בחברה.",
    "מפתח פריט לא קיים": "יש מק\"ט שלא קיים בחשבשבת. לבדוק את המק\"ט בקובץ.",
    "מפתח חשבון לא קיים": "מפתח החשבון לא קיים בחשבשבת. לבדוק את מפתח הלקוח.",
    "נעילה": "קובץ נעול: ייתכן שחשבשבת או אקסל פתוחים על הקובץ. לסגור ולנסות שוב.",
}


@dataclass
class ErrReport:
    files: list[str] = field(default_factory=list)
    error_lines: list[str] = field(default_factory=list)
    success_lines: list[str] = field(default_factory=list)
    duplicate: bool = False

    @property
    def explanations(self) -> list[str]:
        out = []
        for ln in self.error_lines:
            for key, text in KNOWN_ERRORS.items():
                if key in ln and text not in out:
                    out.append(text)
        return out

    @property
    def verdict(self) -> str:
        if self.duplicate:
            return "DUPLICATE"
        if self.error_lines:
            return "ERRORS"
        if self.success_lines:
            return "CLEAN"
        return "UNKNOWN"


def decode(data: bytes) -> str:
    best, best_score = "", -1
    for enc in ("cp1255", "cp862", "utf-8"):
        try:
            t = data.decode(enc)
        except UnicodeDecodeError:
            continue
        score = len(re.findall(r"[א-ת]", t))
        if score > best_score:
            best, best_score = t, score
    return best


def parse_err_text(text: str, report: ErrReport | None = None) -> ErrReport:
    r = report or ErrReport()
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        if any(re.search(p, s, re.I) for p in DUPLICATE_PATTERNS):
            r.duplicate = True
        if any(re.search(p, s, re.I) for p in SUCCESS_PATTERNS):
            r.success_lines.append(s)
        elif any(re.search(p, s, re.I) for p in ERROR_PATTERNS):
            r.error_lines.append(s)
    return r


def collect_new_err_files(err_dir: Path, since_ts: float, bat_name: str = "") -> list[Path]:
    """ERR files written since since_ts. The ERR folder is shared by every station and every
    BAT, so when bat_name is given only files named '<bat_name>.<err|ok>...' are taken.
    Seen 8/12/2026: a failed run writes 'orderbot_drafts.bat.err.DMY-...LOG', a successful one
    'orderbot_drafts.bat.ok.DMY-...LOG' with "קליטת תנועות מלאי הסתיימה בהצלחה"."""
    d = Path(err_dir)
    if not d.is_dir():
        return []
    prefix = f"{bat_name.lower()}." if bat_name else ""
    return sorted((p for p in d.iterdir() if p.is_file() and p.stat().st_mtime >= since_ts
                   and p.name.lower().startswith(prefix)),
                  key=lambda p: p.stat().st_mtime)


def parse_err_files(paths: list[Path]) -> ErrReport:
    r = ErrReport()
    for p in paths:
        r.files.append(str(p))
        parse_err_text(decode(p.read_bytes()), r)
    return r
