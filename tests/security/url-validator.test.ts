import { describe, expect, it } from "vitest";
import { validateMediaUrl } from "../../src/shared/url-validator.js";

describe("validateMediaUrl security controls", () => {
  it("accepts valid HTTPS media URLs", () => {
    const res = validateMediaUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(res.ok).toBe(true);

    const publicIp = validateMediaUrl("https://1.1.1.1/stream.mp4");
    expect(publicIp.ok).toBe(true);

    const nonPrivate172 = validateMediaUrl("https://172.32.0.1/stream.mp4");
    expect(nonPrivate172.ok).toBe(true);
  });

  it("blocks plaintext HTTP by default and allows only when explicitly enabled", () => {
    const blocked = validateMediaUrl("http://cdn.example.com/video.mp4");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe("HTTP_DISABLED");
    }

    const allowed = validateMediaUrl("http://cdn.example.com/video.mp4", { allowHttp: true });
    expect(allowed.ok).toBe(true);

    // Even with allowHttp: true, SSRF private IPs remain strictly blocked
    const ssrfWithHttp = validateMediaUrl("http://127.0.0.1/admin", { allowHttp: true });
    expect(ssrfWithHttp.ok).toBe(false);
  });

  it("rejects dangerous URI schemes", () => {
    const dangerous = [
      "java" + "script:alert(1)",
      "JAVA" + "SCRIPT:alert(document.cookie)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "file://C:/Windows/System32/cmd.exe",
      "about:config",
      "chrome://settings",
      "moz-extension://12345678-1234-1234-1234-1234567890ab/popup.html",
      "ftp://files.example.com/video.mp4",
      "blob:https://example.com/550e8400-e29b-41d4-a716-446655440000"
    ];

    for (const url of dangerous) {
      const res = validateMediaUrl(url, { allowHttp: true });
      expect(res.ok, `Expected ${url} to be rejected`).toBe(false);
    }
  });

  it("rejects embedded credentials and control characters", () => {
    expect(validateMediaUrl("https://user:pass@example.com/video.mp4").ok).toBe(false);
    expect(validateMediaUrl("https://example.com/video.mp4\r\nInjected: 1").ok).toBe(false);
    expect(validateMediaUrl("https://example.com/video\u0000.mp4").ok).toBe(false);
  });

  it("blocks localhost, internal hostnames, and IPv4 SSRF ranges", () => {
    const targets = [
      "https://localhost/video.mp4",
      "https://sub.localhost/video.mp4",
      "https://localhost.localdomain/video.mp4",
      "https://printer.local/video.mp4",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://intranet/secret.mp4",
      "https://127.0.0.1/video.mp4",
      "https://127.10.20.30/video.mp4",
      "https://0.0.0.0/video.mp4",
      "https://10.0.0.1/video.mp4",
      "https://100.64.0.1/video.mp4",
      "https://169.254.169.254/latest/meta-data/",
      "https://172.16.0.1/video.mp4",
      "https://172.31.255.254/video.mp4",
      "https://192.168.1.10/video.mp4",
      "https://224.0.0.1/video.mp4",
      "https://255.255.255.255/video.mp4",
      "https://2130706433/video.mp4",
      "https://0x7f000001/video.mp4",
      "https://0177.0.0.1/video.mp4"
    ];

    for (const url of targets) {
      const res = validateMediaUrl(url, { allowHttp: true });
      expect(res.ok, `Expected SSRF target ${url} to be blocked`).toBe(false);
    }
  });

  it("blocks IPv6 loopback, ULA, link-local, and IPv4-mapped SSRF targets", () => {
    const ipv6Targets = [
      "https://[::1]/video.mp4",
      "https://[::]/video.mp4",
      "https://[fc00::1]/video.mp4",
      "https://[fd12:3456:789a::1]/video.mp4",
      "https://[fe80::1]/video.mp4",
      "https://[::ffff:127.0.0.1]/video.mp4",
      "https://[::ffff:169.254.169.254]/video.mp4",
      "https://[2002:7f00:0001::]/video.mp4",
      "https://[64:ff9b::10.0.0.1]/video.mp4"
    ];

    for (const url of ipv6Targets) {
      const res = validateMediaUrl(url, { allowHttp: true });
      expect(res.ok, `Expected IPv6 SSRF target ${url} to be blocked`).toBe(false);
    }
  });
});
