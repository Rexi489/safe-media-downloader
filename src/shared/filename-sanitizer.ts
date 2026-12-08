export const ALLOWED_EXTENSIONS = [".mp4", ".webm", ".m4a", ".mp3", ".mkv"] as const;
export type AllowedExtension = (typeof ALLOWED_EXTENSIONS)[number];

export const MAX_FILENAME_LENGTH = 150;
const FALLBACK_STEM = "media_download";

const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9"
]);

function stripControlAndBidiChars(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    // Strip C0 (0x00-0x1F), DEL (0x7F), C1 (0x80-0x9F), and Unicode Bidi overrides
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      out += " ";
    } else {
      out += input.charAt(i);
    }
  }
  return out;
}

export function normalizeAllowedExtension(ext: string | undefined): AllowedExtension {
  if (!ext) {
    return ".mp4";
  }
  const normalized = (ext.startsWith(".") ? ext : `.${ext}`).trim().toLowerCase();
  for (const allowed of ALLOWED_EXTENSIONS) {
    if (allowed === normalized) {
      return allowed;
    }
  }
  return ".mp4";
}

export function isAllowedExtension(ext: string): ext is AllowedExtension {
  const normalized = ext.trim().toLowerCase();
  return (ALLOWED_EXTENSIONS as readonly string[]).includes(normalized);
}

function neutralizeWindowsReserved(stem: string): string {
  const firstSegment = (stem.split(".")[0] ?? stem).trim().toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(firstSegment)) {
    return `_${stem}`;
  }
  return stem;
}

/**
 * Sanitizes an untrusted video title into a safe local filename:
 * - Strips null bytes, control chars, Unicode Bidi overrides, path separators, and '..'
 * - Strips OS-forbidden characters (<>:"/\|?*)
 * - Neutralizes Windows reserved device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
 * - Enforces an allowlisted media extension and <= 150 total characters
 */
export function sanitizeFilename(rawTitle: string, requestedExt?: string): string {
  const ext = normalizeAllowedExtension(requestedExt);
  const raw = typeof rawTitle === "string" ? rawTitle : "";

  let stem = stripControlAndBidiChars(raw);

  // Neutralize path traversal and forbidden filesystem characters
  stem = stem.replace(/[/\\<>:"|?*]/g, "_");

  // Eliminate all '..' sequences even across repeated dots
  while (stem.includes("..")) {
    stem = stem.replace(/\.\./g, "_");
  }

  // Collapse whitespace/underscores and strip leading/trailing dots, spaces, underscores
  stem = stem.replace(/\s+/g, " ").replace(/_+/g, "_").trim();
  stem = stem.replace(/^[.\s_]+|[.\s_]+$/g, "");

  if (stem === "") {
    stem = FALLBACK_STEM;
  }

  stem = neutralizeWindowsReserved(stem);

  // If the title already ends with the allowlisted extension, strip the duplicate suffix
  if (stem.toLowerCase().endsWith(ext)) {
    stem = stem.slice(0, stem.length - ext.length);
  } else {
    // Neutralize any remaining trailing non-allowlisted extension like .exe or .bat
    const lastDot = stem.lastIndexOf(".");
    if (lastDot > 0) {
      const candidateExt = stem.slice(lastDot).toLowerCase();
      if (!isAllowedExtension(candidateExt)) {
        stem = `${stem.slice(0, lastDot)}_${stem.slice(lastDot + 1)}`;
      }
    }
  }

  stem = stem.replace(/^[.\s]+|[.\s_]+$/g, "");
  if (stem === "") {
    stem = FALLBACK_STEM;
  }
  stem = neutralizeWindowsReserved(stem);

  const maxStemLength = MAX_FILENAME_LENGTH - ext.length;
  if (stem.length > maxStemLength) {
    stem = stem.slice(0, maxStemLength).replace(/[.\s_]+$/g, "");
    if (stem === "") {
      stem = FALLBACK_STEM;
    }
    stem = neutralizeWindowsReserved(stem);
    if (stem.length > maxStemLength) {
      stem = stem.slice(0, maxStemLength).replace(/[.\s_]+$/g, "");
    }
  }

  return `${stem}${ext}`;
}

export function sanitizeFilenameStem(rawTitle: string): string {
  const full = sanitizeFilename(rawTitle, ".mp4");
  return full.slice(0, full.length - 4);
}
