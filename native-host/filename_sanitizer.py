"""Filename sanitization and safe output directory resolution."""

from __future__ import annotations

import re
from pathlib import Path

ALLOWED_EXTENSIONS = (".mp4", ".webm", ".m4a", ".mp3", ".mkv")
MAX_FILENAME_LENGTH = 150
FALLBACK_STEM = "media_download"

WINDOWS_RESERVED_NAMES = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)

_FORBIDDEN_CHARS_RE = re.compile(r'[/\\<>:"|?*]')
_MULTI_SPACE_RE = re.compile(r"\s+")
_MULTI_UNDERSCORE_RE = re.compile(r"_+")


def normalize_allowed_extension(ext: str | None) -> str:
    if not ext:
        return ".mp4"
    cleaned = ext.strip().lower()
    if not cleaned.startswith("."):
        cleaned = f".{cleaned}"
    return cleaned if cleaned in ALLOWED_EXTENSIONS else ".mp4"


def _strip_control_and_bidi(text: str) -> str:
    out: list[str] = []
    for ch in text:
        code = ord(ch)
        if (
            code <= 0x1F
            or 0x7F <= code <= 0x9F
            or code in (0x200E, 0x200F)
            or 0x202A <= code <= 0x202E
            or 0x2066 <= code <= 0x2069
        ):
            out.append(" ")
        else:
            out.append(ch)
    return "".join(out)


def _neutralize_windows_reserved(stem: str) -> str:
    first_segment = stem.split(".", 1)[0].strip().upper()
    if first_segment in WINDOWS_RESERVED_NAMES:
        return f"_{stem}"
    return stem


def sanitize_filename(raw_title: str, requested_ext: str | None = ".mp4") -> str:
    """Sanitize an untrusted title into a safe local filename (<= 150 chars)."""
    ext = normalize_allowed_extension(requested_ext)
    raw = raw_title if isinstance(raw_title, str) else ""

    stem = _strip_control_and_bidi(raw)
    stem = _FORBIDDEN_CHARS_RE.sub("_", stem)

    while ".." in stem:
        stem = stem.replace("..", "_")

    stem = _MULTI_SPACE_RE.sub(" ", stem)
    stem = _MULTI_UNDERSCORE_RE.sub("_", stem).strip(" ._")

    if not stem:
        stem = FALLBACK_STEM

    stem = _neutralize_windows_reserved(stem)

    if stem.lower().endswith(ext):
        stem = stem[: len(stem) - len(ext)]
    else:
        last_dot = stem.rfind(".")
        if last_dot > 0:
            candidate_ext = stem[last_dot:].lower()
            if candidate_ext not in ALLOWED_EXTENSIONS:
                stem = f"{stem[:last_dot]}_{stem[last_dot + 1:]}"

    stem = stem.lstrip(" .").rstrip(" ._")
    if not stem:
        stem = FALLBACK_STEM

    stem = _neutralize_windows_reserved(stem)

    max_stem_len = MAX_FILENAME_LENGTH - len(ext)
    if len(stem) > max_stem_len:
        stem = stem[:max_stem_len].rstrip(" ._")
        if not stem:
            stem = FALLBACK_STEM
        stem = _neutralize_windows_reserved(stem)
        if len(stem) > max_stem_len:
            stem = stem[:max_stem_len].rstrip(" ._")

    return f"{stem}{ext}"


def sanitize_filename_stem(raw_title: str) -> str:
    full = sanitize_filename(raw_title, ".mp4")
    return full[:-4]


def get_safe_output_directory(base_downloads_dir: Path | None = None) -> Path:
    """Return a fixed, traversal-safe download directory under user Downloads."""
    base = (base_downloads_dir or (Path.home() / "Downloads")).resolve()
    target = (base / "SafeMediaDownloader").resolve()
    # Verify target strictly remains inside resolved base
    target.relative_to(base)
    target.mkdir(parents=True, exist_ok=True)
    return target
