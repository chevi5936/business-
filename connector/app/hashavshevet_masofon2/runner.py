"""Runs the BAT file that Masofon2 created - only after every safety check passes.

We do NOT write our own BAT: Masofon2's command-line syntax is not publicly documented.
The person creates the BAT in Masofon2 ("הגדרת יבוא נתונים אוטומטי") for a TEST company,
and its SHA-256 is pinned in .env. If the file changes, we refuse to run it.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

from .masofon_ini import check_definition, read_definition
from .err_parser import ErrReport, collect_new_err_files, parse_err_files


class PreflightError(RuntimeError):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


@dataclass
class RunResult:
    exit_code: int | None
    stdout: str
    stderr: str
    err: ErrReport
    started: float
    finished: float

    @property
    def verdict(self) -> str:
        """Never 'IMPORTED'. The best possible outcome here is PENDING_VERIFICATION."""
        if self.exit_code is None:
            return "TIMEOUT"
        v = self.err.verdict
        if v in ("ERRORS", "DUPLICATE"):
            return f"FAILED_{v}"
        return "PENDING_VERIFICATION"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


class Masofon2Runner:
    def __init__(self, settings):
        self.s = settings
        self.warnings: list[str] = []  # filled by preflight() from Masofon.ini

    def preflight(self) -> list[str]:
        s = self.s
        p: list[str] = []
        if not s.masofon2_enabled:
            p.append("מסופון 2 כבוי (MASOFON2_ENABLED=false)")
        if s.masofon2_environment != "test":
            p.append("מותר להריץ רק מול חברת ניסיון (MASOFON2_ENVIRONMENT=test)")
        if not sys.platform.startswith("win"):
            p.append("הרצה אפשרית רק ב-Windows")
        bat = Path(s.masofon2_bat_path) if s.masofon2_bat_path else None
        if not bat or not bat.is_file():
            p.append("קובץ ה-BAT של מסופון 2 לא נמצא (MASOFON2_BAT_PATH)")
        elif not s.masofon2_bat_sha256:
            p.append("חסרה טביעת SHA-256 מאומתת של קובץ ה-BAT (MASOFON2_BAT_SHA256)")
        elif sha256_file(bat) != s.masofon2_bat_sha256:
            p.append("קובץ ה-BAT השתנה מאז האימות. לא מריצים")
        if not s.masofon2_source_file:
            p.append("לא הוגדר נתיב קובץ המקור שה-WPR קורא (MASOFON2_SOURCE_FILE)")
        if not s.masofon2_err_dir or not Path(s.masofon2_err_dir).is_dir():
            p.append("תיקיית ERR לא נמצאה (MASOFON2_ERR_DIR)")
        if bat and bat.is_file():
            block, self.warnings = check_definition(read_definition(self.ini_path(), bat.name),
                                                    s.masofon2_company)
            p.extend(block)
        return p

    def ini_path(self) -> Path:
        if self.s.masofon2_ini_path:
            return Path(self.s.masofon2_ini_path)
        return Path(self.s.masofon2_bat_path).parent / "Masofon.ini"

    def stage(self, aaa_file: Path) -> Path:
        """Copy our AAA file to the path the verified WPR mapping reads.
        An existing file there is archived first, never overwritten blindly."""
        target = Path(self.s.masofon2_source_file)
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            archive = target.parent / "orderbot_archive"
            archive.mkdir(exist_ok=True)
            shutil.move(str(target), archive / f"{time.strftime('%Y%m%d_%H%M%S')}_{target.name}")
        shutil.copy2(aaa_file, target)
        return target

    def run(self, aaa_file: Path) -> RunResult:
        problems = self.preflight()
        if problems:
            raise PreflightError(problems)
        self.stage(aaa_file)
        bat = Path(self.s.masofon2_bat_path)
        started = time.time() - 1
        try:
            proc = subprocess.run(["cmd.exe", "/c", str(bat)], cwd=str(bat.parent),
                                  capture_output=True, timeout=self.s.masofon2_timeout_sec,
                                  env=os.environ.copy())
            code, out, err = proc.returncode, proc.stdout, proc.stderr
        except subprocess.TimeoutExpired as e:
            code, out, err = None, e.stdout or b"", e.stderr or b""
        finished = time.time()
        files = collect_new_err_files(Path(self.s.masofon2_err_dir), started, bat.name)
        return RunResult(code, out.decode("cp1255", "replace"), err.decode("cp1255", "replace"),
                         parse_err_files(files), started, finished)
