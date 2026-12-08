import { evaluateDrmSignals } from "../shared/drm-detector.js";
import type { DetectedStream, RawInspectionResult } from "../shared/types.js";
import { validateMediaUrl, type UrlValidationOptions } from "../shared/url-validator.js";
import type { AdapterExtractionResult, MediaAdapter } from "./types.js";

const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

function isYouTubeHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "youtube.com" ||
    host === "youtu.be" ||
    host === "youtube-nocookie.com" ||
    host.endsWith(".youtube.com") ||
    host.endsWith(".youtube-nocookie.com")
  );
}

export function extractYouTubeVideoId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (host === "youtu.be") {
    const seg = url.pathname.split("/").find(Boolean) ?? "";
    return YOUTUBE_VIDEO_ID_REGEX.test(seg) ? seg : null;
  }

  if (url.pathname === "/watch") {
    const v = url.searchParams.get("v") ?? "";
    return YOUTUBE_VIDEO_ID_REGEX.test(v) ? v : null;
  }

  const parts = url.pathname.split("/").filter(Boolean);
  if (
    parts.length >= 2 &&
    (parts[0] === "shorts" || parts[0] === "live" || parts[0] === "embed")
  ) {
    const candidate = parts[1] ?? "";
    return YOUTUBE_VIDEO_ID_REGEX.test(candidate) ? candidate : null;
  }

  return null;
}

function cleanYouTubeTitle(rawTitle: string): string {
  return rawTitle.replace(/\s*-\s*YouTube\s*$/i, "").trim() || "YouTube Video";
}

export const youtubeAdapter: MediaAdapter = {
  name: "youtube",

  matches(parsedPageUrl: URL): boolean {
    return isYouTubeHost(parsedPageUrl.hostname);
  },

  extract(
    inspection: RawInspectionResult,
    parsedPageUrl: URL,
    validationOptions: UrlValidationOptions
  ): AdapterExtractionResult {
    const hasMediaKeys = inspection.videos.some((v) => v.hasMediaKeys);
    const candidateUrls = [
      ...inspection.resourceUrls,
      ...inspection.videos.flatMap((v) => [v.src, v.currentSrc, ...v.sourceUrls])
    ].filter((u) => u !== "");

    const drmCheck = evaluateDrmSignals(hasMediaKeys, candidateUrls, inspection.drmSignals);
    const videoId = extractYouTubeVideoId(parsedPageUrl);
    const title = cleanYouTubeTitle(inspection.pageTitle);
    const notes: string[] = [];

    if (!videoId) {
      return {
        platform: "youtube",
        streams: [],
        drmBlocked: drmCheck.isDrm,
        drmReasons: drmCheck.reasons,
        notes: ["Open a YouTube watch, Shorts, or live video page to detect streams."]
      };
    }

    const canonicalWatchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const validatedWatch = validateMediaUrl(canonicalWatchUrl, validationOptions);
    if (!validatedWatch.ok) {
      return {
        platform: "youtube",
        streams: [],
        drmBlocked: drmCheck.isDrm,
        drmReasons: drmCheck.reasons,
        notes: [validatedWatch.reason]
      };
    }

    const primaryVideo = inspection.videos[0];
    const resolution =
      primaryVideo && primaryVideo.height > 0
        ? `${String(primaryVideo.width)}x${String(primaryVideo.height)}`
        : "Adaptive (yt-dlp probe)";

    const streams: DetectedStream[] = [
      {
        id: `yt-${videoId}`,
        platform: "youtube",
        title,
        sourceUrl: validatedWatch.normalizedUrl,
        mediaUrl: null,
        streamKind: "page-extract",
        qualityLabel: resolution,
        codecInfo: "Adaptive DASH / Video + Audio Merge",
        sizeBytes: null,
        hasAudio: true,
        drmProtected: drmCheck.isDrm,
        requiresNativeHost: true,
        recommendedFormat: "best_mp4"
      }
    ];

    if (drmCheck.isDrm) {
      notes.push("DRM protection detected; playback/download is blocked by policy.");
    }

    return {
      platform: "youtube",
      streams,
      drmBlocked: drmCheck.isDrm,
      drmReasons: drmCheck.reasons,
      notes
    };
  }
};
