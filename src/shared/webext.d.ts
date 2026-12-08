/**
 * Minimal strict TypeScript declarations for Firefox WebExtensions MV3 APIs
 * used by this extension, avoiding external runtime dependencies.
 */

export interface WebExtTab {
  id?: number;
  url?: string;
  title?: string;
  active?: boolean;
}

export interface WebExtMessageSender {
  id?: string;
  url?: string;
  tab?: WebExtTab;
  frameId?: number;
}

export interface WebExtPort {
  name: string;
  onMessage: {
    addListener(cb: (message: unknown) => void): void;
    removeListener(cb: (message: unknown) => void): void;
  };
  onDisconnect: {
    addListener(cb: (port: WebExtPort) => void): void;
    removeListener(cb: (port: WebExtPort) => void): void;
  };
  postMessage(message: unknown): void;
  disconnect(): void;
}

export interface WebExtInjectionResult<T = unknown> {
  frameId: number;
  result?: T;
}

export interface WebExtDownloadDelta {
  id: number;
  state?: {
    current?: "in_progress" | "interrupted" | "complete";
    previous?: string;
  };
  error?: {
    current?: string;
  };
}

export interface WebExtPermissionsRequest {
  origins?: string[];
  permissions?: string[];
}

export interface WebExtBrowser {
  runtime: {
    id: string;
    lastError?: { message?: string };
    getURL(path: string): string;
    sendMessage(message: unknown): Promise<unknown>;
    onMessage: {
      addListener(
        cb: (
          message: unknown,
          sender: WebExtMessageSender,
          sendResponse: (response?: unknown) => void
        ) => boolean | Promise<unknown> | undefined
      ): void;
    };
    connectNative(application: string): WebExtPort;
  };
  tabs: {
    query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<WebExtTab[]>;
    onRemoved: {
      addListener(cb: (tabId: number) => void): void;
    };
    onUpdated: {
      addListener(cb: (tabId: number, changeInfo: { url?: string; status?: string }) => void): void;
    };
  };
  scripting: {
    executeScript<T = unknown>(injection: {
      target: { tabId: number; allFrames?: boolean };
      files?: string[];
      world?: "ISOLATED";
    }): Promise<WebExtInjectionResult<T>[]>;
  };
  downloads: {
    download(options: {
      url: string;
      filename: string;
      saveAs?: boolean;
      conflictAction?: "uniquify" | "overwrite" | "prompt";
    }): Promise<number>;
    onChanged: {
      addListener(cb: (delta: WebExtDownloadDelta) => void): void;
    };
  };
  storage: {
    local: {
      get(keys: string | string[] | Record<string, unknown>): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
  permissions: {
    contains(permissions: WebExtPermissionsRequest): Promise<boolean>;
    request(permissions: WebExtPermissionsRequest): Promise<boolean>;
    remove(permissions: WebExtPermissionsRequest): Promise<boolean>;
  };
}

declare global {
  const browser: WebExtBrowser;
}
