import { describe, expect, it } from "vitest";
import {
  ALLOWED_EXTENSIONS,
  MAX_FILENAME_LENGTH,
  sanitizeFilename
} from "../../src/shared/filename-sanitizer.js";

describe("sanitizeFilename path traversal and OS safety", () => {
  it("eliminates path traversal sequences, slashes, and null bytes", () => {
    const inputs = [
      "../../etc/passwd",
      "..\\..\\Windows\\System32\\cmd.exe",
      "....//....//secret/video",
      "video\x00.exe.mp4",
      "folder/sub\\file:name*?"
    ];

    for (const raw of inputs) {
      const cleaned = sanitizeFilename(raw, ".mp4");
      expect(cleaned).not.toContain("/");
      expect(cleaned).not.toContain("\\");
      expect(cleaned).not.toContain("..");
      expect(cleaned).not.toContain("\0");
      expect(cleaned.endsWith(".mp4")).toBe(true);
    }
  });

  it("strips control characters, forbidden characters, and Unicode bidi overrides", () => {
    const raw = 'My\u202EVideo<script>:|"*?\r\n\tTitle';
    const cleaned = sanitizeFilename(raw, ".webm");
    let hasControl = false;
    for (let i = 0; i < cleaned.length; i += 1) {
      const code = cleaned.charCodeAt(i);
      if (code <= 0x1f || code === 0x202e) {
        hasControl = true;
      }
    }
    expect(hasControl).toBe(false);
    expect(cleaned).not.toMatch(/[<>:"/\\|?*]/);
    expect(cleaned.endsWith(".webm")).toBe(true);
  });

  it("neutralizes Windows reserved device names regardless of case", () => {
    const reserved = ["CON", "con", "PRN", "AUX", "NUL", "COM1", "com9", "LPT1", "lpt9", "con.backup"];
    for (const name of reserved) {
      const cleaned = sanitizeFilename(name, ".mp4");
      const firstSegment = (cleaned.split(".")[0] ?? "").toUpperCase();
      expect(firstSegment.startsWith("_")).toBe(true);
      expect(cleaned.endsWith(".mp4")).toBe(true);
    }
  });

  it("enforces allowlisted extensions only", () => {
    expect(sanitizeFilename("installer.exe", ".exe")).toMatch(/\.mp4$/);
    expect(sanitizeFilename("script.ps1", ".bat")).toMatch(/\.mp4$/);
    for (const ext of ALLOWED_EXTENSIONS) {
      expect(sanitizeFilename("clip", ext).endsWith(ext)).toBe(true);
    }
  });

  it("enforces maximum length of 150 characters while preserving extension", () => {
    const veryLong = "A".repeat(400);
    const cleaned = sanitizeFilename(veryLong, ".mp4");
    expect(cleaned.length).toBeLessThanOrEqual(MAX_FILENAME_LENGTH);
    expect(cleaned.endsWith(".mp4")).toBe(true);
  });

  it("falls back safely for empty or dot-only titles", () => {
    expect(sanitizeFilename("", ".mp4")).toBe("media_download.mp4");
    expect(sanitizeFilename("....///\\\\", ".mp3")).toBe("media_download.mp3");
  });
});
