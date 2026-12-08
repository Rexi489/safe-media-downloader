import { describe, expect, it } from "vitest";
import {
  evaluateDrmSignals,
  inspectHlsManifestForDrm
} from "../../src/shared/drm-detector.js";

describe("DRM detection controls", () => {
  it("flags HLS SAMPLE-AES and FairPlay/Widevine key lines", () => {
    const fairplayPlaylist = [
      "#EXTM3U",
      '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key.example.com/123",KEYFORMAT="com.apple.streamingkeydelivery"',
      "#EXTINF:6.0,",
      "seg1.ts"
    ].join("\n");

    const res = inspectHlsManifestForDrm(fairplayPlaylist);
    expect(res.isDrm).toBe(true);
    expect(res.reasons.length).toBeGreaterThan(0);

    const widevineSession = [
      "#EXTM3U",
      '#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES-CTR,URI="data:text/plain;base64,AAA",KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"'
    ].join("\n");
    expect(inspectHlsManifestForDrm(widevineSession).isDrm).toBe(true);
  });

  it("allows unencrypted or standard AES-128 transport-encrypted HLS playlists", () => {
    const standardAes = [
      "#EXTM3U",
      '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/key.bin"',
      "#EXTINF:6.0,",
      "seg1.ts"
    ].join("\n");

    expect(inspectHlsManifestForDrm(standardAes).isDrm).toBe(false);
  });

  it("flags active EME MediaKeys on video element", () => {
    const res = evaluateDrmSignals(true, ["https://cdn.example.com/stream.mp4"], []);
    expect(res.isDrm).toBe(true);
  });
});
