import { describe, expect, it } from "vitest";
import {
  parseExtensionRequest,
  parseNativeHostResponse,
  verifyRuntimeSender
} from "../../src/shared/message-schema.js";

describe("message-schema validation and sender verification", () => {
  const runtimeId = "safe-media-downloader@rexi489.github.io";
  const originPrefix = "moz-extension://11111111-2222-3333-4444-555555555555/";

  it("accepts messages only from matching runtime.id and extension origin", () => {
    expect(
      verifyRuntimeSender(
        { id: runtimeId, url: `${originPrefix}src/popup/popup.html` },
        runtimeId,
        originPrefix
      )
    ).toBe(true);

    expect(
      verifyRuntimeSender(
        { id: "attacker@other.extension", url: `${originPrefix}src/popup/popup.html` },
        runtimeId,
        originPrefix
      )
    ).toBe(false);

    expect(
      verifyRuntimeSender(
        { id: runtimeId, url: "https://evil.example/fake.html" },
        runtimeId,
        originPrefix
      )
    ).toBe(false);
  });

  it("rejects prototype pollution, unknown keys, invalid formatId, and SSRF URLs", () => {
    const maliciousPayloads: unknown[] = [
      JSON.parse('{"type":"SCAN_ACTIVE_TAB","tabId":1,"__proto__":{"polluted":true}}'),
      { type: "SCAN_ACTIVE_TAB", tabId: 1, extraField: "injected" },
      { type: "SCAN_ACTIVE_TAB", tabId: -5 },
      {
        type: "START_DOWNLOAD",
        tabId: 1,
        url: "file:///etc/passwd",
        title: "test",
        formatId: "best_mp4",
        mode: "native"
      },
      {
        type: "START_DOWNLOAD",
        tabId: 1,
        url: "https://127.0.0.1/video.mp4",
        title: "test",
        formatId: "best_mp4",
        mode: "native"
      },
      {
        type: "START_DOWNLOAD",
        tabId: 1,
        url: "https://example.com/video.mp4",
        title: "test",
        formatId: "--exec whoami",
        mode: "native"
      },
      { type: "CANCEL_DOWNLOAD", requestId: "../bad;id" },
      { type: "UPDATE_SETTINGS", settings: { allowHttp: "yes" } },
      { type: "INSPECT_MANUAL_URL", tabId: 1, url: "http://127.0.0.1/ssrf.mp4" },
      { type: "INSPECT_MANUAL_URL", tabId: 1, url: "file:///etc/passwd", extra: true }
    ];

    for (const payload of maliciousPayloads) {
      expect(parseExtensionRequest(payload, false)).toBeNull();
    }
  });

  it("accepts strictly valid internal requests", () => {
    const valid = parseExtensionRequest(
      {
        type: "START_DOWNLOAD",
        tabId: 42,
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        title: "Demo Video",
        formatId: "1080p_mp4",
        mode: "native"
      },
      false
    );
    expect(valid).not.toBeNull();
    expect(valid?.type).toBe("START_DOWNLOAD");

    const manualValid = parseExtensionRequest(
      {
        type: "INSPECT_MANUAL_URL",
        tabId: 1,
        url: "https://www.instagram.com/reel/C12345abcde/"
      },
      false
    );
    expect(manualValid).not.toBeNull();
    expect(manualValid?.type).toBe("INSPECT_MANUAL_URL");
  });

  it("validates and clamps NativeHostResponse fields", () => {
    const parsed = parseNativeHostResponse({
      type: "progress",
      requestId: "dl_abc123",
      state: "downloading",
      progressPercent: 140,
      message: "Downloading..."
    });
    expect(parsed).not.toBeNull();
    if (parsed?.type === "progress") {
      expect(parsed.progressPercent).toBe(100);
    }

    expect(
      parseNativeHostResponse({
        type: "error",
        requestId: "bad id!",
        code: "DRM_PROTECTED",
        message: "blocked"
      })
    ).toBeNull();
  });
});
