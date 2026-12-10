"""Read-only check of the Masofon 2 setup: prints what would block a run and the warnings.
Runs nothing in Hashavshevet.  Usage: python -m tools.masofon_check (after scripts\\masofon_env.bat)"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.config import load_settings  # noqa: E402
from app.hashavshevet_masofon2.runner import Masofon2Runner  # noqa: E402

r = Masofon2Runner(load_settings())
block = r.preflight()
print("חוסם:" if block else "אין חסימות")
for p in block:
    print("  -", p)
for w in r.warnings:
    print("אזהרה:", w)
sys.exit(1 if block else 0)
