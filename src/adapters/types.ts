import type { DetectedStream, PlatformKind, RawInspectionResult } from "../shared/types.js";
import type { UrlValidationOptions } from "../shared/url-validator.js";

export interface AdapterExtractionResult {
  platform: PlatformKind;
  streams: DetectedStream[];
  drmBlocked: boolean;
  drmReasons: string[];
  notes: string[];
}

export interface MediaAdapter {
  readonly name: PlatformKind;
  matches(parsedPageUrl: URL): boolean;
  extract(
    inspection: RawInspectionResult,
    parsedPageUrl: URL,
    validationOptions: UrlValidationOptions
  ): AdapterExtractionResult;
}
