import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../../native-host")))

from filename_sanitizer import (
    ALLOWED_EXTENSIONS,
    MAX_FILENAME_LENGTH,
    get_safe_output_directory,
    sanitize_filename,
)


class TestNativeFilenameSanitizer(unittest.TestCase):
    def test_blocks_path_traversal_and_null_bytes(self) -> None:
        for raw in (
            "../../etc/passwd",
            "..\\..\\Windows\\System32\\cmd.exe",
            "video\x00.exe.mp4",
            "dir/sub\\title*?:<>|",
        ):
            cleaned = sanitize_filename(raw, ".mp4")
            self.assertNotIn("/", cleaned)
            self.assertNotIn("\\", cleaned)
            self.assertNotIn("..", cleaned)
            self.assertNotIn("\x00", cleaned)
            self.assertTrue(cleaned.endswith(".mp4"))

    def test_neutralizes_windows_reserved_names(self) -> None:
        for reserved in ("CON", "PRN", "AUX", "NUL", "COM1", "COM9", "LPT1", "lpt9", "con.test"):
            cleaned = sanitize_filename(reserved, ".mp4")
            self.assertTrue(cleaned.startswith("_"))
            self.assertTrue(cleaned.endswith(".mp4"))

    def test_enforces_length_and_allowlisted_extensions(self) -> None:
        long_title = "X" * 350
        cleaned = sanitize_filename(long_title, ".mkv")
        self.assertLessEqual(len(cleaned), MAX_FILENAME_LENGTH)
        self.assertTrue(cleaned.endswith(".mkv"))

        self.assertTrue(sanitize_filename("evil.exe", ".exe").endswith(".mp4"))
        for ext in ALLOWED_EXTENSIONS:
            self.assertTrue(sanitize_filename("clip", ext).endswith(ext))

    def test_safe_output_directory_stays_inside_base(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            target = get_safe_output_directory(base)
            self.assertTrue(target.exists())
            self.assertEqual(target.parent, base.resolve())


if __name__ == "__main__":
    unittest.main()
