import { describe, expect, it } from "vitest";
import { extractMediaStreams, selectAdapter } from "../../src/adapters/index.js";
import type { RawInspectionResult } from "../../src/shared/types.js";

function baseInspection(pageUrl: string, pageTitle = "Test Video"): RawInspectionResult {
  return {
    pageUrl,
    pageTitle,
    canonicalUrl: null,
    meta: {
      ogVideo: null,
      ogVideoSecure: null,
      twitterStream: null,
      ogTitle: null,
      ogDescription: null
    },
    videos: [],
    resourceUrls: [],
    discoveredPostUrls: [],
    drmSignals: []
  };
}

describe("Modular media adapters (YouTube, Twitter/X, Generic)", () => {
  it("selects YouTube adapter strictly for genuine YouTube domains", () => {
    expect(selectAdapter(new URL("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).name).toBe("youtube");
    expect(selectAdapter(new URL("https://youtu.be/dQw4w9WgXcQ")).name).toBe("youtube");
    // Host spoofing protection
    expect(selectAdapter(new URL("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ")).name).toBe("generic");
  });

  it("extracts canonical YouTube stream and halts if DRM is attached", () => {
    const url = new URL("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    const inspection = baseInspection(url.href, "Sample Clip - YouTube");
    inspection.videos.push({
      src: "",
      currentSrc: "blob:https://www.youtube.com/123",
      sourceUrls: [],
      width: 1920,
      height: 1080,
      hasMediaKeys: false
    });

    const okResult = extractMediaStreams(inspection, url, { allowHttp: false });
    expect(okResult.platform).toBe("youtube");
    expect(okResult.drmBlocked).toBe(false);
    expect(okResult.streams[0]?.sourceUrl).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(okResult.streams[0]?.title).toBe("Sample Clip");

    // Simulate EME DRM active
    const firstVideo = inspection.videos[0];
    if (firstVideo) {
      firstVideo.hasMediaKeys = true;
    }
    const drmResult = extractMediaStreams(inspection, url, { allowHttp: false });
    expect(drmResult.drmBlocked).toBe(true);
    expect(drmResult.streams[0]?.drmProtected).toBe(true);
  });

  it("extracts X/Twitter direct video and filters out SSRF/unsafe resource URLs", () => {
    const url = new URL("https://x.com/user/status/1234567890");
    const inspection = baseInspection(url.href, "User on X: Clip / X");
    inspection.resourceUrls.push(
      "https://video.twimg.com/ext_tw_video/123/pu/vid/avc1/1280x720/clip.mp4",
      "https://video.twimg.com/ext_tw_video/123/pu/pl/master.m3u8",
      "http://127.0.0.1/ssrf.mp4",
      "file:///etc/passwd"
    );

    const result = extractMediaStreams(inspection, url, { allowHttp: false });
    expect(result.platform).toBe("twitter");
    const urls = result.streams.map((s) => s.sourceUrl);
    expect(urls).toContain("https://video.twimg.com/ext_tw_video/123/pu/vid/avc1/1280x720/clip.mp4");
    expect(urls).toContain("https://video.twimg.com/ext_tw_video/123/pu/pl/master.m3u8");
    expect(urls).not.toContain("http://127.0.0.1/ssrf.mp4");
    expect(urls).not.toContain("file:///etc/passwd");
  });

  it("extracts generic HTML5 <video> and HLS streams while rejecting private IPs", () => {
    const url = new URL("https://media.example.org/watch");
    const inspection = baseInspection(url.href, "HTML5 Sample");
    inspection.videos.push({
      src: "https://cdn.example.org/movie.mp4",
      currentSrc: "https://cdn.example.org/movie.mp4",
      sourceUrls: ["http://192.168.1.50/internal.mp4"],
      width: 1280,
      height: 720,
      hasMediaKeys: false
    });

    const result = extractMediaStreams(inspection, url, { allowHttp: true });
    expect(result.platform).toBe("generic");
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.mediaUrl).toBe("https://cdn.example.org/movie.mp4");
  });

  it("extracts X/Twitter video status links discovered on home feed", () => {
    const feedUrl = new URL("https://x.com/home");
    const inspection = baseInspection(feedUrl.href, "Home / X");
    inspection.discoveredPostUrls.push("https://x.com/nasa/status/1899999999999999999");

    const result = extractMediaStreams(inspection, feedUrl, { allowHttp: false });
    expect(result.platform).toBe("twitter");
    expect(result.streams).toHaveLength(1);
    expect(result.streams[0]?.sourceUrl).toBe("https://x.com/nasa/status/1899999999999999999");
  });

  it("selects Instagram adapter for genuine Instagram hosts and extracts reels/posts", () => {
    expect(selectAdapter(new URL("https://www.instagram.com/reel/C12345abcde/")).name).toBe("instagram");
    expect(selectAdapter(new URL("https://instagram.com.evil.example/reel/C12345abcde/")).name).toBe("generic");

    const feedUrl = new URL("https://www.instagram.com/");
    const inspection = baseInspection(feedUrl.href, "Instagram");
    inspection.discoveredPostUrls.push("https://www.instagram.com/reel/C12345abcde/");

    const result = extractMediaStreams(inspection, feedUrl, { allowHttp: false });
    expect(result.platform).toBe("instagram");
    expect(result.streams[0]?.sourceUrl).toBe("https://www.instagram.com/reel/C12345abcde/");
    expect(result.streams[0]?.title).toBe("Instagram Video");

    // Prefers ogTitle / ogDescription when document.title is generic "Instagram"
    inspection.meta.ogTitle = 'Creator on Instagram: "Great tutorial clip"';
    const richResult = extractMediaStreams(inspection, feedUrl, { allowHttp: false });
    expect(richResult.streams[0]?.title).toContain("Creator -");
    expect(richResult.streams[0]?.title).not.toContain("C12345abcde");
  });
});
