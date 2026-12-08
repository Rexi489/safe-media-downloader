import {
  ALLOWED_FORMAT_IDS,
  type DownloadMode,
  type DownloadStatusSnapshot,
  type ExtensionSettings,
  type FormatId,
  type ProbeFormatEntry,
  type ThemePreference
} from "./types.js";
import { validateMediaUrl } from "./url-validator.js";
import type { WebExtMessageSender } from "./webext.d.ts";

const REQUEST_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_TITLE_LENGTH = 300;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export type ExtensionRequest =
  | { type: "SCAN_ACTIVE_TAB"; tabId: number }
  | { type: "INSPECT_MANUAL_URL"; tabId: number; url: string }
  | { type: "PROBE_STREAMS"; tabId: number; url: string }
  | {
      type: "START_DOWNLOAD";
      tabId: number;
      url: string;
      title: string;
      formatId: FormatId;
      mode: DownloadMode;
    }
  | { type: "GET_STATUS"; tabId: number }
  | { type: "CANCEL_DOWNLOAD"; requestId: string }
  | { type: "CHECK_NATIVE_HOST" }
  | { type: "GET_SETTINGS" }
  | { type: "UPDATE_SETTINGS"; settings: Partial<ExtensionSettings> };

export type NativeHostRequest =
  | { action: "ping"; requestId: string }
  | { action: "probe"; requestId: string; url: string; allowHttp: boolean }
  | {
      action: "download";
      requestId: string;
      url: string;
      title: string;
      formatId: FormatId;
      allowHttp: boolean;
    }
  | { action: "cancel"; requestId: string; targetRequestId: string };

export type NativeErrorCode =
  | "DRM_PROTECTED"
  | "ACCESS_RESTRICTED"
  | "SSRF_BLOCKED"
  | "INVALID_URL"
  | "INVALID_MESSAGE"
  | "TOOL_MISSING"
  | "DOWNLOAD_FAILED"
  | "CANCELLED";

export type NativeHostResponse =
  | {
      type: "pong";
      requestId: string;
      ytDlpAvailable: boolean;
      ffmpegAvailable: boolean;
      version: string;
    }
  | {
      type: "probe_result";
      requestId: string;
      title: string;
      drmProtected: boolean;
      formats: ProbeFormatEntry[];
    }
  | {
      type: "progress";
      requestId: string;
      state: "downloading" | "merging";
      progressPercent: number | null;
      message: string;
      outputFilename: string | null;
    }
  | {
      type: "completed";
      requestId: string;
      outputFilename: string;
      message: string;
    }
  | {
      type: "error";
      requestId: string;
      code: NativeErrorCode;
      message: string;
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    return false;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return false;
    }
  }
  return true;
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).every((k) => allowedSet.has(k));
}

function isValidTabId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;
}

function isValidRequestId(value: unknown): value is string {
  return typeof value === "string" && REQUEST_ID_REGEX.test(value);
}

export function isValidFormatId(value: unknown): value is FormatId {
  return typeof value === "string" && (ALLOWED_FORMAT_IDS as readonly string[]).includes(value);
}

function isValidDownloadMode(value: unknown): value is DownloadMode {
  return value === "native" || value === "direct";
}

function isValidTheme(value: unknown): value is ThemePreference {
  return value === "auto" || value === "light" || value === "dark";
}

/**
 * Verifies that an incoming runtime message originates strictly from this extension.
 */
export function verifyRuntimeSender(
  sender: WebExtMessageSender,
  expectedExtensionId: string,
  expectedExtensionOriginPrefix: string
): boolean {
  if (!expectedExtensionId || sender.id !== expectedExtensionId) {
    return false;
  }
  if (sender.url !== undefined && !sender.url.startsWith(expectedExtensionOriginPrefix)) {
    return false;
  }
  return true;
}

/**
 * Parses and validates an internal extension request against a strict allowlist schema.
 */
export function parseExtensionRequest(
  raw: unknown,
  allowHttp: boolean
): ExtensionRequest | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const type = raw.type;
  if (typeof type !== "string") {
    return null;
  }

  switch (type) {
    case "SCAN_ACTIVE_TAB": {
      if (!hasOnlyKeys(raw, ["type", "tabId"]) || !isValidTabId(raw.tabId)) {
        return null;
      }
      return { type, tabId: raw.tabId };
    }
    case "INSPECT_MANUAL_URL":
    case "PROBE_STREAMS": {
      if (!hasOnlyKeys(raw, ["type", "tabId", "url"]) || !isValidTabId(raw.tabId)) {
        return null;
      }
      if (typeof raw.url !== "string") {
        return null;
      }
      const checked = validateMediaUrl(raw.url, { allowHttp });
      if (!checked.ok) {
        return null;
      }
      return { type, tabId: raw.tabId, url: checked.normalizedUrl };
    }
    case "START_DOWNLOAD": {
      if (
        !hasOnlyKeys(raw, ["type", "tabId", "url", "title", "formatId", "mode"]) ||
        !isValidTabId(raw.tabId) ||
        typeof raw.url !== "string" ||
        typeof raw.title !== "string" ||
        !isValidFormatId(raw.formatId) ||
        !isValidDownloadMode(raw.mode)
      ) {
        return null;
      }
      const checked = validateMediaUrl(raw.url, { allowHttp });
      if (!checked.ok) {
        return null;
      }
      return {
        type,
        tabId: raw.tabId,
        url: checked.normalizedUrl,
        title: raw.title.slice(0, MAX_TITLE_LENGTH),
        formatId: raw.formatId,
        mode: raw.mode
      };
    }
    case "GET_STATUS": {
      if (!hasOnlyKeys(raw, ["type", "tabId"]) || !isValidTabId(raw.tabId)) {
        return null;
      }
      return { type, tabId: raw.tabId };
    }
    case "CANCEL_DOWNLOAD": {
      if (!hasOnlyKeys(raw, ["type", "requestId"]) || !isValidRequestId(raw.requestId)) {
        return null;
      }
      return { type, requestId: raw.requestId };
    }
    case "CHECK_NATIVE_HOST":
    case "GET_SETTINGS": {
      if (!hasOnlyKeys(raw, ["type"])) {
        return null;
      }
      return { type };
    }
    case "UPDATE_SETTINGS": {
      if (!hasOnlyKeys(raw, ["type", "settings"]) || !isPlainObject(raw.settings)) {
        return null;
      }
      const s = raw.settings;
      if (!hasOnlyKeys(s, ["allowHttp", "preferredFormat", "downloadMode", "theme"])) {
        return null;
      }
      const parsedSettings: Partial<ExtensionSettings> = {};
      if ("allowHttp" in s) {
        if (typeof s.allowHttp !== "boolean") return null;
        parsedSettings.allowHttp = s.allowHttp;
      }
      if ("preferredFormat" in s) {
        if (!isValidFormatId(s.preferredFormat)) return null;
        parsedSettings.preferredFormat = s.preferredFormat;
      }
      if ("downloadMode" in s) {
        if (!isValidDownloadMode(s.downloadMode)) return null;
        parsedSettings.downloadMode = s.downloadMode;
      }
      if ("theme" in s) {
        if (!isValidTheme(s.theme)) return null;
        parsedSettings.theme = s.theme;
      }
      return { type, settings: parsedSettings };
    }
    default:
      return null;
  }
}

