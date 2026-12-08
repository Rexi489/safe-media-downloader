import { extractMediaStreams, selectAdapter } from "../adapters/index.js";
import { inspectHlsManifestForDrm } from "../shared/drm-detector.js";
import { sanitizeFilename } from "../shared/filename-sanitizer.js";
import {
  createIdleStatus,
  parseExtensionRequest,
  verifyRuntimeSender,
  type NativeHostResponse
} from "../shared/message-schema.js";
import {
  DEFAULT_SETTINGS,
  FORMAT_META,
  type DetectedStream,
  type DownloadStatusSnapshot,
  type ExtensionSettings,
  type PlatformKind,
  type ProbeFormatEntry,
  type RawInspectionResult
} from "../shared/types.js";
import { validateMediaUrl } from "../shared/url-validator.js";
import type { WebExtMessageSender } from "../shared/webext.d.ts";
import { NativeHostClient } from "./native-client.js";

interface TabSessionState {
  tabId: number;
  pageUrl: string;
  platform: PlatformKind;
  streams: DetectedStream[];
  drmBlocked: boolean;
  drmReasons: string[];
  notes: string[];
  probedFormats: ProbeFormatEntry[];
  status: DownloadStatusSnapshot;
}

const SETTINGS_STORAGE_KEY = "extensionSettings";
const tabSessions = new Map<number, TabSessionState>();
const browserDownloadMap = new Map<number, { tabId: number; requestId: string; filename: string }>();
const nativeClient = new NativeHostClient();

let cachedSettings: ExtensionSettings | null = null;

function makeRequestId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

async function loadSettings(): Promise<ExtensionSettings> {
  if (cachedSettings) {
    return cachedSettings;
  }
  const stored = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
  const candidate = stored[SETTINGS_STORAGE_KEY];
  if (typeof candidate === "object" && candidate !== null && !Array.isArray(candidate)) {
    const raw = candidate as Record<string, unknown>;
    cachedSettings = {
      allowHttp: typeof raw.allowHttp === "boolean" ? raw.allowHttp : DEFAULT_SETTINGS.allowHttp,
      preferredFormat:
        typeof raw.preferredFormat === "string" && raw.preferredFormat in FORMAT_META
          ? (raw.preferredFormat as ExtensionSettings["preferredFormat"])
          : DEFAULT_SETTINGS.preferredFormat,
      downloadMode:
        raw.downloadMode === "native" || raw.downloadMode === "direct"
          ? raw.downloadMode
          : DEFAULT_SETTINGS.downloadMode,
      theme:
        raw.theme === "auto" || raw.theme === "light" || raw.theme === "dark"
          ? raw.theme
          : DEFAULT_SETTINGS.theme
    };
  } else {
    cachedSettings = { ...DEFAULT_SETTINGS };
  }
  return cachedSettings;
}

async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next: ExtensionSettings = {
    allowHttp: patch.allowHttp ?? current.allowHttp,
    preferredFormat: patch.preferredFormat ?? current.preferredFormat,
    downloadMode: patch.downloadMode ?? current.downloadMode,
    theme: patch.theme ?? current.theme
  };
  cachedSettings = next;
  await browser.storage.local.set({ [SETTINGS_STORAGE_KEY]: next });
  return next;
}

function getOrCreateSession(tabId: number): TabSessionState {
  const existing = tabSessions.get(tabId);
  if (existing) {
    return existing;
  }
  const created: TabSessionState = {
    tabId,
    pageUrl: "",
    platform: "generic",
    streams: [],
    drmBlocked: false,
    drmReasons: [],
    notes: [],
    probedFormats: [],
    status: createIdleStatus(tabId)
  };
  tabSessions.set(tabId, created);
  return created;
}

