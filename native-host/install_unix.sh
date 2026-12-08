#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_SCRIPT="${SCRIPT_DIR}/host.py"
chmod 755 "${HOST_SCRIPT}"

OS_NAME="$(uname -s)"
if [[ "${OS_NAME}" == "Darwin" ]]; then
  TARGET_DIR="${HOME}/Library/Application Support/Mozilla/NativeMessagingHosts"
else
  TARGET_DIR="${HOME}/.mozilla/native-messaging-hosts"
fi

mkdir -p "${TARGET_DIR}"
MANIFEST_PATH="${TARGET_DIR}/com.safemediadownloader.host.json"

cat > "${MANIFEST_PATH}" <<EOF
{
  "name": "com.safemediadownloader.host",
  "description": "Hardened Native Messaging Host for Safe Media Stream Downloader (yt-dlp + ffmpeg)",
  "path": "${HOST_SCRIPT}",
  "type": "stdio",
  "allowed_extensions": [
    "safe-media-downloader@rexi489.github.io"
  ]
}
EOF

chmod 644 "${MANIFEST_PATH}"
echo "Installed Native Messaging Host manifest to: ${MANIFEST_PATH}"
