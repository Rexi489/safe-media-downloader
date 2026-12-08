import { evaluateDrmSignals } from "../shared/drm-detector.js";
import type { DetectedStream, RawInspectionResult, StreamKind } from "../shared/types.js";
import { validateMediaUrl, type UrlValidationOptions } from "../shared/url-validator.js";
import type { AdapterExtractionResult, MediaAdapter } from "./types.js";

function classifyGenericMediaUrl(url: URL): StreamKind | null {
  const path = url.pathname.toLowerCase();
  if (path.endsWith(".m3u8")) return "hls-m3u8";
  if (path.endsWith(".mp4") || path.endsWith(".m4v")) return "direct-mp4";
  if (path.endsWith(".webm")) return "direct-webm";
  return null;
}

export const genericAdapter: MediaAdapter = {
  name: "generic",

  matches(): boolean {
    return true;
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
    ].filter((u) => u !== "");

    const drmCheck = evaluateDrmSignals(hasMediaKeys, rawCandidates, inspection.drmSignals);
    const title = inspection.pageTitle.trim() || parsedPageUrl.hostname;
    const streams: DetectedStream[] = [];
    const seenUrls = new Set<string>();
    let sawBlobVideo = false;

    for (const candidate of rawCandidates) {
      if (candidate.startsWith("blob:")) {
        sawBlobVideo = true;
        continue;
      }

      const checked = validateMediaUrl(candidate, validationOptions);
      if (!checked.ok || seenUrls.has(checked.normalizedUrl)) {
        continue;
      }

      const kind = classifyGenericMediaUrl(checked.parsed);
      if (!kind) {
        continue;
      }
      seenUrls.add(checked.normalizedUrl);

      const matchingVideo = inspection.videos.find(
        (v) =>
          v.src === candidate ||
          v.currentSrc === candidate ||
          v.sourceUrls.includes(candidate)
      );
      const resolution =
        matchingVideo && matchingVideo.height > 0
          ? `${String(matchingVideo.width)}x${String(matchingVideo.height)}`
          : kind === "hls-m3u8"
            ? "HLS Adaptive"
            : "HTML5 Video";

      streams.push({
        id: `gen-${String(streams.length + 1)}`,
        platform: "generic",
        title,
        sourceUrl: checked.normalizedUrl,
        mediaUrl: checked.normalizedUrl,
        streamKind: kind,
        qualityLabel: resolution,
        codecInfo:
          kind === "hls-m3u8"
            ? "HLS (.m3u8)"
            : kind === "direct-webm"
              ? "WebM (VP8/VP9)"
              : "MP4 (H.264/AAC)",
        sizeBytes: null,
        hasAudio: true,
        drmProtected: drmCheck.isDrm,
        requiresNativeHost: kind === "hls-m3u8",
        recommendedFormat: kind === "direct-webm" ? "best_webm" : "best_mp4"
      });
    }

    // If page uses MSE blob: video and no direct .m3u8/.mp4 resource was exposed, offer native-host page extract
    if (streams.length === 0 && sawBlobVideo) {
      const checkedPage = validateMediaUrl(parsedPageUrl.href, validationOptions);
      if (checkedPage.ok) {
        streams.push({
          id: "gen-mse-page",
          platform: "generic",
          title,
          sourceUrl: checkedPage.normalizedUrl,
          mediaUrl: null,
          streamKind: "page-extract",
          qualityLabel: "MSE Stream (Page)",
          codecInfo: "Native Host Extraction",
          sizeBytes: null,
          hasAudio: true,
          drmProtected: drmCheck.isDrm,
          requiresNativeHost: true,
          recommendedFormat: "best_mp4"
        });
      }
    }

    return {
      platform: "generic",
      streams,
      drmBlocked: drmCheck.isDrm,
      drmReasons: drmCheck.reasons,
      notes: drmCheck.isDrm
        ? ["DRM-protected stream detected; download is blocked."]
        : []
    };
  }
};
