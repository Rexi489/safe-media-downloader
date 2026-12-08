#!/usr/bin/env python3
"""Hardened Firefox Native Messaging Host for Safe Media Stream Downloader."""

from __future__ import annotations

import json
import os
import struct
import subprocess
import sys
import threading
from typing import Any

# Ensure local modules in native-host/ are importable regardless of cwd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from filename_sanitizer import (
    get_safe_output_directory,
    sanitize_filename,
    sanitize_filename_stem,
)
from message_schema import FORMAT_SPECS, SchemaValidationError, parse_native_request
from runner import (
    build_descriptive_title,
    build_download_command,
    info_has_drm,
    is_generic_title,
    resolve_node_binary,
    resolve_tool_binaries,
    resolve_unique_output_stem,
    run_download_with_progress,
    run_probe,
    summarize_probe_info,
)

HOST_VERSION = "1.0.0"
MAX_NATIVE_MESSAGE_BYTES = 1_048_576  # 1 MiB safety limit

_write_lock = threading.Lock()
_proc_lock = threading.Lock()
_active_processes: dict[str, subprocess.Popen[str]] = {}


def _configure_windows_binary_stdio() -> None:
    if os.name != "nt":
        return
    try:
        import msvcrt

        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    except (OSError, AttributeError):
        pass


def _read_exact(stream: Any, count: int) -> bytes:
    chunks: list[bytes] = []
    remaining = count
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def read_native_message() -> dict[str, Any] | None:
    raw_length = _read_exact(sys.stdin.buffer, 4)
    if len(raw_length) == 0:
        return None
    if len(raw_length) < 4:
        raise ValueError("Truncated Native Messaging length prefix.")
    (message_length,) = struct.unpack("<I", raw_length)
    if message_length == 0 or message_length > MAX_NATIVE_MESSAGE_BYTES:
        raise ValueError(f"Invalid Native Messaging message length: {message_length}")
    raw_payload = _read_exact(sys.stdin.buffer, message_length)
    if len(raw_payload) < message_length:
        raise ValueError("Truncated Native Messaging payload.")
    decoded = json.loads(raw_payload.decode("utf-8"))
    if not isinstance(decoded, dict):
        raise ValueError("Native Messaging payload must decode to JSON object.")
    return decoded


def send_native_message(payload: dict[str, Any]) -> None:
    encoded = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    header = struct.pack("<I", len(encoded))
    with _write_lock:
        sys.stdout.buffer.write(header)
        sys.stdout.buffer.write(encoded)
        sys.stdout.buffer.flush()


def send_error(request_id: str, code: str, message: str) -> None:
    send_native_message(
        {
            "type": "error",
            "requestId": request_id,
            "code": code,
            "message": message[:300],
        }
    )


