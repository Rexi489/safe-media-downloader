import type { RawInspectionResult, RawVideoElementInfo } from "../shared/types.js";

/**
 * On-demand isolated-world activeTab DOM and PerformanceResourceTiming inspector.
 * Never runs in MAIN world, never trusts window.postMessage, and never modifies the page DOM.
 * Wrapped in an IIFE so its completion value is returned directly to scripting.executeScript.
 */
(() => {
  const MEDIA_EXTENSIONS = [".mp4", ".webm", ".m3u8", ".m4v"] as const;
  const MAX_RESOURCE_URLS = 40;
  const MAX_POST_URLS = 15;
  const STATUS_ID_REGEX = /^[0-9]{1,24}$/;
  const SHORTCODE_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;

  function isMediaHintUrl(rawUrl: string): boolean {
    try {
      const path = new URL(rawUrl, window.location.href).pathname.toLowerCase();
      return MEDIA_EXTENSIONS.some((ext) => path.endsWith(ext));
    } catch {
      return false;
    }
  }

  function isDrmHintUrl(rawUrl: string): boolean {
    const lower = rawUrl.toLowerCase();
    if (
      lower.startsWith("skd://") ||
      lower.includes("widevine") ||
      lower.includes("playready") ||
      lower.includes("fairplay")
    ) {
      return true;
    }
    try {
      return new URL(rawUrl, window.location.href).pathname.toLowerCase().endsWith(".mpd");
    } catch {
      return false;
    }
  }

  function normalizeDiscoveredPostUrl(rawHref: string): string | null {
    try {
      const parsed = new URL(rawHref, window.location.href);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return null;
      }
      const host = parsed.hostname.toLowerCase();
      const parts = parsed.pathname.split("/").filter(Boolean);

      // X / Twitter status permalink: /<user>/status/<id>
      if (
        host === "x.com" ||
        host === "twitter.com" ||
        host.endsWith(".x.com") ||
        host.endsWith(".twitter.com")
      ) {
        const user = parts[0] ?? "";
        const marker = parts[1] ?? "";
        const statusId = parts[2] ?? "";
        if (marker === "status" && user !== "" && STATUS_ID_REGEX.test(statusId)) {
          return `https://x.com/${user}/status/${statusId}`;
        }
        return null;
      }

      // Instagram post/reel permalink: /reel/<code >, /p/<code>, /tv/<code>, or /<user>/reel/<code>
      if (host === "instagram.com" || host === "www.instagram.com" || host === "m.instagram.com") {
        const p0 = parts[0] ?? "";
        const p1 = parts[1] ?? "";
        const p2 = parts[2] ?? "";
        if (
          (p0 === "reel" || p0 === "reels" || p0 === "p" || p0 === "tv") &&
          SHORTCODE_REGEX.test(p1)
        ) {
          const kind = p0 === "reels" ? "reel" : p0;
          return `https://www.instagram.com/${kind}/${p1}/`;
        }
        if (
          (p1 === "reel" || p1 === "p") &&
          p0 !== "" &&
          SHORTCODE_REGEX.test(p2)
        ) {
          return `https://www.instagram.com/${p1}/${p2}/`;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  function collectNearbyPostUrls(video: HTMLVideoElement, seen: Set<string>, out: string[]): void {
    const container =
      video.closest("article") ??
      video.parentElement?.parentElement?.parentElement?.parentElement ??
      video.parentElement;
    if (!container) {
      return;
    }
    const links = container.querySelectorAll("a[href]");
    for (const anchor of links) {
      const href = anchor.getAttribute("href");
      if (!href) {
        continue;
      }
      const normalized = normalizeDiscoveredPostUrl(href);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
        if (out.length >= MAX_POST_URLS) {
          return;
        }
      }
    }
  }

  function readMetaContent(selector: string): string | null {
    const el = document.querySelector(selector);
    if (!el) {
      return null;
    }
    const content = el.getAttribute("content");
    return content ? content.trim() : null;
  }

  function inspect(): RawInspectionResult {
    const videos: RawVideoElementInfo[] = [];
    const drmSignals: string[] = [];
    const discoveredPostUrls: string[] = [];
    const seenPostUrls = new Set<string>();

    const rawVideos = Array.from(document.querySelectorAll("video"));
    // Prioritize actively playing or viewport-visible videos first on feeds (X / Instagram)
    rawVideos.sort((a, b) => {
      const aPlaying = !a.paused && !a.ended ? 1 : 0;
      const bPlaying = !b.paused && !b.ended ? 1 : 0;
      if (aPlaying !== bPlaying) {
        return bPlaying - aPlaying;
      }
      const aRect = a.getBoundingClientRect();
      const bRect = b.getBoundingClientRect();
      const aVisible = aRect.width > 0 && aRect.bottom > 0 && aRect.top < window.innerHeight ? 1 : 0;
      const bVisible = bRect.width > 0 && bRect.bottom > 0 && bRect.top < window.innerHeight ? 1 : 0;
      return bVisible - aVisible;
    });

    for (const video of rawVideos) {
      const sourceUrls: string[] = [];
      const sources = video.querySelectorAll("source");
      for (const source of sources) {
        const s = source.getAttribute("src");
        if (s && s.trim() !== "") {
          sourceUrls.push(s.trim());
        }
      }

      const hasMediaKeys = Boolean(video.mediaKeys);
      if (hasMediaKeys) {
        drmSignals.push("HTMLVideoElement has active EME MediaKeys");
      }

      if (discoveredPostUrls.length < MAX_POST_URLS) {
        collectNearbyPostUrls(video, seenPostUrls, discoveredPostUrls);
      }

      videos.push({
        src: video.getAttribute("src")?.trim() ?? "",
        currentSrc: video.currentSrc || "",
        sourceUrls,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
        hasMediaKeys
      });
    }

    const resourceUrls: string[] = [];
    const seenResources = new Set<string>();
    const perfEntries = performance.getEntriesByType("resource");
    for (const entry of perfEntries) {
      const name = entry.name;
      if (!name || seenResources.has(name)) {
        continue;
      }
      if (isDrmHintUrl(name)) {
        seenResources.add(name);
        if (resourceUrls.length < MAX_RESOURCE_URLS) {
          resourceUrls.push(name);
        }
        if (
          name.toLowerCase().includes("widevine") ||
          name.toLowerCase().includes("playready") ||
          name.toLowerCase().includes("fairplay")
        ) {
          drmSignals.push("DRM license or manifest reference observed in page resources");
        }
        continue;
      }
      if (isMediaHintUrl(name)) {
        seenResources.add(name);
        if (resourceUrls.length < MAX_RESOURCE_URLS) {
          resourceUrls.push(name);
        }
      }
    }

    const canonicalEl = document.querySelector('link[rel="canonical"]');
    const canonicalUrl = canonicalEl?.getAttribute("href")?.trim() ?? null;

    return {
      pageUrl: window.location.href,
      pageTitle: document.title || "",
      canonicalUrl,
      meta: {
        ogVideo: readMetaContent('meta[property="og:video"]'),
        ogVideoSecure: readMetaContent('meta[property="og:video:secure_url"]'),
        twitterStream: readMetaContent('meta[name="twitter:player:stream"]'),
        ogTitle: readMetaContent('meta[property="og:title"]'),
        ogDescription:
          readMetaContent('meta[property="og:description"]') ??
          readMetaContent('meta[name="description"]')
      },
      videos,
      resourceUrls,
      discoveredPostUrls,
      drmSignals
    };
  }

  return inspect();
})();
