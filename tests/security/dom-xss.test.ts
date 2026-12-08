// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  renderEmptyOrDrmNotice,
  renderStatusBanner,
  renderStreamList
} from "../../src/popup/dom-renderer.js";
import type { DetectedStream } from "../../src/shared/types.js";

describe("Popup DOM XSS resistance", () => {
  const xssPayloads = [
    '<script>window.__xss=true;alert(1)</script>',
    '<img src=x onerror="alert(1)">',
    '"><svg onload=alert(1)>',
    "java" + "script:alert(document.cookie)",
    '<iframe src="https://evil.example"></iframe>'
  ];

  it("renders untrusted video titles and metadata strictly via textContent without HTML parsing", () => {
    const container = document.createElement("div");

    const streams: DetectedStream[] = xssPayloads.map((payload, idx) => ({
      id: `s-${String(idx)}`,
      platform: "youtube",
      title: payload,
      sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      mediaUrl: null,
      streamKind: "page-extract",
      qualityLabel: payload,
      codecInfo: payload,
      sizeBytes: 1024 * 1024,
      hasAudio: true,
      drmProtected: false,
      requiresNativeHost: true,
      recommendedFormat: "best_mp4"
    }));

    renderStreamList(
      document,
      container,
      streams,
      [
        {
          formatId: "best_mp4",
          qualityLabel: xssPayloads[0] ?? "",
          codecInfo: xssPayloads[1] ?? "",
          ext: ".mp4",
          sizeBytes: 2048
        }
      ],
      "best_mp4",
      true,
      {
        onDownload: vi.fn(),
        onProbe: vi.fn()
      }
    );

    expect(container.querySelectorAll("script, img, svg, iframe").length).toBe(0);
    const titles = Array.from(container.querySelectorAll(".stream-title")).map(
      (el) => el.textContent
    );
    expect(titles).toEqual(xssPayloads);
  });

  it("renders status banner and error notices without injecting HTML", () => {
    const statusBanner = document.createElement("div");
    const noticeContainer = document.createElement("div");
    const payload = '<img src=x onerror=alert("xss")>';

    renderStatusBanner(document, statusBanner, {
      requestId: "dl_1",
      tabId: 1,
      state: "error",
      progressPercent: null,
      message: payload,
      outputFilename: payload
    });

    renderEmptyOrDrmNotice(document, noticeContainer, payload, payload, "error");

    expect(statusBanner.querySelectorAll("img, script, svg").length).toBe(0);
    expect(noticeContainer.querySelectorAll("img, script, svg").length).toBe(0);
    expect(statusBanner.textContent).toContain(payload);
    expect(noticeContainer.textContent).toContain(payload);
  });
});
