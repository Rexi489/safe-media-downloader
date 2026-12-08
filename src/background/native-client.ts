import {
  parseNativeHostResponse,
  type NativeHostRequest,
  type NativeHostResponse
} from "../shared/message-schema.js";
import type { WebExtPort } from "../shared/webext.d.ts";

export const NATIVE_HOST_NAME = "com.safemediadownloader.host";

export class NativeHostClient {
  private activeDownloadPort: WebExtPort | null = null;
  private activeDownloadRequestId: string | null = null;

  public async sendOneShot(
    request: Extract<NativeHostRequest, { action: "ping" | "probe" }>,
    timeoutMs = 45_000
  ): Promise<NativeHostResponse> {
    return new Promise((resolve) => {
      let settled = false;
      let port: WebExtPort;

      try {
        port = browser.runtime.connectNative(NATIVE_HOST_NAME);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to connect to native host.";
        resolve({
          type: "error",
          requestId: request.requestId,
          code: "TOOL_MISSING",
          message: msg
        });
        return;
      }

      const finish = (response: NativeHostResponse): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        try {
          port.disconnect();
        } catch {
          // Ignore disconnect errors on closed port
        }
        resolve(response);
      };

      const timer = setTimeout(() => {
        finish({
          type: "error",
          requestId: request.requestId,
          code: "DOWNLOAD_FAILED",
          message: "Native host timed out while inspecting the stream."
        });
      }, timeoutMs);

      port.onMessage.addListener((rawMessage: unknown) => {
        const parsed = parseNativeHostResponse(rawMessage);
        if (parsed?.requestId !== request.requestId) {
          return;
        }
        finish(parsed);
      });

      port.onDisconnect.addListener(() => {
        const errMsg =
          browser.runtime.lastError?.message ??
          "Native messaging host is not installed or disconnected.";
        finish({
          type: "error",
          requestId: request.requestId,
          code: "TOOL_MISSING",
          message: errMsg
        });
      });

      try {
        port.postMessage(request);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to send message to native host.";
        finish({
          type: "error",
          requestId: request.requestId,
          code: "TOOL_MISSING",
          message: msg
        });
      }
    });
  }

  public startDownloadStream(
    request: Extract<NativeHostRequest, { action: "download" }>,
    onEvent: (event: NativeHostResponse) => void
  ): void {
    this.cancelActiveDownload();

    let port: WebExtPort;
    try {
      port = browser.runtime.connectNative(NATIVE_HOST_NAME);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Native host connection failed.";
      onEvent({
        type: "error",
        requestId: request.requestId,
        code: "TOOL_MISSING",
        message: msg
      });
      return;
    }

    this.activeDownloadPort = port;
    this.activeDownloadRequestId = request.requestId;
    let finished = false;

    const cleanup = (): void => {
      if (this.activeDownloadPort === port) {
        this.activeDownloadPort = null;
        this.activeDownloadRequestId = null;
      }
      try {
        port.disconnect();
      } catch {
        // Ignore already disconnected port
      }
    };

    port.onMessage.addListener((rawMessage: unknown) => {
      const parsed = parseNativeHostResponse(rawMessage);
      if (parsed?.requestId !== request.requestId) {
        return;
      }
      onEvent(parsed);
      if (parsed.type === "completed" || parsed.type === "error") {
        finished = true;
        cleanup();
      }
    });

    port.onDisconnect.addListener(() => {
      if (!finished) {
        const msg =
          browser.runtime.lastError?.message ?? "Native messaging host disconnected unexpectedly.";
        onEvent({
          type: "error",
          requestId: request.requestId,
          code: "TOOL_MISSING",
          message: msg
        });
      }
      cleanup();
    });

    try {
      port.postMessage(request);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to start native download.";
      onEvent({
        type: "error",
        requestId: request.requestId,
        code: "TOOL_MISSING",
        message: msg
      });
      cleanup();
    }
  }

  public cancelActiveDownload(targetRequestId?: string): boolean {
    if (!this.activeDownloadPort || !this.activeDownloadRequestId) {
      return false;
    }
    if (targetRequestId && targetRequestId !== this.activeDownloadRequestId) {
      return false;
    }
    const reqId = this.activeDownloadRequestId;
    try {
      this.activeDownloadPort.postMessage({
        action: "cancel",
        requestId: `cancel_${reqId}`,
        targetRequestId: reqId
      } satisfies NativeHostRequest);
    } catch {
      // Ignore send error during teardown
    }
    try {
      this.activeDownloadPort.disconnect();
    } catch {
      // Ignore disconnect error
    }
    this.activeDownloadPort = null;
    this.activeDownloadRequestId = null;
    return true;
  }
}