// If the user explicitly granted optional HTTPS host permission,
// fetch HLS manifest headers safely to inspect #EXT-X-KEY DRM markers.
async function checkHlsDrmIfPermitted(
  hlsUrl: string,
  allowHttp: boolean
): Promise<{ isDrm: boolean; reasons: string[] }> {
  const checked = validateMediaUrl(hlsUrl, { allowHttp });
  if (!checked.ok || checked.parsed.protocol !== "https:") {
    return { isDrm: false, reasons: [] };
  }
  try {
    const hasPermission = await browser.permissions.contains({ origins: ["https://*/*"] });
    if (!hasPermission) {
      return { isDrm: false, reasons: [] };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, 4000);
    const response = await fetch(checked.normalizedUrl, {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!response.ok) {
      return { isDrm: false, reasons: [] };
    }
    const text = (await response.text()).slice(0, 65_536);
    return inspectHlsManifestForDrm(text);
  } catch {
    return { isDrm: false, reasons: [] };
  }
}

async function handleScanActiveTab(tabId: number, settings: ExtensionSettings): Promise<unknown> {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs.find((t) => t.id === tabId) ?? tabs[0];
  if (activeTab?.id !== tabId || !activeTab.url) {
    return {
      ok: false,
      error: "Active tab URL is unavailable. Click the extension icon on a web page."
    };
  }

  const pageCheck = validateMediaUrl(activeTab.url, { allowHttp: settings.allowHttp });
  if (!pageCheck.ok) {
    return {
      ok: false,
      error: `Blocked unsafe or unsupported page URL: ${pageCheck.reason}`
    };
  }

  const injections = await browser.scripting.executeScript<RawInspectionResult>({
    target: { tabId, allFrames: false },
    files: ["dist/inspector.js"],
    world: "ISOLATED"
  });

  const inspection = injections[0]?.result;
  if (!inspection) {
    return {
      ok: false,
      error: "Could not inspect the active tab DOM."
    };
  }

  const extracted = extractMediaStreams(inspection, pageCheck.parsed, {
    allowHttp: settings.allowHttp
  });

  // Optional HLS manifest DRM inspection if user granted optional host permission
  let drmBlocked = extracted.drmBlocked;
  const drmReasons = [...extracted.drmReasons];
  const streams = extracted.streams;

  if (!drmBlocked) {
    for (const stream of streams) {
      if (stream.streamKind === "hls-m3u8" && stream.mediaUrl) {
        const hlsDrm = await checkHlsDrmIfPermitted(stream.mediaUrl, settings.allowHttp);
        if (hlsDrm.isDrm) {
          drmBlocked = true;
          stream.drmProtected = true;
          drmReasons.push(...hlsDrm.reasons);
        }
      }
    }
  }

  const session = getOrCreateSession(tabId);
  session.pageUrl = pageCheck.normalizedUrl;
  session.platform = extracted.platform;
  session.streams = streams;
  session.drmBlocked = drmBlocked;
  session.drmReasons = Array.from(new Set(drmReasons));
  session.notes = extracted.notes;
  session.probedFormats = [];

  return {
    ok: true,
    session
  };
}

async function handleProbeStreams(
  tabId: number,
  url: string,
  settings: ExtensionSettings
): Promise<unknown> {
  const session = getOrCreateSession(tabId);
  if (session.drmBlocked) {
    return {
      ok: false,
      code: "DRM_PROTECTED",
      error: "DRM-protected stream detected; probing and downloading are disabled."
    };
  }

  const requestId = makeRequestId("probe");
  session.status = {
    requestId,
    tabId,
    state: "probing",
    progressPercent: null,
    message: "Inspecting available stream qualities via Native Host...",
    outputFilename: null
  };

  const response = await nativeClient.sendOneShot({
    action: "probe",
    requestId,
    url,
    allowHttp: settings.allowHttp
  });

  if (response.type === "error") {
    if (response.code === "DRM_PROTECTED") {
      session.drmBlocked = true;
      session.drmReasons = [response.message];
    }
    session.status = {
      requestId,
      tabId,
      state: "error",
      progressPercent: null,
      message: response.message,
      outputFilename: null
    };
    return { ok: false, code: response.code, error: response.message, session };
  }

  if (response.type === "probe_result") {
    if (response.drmProtected) {
      session.drmBlocked = true;
      session.drmReasons = ["Stream reports DRM protection."];
      session.status = {
        requestId,
        tabId,
        state: "error",
        progressPercent: null,
        message: "DRM-protected content is not supported.",
        outputFilename: null
      };
      return {
        ok: false,
        code: "DRM_PROTECTED",
        error: "DRM-protected content is not supported.",
        session
      };
    }

    session.probedFormats = response.formats;
    session.status = createIdleStatus(tabId);
    return {
      ok: true,
      title: response.title,
      formats: response.formats,
      session
    };
  }

  return { ok: false, error: "Unexpected response from native host." };
}

function buildManualFallbackTitle(parsed: URL, platform: PlatformKind): string {
  const pathPart = parsed.pathname.split("/").filter(Boolean).slice(-2).join("_");
  if (platform === "twitter") {
    return "X Post Video";
  }
  if (platform === "instagram") {
    return "Instagram Video";
  }
  if (platform === "youtube") {
    const v = parsed.searchParams.get("v");
    return v ? `YouTube Video (${v})` : "YouTube Video";
  }
  return pathPart || parsed.hostname;
}

async function handleInspectManualUrl(
  tabId: number,
  rawUrl: string,
  settings: ExtensionSettings
): Promise<unknown> {
  const checked = validateMediaUrl(rawUrl, { allowHttp: settings.allowHttp });
  if (!checked.ok) {
    return { ok: false, error: checked.reason };
  }

  const adapter = selectAdapter(checked.parsed);
  const fallbackTitle = buildManualFallbackTitle(checked.parsed, adapter.name);
  const syntheticInspection: RawInspectionResult = {
    pageUrl: checked.normalizedUrl,
    pageTitle: fallbackTitle,
    canonicalUrl: checked.normalizedUrl,
    meta: {
      ogVideo: null,
      ogVideoSecure: null,
      twitterStream: null,
      ogTitle: null,
      ogDescription: null
    },
    videos: [],
    resourceUrls: [checked.normalizedUrl],
    discoveredPostUrls: [checked.normalizedUrl],
    drmSignals: []
  };

  const extracted = adapter.extract(syntheticInspection, checked.parsed, {
    allowHttp: settings.allowHttp
  });

  const streams: DetectedStream[] =
    extracted.streams.length > 0
      ? extracted.streams
      : [
          {
            id: "manual-1",
            platform: extracted.platform,
            title: fallbackTitle,
            sourceUrl: checked.normalizedUrl,
            mediaUrl: null,
            streamKind: "page-extract",
            qualityLabel: "Manual URL (yt-dlp)",
            codecInfo: "Best MP4 / HLS Merge",
            sizeBytes: null,
            hasAudio: true,
            drmProtected: extracted.drmBlocked,
            requiresNativeHost: true,
            recommendedFormat: settings.preferredFormat
          }
        ];

  const session = getOrCreateSession(tabId);
  session.pageUrl = checked.normalizedUrl;
  session.platform = extracted.platform;
  session.streams = streams;
  session.drmBlocked = extracted.drmBlocked;
  session.drmReasons = [...extracted.drmReasons];
  session.notes = extracted.notes;
  session.probedFormats = [];

  if (session.drmBlocked) {
    return {
      ok: false,
      code: "DRM_PROTECTED",
      error: session.drmReasons[0] ?? "DRM-protected stream detected.",
      session
    };
  }

  const primaryStream = streams[0];
  if (!primaryStream) {
    return { ok: true, session };
  }

  // Enrich title, formats, and DRM verification via Native Host when available
  const requestId = makeRequestId("manual");
  session.status = {
    requestId,
    tabId,
    state: "probing",
    progressPercent: null,
    message: "Checking video link via Native Host...",
    outputFilename: null
  };

  const probeRes = await nativeClient.sendOneShot({
    action: "probe",
    requestId,
    url: primaryStream.sourceUrl,
    allowHttp: settings.allowHttp
  });

  if (probeRes.type === "probe_result") {
    if (probeRes.drmProtected) {
      session.drmBlocked = true;
      session.drmReasons = ["Stream reports DRM protection."];
      session.status = {
        requestId,
        tabId,
        state: "error",
        progressPercent: null,
        message: "DRM-protected content is not supported.",
        outputFilename: null
      };
      return { ok: false, code: "DRM_PROTECTED", error: "DRM-protected content is not supported.", session };
    }
    primaryStream.title = probeRes.title || primaryStream.title;
    session.probedFormats = probeRes.formats;
    session.status = createIdleStatus(tabId);
    return { ok: true, session };
  }

  if (probeRes.type === "error") {
    if (probeRes.code === "DRM_PROTECTED") {
      session.drmBlocked = true;
      session.drmReasons = [probeRes.message];
    }
    session.status = {
      requestId,
      tabId,
      state: "error",
      progressPercent: null,
      message: probeRes.message,
      outputFilename: null
    };
    return { ok: true, session };
  }

  session.status = createIdleStatus(tabId);
  return { ok: true, session };
}

async function handleStartDownload(
  tabId: number,
  url: string,
  title: string,
  formatId: ExtensionSettings["preferredFormat"],
  mode: ExtensionSettings["downloadMode"],
  settings: ExtensionSettings
): Promise<unknown> {
  const session = getOrCreateSession(tabId);
  if (session.drmBlocked) {
    return {
      ok: false,
      error: "DRM-protected stream detected. Downloading DRM-protected media is forbidden."
    };
  }

  const checkedUrl = validateMediaUrl(url, { allowHttp: settings.allowHttp });
  if (!checkedUrl.ok) {
    return { ok: false, error: checkedUrl.reason };
  }

  const formatMeta = FORMAT_META[formatId];
  const safeFilename = sanitizeFilename(title, formatMeta.ext);
  const requestId = makeRequestId("dl");

  if (mode === "direct") {
    const lowerPath = checkedUrl.parsed.pathname.toLowerCase();
    if (!lowerPath.endsWith(".mp4") && !lowerPath.endsWith(".webm") && !lowerPath.endsWith(".m4a")) {
      return {
        ok: false,
        error: "Direct browser download supports direct .mp4/.webm/.m4a URLs only; use Native Host for adaptive or HLS streams."
      };
    }

    session.status = {
      requestId,
      tabId,
      state: "downloading",
      progressPercent: null,
      message: `Downloading ${safeFilename} via Firefox Downloads...`,
      outputFilename: safeFilename
    };

    const downloadId = await browser.downloads.download({
      url: checkedUrl.normalizedUrl,
      filename: safeFilename,
      saveAs: false,
      conflictAction: "uniquify"
    });

    browserDownloadMap.set(downloadId, { tabId, requestId, filename: safeFilename });
    return { ok: true, requestId, status: session.status };
  }

  session.status = {
    requestId,
    tabId,
    state: "downloading",
    progressPercent: 0,
    message: "Starting Native Host download...",
    outputFilename: safeFilename
  };

  nativeClient.startDownloadStream(
    {
      action: "download",
      requestId,
      url: checkedUrl.normalizedUrl,
      title: safeFilename,
      formatId,
      allowHttp: settings.allowHttp
    },
    (event: NativeHostResponse) => {
      const targetSession = tabSessions.get(tabId);
      if (!targetSession) {
        return;
      }
      if (event.type === "progress") {
        targetSession.status = {
          requestId,
          tabId,
          state: event.state,
          progressPercent: event.progressPercent,
          message: event.message,
          outputFilename: event.outputFilename ?? safeFilename
        };
      } else if (event.type === "completed") {
        targetSession.status = {
          requestId,
          tabId,
          state: "completed",
          progressPercent: 100,
          message: event.message,
          outputFilename: event.outputFilename
        };
      } else if (event.type === "error") {
        if (event.code === "DRM_PROTECTED") {
          targetSession.drmBlocked = true;
          targetSession.drmReasons = [event.message];
        }
        targetSession.status = {
          requestId,
          tabId,
          state: "error",
          progressPercent: null,
          message: event.message,
          outputFilename: null
        };
      }
    }
  );

  return { ok: true, requestId, status: session.status };
}

browser.downloads.onChanged.addListener((delta) => {
  const tracked = browserDownloadMap.get(delta.id);
  if (!tracked) {
    return;
  }
  const session = tabSessions.get(tracked.tabId);
  if (delta.state?.current === "complete") {
    if (session) {
      session.status = {
        requestId: tracked.requestId,
        tabId: tracked.tabId,
        state: "completed",
        progressPercent: 100,
        message: "Download completed via Firefox Downloads.",
        outputFilename: tracked.filename
      };
    }
    browserDownloadMap.delete(delta.id);
  } else if (delta.state?.current === "interrupted") {
    if (session) {
      session.status = {
        requestId: tracked.requestId,
        tabId: tracked.tabId,
        state: "error",
        progressPercent: null,
        message: `Browser download interrupted (${delta.error?.current ?? "unknown error"}).`,
        outputFilename: null
      };
    }
    browserDownloadMap.delete(delta.id);
  }
});

// Clear in-memory transient stream metadata immediately when tab closes or navigates
browser.tabs.onRemoved.addListener((tabId) => {
  tabSessions.delete(tabId);
});

browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading" || changeInfo.url !== undefined) {
    const existing = tabSessions.get(tabId);
    if (existing && existing.status.state !== "downloading" && existing.status.state !== "merging") {
      tabSessions.delete(tabId);
    }
  }
});

