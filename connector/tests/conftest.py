import sys
from pathlib import Path

import cv2
import numpy as np
import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.catalog import Catalog, Item  # noqa: E402
from app.config import Settings  # noqa: E402


@pytest.fixture
def catalog():
    items = [
        Item("2307", "צלחות", True, 30, None), Item("2315", "שרשרת", True, 12, None),
        Item("488-9", "פריט 488-9", True, 12, None), Item("7842-124", "פריט", True, 6, None),
        Item("964-12", "פריט", True, 12, None), Item("964-4", "פריט", True, 12, None),
        Item("7699-7", "פריט", True, 12, None), Item("7561", "פריט", True, 6, None),
        Item("3245-5", "פריט", True, 10, None), Item("2431-5", "", True, 12, None),
        Item("2431-2", "", True, 12, None), Item("2431-3", "", True, 12, None),
        Item("3451-2", "", True, 24, None), Item("3451-3", "", True, 24, None),
        Item("5426-120", "", True, 6, None), Item("5426-56", "", True, 6, None),
        Item("9999", "ללא מארז", True, None, None), Item("1111", "לא פעיל", False, 10, None),
        Item("9-488", "קיים גם הפוך", True, 5, None), Item("488", "בסיס", True, 5, None),
    ]
    return Catalog(items)


@pytest.fixture
def settings(tmp_path):
    d = tmp_path / "data"
    s = Settings(data_dir=d, db_path=d / "t.sqlite3", images_dir=d / "images", exports_dir=d / "exports",
                 session_secret="test-secret-" + "x" * 30, ai_provider="mock",
                 wa_verify_token="vt", wa_app_secret="appsecret", backup_key="",
                 backup_dir=tmp_path / "backups")
    for p in (s.data_dir, s.images_dir, s.exports_dir):
        p.mkdir(parents=True, exist_ok=True)
    return s


@pytest.fixture
def form_jpeg():
    img = np.full((1200, 900, 3), 255, np.uint8)
    for y in range(100, 1100, 60):
        cv2.line(img, (50, y), (850, y + 8), (0, 0, 0), 2)     # slightly rotated ruling lines
    cv2.putText(img, "2307 V", (600, 160), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (20, 20, 200), 3)
    ok, buf = cv2.imencode(".jpg", img)
    return buf.tobytes()
