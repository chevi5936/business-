"""Image intake: type/size checks, clean re-encoding, and enhancement before the AI reads it."""
from __future__ import annotations

import hashlib

import cv2
import numpy as np

ALLOWED_MAGIC = {
    b"\xff\xd8\xff": "jpeg",
    b"\x89PNG\r\n\x1a\n": "png",
}


class ImageRejected(ValueError):
    pass


def sniff_type(data: bytes) -> str | None:
    for magic, kind in ALLOWED_MAGIC.items():
        if data.startswith(magic):
            return kind
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def sanitize(data: bytes, max_bytes: int) -> tuple[bytes, str]:
    """Check real file type by content, decode, and re-encode as a clean JPEG.
    Returns (jpeg_bytes, sha256 of the original bytes). Anything else is rejected."""
    if not data:
        raise ImageRejected("קובץ ריק")
    if len(data) > max_bytes:
        raise ImageRejected(f"הקובץ גדול מדי ({len(data) // 1024 // 1024}MB)")
    if sniff_type(data) is None:
        raise ImageRejected("סוג קובץ לא נתמך. מותר JPEG, PNG או WEBP")
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ImageRejected("לא ניתן לפענח את התמונה")
    h, w = img.shape[:2]
    if min(h, w) < 300:
        raise ImageRejected("התמונה קטנה מדי לקריאה")
    scale = 3000 / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    if not ok:
        raise ImageRejected("שמירת התמונה נכשלה")
    return buf.tobytes(), hashlib.sha256(data).hexdigest()


def _deskew_angle(gray: np.ndarray) -> float:
    edges = cv2.Canny(gray, 50, 150)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=200,
                            minLineLength=gray.shape[1] // 4, maxLineGap=20)
    if lines is None or np.size(lines) == 0:
        return 0.0
    angles = []
    # OpenCV 4 returns (N,1,4), OpenCV 5 may return (N,4): normalise both
    for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4):
        a = np.degrees(np.arctan2(y2 - y1, x2 - x1))
        if abs(a) < 10:          # only near-horizontal ruling lines of the form
            angles.append(a)
    return float(np.median(angles)) if angles else 0.0


def enhance(jpeg: bytes) -> bytes:
    """Straighten small rotations and improve contrast. Keeps colour (ticks are often in colour)."""
    img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    try:
        angle = _deskew_angle(gray)
    except Exception:   # straightening is a nice-to-have: never lose an order over it
        angle = 0.0
    if abs(angle) > 0.3:
        h, w = img.shape[:2]
        m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
        img = cv2.warpAffine(img, m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    l_ch = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(l_ch)
    img = cv2.cvtColor(cv2.merge((l_ch, a_ch, b_ch)), cv2.COLOR_LAB2BGR)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    return buf.tobytes()
