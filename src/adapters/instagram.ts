import { evaluateDrmSignals } from "../shared/drm-detector.js";
import type { DetectedStream, RawInspectionResult, StreamKind } from "../shared/types.js";
import { validateMediaUrl, type UrlValidationOptions } from "../shared/url-validator.js";
import type { AdapterExtractionResult, MediaAdapter } from "./types.js";

const SHORTCODE_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;

function isInstagramHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "instagram.com" ||
    host === "www.instagram.com" ||
    host === "m.instagram.com"
  );
}

export function extractCanonicalInstagramUrl(
  url: URL,
  validationOptions: UrlValidationOptions
): { url: string; shortcode: string } | null {
  if (!isInstagramHost(url.hostname)) {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const p0 = parts[0] ?? "";
  const p1 = parts[1] ?? "";
  const p2 = parts[2] ?? "";

  let kind: string | null = null;
  let shortcode: string | null = null;

  if (
    (p0 === "reel" || p0 === "reels" || p0 === "p" || p0 === "tv") &&
    SHORTCODE_REGEX.test(p1)
  ) {
    kind = p0 === "reels" ? "reel" : p0;
    shortcode = p1;
  } else if ((p1 === "reel" || p1 === "p") && p0 !== "" && SHORTCODE_REGEX.test(p2)) {
    kind = p1;
    shortcode = p2;
  }

  if (!kind || !shortcode) {
    return null;
  }
  const canonical = `https://www.instagram.com/${kind}/${shortcode}/`;
  const checked = validateMediaUrl(canonical, validationOptions);
  if (!checked.ok) {
    return null;
  }
  return { url: checked.normalizedUrl, shortcode };
}

function classifyInstagramMediaUrl(url: URL): StreamKind | null {
  const path = url.pathname.toLowerCase();
  if (path.endsWith(".m3u8")) return "hls-m3u8";
  if (path.endsWith(".mp4")) return "direct-mp4";
  if (path.endsWith(".webm")) return "direct-webm";
  return null;
}

const GENERIC_INSTAGRAM_TITLES = new Set([
  "",
  "instagram",
  "instagram video",
  "instagram reel",
  "reels",
  "reel"
]);

function stripInstagramSuffix(raw: string): string {
  return raw
    .replace(/\s*\|\s*Instagram\s*$/i, "")
    .replace(/\s*•\s*Instagram.*$/i, "")
    .replace(/\s+on Instagram:\s*/i, " - ")
    .trim();
}

function resolveInstagramTitle(inspection: RawInspectionResult): string {
  const candidates = [
    stripInstagramSuffix(inspection.pageTitle),
    stripInstagramSuffix(inspection.meta.ogTitle ?? ""),
    stripInstagramSuffix(inspection.meta.ogDescription ?? "")
  ];

  for (const candidate of candidates) {
    if (!GENERIC_INSTAGRAM_TITLES.has(candidate.toLowerCase())) {
      return candidate.slice(0, 120).trim();
    }
  }

  return "Instagram Video";
}

export const instagramAdapter: MediaAdapter = {
  name: "instagram",

  matches(parsedPageUrl: URL): boolean {
    return isInstagramHost(parsedPageUrl.hostname);
  },

  extract(
    inspection: RawInspectionResult,
    parsedPageUrl: URL,
    validationOptions: UrlValidationOptions
  ): AdapterExtractionResult {
    const hasMediaKeys = inspection.videos.some((v) => v.hasMediaKeys);
    const rawCandidates = [
      inspection.meta.ogVideoSecure ?? "",
      inspection.meta.ogVideo ?? "",
      ...inspection.videos.flatMap((v) => [v.src, v.currentSrc, ...v.sourceUrls]),
      ...inspection.resourceUrls
    ].filter((u) => u !== "" && !u.startsWith("blob:"));

    const drmCheck = evaluateDrmSignals(hasMediaKeys, rawCandidates, inspection.drmSignals);
    const defaultTitle = resolveInstagramTitle(inspection);
    const streams: DetectedStream[] = [];
    const seenUrls = new Set<string>();

    const postUrls: { url: string; shortcode: string }[] = [];
    const pagePost = extractCanonicalInstagramUrl(parsedPageUrl, validationOptions);
    if (pagePost) {
      postUrls.push(pagePost);
    }
    for (const discovered of inspection.discoveredPostUrls) {
      const checked = validateMediaUrl(discovered, validationOptions);
      if (!checked.ok) {
        continue;
      }
      const parsedPost = extractCanonicalInstagramUrl(checked.parsed, validationOptions);
      if (parsedPost && !postUrls.some((p) => p.url === parsedPost.url)) {
        postUrls.push(parsedPost);
      }
    }

    for (const post of postUrls) {
      seenUrls.add(post.url);
      streams.push({
        id: `ig-${post.shortcode}`,
        platform: "instagram",
        title: defaultTitle,
        sourceUrl: post.url,
        mediaUrl: null,
        streamKind: "page-extract",
        qualityLabel: "Reel / Post (yt-dlp)",
        codecInfo: "MP4 (Video + Audio)",
        sizeBytes: null,
        hasAudio: true,
        drmProtected: drmCheck.isDrm,
        requiresNativeHost: true,
        recommendedFormat: "best_mp4"
      });
    }

    for (const candidate of rawCandidates) {
      const checked = validateMediaUrl(candidate, validationOptions);
      if (!checked.ok || seenUrls.has(checked.normalizedUrl)) {
        continue;
      }
      const kind = classifyInstagramMediaUrl(checked.parsed);
      if (!kind) {
        continue;
      }
      seenUrls.add(checked.normalizedUrl);

      streams.push({
        id: `ig-media-${String(streams.length + 1)}`,
        platform: "instagram",
        title: defaultTitle,
        sourceUrl: checked.normalizedUrl,
        mediaUrl: checked.normalizedUrl,
        streamKind: kind,
        qualityLabel: kind === "hls-m3u8" ? "HLS Adaptive" : "Direct MP4",
        codecInfo: kind === "hls-m3u8" ? "HLS" : "H.264 / AAC (MP4)",
        sizeBytes: null,
        hasAudio: true,
        drmProtected: drmCheck.isDrm,
        requiresNativeHost: kind === "hls-m3u8",
        recommendedFormat: "best_mp4"
      });
    }

    return {
      platform: "instagram",
      streams,
      drmBlocked: drmCheck.isDrm,
      drmReasons: drmCheck.reasons,
      notes: drmCheck.isDrm ? ["DRM protection detected; stream cannot be downloaded."] : []
    };
  }
};
