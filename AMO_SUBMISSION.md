# Mozilla Add-ons (AMO) Public Submission Guide

Use this document when submitting **Safe Media Stream Downloader** (`safe-media-downloader@rexi489.github.io`) for **Listed (Public)** distribution on [Mozilla Add-ons Developer Hub](https://addons.mozilla.org/developers/).

---

## 1. Ready Upload Archives (in `release/`)
Run `npm run build:amo` (already generated in `release/`):
1. **Extension Package (Step 1 — Upload Add-on):**  
   `release/safe_media_stream_downloader-1.0.0.zip` (passed `web-ext lint` with **0 errors, 0 warnings, 0 notices**).
2. **Source Code Archive (Step 2 — "Does your add-on require source code submission?" -> Yes):**  
   `release/safe-media-downloader-source-1.0.0.zip`  
   *(Contains `src/`, `icons/`, `native-host/`, `tests/`, `manifest.json`, `package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `build.mjs`, `README.md`, `LICENSE`, `PRIVACY_POLICY.md`, `AMO_SUBMISSION.md`.)*

---

## 2. Listing Metadata Fields
- **Name:** `Safe Media Stream Downloader`
- **Add-on ID:** `safe-media-downloader@rexi489.github.io`
- **Author / Developer:** `Rexi489`
- **Homepage / Support URL:** `https://github.com/Rexi489/safe-media-downloader`
- **Privacy Policy URL (optional public link):** `https://github.com/Rexi489/safe-media-downloader/blob/main/PRIVACY_POLICY.md`
- **License:** `MIT` (see `LICENSE`)
- **Categories:** `Download Management` / `Other`
- **Data Collection (`manifest.json`):** `browser_specific_settings.gecko.data_collection_permissions.required: ["none"]`

### Summary (Max 250 chars)
> Security-hardened MV3 media stream detector and downloader for verified non-DRM HTML5 and HLS streams using Firefox Downloads or a local Native Messaging host.

### Description (AMO Store Listing)
> **Safe Media Stream Downloader** detects non-DRM HTML5 (`<video>`, `.mp4`, `.webm`) and HLS (`.m3u8`) media streams on your active tab and downloads them cleanly with strict security protections.
>
> **Key Features**
> - **Least Privilege (MV3):** Uses `activeTab` and on-demand isolated `scripting` only when you click the toolbar button—no `<all_urls>` install permissions, no `tabs` permission, and no persistent background content scripts.
> - **Direct Browser Fallback & Optional Local Native Host:** Save direct `.mp4`/`.webm`/`.m4a` streams through `browser.downloads`, or connect to the open-source Python Native Messaging Host (`yt-dlp` + `ffmpeg`, installed separately by the user from GitHub) for adaptive HLS/DASH stream merging and manual link checking.
> - **AppSec Hardening:** Strict CSP (`script-src 'self'; object-src 'none'; base-uri 'none';`), `textContent`-only DOM rendering, SSRF/private-IP URL filtering, filename traversal sanitization, and automatic DRM detection/blocking (Widevine, FairPlay, PlayReady, EME).
> - **Zero Telemetry & Zero History:** No browsing history, visited URLs, or telemetry are ever logged or transmitted.
>
> **Optional Native Host Companion Setup**
> Adaptive stream probing/merging requires installing the companion Python Native Messaging Host (`native-host/`) along with `yt-dlp` and `ffmpeg` locally on your system. Instructions are included in the repository README.

---

## 3. Privacy Policy (Paste into AMO Privacy Policy Field or Link to GitHub `PRIVACY_POLICY.md`)
Copy the full contents of [`PRIVACY_POLICY.md`](./PRIVACY_POLICY.md).

---

## 4. Notes to Reviewers (Paste into AMO "Notes for Reviewers")
```text
Hello Mozilla Review Team,

1. Build Instructions (Source Code Verification)
The extension is written in strict TypeScript (src/) and bundled into unminified, non-obfuscated JavaScript (dist/) using esbuild (minify: false, keepNames: true).

Environment used:
- Node.js v24.12.0 / npm 11.6.2 (any Node >= 20 LTS works)

Exact reproducible build commands from the uploaded source archive:
  npm ci
  npm run build
  npm run typecheck
  npm run lint
  npm test
  npm run lint:addon

This produces dist/background.js, dist/popup.js, dist/options.js, and dist/inspector.js matching the submitted extension package.

2. Least-Privilege & Security Architecture
- No <all_urls>, no `tabs` permission, and no persistent `content_scripts`.
- `activeTab` + `scripting` runs `dist/inspector.js` strictly on-demand in `world: "ISOLATED"` only when the user opens the popup.
- `optional_host_permissions` ("https://*/*") is never requested at install time; it is only requested if the user explicitly clicks "Grant Optional Permission" in Settings to inspect cross-origin `.m3u8` manifests for `#EXT-X-KEY` DRM markers.
- `storage` stores only user UI preferences (`allowHttp`, `preferredFormat`, `downloadMode`, `theme`). No URLs or browsing history are stored; in-memory tab data is purged on `tabs.onRemoved` and `tabs.onUpdated`.
- `nativeMessaging` connects to `com.safemediadownloader.host` (companion Python host in `native-host/` of the source archive) only when the user triggers Probe / Check Link / Native Download. Without the native host installed, direct `.mp4`/`.webm`/`.m4a` links still download via `browser.downloads`.
- DRM streams (EME MediaKeys, SAMPLE-AES*, Widevine/PlayReady/FairPlay) and paywalled/restricted streams are explicitly blocked and never circumvented.

3. Test Verification Notes
- Unit & security test suites (`vitest` 28 tests, `python unittest` 17 tests) and `web-ext lint` (0 errors, 0 warnings) are included in the source archive.
```

---

## 5. AMO Policy Caution Note for Public Listing
- Keep store titles, icons, screenshots, and listing descriptions focused on **general non-DRM HTML5/HLS media and local Native Messaging workflow** rather than branding around YouTube downloading, as AMO public review enforces third-party Terms of Service restrictions strictly on YouTube-branded downloaders.
