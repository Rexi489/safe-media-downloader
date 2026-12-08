"""Strict URL validation and SSRF protection for the Python Native Messaging Host."""

from __future__ import annotations

import ipaddress
import re
import socket
from dataclasses import dataclass
from typing import Callable
from urllib.parse import urlsplit

MAX_URL_LENGTH = 2048

FORBIDDEN_EXACT_HOSTS = frozenset(
    {
        "localhost",
        "ip6-localhost",
        "ip6-loopback",
        "broadcasthost",
        "metadata",
        "metadata.google.internal",
    }
)

FORBIDDEN_HOST_SUFFIXES = (
    ".localhost",
    ".local",
    ".internal",
    ".localdomain",
    ".arpa",
    ".lan",
    ".home",
)

BLOCKED_IPV4_NETWORKS = (
    ipaddress.IPv4Network("0.0.0.0/8"),
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("100.64.0.0/10"),
    ipaddress.IPv4Network("127.0.0.0/8"),
    ipaddress.IPv4Network("169.254.0.0/16"),
    ipaddress.IPv4Network("172.16.0.0/12"),
    ipaddress.IPv4Network("192.0.0.0/24"),
    ipaddress.IPv4Network("192.0.2.0/24"),
    ipaddress.IPv4Network("192.88.99.0/24"),
    ipaddress.IPv4Network("192.168.0.0/16"),
    ipaddress.IPv4Network("198.18.0.0/15"),
    ipaddress.IPv4Network("198.51.100.0/24"),
    ipaddress.IPv4Network("203.0.113.0/24"),
    ipaddress.IPv4Network("224.0.0.0/4"),
    ipaddress.IPv4Network("240.0.0.0/4"),
)

BLOCKED_IPV6_NETWORKS = (
    ipaddress.IPv6Network("::/128"),
    ipaddress.IPv6Network("::1/128"),
    ipaddress.IPv6Network("100::/64"),
    ipaddress.IPv6Network("2001::/32"),
    ipaddress.IPv6Network("2001:2::/48"),
    ipaddress.IPv6Network("2001:db8::/32"),
    ipaddress.IPv6Network("fc00::/7"),
    ipaddress.IPv6Network("fe80::/10"),
    ipaddress.IPv6Network("fec0::/10"),
    ipaddress.IPv6Network("ff00::/8"),
)

NAT64_PREFIX = ipaddress.IPv6Network("64:ff9b::/96")
NAT64_LOCAL_PREFIX = ipaddress.IPv6Network("64:ff9b:1::/48")

_DOTTED_IPV4_LABEL = re.compile(r"^(0|[1-9][0-9]{0,2})$")
_NUMERIC_LIKE_HOST = re.compile(r"^(0x[0-9a-f]+|0[0-7]+|[0-9]+)$", re.IGNORECASE)
_NUMERIC_LIKE_LABEL = re.compile(r"^(0x[0-9a-f]+|0[0-7]*|[1-9][0-9]*)$", re.IGNORECASE)


@dataclass(frozen=True)
class UrlValidationResult:
    ok: bool
    normalized_url: str = ""
    code: str = ""
    reason: str = ""


def is_blocked_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """Return True if an IPv4 or IPv6 address belongs to any private, loopback, or reserved range."""
    if isinstance(ip_obj, ipaddress.IPv4Address):
        return (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
            or any(ip_obj in net for net in BLOCKED_IPV4_NETWORKS)
        )

    # Unwrap IPv4-mapped (::ffff:0:0/96) and 6to4 (2002::/16)
    if ip_obj.ipv4_mapped is not None:
        return is_blocked_ip(ip_obj.ipv4_mapped)
    if ip_obj.sixtofour is not None:
        return is_blocked_ip(ip_obj.sixtofour)
    if ip_obj.teredo is not None:
        return True
    if ip_obj in NAT64_PREFIX or ip_obj in NAT64_LOCAL_PREFIX:
        embedded_v4 = ipaddress.IPv4Address(int(ip_obj) & 0xFFFFFFFF)
        return is_blocked_ip(embedded_v4)

    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
        or ip_obj.is_site_local
        or any(ip_obj in net for net in BLOCKED_IPV6_NETWORKS)
    )


def _is_canonical_dotted_ipv4(hostname: str) -> bool:
    parts = hostname.split(".")
    if len(parts) != 4:
        return False
    for part in parts:
        if not _DOTTED_IPV4_LABEL.match(part):
            return False
        if int(part) > 255:
            return False
    return True


