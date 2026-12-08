import type { RawInspectionResult } from "../shared/types.js";
import type { UrlValidationOptions } from "../shared/url-validator.js";
import { genericAdapter } from "./generic.js";
import { instagramAdapter } from "./instagram.js";
import { twitterAdapter } from "./twitter.js";
import type { AdapterExtractionResult, MediaAdapter } from "./types.js";
import { youtubeAdapter } from "./youtube.js";

const ADAPTERS: readonly MediaAdapter[] = [
  youtubeAdapter,
  twitterAdapter,
  instagramAdapter,
  genericAdapter
];

export function selectAdapter(parsedPageUrl: URL): MediaAdapter {
  for (const adapter of ADAPTERS) {
    if (adapter.matches(parsedPageUrl)) {
      return adapter;
    }
  }
  return genericAdapter;
}

export function extractMediaStreams(
  inspection: RawInspectionResult,
  parsedPageUrl: URL,
  validationOptions: UrlValidationOptions
): AdapterExtractionResult {
  const adapter = selectAdapter(parsedPageUrl);
  return adapter.extract(inspection, parsedPageUrl, validationOptions);
}

export type { AdapterExtractionResult, MediaAdapter } from "./types.js";
export { youtubeAdapter } from "./youtube.js";
export { twitterAdapter } from "./twitter.js";
export { instagramAdapter } from "./instagram.js";
export { genericAdapter } from "./generic.js";
