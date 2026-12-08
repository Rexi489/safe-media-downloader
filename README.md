<p align="center">
  <img src="./icons/logo.svg" alt="Safe Media Stream Downloader Logo" width="96" height="96" />
</p>

# Safe Media Stream Downloader

**Author:** Rexi489 ([https://github.com/Rexi489](https://github.com/Rexi489))  
**Repository:** [https://github.com/Rexi489/safe-media-downloader](https://github.com/Rexi489/safe-media-downloader)  
**License:** [MIT](./LICENSE)  
**Privacy Policy:** [PRIVACY_POLICY.md](./PRIVACY_POLICY.md)  
**AMO Submission Guide:** [AMO_SUBMISSION.md](./AMO_SUBMISSION.md)  
**Add-on ID:** `safe-media-downloader@rexi489.github.io`

Security-hardened Mozilla Firefox WebExtension (Manifest V3) and optional Python Native Messaging Host for detecting and downloading verified non-DRM HTML5 and HLS media streams.

## Build & Verification

```bash
npm ci
npm run verify
npm run build:amo
```

## Native Host Setup (Windows / Linux / macOS)

Prerequisites: `python` (3.10+), `yt-dlp`, and `ffmpeg` available on `PATH`.

- **Windows (PowerShell):**
  ```powershell
  .\native-host\install_windows.ps1
  ```
- **Linux / macOS:**
  ```bash
  ./native-host/install_unix.sh
  ```

Downloads are saved exclusively under `~/Downloads/SafeMediaDownloader` with sanitized filenames (`Account - Title`).
