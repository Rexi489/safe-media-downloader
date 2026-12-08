import type { ExtensionRequest } from "../shared/message-schema.js";
import {
  DEFAULT_SETTINGS,
  type DetectedStream,
  type DownloadMode,
  type DownloadStatusSnapshot,
  type ExtensionSettings,
  type FormatId,
  type PlatformKind,
  type ProbeFormatEntry
} from "../shared/types.js";
import { validateMediaUrl } from "../shared/url-validator.js";
import {
  renderEmptyOrDrmNotice,
  renderStatusBanner,
  renderStreamList
} from "./dom-renderer.js";

interface ScanResponse {
  ok: boolean;
  error?: string;
  session?: {
    tabId: number;
    pageUrl: string;
    platform: PlatformKind;
    streams: DetectedStream[];
    drmBlocked: boolean;
    drmReasons: string[];
    notes: string[];
    probedFormats: ProbeFormatEntry[];
    status: DownloadStatusSnapshot;
  };
}

let activeTabId: number | null = null;
let nativeHostAvailable = false;
let currentSettings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let statusPollHandle: ReturnType<typeof setInterval> | null = null;

function requireElement(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el;
}

async function sendRequest<T>(request: ExtensionRequest): Promise<T> {
  return (await browser.runtime.sendMessage(request)) as T;
}

function applyTheme(theme: ExtensionSettings["theme"]): void {
  if (theme === "auto") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", theme);
  }
}

async function checkNativeHost(): Promise<void> {
  const hostBadge = requireElement("hostBadge");
  const res = await sendRequest<{
    ok: boolean;
    response?: { ytDlpAvailable?: boolean; ffmpegAvailable?: boolean };
  }>({ type: "CHECK_NATIVE_HOST" });

  if (res.ok && res.response?.ytDlpAvailable) {
    nativeHostAvailable = true;
    hostBadge.className = "host-badge host-ok";
    hostBadge.textContent = res.response.ffmpegAvailable
      ? "Native Host Ready (yt-dlp + ffmpeg)"
      : "Native Host Ready (yt-dlp only)";
  } else {
    nativeHostAvailable = false;
    hostBadge.className = "host-badge host-missing";
    hostBadge.textContent = "Native Host Offline (Direct MP4 Only)";
  }
}

function stopStatusPolling(): void {
  if (statusPollHandle !== null) {
    clearInterval(statusPollHandle);
    statusPollHandle = null;
  }
}

function handleCancel(reqId: string): void {
  void sendRequest({ type: "CANCEL_DOWNLOAD", requestId: reqId }).then(() => {
    stopStatusPolling();
    void refreshStatus();
  });
}

async function refreshStatus(): Promise<void> {
  if (activeTabId === null) {
    return;
  }
  const statusBanner = requireElement("statusBanner");
  const res = await sendRequest<{ ok: boolean; status?: DownloadStatusSnapshot }>({
    type: "GET_STATUS",
    tabId: activeTabId
  });
  if (!res.ok || !res.status) {
    return;
  }
  renderStatusBanner(document, statusBanner, res.status, handleCancel);

  if (
    res.status.state !== "downloading" &&
    res.status.state !== "merging" &&
    res.status.state !== "probing"
  ) {
    stopStatusPolling();
  }
}

function startStatusPolling(): void {
  stopStatusPolling();
  statusPollHandle = setInterval(() => {
    void refreshStatus();
  }, 500);
}

async function handleDownload(
  stream: DetectedStream,
  formatId: FormatId,
  mode: DownloadMode
): Promise<void> {
  if (activeTabId === null) {
    return;
  }
  const targetUrl =
    mode === "direct" && stream.mediaUrl ? stream.mediaUrl : stream.sourceUrl;

  const res = await sendRequest<{ ok: boolean; error?: string; status?: DownloadStatusSnapshot }>({
    type: "START_DOWNLOAD",
    tabId: activeTabId,
    url: targetUrl,
    title: stream.title,
    formatId,
    mode
  });

  const statusBanner = requireElement("statusBanner");
  if (!res.ok) {
    renderStatusBanner(document, statusBanner, {
      requestId: "",
      tabId: activeTabId,
      state: "error",
      progressPercent: null,
      message: res.error ?? "Failed to start download.",
      outputFilename: null
    });
    return;
  }

  if (res.status) {
    renderStatusBanner(document, statusBanner, res.status, handleCancel);
  }
  startStatusPolling();
}

