export const HOP_BY_HOP_HEADERS: ReadonlySet<string> = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'accept-encoding',
]);

export const MEDIA_ALLOWED_HEADER_NAMES: ReadonlySet<string> = new Set([
  'referer',
  'user-agent',
  'cookie',
  'origin',
  'authorization',
]);

const HTTP_HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export interface SanitizeHeadersOptions {
  allowedNames?: ReadonlySet<string>;
}

/**
 * Sanitizes outgoing proxy HTTP headers by stripping hop-by-hop headers,
 * invalid header names, CRLF sequences, and non-ASCII characters.
 */
export function sanitizeHeaders(
  headers?: Record<string, string | number | boolean | null | undefined>,
  options?: SanitizeHeadersOptions,
): Record<string, string> {
  if (!headers || typeof headers !== 'object') {
    return {};
  }

  const allowedNames = options?.allowedNames;
  const result = new Map<string, { name: string; value: string }>();

  for (const [rawName, rawValue] of Object.entries(headers)) {
    if (rawValue === undefined || rawValue === null) {
      continue;
    }

    const name = rawName.trim();
    if (!name || !HTTP_HEADER_NAME_RE.test(name)) {
      continue;
    }

    const lower = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) {
      continue;
    }

    if (allowedNames && !allowedNames.has(lower)) {
      continue;
    }

    const cleanedValue = String(rawValue)
      .replace(/[\r\n]+/g, ' ')
      .replace(/[^\x20-\x7E]/g, '')
      .trim();

    if (!cleanedValue) {
      continue;
    }

    result.set(lower, { name, value: cleanedValue });
  }

  const output: Record<string, string> = {};
  for (const entry of result.values()) {
    output[entry.name] = entry.value;
  }
  return output;
}

export function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.trim()) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function decodeProxyHeadersParam(
  encoded: string | null | undefined,
): Record<string, string> {
  if (!encoded || !encoded.trim()) {
    return {};
  }
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const jsonText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return sanitizeHeaders(
      parsed as Record<string, string | number | boolean | null | undefined>,
      { allowedNames: MEDIA_ALLOWED_HEADER_NAMES },
    );
  } catch {
    return {};
  }
}

export function headersToRecord(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === 'content-encoding' || lower === 'transfer-encoding') {
      return;
    }
    result[lower] = value;
  });
  return result;
}