def _is_non_canonical_numeric_ipv4(hostname: str) -> bool:
    if _NUMERIC_LIKE_HOST.match(hostname):
        return True
    parts = hostname.split(".")
    if 2 <= len(parts) <= 4 and all(_NUMERIC_LIKE_LABEL.match(p) for p in parts):
        return not _is_canonical_dotted_ipv4(hostname)
    return False


def validate_media_url(
    raw_url: str,
    allow_http: bool = False,
    resolve_dns: bool = True,
    addrinfo_fn: Callable[..., list] = socket.getaddrinfo,
) -> UrlValidationResult:
    """Validate an external media URL against dangerous schemes and SSRF targets."""
    if not isinstance(raw_url, str):
        return UrlValidationResult(False, code="INVALID_URL", reason="URL must be a string.")

    trimmed = raw_url.strip()
    if not trimmed:
        return UrlValidationResult(False, code="INVALID_URL", reason="URL is empty.")

    if len(trimmed) > MAX_URL_LENGTH:
        return UrlValidationResult(
            False,
            code="INVALID_URL",
            reason=f"URL exceeds {MAX_URL_LENGTH} characters.",
        )

    if any(ord(ch) <= 0x20 or ord(ch) == 0x7F for ch in trimmed):
        return UrlValidationResult(
            False,
            code="INVALID_URL",
            reason="URL contains control characters or internal whitespace.",
        )

    try:
        parsed = urlsplit(trimmed)
    except ValueError:
        return UrlValidationResult(False, code="INVALID_URL", reason="Malformed URL syntax.")

    scheme = parsed.scheme.lower()
    if scheme == "http":
        if not allow_http:
            return UrlValidationResult(
                False,
                code="INVALID_URL",
                reason="Plaintext HTTP URLs are disabled by policy.",
            )
    elif scheme != "https":
        return UrlValidationResult(
            False,
            code="INVALID_URL",
            reason=f"Protocol '{scheme}:' is not allowed.",
        )

    if parsed.username is not None or parsed.password is not None:
        return UrlValidationResult(
            False,
            code="INVALID_URL",
            reason="Embedded URL credentials are forbidden.",
        )

    hostname = (parsed.hostname or "").lower().rstrip(".")
    if not hostname:
        return UrlValidationResult(False, code="INVALID_URL", reason="URL missing hostname.")

    if hostname.startswith("-"):
        return UrlValidationResult(False, code="INVALID_URL", reason="Hostname cannot begin with '-'.")

    if hostname in FORBIDDEN_EXACT_HOSTS or any(
        hostname.endswith(suffix) for suffix in FORBIDDEN_HOST_SUFFIXES
    ):
        return UrlValidationResult(
            False,
            code="SSRF_BLOCKED",
            reason="Localhost and internal hostnames are blocked.",
        )

    # Strip IPv6 zone ID if present before checking
    host_for_ip = hostname.split("%", 1)[0]

    try:
        ip_obj = ipaddress.ip_address(host_for_ip)
    except ValueError:
        ip_obj = None

    if ip_obj is not None:
        if is_blocked_ip(ip_obj):
            return UrlValidationResult(
                False,
                code="SSRF_BLOCKED",
                reason="Private, loopback, link-local, or reserved IP address is blocked.",
            )
        return UrlValidationResult(True, normalized_url=trimmed)

    if _is_non_canonical_numeric_ipv4(hostname):
        return UrlValidationResult(
            False,
            code="SSRF_BLOCKED",
            reason="Non-canonical numeric IPv4 hostnames are blocked.",
        )

    if "." not in hostname:
        return UrlValidationResult(
            False,
            code="SSRF_BLOCKED",
            reason="Single-label internal hostnames are blocked.",
        )

    if resolve_dns:
        try:
            records = addrinfo_fn(hostname, None, proto=socket.IPPROTO_TCP)
        except OSError:
            return UrlValidationResult(
                False,
                code="INVALID_URL",
                reason="Unable to resolve destination hostname.",
            )
        resolved_any = False
        for record in records:
            sockaddr = record[4]
            if not sockaddr:
                continue
            ip_text = str(sockaddr[0]).split("%", 1)[0]
            try:
                resolved_ip = ipaddress.ip_address(ip_text)
            except ValueError:
                continue
            resolved_any = True
            if is_blocked_ip(resolved_ip):
                return UrlValidationResult(
                    False,
                    code="SSRF_BLOCKED",
                    reason="Hostname resolved to a private or loopback IP address.",
                )
        if not resolved_any:
            return UrlValidationResult(
                False,
                code="INVALID_URL",
                reason="Destination hostname resolved to no usable IP addresses.",
            )

    return UrlValidationResult(True, normalized_url=trimmed)
