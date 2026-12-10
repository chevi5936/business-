from cryptography.fernet import Fernet

from app.backup import make_backup, restore_backup
from app.db import DB


def test_encrypted_backup_roundtrip(settings, tmp_path):
    settings.backup_key = Fernet.generate_key().decode()
    db = DB(settings.db_path)
    db.create_order(source="upload", status="READY", reference="7")
    (settings.images_dir / "a.jpg").write_bytes(b"img")
    out = make_backup(settings)
    assert b"orderbot" not in out.read_bytes()            # encrypted, not a plain tar
    restore_backup(settings.backup_key, out, tmp_path / "restore")
    r = DB(tmp_path / "restore" / "orderbot.sqlite3")
    assert r.one("SELECT reference FROM orders")["reference"] == "7"
    assert (tmp_path / "restore" / "images" / "a.jpg").read_bytes() == b"img"
