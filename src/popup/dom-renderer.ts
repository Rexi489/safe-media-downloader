import {
  ALLOWED_FORMAT_IDS,
  FORMAT_META,
  type DetectedStream,
  type DownloadMode,
  type DownloadStatusSnapshot,
  type FormatId,
  type ProbeFormatEntry
} from "../shared/types.js";

export interface StreamCardCallbacks {
  onDownload: (stream: DetectedStream, formatId: FormatId, mode: DownloadMode) => void;
  onProbe: (stream: DetectedStream) => void;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) {
    return "Size unknown";
  }
  const units = ["B", "KB", "MB", "GB"] as const;
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  const unit = units[unitIdx] ?? "B";
  return `${value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${unit}`;
}

function clearChildren(container: HTMLElement): void {
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
}

function createTextElement<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text: string
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (className) {
    el.className = className;
  }
  el.textContent = text;
  return el;
}

export function renderStatusBanner(
  doc: Document,
  container: HTMLElement,
  status: DownloadStatusSnapshot,
  onCancel?: (requestId: string) => void
): void {
  clearChildren(container);
  if (status.state === "idle") {
    container.hidden = true;
    return;
  }

  container.hidden = false;
  container.className = `status-banner status-${status.state}`;

  const topRow = doc.createElement("div");
  topRow.className = "status-top-row";
  topRow.appendChild(createTextElement(doc, "span", "status-label", status.message));

  if (
    (status.state === "downloading" || status.state === "merging") &&
    status.requestId &&
    onCancel
  ) {
    const cancelBtn = createTextElement(doc, "button", "btn btn-ghost btn-sm", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => {
      onCancel(status.requestId);
    });
    topRow.appendChild(cancelBtn);
  }
  container.appendChild(topRow);

  if (status.progressPercent !== null) {
    const barTrack = doc.createElement("div");
    barTrack.className = "progress-track";
    barTrack.setAttribute("role", "progressbar");
    barTrack.setAttribute("aria-valuemin", "0");
    barTrack.setAttribute("aria-valuemax", "100");
    barTrack.setAttribute("aria-valuenow", String(Math.round(status.progressPercent)));

    const barFill = doc.createElement("div");
    barFill.className = "progress-fill";
    barFill.style.width = `${String(Math.min(100, Math.max(0, status.progressPercent)))}%`;
    barTrack.appendChild(barFill);
    container.appendChild(barTrack);
  }

  if (status.outputFilename) {
    container.appendChild(
      createTextElement(doc, "p", "status-filename", `File: ${status.outputFilename}`)
    );
  }
}

export function renderEmptyOrDrmNotice(
  doc: Document,
  container: HTMLElement,
  title: string,
  detail: string,
  variant: "info" | "warning" | "error"
): void {
  clearChildren(container);
  const box = doc.createElement("div");
  box.className = `notice-box notice-${variant}`;
  box.setAttribute("role", variant === "info" ? "status" : "alert");
  box.appendChild(createTextElement(doc, "h2", "notice-title", title));
  box.appendChild(createTextElement(doc, "p", "notice-detail", detail));
  container.appendChild(box);
}

