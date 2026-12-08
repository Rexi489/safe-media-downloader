# Privacy Policy — Safe Media Stream Downloader

**Effective Date:** December 8, 2026  
**Author / Developer:** Rexi489 ([https://github.com/Rexi489](https://github.com/Rexi489))  
**Add-on ID:** `safe-media-downloader@rexi489.github.io`  

---

## 1. Overview
**Safe Media Stream Downloader** is designed around strict least-privilege and local-only operation. The extension **does not collect, store, transmit, sell, or share any personal data, browsing history, or telemetry**.

## 2. Data We Do NOT Collect
- **No browsing history:** The extension does not read background tabs (`tabs` permission is not requested) and never persists visited URLs or media history. Any detected stream list for the active tab is held exclusively in volatile RAM and cleared automatically when the tab closes or navigates.
- **No telemetry or analytics:** The extension contains zero analytics SDKs, crash reporters, remote tracking pixels, or external update servers.
- **No external network requests by the extension:** Except when you explicitly grant the optional `https://*/*` host permission to pre-check an HLS (`.m3u8`) playlist for DRM tags (`credentials: "omit"`), the extension itself makes no outbound HTTP requests.

## 3. Local Data Stored (`browser.storage.local`)
Only your explicit extension preferences are stored locally in Firefox storage:
- `allowHttp` (boolean, default `false` — enforces HTTPS-only URLs by default)
- `preferredFormat` (quality/container selection, default `best_mp4`)
- `downloadMode` (`native` or `direct`)
- `theme` (`auto`, `light`, or `dark`)

You can clear these preferences at any time by removing the extension or clearing extension storage in Firefox.

## 4. Permissions Explanation
- **`activeTab` & `scripting`:** Used only when you click the toolbar button to inspect the currently active tab in an isolated content script (`world: "ISOLATED"`). No persistent content scripts are injected across websites.
- **`downloads`:** Used when you initiate a direct browser save for verified `.mp4`, `.webm`, or `.m4a` URLs.
- **`storage`:** Stores only the four user preference keys listed in Section 3.
- **`nativeMessaging`:** Used solely when you trigger an inspection or download via your own locally installed Native Messaging Host (`com.safemediadownloader.host`). Only the user-selected URL, sanitized title, and format identifier are passed over standard local stdio to your own device; nothing leaves your computer to third-party extension servers.
- **`optional_host_permissions` (`https://*/*`):** Not requested at installation. Granted only if you explicitly enable it in Settings to inspect cross-origin `.m3u8` manifests for DRM markers prior to download.

## 5. Security & Content Boundaries
- All URLs are validated strictly (blocking `file://`, `javascript:`, `data:`, `about:`, `chrome:`, `moz-extension:`, localhost, and private/SSRF IP ranges).
- Filenames are sanitized against path traversal and OS reserved names.
- DRM-protected streams (Widevine, FairPlay, PlayReady, EME `MediaKeys`, `SAMPLE-AES*`) and unauthorized/paywalled content are detected and blocked rather than circumvented.

## 6. Contact
For privacy questions, bug reports, or source code verification, contact **Rexi489** via GitHub:  
[https://github.com/Rexi489/safe-media-downloader](https://github.com/Rexi489/safe-media-downloader)