async function handleProbe(stream: DetectedStream): Promise<void> {
  if (activeTabId === null) {
    return;
  }
  const statusBanner = requireElement("statusBanner");
  renderStatusBanner(document, statusBanner, {
    requestId: "",
    tabId: activeTabId,
    state: "probing",
    progressPercent: null,
    message: "Inspecting available qualities via Native Host...",
    outputFilename: null
  });

  const res = await sendRequest<{
    ok: boolean;
    error?: string;
    session?: ScanResponse["session"];
  }>({
    type: "PROBE_STREAMS",
    tabId: activeTabId,
    url: stream.sourceUrl
  });

  if (!res.ok || !res.session) {
    renderStatusBanner(document, statusBanner, {
      requestId: "",
      tabId: activeTabId,
      state: "error",
      progressPercent: null,
      message: res.error ?? "Stream probe failed.",
      outputFilename: null
    });
    return;
  }

  renderStatusBanner(document, statusBanner, res.session.status, handleCancel);
  renderSession(res.session);
}

function renderSession(session: NonNullable<ScanResponse["session"]>): void {
  const container = requireElement("streamContainer");
  const statusBanner = requireElement("statusBanner");

  renderStatusBanner(document, statusBanner, session.status, handleCancel);

  if (session.drmBlocked) {
    renderEmptyOrDrmNotice(
      document,
      container,
      "DRM Protected Stream Blocked",
      session.drmReasons[0] ??
        "This media stream uses DRM encryption (Widevine/FairPlay/PlayReady) and cannot be downloaded.",
      "error"
    );
    return;
  }

  renderStreamList(
    document,
    container,
    session.streams,
    session.probedFormats,
    currentSettings.preferredFormat,
    nativeHostAvailable,
    {
      onDownload: (stream, formatId, mode) => {
        void handleDownload(stream, formatId, mode);
      },
      onProbe: (stream) => {
        void handleProbe(stream);
      }
    }
  );
}

async function scanActiveTab(): Promise<void> {
  const container = requireElement("streamContainer");
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  if (activeTab?.id === undefined) {
    renderEmptyOrDrmNotice(
      document,
      container,
      "No active tab",
      "Open a web page containing video media and reopen this popup.",
      "warning"
    );
    return;
  }

  activeTabId = activeTab.id;
  const res = await sendRequest<ScanResponse>({
    type: "SCAN_ACTIVE_TAB",
    tabId: activeTabId
  });

  if (!res.ok || !res.session) {
    renderEmptyOrDrmNotice(
      document,
      container,
      "Scan Blocked or Unavailable",
      res.error ?? "Unable to inspect this tab.",
      "warning"
    );
    return;
  }

  renderSession(res.session);
  if (
    res.session.status.state === "downloading" ||
    res.session.status.state === "merging"
  ) {
    startStatusPolling();
  }
}

async function handleManualUrlSubmit(): Promise<void> {
  const input = document.getElementById("manualUrlInput");
  if (!(input instanceof HTMLInputElement)) {
    return;
  }
  const rawUrl = input.value.trim();
  const statusBanner = requireElement("statusBanner");
  const tabId = activeTabId ?? 0;

  const checked = validateMediaUrl(rawUrl, { allowHttp: currentSettings.allowHttp });
  if (!checked.ok) {
    renderStatusBanner(document, statusBanner, {
      requestId: "",
      tabId,
      state: "error",
      progressPercent: null,
      message: checked.reason,
      outputFilename: null
    });
    return;
  }

  renderStatusBanner(document, statusBanner, {
    requestId: "",
    tabId,
    state: "probing",
    progressPercent: null,
    message: "Checking video link...",
    outputFilename: null
  });

  const res = await sendRequest<ScanResponse>({
    type: "INSPECT_MANUAL_URL",
    tabId,
    url: checked.normalizedUrl
  });

  if (!res.ok || !res.session) {
    renderStatusBanner(document, statusBanner, {
      requestId: "",
      tabId,
      state: "error",
      progressPercent: null,
      message: res.error ?? "Could not load video link.",
      outputFilename: null
    });
    if (res.session) {
      renderSession(res.session);
    }
    return;
  }

  renderSession(res.session);
}

async function init(): Promise<void> {
  const settingsRes = await sendRequest<{ ok: boolean; settings?: ExtensionSettings }>({
    type: "GET_SETTINGS"
  });
  if (settingsRes.ok && settingsRes.settings) {
    currentSettings = settingsRes.settings;
    applyTheme(currentSettings.theme);
  }

  requireElement("rescanBtn").addEventListener("click", () => {
    void scanActiveTab();
  });

  requireElement("settingsBtn").addEventListener("click", () => {
    const url = browser.runtime.getURL("src/options/options.html");
    window.open(url, "_blank", "noopener");
  });

  requireElement("manualUrlForm").addEventListener("submit", (event) => {
    event.preventDefault();
    void handleManualUrlSubmit();
  });

  await checkNativeHost();
  await scanActiveTab();
}

window.addEventListener("unload", () => {
  stopStatusPolling();
});

document.addEventListener("DOMContentLoaded", () => {
  void init();
});
