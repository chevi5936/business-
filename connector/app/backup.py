"""Encrypted backup of the database and images (Fernet / AES-128-CBC + HMAC).
Run:  python -m app.backup            -> writes backups/orderbot_<date>.enc
      python -m app.backup --restore FILE TARGET_DIR
"""
from __future__ import annotations

import io
import sqlite3
import sys
import tarfile
import time
from pathlib import Path

from cryptography.fernet import Fernet

from .config import load_settings


def make_backup(settings) -> Path:
    if not settings.backup_key:
        raise SystemExit("חסר BACKUP_KEY בקובץ .env (צור עם: python -m app.backup --new-key)")
    buf = io.BytesIO()
    snap = settings.data_dir / "_snapshot.sqlite3"
    src = sqlite3.connect(settings.db_path)
    dst = sqlite3.connect(snap)
    src.backup(dst)          # consistent copy even while the app runs
    dst.close(); src.close()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        tar.add(snap, arcname="orderbot.sqlite3")
        if settings.images_dir.exists():
            tar.add(settings.images_dir, arcname="images")
    snap.unlink()
    settings.backup_dir.mkdir(parents=True, exist_ok=True)
    out = settings.backup_dir / f"orderbot_{time.strftime('%Y%m%d_%H%M%S')}.enc"
    out.write_bytes(Fernet(settings.backup_key.encode()).encrypt(buf.getvalue()))
    return out


def restore_backup(key: str, file: Path, target: Path) -> None:
    data = Fernet(key.encode()).decrypt(Path(file).read_bytes())
    target.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        tar.extractall(target, filter="data")


if __name__ == "__main__":
    s = load_settings()
    if "--new-key" in sys.argv:
        print(Fernet.generate_key().decode())
    elif "--restore" in sys.argv:
        i = sys.argv.index("--restore")
        restore_backup(s.backup_key, Path(sys.argv[i + 1]), Path(sys.argv[i + 2]))
        print("שוחזר")
    else:
        print(make_backup(s))
