import { evaluateDrmSignals } from "../shared/drm-detector.js";
import type { DetectedStream, RawInspectionResult, StreamKind } from "../shared/types.js";
import { validateMediaUrl, type UrlValidationOptions } from "../shared/url-validator.js";
import type { AdapterExtractionResult, MediaAdapter } from "./types.js";

const STATUS_ID_REGEX = /^[0-9]{1,24}$/;
const RESOLUTION_IN_PATH_REGEX = /\/(\d{2,4}x\d{2,4})\//;

function isTwitterHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "x.com" ||
    host === "twitter.com" ||
    host.endsWith(".x.com") ||
    host.endsWith(".twitter.com")
  );
}

export function extractCanonicalTwitterStatusUrl(
  url: URL,
  validationOptions: UrlValidationOptions
): { url: string; statusId: string } | null {
  if (!isTwitterHost(url.hostname)) {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const user = parts[0] ?? "";
  const marker = parts[1] ?? "";
  const statusId = parts[2] ?? "";
  if (marker !== "status" || user === "" || !STATUS_ID_REGEX.test(statusId)) {
    return null;
  }
  const canonical = `https://x.com/${user}/status/${statusId}`;
  const checked = validateMediaUrl(canonical, validationOptions);
  if (!checked.ok) {
    return null;
  }
  return { url: checked.normalizedUrl, statusId };
}

function classifyTwitterMediaUrl(url: URL): StreamKind | null {
  const path = url.pathname.toLowerCase();
  if (path.endsWith(".m3u8")) return "hls-m3u8";
  if (path.endsWith(".mp4")) return "direct-mp4";
  if (path.endsWith(".webm")) return "direct-webm";
  return null;
}

const GENERIC_TWITTER_TITLES = new Set([
  "",
  "x",
  "twitter",
  "home",
  "explore",
  "x post video"
]);

function stripTwitterSuffix(raw: string): string {
  return raw
    .replace(/\s*\/\s*X\s*$/i, "")
    .replace(/\s*\/\s*Twitter\s*$/i, "")
    .replace(/\s*on X:\s*/i, " - ")
    .trim();
}

function resolveTwitterTitle(inspection: RawInspectionResult): string {
  const candidates = [
    stripTwitterSuffix(inspection.pageTitle),
    stripTwitterSuffix(inspection.meta.ogTitle ?? ""),
    stripTwitterSuffix(inspection.meta.ogDescription ?? "")
  ];

  for (const candidate of candidates) {
    if (!GENERIC_TWITTER_TITLES.has(candidate.toLowerCase())) {
      return candidate.slice(0, 120).trim();
    }
  }

  return "X Post Video";
}

export const twitterAdapter: MediaAdapter = {
  name: "twitter",

  matches(parsedPageUrl: URL): boolean {
    return isTwitterHost(parsedPageUrl.hostname);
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
      inspection.meta.twitterStream ?? "",
      ...inspection.videos.flatMap((v) => [v.src, v.currentSrc, ...v.sourceUrls]),
      ...inspection.resourceUrls
    ].filter((u) => u !== "" && !u.startsWith("blob:"));

    const drmCheck = evaluateDrmSignals(hasMediaKeys, rawCandidates, inspection.drmSignals);
    const defaultTitle = resolveTwitterTitle(inspection);
    const streams: DetectedStream[] = [];
    const seenUrls = new Set<string>();

    // Collect canonical tweet status permalinks from the page URL or visible video articles on feed
    const statusUrls: { url: string; statusId: string }[] = [];
    const pageStatus = extractCanonicalTwitterStatusUrl(parsedPageUrl, validationOptions);
    if (pageStatus) {
      statusUrls.push(pageStatus);
    }
    for (const postUrl of inspection.discoveredPostUrls) {
      const checked = validateMediaUrl(postUrl, validationOptions);
      if (!checked.ok) {
        continue;
      }
      const parsedPost = extractCanonicalTwitterStatusUrl(checked.parsed, validationOptions);
      if (parsedPost && !statusUrls.some((s) => s.url === parsedPost.url)) {
        statusUrls.push(parsedPost);
      }
    }

    for (const status of statusUrls) {
      seenUrls.add(status.url);
      streams.push({
        id: `tw-status-${status.statusId}`,
        platform: "twitter",
        title: defaultTitle,
        sourceUrl: status.url,
        mediaUrl: null,
        streamKind: "page-extract",
        qualityLabel: "Post Video (yt-dlp)",
        codecInfo: "Best MP4 / HLS Merge",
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
      const kind = classifyTwitterMediaUrl(checked.parsed);
      if (!kind) {
        continue;
      }
      seenUrls.add(checked.normalizedUrl);

      const resMatch = RESOLUTION_IN_PATH_REGEX.exec(checked.parsed.pathname);
      const qualityLabel = resMatch?.[1] ?? (kind === "hls-m3u8" ? "HLS Adaptive" : "Direct MP4");
      const requiresNativeHost = kind === "hls-m3u8";

      streams.push({
        id: `tw-${String(streams.length + 1)}`,
        platform: "twitter",
        title: defaultTitle,
        sourceUrl: checked.normalizedUrl,
        mediaUrl: checked.normalizedUrl,
        streamKind: kind,
        qualityLabel,
        codecInfo: kind === "hls-m3u8" ? "HLS (MPEG-TS / fMP4)" : "H.264 / AAC (MP4)",
        sizeBytes: null,
        hasAudio: true,
        drmProtected: drmCheck.isDrm,
        requiresNativeHost,
        recommendedFormat: "best_mp4"
      });
    }

    const notes: string[] = [];
    if (drmCheck.isDrm) {
      notes.push("DRM protection detected; stream cannot be downloaded.");
    } else if (streams.length === 0) {
      notes.push(
        "Open a tweet/status page or paste the post link above (Copy link to post) to inspect with Native Host."
      );
    }

    return {
      platform: "twitter",
      streams,
      drmBlocked: drmCheck.isDrm,
      drmReasons: drmCheck.reasons,
      notes
    };
  }
};