def _handle_download_worker(req_id: str, url: str, safe_stem: str, format_id: str) -> None:
    yt_dlp_bin, ffmpeg_bin = resolve_tool_binaries()
    if not yt_dlp_bin:
        send_error(req_id, "TOOL_MISSING", "yt-dlp executable was not found in PATH.")
        return

    try:
        output_dir = get_safe_output_directory()
        spec = FORMAT_SPECS[format_id]
        effective_stem = safe_stem
        resolved_filename = sanitize_filename(effective_stem, spec["merge_ext"])

        def register_proc(proc: subprocess.Popen[str]) -> None:
            with _proc_lock:
                _active_processes[req_id] = proc

        def on_progress(state: str, pct: float | None, msg: str) -> None:
            send_native_message(
                {
                    "type": "progress",
                    "requestId": req_id,
                    "state": state,
                    "progressPercent": pct,
                    "message": msg,
                    "outputFilename": resolved_filename,
                }
            )

        if is_generic_title(effective_stem):
            on_progress("downloading", 0.0, "Fetching video title and metadata...")
            try:
                info = run_probe(yt_dlp_bin, url)
                if info_has_drm(info):
                    send_error(
                        req_id,
                        "DRM_PROTECTED",
                        "DRM-protected media detected. Downloading DRM content is not supported.",
                    )
                    return
                descriptive = build_descriptive_title(info)
                if descriptive:
                    effective_stem = sanitize_filename_stem(descriptive)
                    resolved_filename = sanitize_filename(effective_stem, spec["merge_ext"])
            except RuntimeError as probe_exc:
                err_text = str(probe_exc)
                if err_text.startswith("DRM_PROTECTED::") or err_text.startswith("ACCESS_RESTRICTED::"):
                    raise

        effective_stem = resolve_unique_output_stem(output_dir, effective_stem, spec["merge_ext"])
        resolved_filename = sanitize_filename(effective_stem, spec["merge_ext"])

        cmd = build_download_command(
            yt_dlp_bin=yt_dlp_bin,
            ffmpeg_bin=ffmpeg_bin,
            validated_url=url,
            safe_stem=effective_stem,
            format_id=format_id,
            output_dir=output_dir,
            js_runtime_bin=resolve_node_binary(),
        )

        output_filename = run_download_with_progress(
            cmd=cmd,
            output_dir=output_dir,
            safe_stem=effective_stem,
            merge_ext=spec["merge_ext"],
            on_progress=on_progress,
            register_process=register_proc,
        )
        send_native_message(
            {
                "type": "completed",
                "requestId": req_id,
                "outputFilename": output_filename,
                "message": f"Saved to Downloads/SafeMediaDownloader/{output_filename}",
            }
        )
    except RuntimeError as exc:
        parts = str(exc).split("::", 1)
        code = parts[0] if len(parts) == 2 else "DOWNLOAD_FAILED"
        msg = parts[1] if len(parts) == 2 else str(exc)
        send_error(req_id, code, msg)
    except Exception as exc:
        send_error(req_id, "DOWNLOAD_FAILED", f"Download error: {exc}")
    finally:
        with _proc_lock:
            _active_processes.pop(req_id, None)


def _terminate_process_tree(proc: subprocess.Popen[str]) -> None:
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                shell=False,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=5,
                check=False,
            )
            return
        except Exception:
            pass
    proc.terminate()


def main() -> int:
    _configure_windows_binary_stdio()
    while True:
        try:
            raw_message = read_native_message()
        except Exception as exc:
            send_error("unknown", "INVALID_MESSAGE", str(exc))
            return 1

        if raw_message is None:
            return 0

        try:
            req = parse_native_request(raw_message, resolve_dns=True)
        except SchemaValidationError as exc:
            send_error(exc.request_id, exc.code, exc.message)
            continue

        if req.action == "ping":
            yt_dlp_bin, ffmpeg_bin = resolve_tool_binaries()
            send_native_message(
                {
                    "type": "pong",
                    "requestId": req.request_id,
                    "ytDlpAvailable": yt_dlp_bin is not None,
                    "ffmpegAvailable": ffmpeg_bin is not None,
                    "version": HOST_VERSION,
                }
            )
        elif req.action == "cancel":
            with _proc_lock:
                proc = _active_processes.get(req.target_request_id)
            if proc is not None and proc.poll() is None:
                _terminate_process_tree(proc)
                send_error(req.target_request_id, "CANCELLED", "Download cancelled by user.")
        elif req.action == "probe":
            yt_dlp_bin, _ = resolve_tool_binaries()
            if not yt_dlp_bin:
                send_error(req.request_id, "TOOL_MISSING", "yt-dlp executable was not found in PATH.")
                continue
            try:
                info = run_probe(yt_dlp_bin, req.url)
                title, drm_protected, formats = summarize_probe_info(info)
                send_native_message(
                    {
                        "type": "probe_result",
                        "requestId": req.request_id,
                        "title": title,
                        "drmProtected": drm_protected,
                        "formats": formats,
                    }
                )
            except RuntimeError as exc:
                parts = str(exc).split("::", 1)
                code = parts[0] if len(parts) == 2 else "DOWNLOAD_FAILED"
                msg = parts[1] if len(parts) == 2 else str(exc)
                send_error(req.request_id, code, msg)
        elif req.action == "download":
            worker = threading.Thread(
                target=_handle_download_worker,
                args=(req.request_id, req.url, req.safe_stem, req.format_id),
                daemon=True,
            )
            worker.start()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
