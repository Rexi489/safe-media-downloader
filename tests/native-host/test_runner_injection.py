import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../../native-host")))

from runner import (
    build_descriptive_title,
    build_download_command,
    build_probe_command,
    classify_ytdlp_error,
    is_generic_title,
    resolve_unique_output_stem,
    summarize_probe_info,
)


class TestRunnerCommandAndArgumentInjection(unittest.TestCase):
    def test_build_download_command_places_double_dash_before_url(self) -> None:
        cmd = build_download_command(
            yt_dlp_bin="/usr/bin/yt-dlp",
            ffmpeg_bin="/usr/bin/ffmpeg",
            validated_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            safe_stem="Safe Title",
            format_id="1080p_mp4",
            output_dir=Path("/tmp/SafeMediaDownloader"),
        )
        self.assertIsInstance(cmd, list)
        self.assertIn("--no-exec", cmd)
        self.assertIn("--no-config", cmd)
        self.assertIn("--paths", cmd)
        sep_idx = cmd.index("--")
        self.assertEqual(cmd[sep_idx + 1], "https://www.youtube.com/watch?v=dQw4w9WgXcQ")
        self.assertEqual(sep_idx + 2, len(cmd))

    def test_rejects_dash_prefixed_argument_injection_url(self) -> None:
        injection_attempts = [
            "--exec=calc.exe",
            "-o/tmp/pwned",
            "--postprocessor-args=-x",
            "https://example.com/v.mp4\n--exec whoami",
        ]
        for attempt in injection_attempts:
            if "\n" not in attempt:
                with self.assertRaises(ValueError):
                    build_probe_command("yt-dlp", attempt)
                with self.assertRaises(ValueError):
                    build_download_command(
                        "yt-dlp",
                        None,
                        attempt,
                        "title",
                        "best_mp4",
                        Path("/tmp/SafeMediaDownloader"),
                    )

    def test_neutralizes_dash_prefixed_stem(self) -> None:
        cmd = build_download_command(
            yt_dlp_bin="yt-dlp",
            ffmpeg_bin=None,
            validated_url="https://example.com/video.mp4",
            safe_stem="--exec-evil",
            format_id="best_mp4",
            output_dir=Path("/tmp/SafeMediaDownloader"),
        )
        o_idx = cmd.index("-o")
        self.assertFalse(cmd[o_idx + 1].startswith("-"))

    def test_detects_drm_and_access_restriction_errors(self) -> None:
        code, _ = classify_ytdlp_error("ERROR: This video is DRM protected (Widevine)")
        self.assertEqual(code, "DRM_PROTECTED")

        code2, _ = classify_ytdlp_error("ERROR: Sign in to confirm you are not a bot")
        self.assertEqual(code2, "ACCESS_RESTRICTED")

        title, is_drm, formats = summarize_probe_info(
            {
                "title": "Protected Movie",
                "has_drm": True,
                "formats": [{"height": 1080}],
            }
        )
        self.assertEqual(title, "Protected Movie")
        self.assertTrue(is_drm)
        self.assertEqual(formats, [])

    def test_vertical_portrait_format_selectors_include_width_and_best_fallback(self) -> None:
        from message_schema import FORMAT_SPECS

        for fmt_id in ("1080p_mp4", "720p_mp4", "480p_mp4"):
            sel = FORMAT_SPECS[fmt_id]["ytdlp_format"]
            self.assertIn("[width<=", sel)
            self.assertTrue(sel.endswith("/best/bestvideo"))

        title, is_drm, formats = summarize_probe_info(
            {
                "title": "Portrait Reel",
                "has_drm": False,
                "formats": [{"width": 1080, "height": 1920, "filesize": 5_000_000}],
            }
        )
        self.assertFalse(is_drm)
        self.assertEqual(title, "Portrait Reel")
        self.assertEqual(formats[0]["qualityLabel"], "Best (1080p)")

    def test_builds_descriptive_title_for_generic_instagram_metadata(self) -> None:
        self.assertTrue(is_generic_title("Instagram"))
        self.assertTrue(is_generic_title("Instagram Video [DgqBcg6K9ZX]"))
        self.assertFalse(is_generic_title("Official Music Video"))

        title = build_descriptive_title(
            {
                "id": "DgqBcg6K9ZX",
                "title": "Video by ilkergnstn",
                "uploader": "İlker Güneştan",
                "channel": "ilkergnstn",
                "description": "Notum nasil\n\n#tag",
            }
        )
        self.assertEqual(title, "İlker Güneştan - Notum nasil")
        self.assertNotIn("DgqBcg6K9ZX", title)

        yt_title = build_descriptive_title(
            {
                "id": "QVgjN4NDTKw",
                "title": "KARABULUT",
                "uploader": "Semicenk",
                "description": "...",
            }
        )
        self.assertEqual(yt_title, "Semicenk - KARABULUT")

    def test_resolve_unique_output_stem_avoids_overwrite_without_url_id(self) -> None:
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            self.assertEqual(
                resolve_unique_output_stem(out_dir, "İlker Güneştan - Notum", "mp4"),
                "İlker Güneştan - Notum",
            )
            (out_dir / "İlker Güneştan - Notum.mp4").write_bytes(b"test")
            self.assertEqual(
                resolve_unique_output_stem(out_dir, "İlker Güneştan - Notum", "mp4"),
                "İlker Güneştan - Notum (2)",
            )


if __name__ == "__main__":
    unittest.main()