export function renderStreamList(
  doc: Document,
  container: HTMLElement,
  streams: readonly DetectedStream[],
  probedFormats: readonly ProbeFormatEntry[],
  defaultFormat: FormatId,
  nativeAvailable: boolean,
  callbacks: StreamCardCallbacks
): void {
  clearChildren(container);

  if (streams.length === 0) {
    renderEmptyOrDrmNotice(
      doc,
      container,
      "No streams detected",
      "Play or load a non-DRM video on this tab, then click Rescan.",
      "info"
    );
    return;
  }

  for (const stream of streams) {
    const card = doc.createElement("article");
    card.className = "stream-card";

    const header = doc.createElement("div");
    header.className = "stream-header";
    header.appendChild(createTextElement(doc, "h2", "stream-title", stream.title));

    const badges = doc.createElement("div");
    badges.className = "badge-row";
    badges.appendChild(
      createTextElement(doc, "span", "badge badge-platform", stream.platform.toUpperCase())
    );
    badges.appendChild(
      createTextElement(doc, "span", "badge badge-quality", stream.qualityLabel)
    );
    badges.appendChild(
      createTextElement(doc, "span", "badge badge-codec", stream.codecInfo)
    );
    if (stream.sizeBytes !== null) {
      badges.appendChild(
        createTextElement(doc, "span", "badge badge-size", formatBytes(stream.sizeBytes))
      );
    }
    if (stream.drmProtected) {
      badges.appendChild(
        createTextElement(doc, "span", "badge badge-drm", "DRM BLOCKED")
      );
    }
    header.appendChild(badges);
    card.appendChild(header);

    // Show probed formats summary if available
    if (probedFormats.length > 0 && stream.streamKind === "page-extract") {
      const probeList = doc.createElement("ul");
      probeList.className = "probe-list";
      for (const fmt of probedFormats) {
        const li = doc.createElement("li");
        li.className = "probe-item";
        const text = `${fmt.qualityLabel} • ${fmt.codecInfo} • ${formatBytes(fmt.sizeBytes)}`;
        li.textContent = text;
        probeList.appendChild(li);
      }
      card.appendChild(probeList);
    }

    const controls = doc.createElement("div");
    controls.className = "stream-controls";

    const selectId = `fmt-${stream.id}`;
    const label = createTextElement(doc, "label", "sr-only", "Output format");
    label.setAttribute("for", selectId);
    controls.appendChild(label);

    const select = doc.createElement("select");
    select.id = selectId;
    select.className = "format-select";
    select.disabled = stream.drmProtected;

    for (const fmtId of ALLOWED_FORMAT_IDS) {
      const opt = doc.createElement("option");
      opt.value = fmtId;
      const probed = probedFormats.find((p) => p.formatId === fmtId);
      const baseLabel = FORMAT_META[fmtId].label;
      opt.textContent = probed
        ? `${baseLabel} (${formatBytes(probed.sizeBytes)})`
        : baseLabel;
      if (fmtId === stream.recommendedFormat) {
        opt.selected = true;
      }
      select.appendChild(opt);
    }
    controls.appendChild(select);

    const buttonGroup = doc.createElement("div");
    buttonGroup.className = "action-row";

    if (stream.streamKind === "page-extract") {
      const probeBtn = createTextElement(doc, "button", "btn btn-secondary", "Inspect Qualities");
      probeBtn.type = "button";
      probeBtn.disabled = stream.drmProtected || !nativeAvailable;
      probeBtn.addEventListener("click", () => {
        callbacks.onProbe(stream);
      });
      buttonGroup.appendChild(probeBtn);
    }

    const nativeBtn = createTextElement(
      doc,
      "button",
      "btn btn-primary",
      stream.drmProtected ? "Blocked (DRM)" : "Download (Native Host)"
    );
    nativeBtn.type = "button";
    nativeBtn.disabled = stream.drmProtected || !nativeAvailable;
    nativeBtn.addEventListener("click", () => {
      const chosen = ALLOWED_FORMAT_IDS.includes(select.value as FormatId)
        ? (select.value as FormatId)
        : defaultFormat;
      callbacks.onDownload(stream, chosen, "native");
    });
    buttonGroup.appendChild(nativeBtn);

    if (
      (stream.streamKind === "direct-mp4" || stream.streamKind === "direct-webm") &&
      stream.mediaUrl
    ) {
      const directBtn = createTextElement(doc, "button", "btn btn-secondary", "Direct Save");
      directBtn.type = "button";
      directBtn.disabled = stream.drmProtected;
      directBtn.addEventListener("click", () => {
        const chosen =
          stream.streamKind === "direct-webm" ? "best_webm" : "best_mp4";
        callbacks.onDownload(stream, chosen, "direct");
      });
      buttonGroup.appendChild(directBtn);
    }

    controls.appendChild(buttonGroup);
    card.appendChild(controls);
    container.appendChild(card);
  }
}
