import os
import socket
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../../native-host")))

from url_validator import validate_media_url


def _fake_public_addrinfo(*_args, **_kwargs):
    return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("93.184.216.34", 0))]


def _fake_ssrf_loopback_addrinfo(*_args, **_kwargs):
    return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("127.0.0.1", 0))]


def _fake_ssrf_metadata_addrinfo(*_args, **_kwargs):
    return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("169.254.169.254", 0))]


def _fake_ssrf_ipv6_loopback_addrinfo(*_args, **_kwargs):
    return [(socket.AF_INET6, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("::1", 0, 0, 0))]


class TestNativeUrlValidator(unittest.TestCase):
    def test_valid_https_url(self) -> None:
        res = validate_media_url(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            allow_http=False,
            resolve_dns=True,
            addrinfo_fn=_fake_public_addrinfo,
        )
        self.assertTrue(res.ok)

    def test_blocks_dangerous_schemes_and_credentials(self) -> None:
        for bad in (
            "file:///etc/passwd",
            "file://C:/Windows/win.ini",
            "javascript:alert(1)",
            "data:text/plain,hello",
            "about:config",
            "chrome://settings",
            "moz-extension://id/popup.html",
            "https://user:pass@example.com/video.mp4",
            "http://example.com/video.mp4",
        ):
            res = validate_media_url(bad, allow_http=False, resolve_dns=False)
            self.assertFalse(res.ok, f"Expected rejection for {bad}")

    def test_blocks_ssrf_literal_ips_and_numeric_tricks(self) -> None:
        for target in (
            "https://localhost/video.mp4",
            "https://127.0.0.1/video.mp4",
            "https://10.0.0.1/video.mp4",
            "https://172.16.5.4/video.mp4",
            "https://192.168.1.1/video.mp4",
            "https://169.254.169.254/latest/meta-data/",
            "https://100.64.0.1/video.mp4",
            "https://[::1]/video.mp4",
            "https://[fc00::1]/video.mp4",
            "https://[fe80::1]/video.mp4",
            "https://[::ffff:127.0.0.1]/video.mp4",
            "https://[2002:7f00:0001::]/video.mp4",
            "https://2130706433/video.mp4",
            "https://0x7f000001/video.mp4",
            "https://0177.0.0.1/video.mp4",
        ):
            res = validate_media_url(target, allow_http=True, resolve_dns=False)
            self.assertFalse(res.ok, f"Expected SSRF block for {target}")

    def test_blocks_dns_rebinding_to_private_ips(self) -> None:
        for resolver in (
            _fake_ssrf_loopback_addrinfo,
            _fake_ssrf_metadata_addrinfo,
            _fake_ssrf_ipv6_loopback_addrinfo,
        ):
            res = validate_media_url(
                "https://rebind.example.com/video.mp4",
                allow_http=False,
                resolve_dns=True,
                addrinfo_fn=resolver,
            )
            self.assertFalse(res.ok)
            self.assertEqual(res.code, "SSRF_BLOCKED")


if __name__ == "__main__":
    unittest.main()
