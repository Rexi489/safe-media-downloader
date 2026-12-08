// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import type { RawInspectionResult } from "../../src/shared/types.js";

describe("Compiled dist/inspector.js completion value", () => {
  it("evaluates to a structured RawInspectionResult in isolated DOM context", () => {
    document.title = "Sample Video Page";
    document.body.textContent = "";
    const article = document.createElement("article");
    const video = document.createElement("video");
    video.setAttribute("src", "https://cdn.example.org/clip.mp4");
    const source = document.createElement("source");
    source.setAttribute("src", "https://cdn.example.org/clip.m3u8");
    video.appendChild(source);
    const postLink = document.createElement("a");
    postLink.setAttribute("href", "https://x.com/example/status/9988776655");
    article.appendChild(video);
    article.appendChild(postLink);
    document.body.appendChild(article);

    const code = readFileSync(resolve(process.cwd(), "dist/inspector.js"), "utf8");
    const result = vm.runInNewContext(code, {
      document,
      window,
      URL,
      performance: {
        getEntriesByType: () => [{ name: "https://cdn.example.org/master.m3u8" }]
      }
    }) as RawInspectionResult;

    expect(result.pageTitle).toBe("Sample Video Page");
    expect(result.videos).toHaveLength(1);
    expect(result.videos[0]?.src).toBe("https://cdn.example.org/clip.mp4");
    expect(result.videos[0]?.sourceUrls).toContain("https://cdn.example.org/clip.m3u8");
    expect(result.resourceUrls).toContain("https://cdn.example.org/master.m3u8");
    expect(result.discoveredPostUrls).toContain("https://x.com/example/status/9988776655");
  });
});
