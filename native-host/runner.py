"""Subprocess command builders and safe execution wrappers (shell=False always)."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any, Callable

from filename_sanitizer import sanitize_filename, sanitize_filename_stem
from message_schema import FORMAT_SPECS

DRM_ERROR_MARKERS = (
    "drm protected",
    "this video is drm",
    "widevine",
    "fairplay",
    "playready",
    "encrypted",
)

ACCESS_ERROR_MARKERS = (
    "sign in to confirm",
    "private video",
    "members-only",
    "paywall",
    "subscription required",
    "http error 403",
    "http error 401",
)

PROGRESS_RE = re.compile(r"\[download\]\s+(\d+(?:\.\d+)?)%")


def _read_windows_registry_path() -> str:
    if os.name != "nt":
        return ""
    try:
        import winreg
    except ImportError:
        return ""

    segments: list[str] = []
    locations = (
        (winreg.HKEY_CURRENT_USER, r"Environment"),
        (
            winreg.HKEY_LOCAL_MACHINE,
            r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        ),
    )
    for root, subkey in locations:
        try:
            with winreg.OpenKey(root, subkey) as key:
                value, _ = winreg.QueryValueEx(key, "Path")
                if isinstance(value, str) and value.strip():
                    segments.append(os.path.expandvars(value))
        except OSError:
            continue
    return os.pathsep.join(segments)


def resolve_tool_binaries() -> tuple[str | None, str | None]:
    """Locate yt-dlp and ffmpeg binaries via process PATH or live Windows Registry PATH."""
    yt_dlp = shutil.which("yt-dlp")
    ffmpeg = shutil.which("ffmpeg")
    if (yt_dlp is None or ffmpeg is None) and os.name == "nt":
        reg_path = _read_windows_registry_path()
        if reg_path:
            combined_path = f"{os.environ.get('PATH', '')}{os.pathsep}{reg_path}"
            yt_dlp = yt_dlp or shutil.which("yt-dlp", path=combined_path)
            ffmpeg = ffmpeg or shutil.which("ffmpeg", path=combined_path)
    return yt_dlp, ffmpeg


def _assert_safe_positional_url(url: str) -> None:
    if not url or url.startswith("-") or not (
        url.startswith("https://") or url.startswith("http://")
    ):
        raise ValueError("Unsafe URL rejected before subprocess invocation.")


def _subprocess_creation_flags() -> int:
    if os.name == "nt":
        return int(getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return 0


def resolve_node_binary() -> str | None:
    """Locate Node.js binary for yt-dlp JS challenge resolution if installed."""
    node_bin = shutil.which("node")
    if node_bin is None and os.name == "nt":
        reg_path = _read_windows_registry_path()
        if reg_path:
            combined_path = f"{os.environ.get('PATH', '')}{os.pathsep}{reg_path}"
            node_bin = shutil.which("node", path=combined_path)
    return node_bin


def build_probe_command(
    yt_dlp_bin: str,
    validated_url: str,
    js_runtime_bin: str | None = None,
) -> list[str]:
    """Build argument-array command for yt-dlp metadata probing with '--' separator."""
    _assert_safe_positional_url(validated_url)
    cmd = [
        yt_dlp_bin,
        "--no-config",
        "--no-exec",
        "--no-playlist",
        "--dump-single-json",
        "--skip-download",
        "--no-warnings",
    ]
    if js_runtime_bin:
        cmd.extend(["--js-runtimes", f"node:{js_runtime_bin}"])
    cmd.extend(["--", validated_url])
    return cmd


def build_download_command(
    yt_dlp_bin: str,
    ffmpeg_bin: str | None,
    validated_url: str,
    safe_stem: str,
    format_id: str,
    output_dir: Path,
    js_runtime_bin: str | None = None,
) -> list[str]:
    """Build argument-array command for yt-dlp downloading/merging with '--' and '--paths'."""
    _assert_safe_positional_url(validated_url)
    spec = FORMAT_SPECS.get(format_id)
    if spec is None:
        raise ValueError(f"Invalid formatId: {format_id}")

    # Guarantee safe_stem contains no path separators or leading '-'
    cleaned_stem = sanitize_filename(safe_stem, spec["merge_ext"]).rsplit(".", 1)[0]
    if cleaned_stem.startswith("-"):
        cleaned_stem = f"_{cleaned_stem}"

    cmd: list[str] = [
        yt_dlp_bin,
        "--no-config",
        "--no-exec",
        "--no-playlist",
        "--newline",
        "--progress",
        "--paths",
        str(output_dir),
        "-o",
        f"{cleaned_stem}.%(ext)s",
        "-f",
        spec["ytdlp_format"],
    ]

    if ffmpeg_bin:
        cmd.extend(["--ffmpeg-location", ffmpeg_bin])

    if js_runtime_bin:
        cmd.extend(["--js-runtimes", f"node:{js_runtime_bin}"])

    if spec["mode"] == "audio":
        cmd.extend(["-x", "--audio-format", spec["merge_ext"]])
    else:
        cmd.extend(["--merge-output-format", spec["merge_ext"]])

    cmd.extend(["--", validated_url])
    return cmd


def classify_ytdlp_error(stderr_text: str) -> tuple[str, str]:
    lower = stderr_text.lower()
    if any(marker in lower for marker in DRM_ERROR_MARKERS):
        return (
            "DRM_PROTECTED",
            "DRM-protected media detected. Downloading DRM content is not supported.",
        )
    if any(marker in lower for marker in ACCESS_ERROR_MARKERS):
        return (
            "ACCESS_RESTRICTED",
            "This media requires authorization, login, or subscription and cannot be accessed.",
        )
    last_line = next(
        (line.strip() for line in reversed(stderr_text.splitlines()) if line.strip()),
        "yt-dlp failed to process the media URL.",
    )
    return ("DOWNLOAD_FAILED", last_line[:280])


_GENERIC_TITLE_EXACT = frozenset(
    {
        "",
        "instagram",
        "instagram video",
        "instagram reel",
        "x",
        "twitter",
        "x post video",
        "youtube",
        "youtube video",
        "media stream",
        "media_download",
    }
)
_GENERIC_TITLE_PREFIXES = (
    "video by ",
    "post by ",
    "reel by ",
    "instagram video [",
    "x post [",
    "youtube video (",
    "x video (",
)


def is_generic_title(title_or_stem: str) -> bool:
    """Return True when a title is a platform placeholder lacking actual video details."""
    normalized = title_or_stem.strip().lower()
    if normalized in _GENERIC_TITLE_EXACT:
        return True
    return any(normalized.startswith(prefix) for prefix in _GENERIC_TITLE_PREFIXES)


def build_descriptive_title(info: dict[str, Any]) -> str:
    """Construct an account + content title from yt-dlp metadata without URL IDs."""
    raw_title = str(info.get("title") or info.get("fulltitle") or "").strip()
    author = str(
        info.get("uploader") or info.get("channel") or info.get("uploader_id") or ""
    ).strip()
    raw_desc = str(info.get("description") or "").strip()

    first_desc_line = ""
    for line in raw_desc.splitlines():
        cleaned = " ".join(line.split()).strip()
        if cleaned:
            first_desc_line = cleaned[:75].strip()
            break

    if not is_generic_title(raw_title):
        if author and author.lower() not in raw_title.lower():
            return f"{author[:45]} - {raw_title[:85]}"
        return raw_title[:120]

    parts: list[str] = []
    if author:
        parts.append(author[:45])
    if first_desc_line and first_desc_line.lower() != author.lower():
        parts.append(first_desc_line)

    if parts:
        return " - ".join(parts)[:120]
    return (raw_title or "Media Stream")[:120]


def resolve_unique_output_stem(output_dir: Path, stem: str, merge_ext: str) -> str:
    """Append (2), (3), ... only if the destination filename already exists on disk."""
    candidate_stem = sanitize_filename_stem(stem)
    if not (output_dir / sanitize_filename(candidate_stem, merge_ext)).exists():
        return candidate_stem
    for counter in range(2, 1000):
        suffixed = sanitize_filename_stem(f"{candidate_stem[:135]} ({counter})")
        if not (output_dir / sanitize_filename(suffixed, merge_ext)).exists():
            return suffixed
    return candidate_stem


def info_has_drm(info: dict[str, Any]) -> bool:
    if info.get("has_drm") or info.get("_has_drm"):
        return True
    raw_formats = info.get("formats") or []
    if isinstance(raw_formats, list):
        for fmt in raw_formats:
            if isinstance(fmt, dict) and (fmt.get("has_drm") or fmt.get("drm")):
                return True
    return False


def summarize_probe_info(info: dict[str, Any]) -> tuple[str, bool, list[dict[str, Any]]]:
    """Extract sanitized title, DRM flag, and standardized format summaries from yt-dlp JSON."""
    has_drm = info_has_drm(info)
    raw_formats = info.get("formats") or []

    title = sanitize_filename_stem(build_descriptive_title(info))
    if has_drm:
        return title, True, []

    best_height = 0
    total_size_by_bucket: dict[int, int] = {}
    if isinstance(raw_formats, list):
        for fmt in raw_formats:
            if not isinstance(fmt, dict):
                continue
            w = fmt.get("width")
            h = fmt.get("height")
            size = fmt.get("filesize") or fmt.get("filesize_approx")
            short_edge = (
                min(w, h)
                if isinstance(w, int) and w > 0 and isinstance(h, int) and h > 0
                else (h if isinstance(h, int) and h > 0 else 0)
            )
            if short_edge > 0:
                best_height = max(best_height, short_edge)
                if isinstance(size, int) and size > 0:
                    total_size_by_bucket[short_edge] = max(
                        total_size_by_bucket.get(short_edge, 0), size
                    )

    entries: list[dict[str, Any]] = [
        {
            "formatId": "best_mp4",
            "qualityLabel": f"Best ({best_height}p)" if best_height > 0 else "Best Video",
            "codecInfo": "H.264 / AAC (MP4)",
            "ext": ".mp4",
            "sizeBytes": total_size_by_bucket.get(best_height) if best_height > 0 else None,
        }
    ]
    for target_h, fmt_id in ((1080, "1080p_mp4"), (720, "720p_mp4"), (480, "480p_mp4")):
        if best_height == 0 or best_height >= target_h:
            entries.append(
                {
                    "formatId": fmt_id,
                    "qualityLabel": f"{target_h}p",
                    "codecInfo": "MP4 (Merged Audio+Video)",
                    "ext": ".mp4",
                    "sizeBytes": total_size_by_bucket.get(target_h),
                }
            )
    entries.append(
        {
            "formatId": "audio_m4a",
            "qualityLabel": "Audio Only",
            "codecInfo": "AAC (M4A)",
            "ext": ".m4a",
            "sizeBytes": None,
        }
    )
    entries.append(
        {
            "formatId": "audio_mp3",
            "qualityLabel": "Audio Only",
            "codecInfo": "MP3",
            "ext": ".mp3",
            "sizeBytes": None,
        }
    )
    return title, False, entries


def run_probe(yt_dlp_bin: str, validated_url: str, timeout_sec: int = 40) -> dict[str, Any]:
    cmd = build_probe_command(yt_dlp_bin, validated_url, js_runtime_bin=resolve_node_binary())
    proc = subprocess.run(
        cmd,
        shell=False,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=_subprocess_creation_flags(),
        timeout=timeout_sec,
        check=False,
    )
    if proc.returncode != 0:
        code, message = classify_ytdlp_error(proc.stderr or proc.stdout)
        raise RuntimeError(f"{code}::{message}")
    try:
        data = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError("DOWNLOAD_FAILED::Invalid metadata JSON returned by yt-dlp.") from exc
    if not isinstance(data, dict):
        raise RuntimeError("DOWNLOAD_FAILED::Unexpected metadata structure returned by yt-dlp.")
    return data


def run_download_with_progress(
    cmd: list[str],
    output_dir: Path,
    safe_stem: str,
    merge_ext: str,
    on_progress: Callable[[str, float | None, str], None],
    register_process: Callable[[subprocess.Popen[str]], None] | None = None,
) -> str:
    proc = subprocess.Popen(
        cmd,
        shell=False,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        creationflags=_subprocess_creation_flags(),
    )
    if register_process is not None:
        register_process(proc)

    recent_lines: list[str] = []
    last_emit_ts = 0.0
    last_emit_pct = -1
    saw_metadata = False

    if proc.stdout is not None:
        while True:
            raw_line = proc.stdout.readline()
            if raw_line == "":
                break
            line = raw_line.strip()
            if not line:
                continue
            recent_lines.append(line)
            if len(recent_lines) > 30:
                recent_lines.pop(0)

            match = PROGRESS_RE.search(line)
            if match:
                pct = min(100.0, max(0.0, float(match.group(1))))
                now = time.monotonic()
                pct_int = int(pct)
                if pct_int != last_emit_pct or (now - last_emit_ts) >= 0.3:
                    last_emit_pct = pct_int
                    last_emit_ts = now
                    on_progress("downloading", pct, f"Downloading... {pct:.1f}%")
            elif "[Merger]" in line or "[ExtractAudio]" in line or "Merging formats" in line:
                on_progress("merging", 99.0, "Merging video and audio via ffmpeg...")
            elif not saw_metadata and ("[youtube]" in line or "[info]" in line or "[hlsnative]" in line):
                saw_metadata = True
                on_progress("downloading", 0.0, "Extracting stream metadata...")

    return_code = proc.wait()
    if return_code != 0:
        code, message = classify_ytdlp_error("\n".join(recent_lines))
        raise RuntimeError(f"{code}::{message}")

    expected_name = sanitize_filename(safe_stem, merge_ext)
    expected_path = output_dir / expected_name
    if expected_path.exists():
        return str(expected_path.name)
    return expected_name
