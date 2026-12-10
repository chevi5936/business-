"""Admin commands.
  python -m app.manage create-user USERNAME admin|clerk     (asks for the password)
  python -m app.manage new-secret                            (random value for ORDERBOT_SESSION_SECRET)
  python -m app.manage bat-hash PATH                         (SHA-256 to pin in MASOFON2_BAT_SHA256)
  python -m app.manage masofon2-check                        (prints the Masofon2 safety checks)
"""
from __future__ import annotations

import getpass
import secrets
import sys
from pathlib import Path

from .config import load_settings
from .db import DB, now
from .hashavshevet_masofon2.runner import Masofon2Runner, sha256_file
from .security import hash_password


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 1
    cmd = argv[0]
    if cmd == "new-secret":
        print(secrets.token_urlsafe(48))
        return 0
    if cmd == "bat-hash":
        print(sha256_file(Path(argv[1])))
        return 0
    s = load_settings()
    if cmd == "create-user":
        username, role = argv[1], argv[2]
        if role not in ("admin", "clerk"):
            print("role must be admin or clerk")
            return 1
        pw = getpass.getpass("סיסמה (לפחות 10 תווים): ")
        if pw != getpass.getpass("שוב: "):
            print("הסיסמאות לא זהות")
            return 1
        db = DB(s.db_path)
        db.exec("INSERT INTO users(username,pw_hash,role,created_at) VALUES (?,?,?,?) "
                "ON CONFLICT(username) DO UPDATE SET pw_hash=excluded.pw_hash, role=excluded.role, active=1",
                (username, hash_password(pw), role, now()))
        db.audit("user_saved", "cli", details={"user": username, "role": role})
        print("נשמר")
        return 0
    if cmd == "masofon2-check":
        problems = Masofon2Runner(s).preflight()
        print("\n".join(problems) if problems else "OK: all safety checks passed")
        return 0 if not problems else 2
    print(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