browser.runtime.onMessage.addListener(
  (message: unknown, sender: WebExtMessageSender): Promise<unknown> => {
    const expectedOriginPrefix = browser.runtime.getURL("");
    if (!verifyRuntimeSender(sender, browser.runtime.id, expectedOriginPrefix)) {
      return Promise.resolve({ ok: false, error: "Unauthorized message sender." });
    }

    return (async (): Promise<unknown> => {
      const settings = await loadSettings();
      const request = parseExtensionRequest(message, settings.allowHttp);
      if (!request) {
        return { ok: false, error: "Invalid message schema or blocked URL." };
      }

      switch (request.type) {
        case "GET_SETTINGS":
          return { ok: true, settings };
        case "UPDATE_SETTINGS": {
          const updated = await saveSettings(request.settings);
          return { ok: true, settings: updated };
        }
        case "CHECK_NATIVE_HOST": {
          const pong = await nativeClient.sendOneShot(
            { action: "ping", requestId: makeRequestId("ping") },
            5000
          );
          return { ok: pong.type === "pong", response: pong };
        }
        case "SCAN_ACTIVE_TAB":
          return handleScanActiveTab(request.tabId, settings);
        case "INSPECT_MANUAL_URL":
          return handleInspectManualUrl(request.tabId, request.url, settings);
        case "PROBE_STREAMS":
          return handleProbeStreams(request.tabId, request.url, settings);
        case "START_DOWNLOAD":
          return handleStartDownload(
            request.tabId,
            request.url,
            request.title,
            request.formatId,
            request.mode,
            settings
          );
        case "GET_STATUS": {
          const session = tabSessions.get(request.tabId);
          return {
            ok: true,
            status: session?.status ?? createIdleStatus(request.tabId)
          };
        }
        case "CANCEL_DOWNLOAD": {
          const cancelled = nativeClient.cancelActiveDownload(request.requestId);
          if (cancelled) {
            for (const session of tabSessions.values()) {
              if (session.status.requestId === request.requestId) {
                session.status = {
                  ...session.status,
                  state: "error",
                  progressPercent: null,
                  message: "Download cancelled by user."
                };
              }
            }
          }
          return { ok: cancelled };
        }
      }
    })();
  }
);
