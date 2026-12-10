from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

from ..rules import ParsedLine


@dataclass
class ParsedForm:
    customer_name: str = ""
    account_key: str = ""
    form_number: str = ""
    lines: list[ParsedLine] = field(default_factory=list)
    raw: dict[str, Any] = field(default_factory=dict)
    model: str = ""

    @classmethod
    def from_dict(cls, d: dict[str, Any], model: str = "") -> "ParsedForm":
        return cls(customer_name=str(d.get("customer_name") or "").strip(),
                   account_key=str(d.get("account_key") or "").strip(),
                   form_number=str(d.get("form_number") or "").strip(),
                   lines=[ParsedLine.from_dict(x) for x in d.get("lines") or []],
                   raw=d, model=model)


class FormReader(Protocol):
    name: str

    def read(self, image_jpeg: bytes) -> ParsedForm: ...


class AIConfigError(RuntimeError):
    pass


def gemini_needs_test_confirmation(settings) -> bool:
    """True when Gemini runs on a free key: each image must be confirmed as a test form."""
    return (settings.ai_provider == "gemini" and not settings.gemini_paid_tier_confirmed
            and settings.gemini_free_test_mode)


def get_reader(settings, test_form_confirmed: bool = False) -> FormReader:
    if settings.ai_provider == "gemini":
        from .gemini import GeminiReader
        if not settings.gemini_api_key:
            raise AIConfigError("חסר GEMINI_API_KEY בקובץ .env")
        if gemini_needs_test_confirmation(settings):
            if not test_form_confirmed:
                raise AIConfigError("מפתח Gemini חינמי: מותר לשלוח רק טופס בדיקה בלי פרטי לקוחות אמיתיים. "
                                    "יש לסמן את האישור לפני ההעלאה.")
            return GeminiReader(settings.gemini_api_key, settings.gemini_model, settings.gemini_fallback_model)
        if not settings.gemini_paid_tier_confirmed:
            # Privacy rule: no real business data to a free tier (free tier may be used for training).
            raise AIConfigError("Gemini חסום: יש לאשר מסלול בתשלום (GEMINI_PAID_TIER_CONFIRMED=true) "
                                "לפני שליחת טפסים אמיתיים")
        return GeminiReader(settings.gemini_api_key, settings.gemini_model, settings.gemini_fallback_model)
    from .mock import MockReader
    return MockReader()
