export interface DrmCheckResult {
  isDrm: boolean;
  reasons: string[];
}

const DRM_URL_OR_SIGNAL_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /^skd:\/\//i, reason: "FairPlay skd:// key URI detected" },
  { pattern: /com\.widevine\.alpha/i, reason: "Widevine EME key system detected" },
  { pattern: /com\.microsoft\.playready/i, reason: "PlayReady EME key system detected" },
  { pattern: /com\.apple\.fps/i, reason: "FairPlay Streaming key system detected" },
  { pattern: /edef8ba9-79d6-4ace-a3c8-27dcd51d21ed/i, reason: "Widevine PSSH system UUID detected" },
  { pattern: /9a04f079-9840-4286-ab92-e65be0885f95/i, reason: "PlayReady PSSH system UUID detected" },
  { pattern: /94ce86fb-07ff-4f43-adb8-93d2fa968ca2/i, reason: "FairPlay system UUID detected" }
];

const HLS_DRM_METHOD_REGEX = /METHOD=(SAMPLE-AES|SAMPLE-AES-CTR|SAMPLE-AES-CENC)/i;

/**
 * Inspects HLS (.m3u8) manifest text for DRM protection markers.
 * Standard AES-128 transport encryption with HTTPS keys is allowed;
 * SAMPLE-AES* and Widevine/FairPlay/PlayReady key formats are flagged as DRM.
 */
export function inspectHlsManifestForDrm(manifestText: string): DrmCheckResult {
  const reasons: string[] = [];
  const lines = manifestText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith("#EXT-X-KEY") && !line.startsWith("#EXT-X-SESSION-KEY")) {
      continue;
    }

    const methodMatch = HLS_DRM_METHOD_REGEX.exec(line);
    if (methodMatch) {
      reasons.push(`HLS DRM encryption method detected (${methodMatch[1] ?? "SAMPLE-AES"})`);
    }

    for (const entry of DRM_URL_OR_SIGNAL_PATTERNS) {
      if (entry.pattern.test(line)) {
        reasons.push(entry.reason);
      }
    }
  }

  return {
    isDrm: reasons.length > 0,
    reasons: Array.from(new Set(reasons))
  };
}

/**
 * Evaluates raw signals gathered from the active tab (mediaKeys, manifest URLs, EME signals).
 */
export function evaluateDrmSignals(
  hasMediaKeys: boolean,
  candidateUrls: readonly string[],
  extraSignals: readonly string[]
): DrmCheckResult {
  const reasons: string[] = [];

  if (hasMediaKeys) {
    reasons.push("Active EME MediaKeys session attached to HTMLMediaElement");
  }

  for (const signal of extraSignals) {
    if (signal.trim() !== "") {
      reasons.push(signal.trim());
    }
  }

  for (const url of candidateUrls) {
    for (const entry of DRM_URL_OR_SIGNAL_PATTERNS) {
      if (entry.pattern.test(url)) {
        reasons.push(entry.reason);
      }
    }
  }

  return {
    isDrm: reasons.length > 0,
    reasons: Array.from(new Set(reasons))
  };
}