const VALID_ERROR_CODES = new Set<NativeErrorCode>([
  "DRM_PROTECTED",
  "ACCESS_RESTRICTED",
  "SSRF_BLOCKED",
  "INVALID_URL",
  "INVALID_MESSAGE",
  "TOOL_MISSING",
  "DOWNLOAD_FAILED",
  "CANCELLED"
]);

function parseProbeFormatEntry(raw: unknown): ProbeFormatEntry | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    !isValidFormatId(raw.formatId) ||
    typeof raw.qualityLabel !== "string" ||
    typeof raw.codecInfo !== "string" ||
    typeof raw.ext !== "string"
  ) {
    return null;
  }
  const sizeBytes =
    typeof raw.sizeBytes === "number" && Number.isFinite(raw.sizeBytes) && raw.sizeBytes >= 0
      ? raw.sizeBytes
      : null;

  return {
    formatId: raw.formatId,
    qualityLabel: raw.qualityLabel.slice(0, 64),
    codecInfo: raw.codecInfo.slice(0, 64),
    ext: raw.ext.slice(0, 12),
    sizeBytes
  };
}

/**
 * Validates and normalizes JSON responses received from the Python Native Messaging Host.
 */
export function parseNativeHostResponse(raw: unknown): NativeHostResponse | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (typeof raw.type !== "string" || !isValidRequestId(raw.requestId)) {
    return null;
  }

  switch (raw.type) {
    case "pong": {
      if (
        typeof raw.ytDlpAvailable !== "boolean" ||
        typeof raw.ffmpegAvailable !== "boolean" ||
        typeof raw.version !== "string"
      ) {
        return null;
      }
      return {
        type: "pong",
        requestId: raw.requestId,
        ytDlpAvailable: raw.ytDlpAvailable,
        ffmpegAvailable: raw.ffmpegAvailable,
        version: raw.version.slice(0, 32)
      };
    }
    case "probe_result": {
      if (
        typeof raw.title !== "string" ||
        typeof raw.drmProtected !== "boolean" ||
        !Array.isArray(raw.formats)
      ) {
        return null;
      }
      const formats: ProbeFormatEntry[] = [];
      for (const item of raw.formats.slice(0, 20)) {
        const parsed = parseProbeFormatEntry(item);
        if (parsed) {
          formats.push(parsed);
        }
      }
      return {
        type: "probe_result",
        requestId: raw.requestId,
        title: raw.title.slice(0, MAX_TITLE_LENGTH),
        drmProtected: raw.drmProtected,
        formats
      };
    }
    case "progress": {
      if (
        (raw.state !== "downloading" && raw.state !== "merging") ||
        typeof raw.message !== "string"
      ) {
        return null;
      }
      const pct =
        typeof raw.progressPercent === "number" && Number.isFinite(raw.progressPercent)
          ? Math.min(100, Math.max(0, raw.progressPercent))
          : null;
      const outputFilename =
        typeof raw.outputFilename === "string" ? raw.outputFilename.slice(0, 200) : null;
      return {
        type: "progress",
        requestId: raw.requestId,
        state: raw.state,
        progressPercent: pct,
        message: raw.message.slice(0, 200),
        outputFilename
      };
    }
    case "completed": {
      if (typeof raw.outputFilename !== "string" || typeof raw.message !== "string") {
        return null;
      }
      return {
        type: "completed",
        requestId: raw.requestId,
        outputFilename: raw.outputFilename.slice(0, 200),
        message: raw.message.slice(0, 200)
      };
    }
    case "error": {
      if (
        typeof raw.code !== "string" ||
        !VALID_ERROR_CODES.has(raw.code as NativeErrorCode) ||
        typeof raw.message !== "string"
      ) {
        return null;
      }
      return {
        type: "error",
        requestId: raw.requestId,
        code: raw.code as NativeErrorCode,
        message: raw.message.slice(0, 300)
      };
    }
    default:
      return null;
  }
}

export function createIdleStatus(tabId: number): DownloadStatusSnapshot {
  return {
    requestId: "",
    tabId,
    state: "idle",
    progressPercent: null,
    message: "",
    outputFilename: null
  };
}
