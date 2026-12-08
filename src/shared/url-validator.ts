export type UrlRejectionCode =
  | "EMPTY"
  | "TOO_LONG"
  | "CONTROL_CHARS"
  | "INVALID_URL"
  | "FORBIDDEN_SCHEME"
  | "HTTP_DISABLED"
  | "CREDENTIALS_NOT_ALLOWED"
  | "FORBIDDEN_HOST"
  | "SSRF_PRIVATE_IP";

export type UrlValidationResult =
  | {
      ok: true;
      normalizedUrl: string;
      parsed: URL;
    }
  | {
      ok: false;
      code: UrlRejectionCode;
      reason: string;
    };

export interface UrlValidationOptions {
  allowHttp?: boolean;
}

const MAX_URL_LENGTH = 2048;

const FORBIDDEN_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".arpa",
  ".lan",
  ".home"
] as const;

const FORBIDDEN_EXACT_HOSTS = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "broadcasthost",
  "metadata",
  "metadata.google.internal"
]);

function hasControlOrWhitespaceChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (
    [a, b, c, d].some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relay
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function parseDottedIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  if (nums.length !== 4) {
    return null;
  }
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

/**
 * Parses an IPv6 literal (with or without brackets, supporting :: compression
 * and trailing dotted IPv4) into eight 16-bit hextets.
 */
function parseIpv6Hextets(rawHost: string): number[] | null {
  let host = rawHost;
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  if (!host.includes(":")) {
    return null;
  }
  // Reject zone IDs (e.g. fe80::1%eth0)
  const percentIdx = host.indexOf("%");
  if (percentIdx !== -1) {
    host = host.slice(0, percentIdx);
  }

  const doubleColonParts = host.split("::");
  if (doubleColonParts.length > 2) {
    return null;
  }

  const parseSegment = (segment: string): number[] | null => {
    if (segment === "") {
      return [];
    }
    const tokens = segment.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token === undefined || token === "") {
        return null;
      }
      if (token.includes(".")) {
        // Dotted IPv4 allowed only as final token
        if (i !== tokens.length - 1) {
          return null;
        }
        const ipv4 = parseDottedIpv4(token);
        if (!ipv4) {
          return null;
        }
        out.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(token)) {
          return null;
        }
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegment(doubleColonParts[0] ?? "");
    return groups?.length === 8 ? groups : null;
  }

  const left = parseSegment(doubleColonParts[0] ?? "");
  const right = parseSegment(doubleColonParts[1] ?? "");
  if (!left || !right) {
    return null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(hextets: number[]): boolean {
  if (hextets.length !== 8) {
    return true;
  }
  const h0 = hextets[0] ?? 0;
  const h1 = hextets[1] ?? 0;
  const h2 = hextets[2] ?? 0;
  const h3 = hextets[3] ?? 0;
  const h4 = hextets[4] ?? 0;
  const h5 = hextets[5] ?? 0;
  const h6 = hextets[6] ?? 0;
  const h7 = hextets[7] ?? 0;

  // ::/128 unspecified or ::1/128 loopback
  const zeroTop5 = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0;
  if (zeroTop5 && h5 === 0 && h6 === 0 && (h7 === 0 || h7 === 1)) {
    return true;
  }

  // IPv4-mapped ::ffff:0:0/96 and IPv4-compatible ::/96
  if (zeroTop5 && (h5 === 0xffff || h5 === 0)) {
    return isBlockedIpv4Octets(
      (h6 >> 8) & 0xff,
      h6 & 0xff,
      (h7 >> 8) & 0xff,
      h7 & 0xff
    );
  }

  // NAT64 well-known prefix 64:ff9b::/96 and 64:ff9b:1::/48
  if (h0 === 0x0064 && h1 === 0xff9b) {
    return isBlockedIpv4Octets(
      (h6 >> 8) & 0xff,
      h6 & 0xff,
      (h7 >> 8) & 0xff,
      h7 & 0xff
    );
  }

  // 6to4 2002::/16 (embeds IPv4 in h1 and h2)
  if (h0 === 0x2002) {
    return isBlockedIpv4Octets(
      (h1 >> 8) & 0xff,
      h1 & 0xff,
      (h2 >> 8) & 0xff,
      h2 & 0xff
    );
  }

  // Teredo 2001::/32
  if (h0 === 0x2001 && h1 === 0x0000) {
    return true;
  }

  // Discard-only 100::/64
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) {
    return true;
  }

  // Benchmarking 2001:2::/48 or Documentation 2001:db8::/32
  if (h0 === 0x2001 && (h1 === 0x0002 || h1 === 0x0db8)) {
    return true;
  }

  // Unique local addresses fc00::/7
  if ((h0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // Link-local fe80::/10 and site-local fec0::/10
  if ((h0 & 0xffc0) === 0xfe80 || (h0 & 0xffc0) === 0xfec0) {
    return true;
  }

  // Multicast ff00::/8
  if ((h0 & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

function isNonCanonicalNumericIpv4Host(hostname: string): boolean {
  // Block single decimal/hex/octal integers or partial numeric hostnames like 0x7f000001, 2130706433, 0177.1
  if (/^(0x[0-9a-f]+|0[0-7]+|[0-9]+)$/i.test(hostname)) {
    return true;
  }
  const labels = hostname.split(".");
  if (labels.length >= 2 && labels.length <= 4) {
    const allNumericLike = labels.every((lbl) =>
      /^(0x[0-9a-f]+|0[0-7]*|[1-9][0-9]*)$/i.test(lbl)
    );
    if (allNumericLike) {
      // Standard dotted decimal is handled by parseDottedIpv4; any other numeric form is blocked
      return parseDottedIpv4(hostname) === null;
    }
  }
  return false;
}

export function validateMediaUrl(
  rawUrl: string,
  options: UrlValidationOptions = {}
): UrlValidationResult {
  const allowHttp = options.allowHttp === true;

  if (typeof rawUrl !== "string") {
    return { ok: false, code: "EMPTY", reason: "URL must be a string." };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return { ok: false, code: "EMPTY", reason: "URL is empty." };
  }

  if (trimmed.length > MAX_URL_LENGTH) {
    return {
      ok: false,
      code: "TOO_LONG",
      reason: `URL exceeds maximum length of ${String(MAX_URL_LENGTH)} characters.`
    };
  }

  if (hasControlOrWhitespaceChars(trimmed)) {
    return {
      ok: false,
      code: "CONTROL_CHARS",
      reason: "URL contains control characters or internal whitespace."
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: "INVALID_URL", reason: "Malformed URL syntax." };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === "http:") {
    if (!allowHttp) {
      return {
        ok: false,
        code: "HTTP_DISABLED",
        reason: "Plaintext HTTP URLs are blocked unless explicitly enabled in settings."
      };
    }
  } else if (protocol !== "https:") {
    return {
      ok: false,
      code: "FORBIDDEN_SCHEME",
      reason: `Protocol "${protocol}" is not permitted.`
    };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      code: "CREDENTIALS_NOT_ALLOWED",
      reason: "Embedded URL credentials are forbidden."
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (hostname === "") {
    return { ok: false, code: "FORBIDDEN_HOST", reason: "URL has no valid hostname." };
  }

  if (
    FORBIDDEN_EXACT_HOSTS.has(hostname) ||
    FORBIDDEN_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    return {
      ok: false,
      code: "SSRF_PRIVATE_IP",
      reason: "Localhost and internal hostnames are blocked."
    };
  }

  if (hostname.includes(":")) {
    const hextets = parseIpv6Hextets(hostname);
    if (!hextets || isBlockedIpv6(hextets)) {
      return {
        ok: false,
        code: "SSRF_PRIVATE_IP",
        reason: "Private, loopback, or reserved IPv6 address is blocked."
      };
    }
    return { ok: true, normalizedUrl: parsed.href, parsed };
  }

  if (isNonCanonicalNumericIpv4Host(hostname)) {
    return {
      ok: false,
      code: "SSRF_PRIVATE_IP",
      reason: "Non-canonical numeric IPv4 hostnames are blocked."
    };
  }

  const ipv4 = parseDottedIpv4(hostname);
  if (ipv4) {
    if (isBlockedIpv4Octets(ipv4[0], ipv4[1], ipv4[2], ipv4[3])) {
      return {
        ok: false,
        code: "SSRF_PRIVATE_IP",
        reason: "Private, loopback, link-local, or reserved IPv4 address is blocked."
      };
    }
    return { ok: true, normalizedUrl: parsed.href, parsed };
  }

  // Require at least one dot for non-IP public DNS names (blocks single-label intranet hosts)
  if (!hostname.includes(".")) {
    return {
      ok: false,
      code: "FORBIDDEN_HOST",
      reason: "Single-label internal hostnames are blocked."
    };
  }

  return { ok: true, normalizedUrl: parsed.href, parsed };
}

export function isSafeMediaUrl(rawUrl: string, allowHttp = false): boolean {
  return validateMediaUrl(rawUrl, { allowHttp }).ok;
}
