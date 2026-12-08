import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../../native-host")))

from message_schema import SchemaValidationError, parse_native_request


class TestNativeMessageSchema(unittest.TestCase):
    def test_rejects_unknown_fields_and_invalid_formats(self) -> None:
        invalid_payloads = [
            "not-a-dict",
            {"action": "ping", "requestId": "../bad"},
            {"action": "ping", "requestId": "req1", "extra": 123},
            {"action": "exec", "requestId": "req2"},
            {
                "action": "download",
                "requestId": "req3",
                "url": "https://example.com/v.mp4",
                "title": "Demo",
                "formatId": "--exec whoami",
                "allowHttp": False,
            },
            {
                "action": "download",
                "requestId": "req4",
                "url": "file:///etc/passwd",
                "title": "Demo",
                "formatId": "best_mp4",
                "allowHttp": True,
            },
            {
                "action": "probe",
                "requestId": "req5",
                "url": "https://127.0.0.1/secret",
                "allowHttp": False,
            },
        ]

        for payload in invalid_payloads:
            with self.assertRaises(SchemaValidationError):
                parse_native_request(payload, resolve_dns=False)

    def test_accepts_valid_download_and_sanitizes_title(self) -> None:
        req = parse_native_request(
            {
                "action": "download",
                "requestId": "dl_123",
                "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                "title": "../../CON.exe",
                "formatId": "720p_mp4",
                "allowHttp": False,
            },
            resolve_dns=False,
        )
        self.assertEqual(req.action, "download")
        self.assertEqual(req.format_id, "720p_mp4")
        self.assertNotIn("..", req.safe_stem)
        self.assertNotIn("/", req.safe_stem)


if __name__ == "__main__":
    unittest.main()
