"""Settings, read from environment variables / .env file. Secrets never live in code."""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader (KEY=VALUE lines). Existing environment variables win."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip()
        if value[:1] in ('"', "'") and value.count(value[0]) >= 2:
            value = value[1:value.index(value[0], 1)]
        else:
            # inline comment: "KEY=value   # note"
            value = re.split(r"\s+#", value, maxsplit=1)[0].strip()
            if value.startswith("#"):
                value = ""
        os.environ.setdefault(key.strip(), value)


def _bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def _list(name: str) -> list[str]:
    return [x.strip() for x in os.environ.get(name, "").split(",") if x.strip()]


@dataclass
class Settings:
    data_dir: Path
    db_path: Path
    images_dir: Path
    exports_dir: Path
    session_secret: str
    bind_host: str = "127.0.0.1"
    # AI
    ai_provider: str = "mock"            # gemini | mock
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.8-flash"
    gemini_fallback_model: str = "gemini-3.5-flash-lite"
    gemini_paid_tier_confirmed: bool = False
    gemini_free_test_mode: bool = False   # free key: only self-made test forms, confirmed per upload
    low_confidence: float = 0.80
    # WhatsApp Cloud API
    wa_verify_token: str = ""
    wa_app_secret: str = ""
    wa_access_token: str = ""
    wa_phone_number_id: str = ""
    wa_graph_version: str = "v23.0"
    max_image_bytes: int = 10 * 1024 * 1024
    # AAA export (matches "הוראות מערכת")
    aaa_doc_type: str = "6"
    aaa_quantity_as_text: bool = False  # numbers = format that imported OK (3/12/2026)
    # Masofon2 (all OFF until verified on a test company)
    masofon2_enabled: bool = False
    masofon2_environment: str = "none"   # must be "test" to run anything
    masofon2_bat_path: str = ""
    masofon2_bat_sha256: str = ""
    masofon2_source_file: str = ""       # the Excel path that the verified WPR mapping reads
    masofon2_err_dir: str = ""
    masofon2_company: str = ""           # the only company Masofon2 may import into (e.g. ORGANZA_DEMO)
    masofon2_ini_path: str = ""          # default: Masofon.ini next to the BAT
    masofon2_timeout_sec: int = 300
    # Backups
    backup_key: str = ""
    backup_dir: Path = field(default_factory=lambda: BASE_DIR / "backups")
    allowed_agent_phones: list[str] = field(default_factory=list)


def load_settings() -> Settings:
    _load_dotenv(BASE_DIR / ".env")
    data_dir = Path(os.environ.get("ORDERBOT_DATA_DIR", BASE_DIR / "data"))
    s = Settings(
        data_dir=data_dir,
        db_path=data_dir / "orderbot.sqlite3",
        images_dir=data_dir / "images",
        exports_dir=data_dir / "exports",
        session_secret=os.environ.get("ORDERBOT_SESSION_SECRET", ""),
        bind_host=os.environ.get("ORDERBOT_BIND_HOST", "127.0.0.1"),
        ai_provider=os.environ.get("AI_PROVIDER", "mock"),
        gemini_api_key=os.environ.get("GEMINI_API_KEY", ""),
        gemini_model=os.environ.get("GEMINI_MODEL", "gemini-3.8-flash"),
        gemini_fallback_model=os.environ.get("GEMINI_FALLBACK_MODEL", "gemini-3.5-flash-lite"),
        gemini_paid_tier_confirmed=_bool("GEMINI_PAID_TIER_CONFIRMED"),
        gemini_free_test_mode=_bool("GEMINI_FREE_TEST_MODE"),
        low_confidence=float(os.environ.get("LOW_CONFIDENCE", "0.80")),
        wa_verify_token=os.environ.get("WA_VERIFY_TOKEN", ""),
        wa_app_secret=os.environ.get("WA_APP_SECRET", ""),
        wa_access_token=os.environ.get("WA_ACCESS_TOKEN", ""),
        wa_phone_number_id=os.environ.get("WA_PHONE_NUMBER_ID", ""),
        aaa_doc_type=os.environ.get("AAA_DOC_TYPE", "6"),
        aaa_quantity_as_text=_bool("AAA_QUANTITY_AS_TEXT", False),
        masofon2_enabled=_bool("MASOFON2_ENABLED"),
        masofon2_environment=os.environ.get("MASOFON2_ENVIRONMENT", "none"),
        masofon2_bat_path=os.environ.get("MASOFON2_BAT_PATH", ""),
        masofon2_bat_sha256=os.environ.get("MASOFON2_BAT_SHA256", "").lower(),
        masofon2_source_file=os.environ.get("MASOFON2_SOURCE_FILE", ""),
        masofon2_err_dir=os.environ.get("MASOFON2_ERR_DIR", ""),
        masofon2_company=os.environ.get("MASOFON2_COMPANY", ""),
        masofon2_ini_path=os.environ.get("MASOFON2_INI_PATH", ""),
        masofon2_timeout_sec=int(os.environ.get("MASOFON2_TIMEOUT_SEC", "300")),
        backup_key=os.environ.get("BACKUP_KEY", ""),
        allowed_agent_phones=_list("ALLOWED_AGENT_PHONES"),
    )
    for d in (s.data_dir, s.images_dir, s.exports_dir):
        d.mkdir(parents=True, exist_ok=True)
    return s
