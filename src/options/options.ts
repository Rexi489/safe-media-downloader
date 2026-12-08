import type { ExtensionRequest } from "../shared/message-schema.js";
import { ALLOWED_FORMAT_IDS, type ExtensionSettings, type FormatId } from "../shared/types.js";

function requireEl(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing element #${id}`);
  }
  return el;
}

function requireSelect(id: string): HTMLSelectElement {
  const el = requireEl(id);
  if (!(el instanceof HTMLSelectElement)) {
    throw new Error(`Expected <select> for #${id}`);
  }
  return el;
}

function requireInput(id: string): HTMLInputElement {
  const el = requireEl(id);
  if (!(el instanceof HTMLInputElement)) {
    throw new Error(`Expected <input> for #${id}`);
  }
  return el;
}

async function sendRequest(req: ExtensionRequest): Promise<unknown> {
  return browser.runtime.sendMessage(req);
}

async function refreshHostPermissionUi(): Promise<void> {
  const btn = requireEl("toggleHostPermBtn");
  const status = requireEl("hostPermStatus");
  const granted = await browser.permissions.contains({ origins: ["https://*/*"] });
  btn.textContent = granted ? "Revoke Optional Permission" : "Grant Optional Permission";
  status.textContent = granted
    ? "Granted (cross-origin HLS DRM pre-check enabled)"
    : "Not granted (minimal activeTab-only mode)";
}

async function init(): Promise<void> {
  const formatSelect = requireSelect("preferredFormat");
  const themeSelect = requireSelect("theme");
  const allowHttpCheckbox = requireInput("allowHttp");
  const saveBtn = requireEl("saveBtn");
  const saveStatus = requireEl("saveStatus");
  const permBtn = requireEl("toggleHostPermBtn");

  const res = (await sendRequest({
    type: "GET_SETTINGS"
  })) as { ok: boolean; settings?: ExtensionSettings };
  if (res.ok && res.settings) {
    formatSelect.value = res.settings.preferredFormat;
    themeSelect.value = res.settings.theme;
    allowHttpCheckbox.checked = res.settings.allowHttp;
  }

  await refreshHostPermissionUi();

  permBtn.addEventListener("click", () => {
    void (async () => {
      const granted = await browser.permissions.contains({ origins: ["https://*/*"] });
      if (granted) {
        await browser.permissions.remove({ origins: ["https://*/*"] });
      } else {
        await browser.permissions.request({ origins: ["https://*/*"] });
      }
      await refreshHostPermissionUi();
    })();
  });

  saveBtn.addEventListener("click", () => {
    void (async () => {
      const chosenFormat = ALLOWED_FORMAT_IDS.includes(formatSelect.value as FormatId)
        ? (formatSelect.value as FormatId)
        : "best_mp4";
      const chosenTheme =
        themeSelect.value === "light" || themeSelect.value === "dark" ? themeSelect.value : "auto";

      const updateRes = (await sendRequest({
        type: "UPDATE_SETTINGS",
        settings: {
          preferredFormat: chosenFormat,
          theme: chosenTheme,
          allowHttp: allowHttpCheckbox.checked
        }
      })) as { ok: boolean; error?: string };

      saveStatus.textContent = updateRes.ok
        ? "Settings saved."
        : (updateRes.error ?? "Failed to save settings.");
    })();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  void init();
});
