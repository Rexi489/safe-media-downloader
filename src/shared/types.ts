export type FormatId =
  | "best_mp4"
  | "1080p_mp4"
  | "720p_mp4"
  | "480p_mp4"
  | "audio_m4a"
  | "audio_mp3"
  | "best_webm";

export type DownloadMode = "native" | "direct";
export type ThemePreference = "auto" | "light" | "dark";
export type PlatformKind = "youtube" | "twitter" | "instagram" | "generic";
export type StreamKind = "direct-mp4" | "direct-webm" | "hls-m3u8" | "page-extract";

export const ALLOWED_FORMAT_IDS: readonly FormatId[] = [
  "best_mp4",
  "1080p_mp4",
  "720p_mp4",
  "480p_mp4",
  "audio_m4a",
  "audio_mp3",
  "best_webm"
] as const;

export const FORMAT_META: Record<
  FormatId,
  { label: string; ext: ".mp4" | ".webm" | ".m4a" | ".mp3" }
> = {
  best_mp4: { label: "Best Quality (MP4)", ext: ".mp4" },
  "1080p_mp4": { label: "1080p HD (MP4)", ext: ".mp4" },
  "720p_mp4": { label: "720p HD (MP4)", ext: ".mp4" },
  "480p_mp4": { label: "480p SD (MP4)", ext: ".mp4" },
  audio_m4a: { label: "Audio Only (M4A)", ext: ".m4a" },
  audio_mp3: { label: "Audio Only (MP3)", ext: ".mp3" },
  best_webm: { label: "Best Quality (WebM)", ext: ".webm" }
};

export interface ExtensionSettings {
  allowHttp: boolean;
  preferredFormat: FormatId;
  downloadMode: DownloadMode;
  theme: ThemePreference;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  allowHttp: false,
  preferredFormat: "best_mp4",
  downloadMode: "native",
  theme: "auto"
};

export interface RawVideoElementInfo {
  src: string;
  currentSrc: string;
  sourceUrls: string[];
  width: number;
  height: number;
  hasMediaKeys: boolean;
}

export interface RawMetaInfo {
  ogVideo: string | null;
  ogVideoSecure: string | null;
  twitterStream: string | null;
  ogTitle: string | null;
  ogDescription: string | null;
}

export interface RawInspectionResult {
  pageUrl: string;
  pageTitle: string;
  canonicalUrl: string | null;
  meta: RawMetaInfo;
  videos: RawVideoElementInfo[];
  resourceUrls: string[];
  discoveredPostUrls: string[];
  drmSignals: string[];
}

export interface DetectedStream {
  id: string;
  platform: PlatformKind;
  title: string;
  sourceUrl: string;
  mediaUrl: string | null;
  streamKind: StreamKind;
  qualityLabel: string;
  codecInfo: string;
  sizeBytes: number | null;
  hasAudio: boolean;
  drmProtected: boolean;
  requiresNativeHost: boolean;
  recommendedFormat: FormatId;
}

export interface ProbeFormatEntry {
  formatId: FormatId;
  qualityLabel: string;
  codecInfo: string;
  ext: string;
  sizeBytes: number | null;
}

export interface DownloadStatusSnapshot {
  requestId: string;
  tabId: number;
  state: "idle" | "probing" | "downloading" | "merging" | "completed" | "error";
  progressPercent: number | null;
  message: string;
  outputFilename: string | null;
}
