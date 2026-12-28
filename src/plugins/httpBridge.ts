import { Capacitor, CapacitorHttp } from '@capacitor/core';
import qs from 'qs';
import { sanitizeHeaders } from '../lib/proxyUtils';

export interface HttpRequestConfig {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  data?: unknown;
  timeout?: number;
  responseType?: 'json' | 'text' | 'arraybuffer' | 'base64';
  followRedirects?: boolean;
}

export interface HttpResponse<T = unknown> {
  status: number;
  headers: Record<string, string>;
  setCookies?: string[];
  data: T;
}

export type HttpRequester = <T = unknown>(
  config: HttpRequestConfig,
) => Promise<HttpResponse<T>>;

export interface AxiosCompatDefaults {
  baseURL?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  timeout?: number;
}

export interface AxiosCompatInstance {
  <T = unknown>(
    configOrUrl: HttpRequestConfig | string,
    maybeConfig?: Omit<HttpRequestConfig, 'url'>,
  ): Promise<HttpResponse<T>>;
  request<T = unknown>(config: HttpRequestConfig): Promise<HttpResponse<T>>;
  get<T = unknown>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method'>,
  ): Promise<HttpResponse<T>>;
  delete<T = unknown>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method'>,
  ): Promise<HttpResponse<T>>;
  head<T = unknown>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method'>,
  ): Promise<HttpResponse<T>>;
  post<T = unknown>(
    url: string,
    data?: unknown,
    config?: Omit<HttpRequestConfig, 'url' | 'method' | 'data'>,
  ): Promise<HttpResponse<T>>;
  put<T = unknown>(
    url: string,
    data?: unknown,
    config?: Omit<HttpRequestConfig, 'url' | 'method' | 'data'>,
  ): Promise<HttpResponse<T>>;
  patch<T = unknown>(
    url: string,
    data?: unknown,
    config?: Omit<HttpRequestConfig, 'url' | 'method' | 'data'>,
  ): Promise<HttpResponse<T>>;
  create(defaults?: AxiosCompatDefaults): AxiosCompatInstance;
  defaults: AxiosCompatDefaults;
  default: AxiosCompatInstance;
  isAxiosError(err: unknown): boolean;
}

function appendQueryParams(
  rawUrl: string,
  params?: Record<string, unknown>,
): string {
  if (!params || Object.keys(params).length === 0) {
    return rawUrl;
  }

  const serialized = qs.stringify(params, {
    arrayFormat: 'brackets',
    skipNulls: true,
  });
  if (!serialized) {
    return rawUrl;
  }

  const hashIdx = rawUrl.indexOf('#');
  const hash = hashIdx >= 0 ? rawUrl.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
  const separator = withoutHash.includes('?')
    ? withoutHash.endsWith('?') || withoutHash.endsWith('&')
      ? ''
      : '&'
    : '?';

  return `${withoutHash}${separator}${serialized}${hash}`;
}

function hasHeader(headers: Record<string, string>, target: string): boolean {
  const lower = target.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

function getHeaderValue(
  headers: Record<string, string>,
  target: string,
): string | undefined {
  const lower = target.toLowerCase();
  const key = Object.keys(headers).find((name) => name.toLowerCase() === lower);
  return key ? headers[key] : undefined;
}

function serializeRequestBody(
  data: unknown,
  headers: Record<string, string>,
  method: string,
): { body?: string; headers: Record<string, string> } {
  if (method === 'GET' || method === 'HEAD' || data === undefined || data === null) {
    return { headers };
  }

  if (typeof data === 'string') {
    return { body: data, headers };
  }

  if (data instanceof URLSearchParams) {
    const nextHeaders = hasHeader(headers, 'content-type')
      ? headers
      : { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' };
    return { body: data.toString(), headers: nextHeaders };
  }

  const contentType = getHeaderValue(headers, 'content-type')?.toLowerCase() ?? '';
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return {
      body: qs.stringify(data as Record<string, unknown>, { arrayFormat: 'brackets' }),
      headers,
    };
  }

  const nextHeaders = hasHeader(headers, 'content-type')
    ? headers
    : { ...headers, 'Content-Type': 'application/json' };
  return { body: JSON.stringify(data), headers: nextHeaders };
}

const JSONP_WRAPPER_RE = /^[a-zA-Z0-9_$]+\s*\(([\s\S]*)\)\s*;?$/;

function normalizeResponseData<T>(
  data: unknown,
  responseType?: HttpRequestConfig['responseType'],
): T {
  if (responseType === 'text' && typeof data !== 'string') {
    return JSON.stringify(data ?? '') as T;
  }
  if (responseType === 'json' && typeof data === 'string' && data.trim()) {
    const trimmed = data.trim();
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      const jsonpMatch = JSONP_WRAPPER_RE.exec(trimmed);
      if (jsonpMatch) {
        try {
          return JSON.parse(jsonpMatch[1]) as T;
        } catch {
          return data as T;
        }
      }
      return data as T;
    }
  }
  return data as T;
}

function lowerCaseHeaderKeys(
  headers?: Record<string, string>,
): Record<string, string> {
  if (!headers) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    result[key.toLowerCase()] = value;
  }
  return result;
}

function resolveWithBaseUrl(url: string, baseURL?: string): string {
  if (!baseURL || /^https?:\/\//i.test(url)) {
    return url;
  }
  const trimmedBase = baseURL.replace(/\/+$/, '');
  const trimmedPath = url.startsWith('/') ? url : `/${url}`;
  return `${trimmedBase}${trimmedPath}`;
}

const COOKIE_ATTR_NAMES = new Set([
  'path',
  'domain',
  'expires',
  'max-age',
  'samesite',
  'secure',
  'httponly',
  'priority',
]);

export function parseCookiePairs(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!raw) return result;
  for (const segment of raw.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!key || COOKIE_ATTR_NAMES.has(key.toLowerCase())) continue;
    result[key] = val;
  }
  return result;
}

export function extractCookiesFromResponse(
  res: Pick<HttpResponse, 'headers' | 'setCookies'>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const sources: string[] = [];
  if (Array.isArray(res.setCookies) && res.setCookies.length > 0) {
    sources.push(...res.setCookies);
  } else if (res.headers?.['set-cookie']) {
    // Split combined Set-Cookie headers while preserving Expires=Wed, 01 Jan ... commas
    const combined = res.headers['set-cookie'];
    sources.push(...combined.split(/,(?=\s*[^;=,\s]+=)/));
  }
  for (const entry of sources) {
    const firstPart = entry.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eq = firstPart.indexOf('=');
    if (eq <= 0) continue;
    const name = firstPart.slice(0, eq).trim();
    const value = firstPart.slice(eq + 1).trim();
    if (name && !COOKIE_ATTR_NAMES.has(name.toLowerCase())) {
      out[name] = value;
    }
  }
  return out;
}

export function mergeCookieHeader(
  existing: string,
  updates: Record<string, string>,
): string {
  const merged: Record<string, string> = {
    ...parseCookiePairs(existing),
  };
  for (const [key, value] of Object.entries(updates)) {
    if (key && value !== undefined && value !== '') {
      merged[key] = value;
    }
  }
  return Object.entries(merged)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export async function httpRequest<T = unknown>(
  config: HttpRequestConfig,
  fetchImpl?: typeof fetch,
): Promise<HttpResponse<T>> {
  const method = (config.method ?? 'GET').toUpperCase();
  const targetUrl = appendQueryParams(config.url, config.params);
  const sanitized = sanitizeHeaders(config.headers);
  const { body, headers } = serializeRequestBody(config.data, sanitized, method);

  if (!fetchImpl && Capacitor.isNativePlatform()) {
    const nativeResponseType =
      config.responseType === 'base64' ? 'blob' : config.responseType;
    const nativeOptions: Parameters<typeof CapacitorHttp.request>[0] = {
      url: targetUrl,
      method,
      headers,
      data: body,
      connectTimeout: config.timeout,
      readTimeout: config.timeout,
      ...(nativeResponseType ? { responseType: nativeResponseType } : {}),
      ...(config.followRedirects === false ? { disableRedirects: true } : {}),
    };
    const nativeRes = await CapacitorHttp.request(nativeOptions);
    const normHeaders = lowerCaseHeaderKeys(nativeRes.headers);
    const rawSetCookie = normHeaders['set-cookie'];
    return {
      status: nativeRes.status,
      headers: normHeaders,
      setCookies: rawSetCookie
        ? rawSetCookie.split(/,(?=\s*[^;=,\s]+=)/)
        : [],
      data: normalizeResponseData<T>(nativeRes.data, config.responseType),
    };
  }

  const activeFetch = fetchImpl ?? globalThis.fetch;
  if (typeof activeFetch !== 'function') {
    throw new Error('HTTP proxy fetch implementation is unavailable');
  }

  const proxyBody: Record<string, unknown> = {
    url: targetUrl,
    method,
    headers,
    body,
  };
  if (config.responseType === 'base64') {
    proxyBody.responseType = 'base64';
  }
  if (config.followRedirects === false) {
    proxyBody.followRedirects = false;
  }

  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(proxyBody),
  };

  if (typeof config.timeout === 'number' && config.timeout > 0 && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(config.timeout);
  }

  const response = await activeFetch('/api/http-proxy', init);
  const rawPayload = (await response.json().catch(() => null)) as {
    status?: number;
    headers?: Record<string, string>;
    setCookies?: string[];
    data?: unknown;
    error?: string;
  } | null;

  if (!response.ok || !rawPayload) {
    throw new Error(
      rawPayload?.error || `HTTP proxy request failed with status ${response.status}`,
    );
  }

  return {
    status: rawPayload.status ?? response.status,
    headers: lowerCaseHeaderKeys(rawPayload.headers),
    setCookies: Array.isArray(rawPayload.setCookies) ? rawPayload.setCookies : undefined,
    data: normalizeResponseData<T>(rawPayload.data, config.responseType),
  };
}

export function createAxiosCompat(
  requester: HttpRequester = httpRequest,
  initialDefaults: AxiosCompatDefaults = {},
): AxiosCompatInstance {
  const defaults: AxiosCompatDefaults = {
    ...initialDefaults,
    headers: initialDefaults.headers ? { ...initialDefaults.headers } : undefined,
    params: initialDefaults.params ? { ...initialDefaults.params } : undefined,
  };

  const mergeConfig = (config: HttpRequestConfig): HttpRequestConfig => ({
    ...config,
    url: resolveWithBaseUrl(config.url, defaults.baseURL),
    method: config.method ?? 'GET',
    timeout: config.timeout ?? defaults.timeout,
    headers: {
      ...(defaults.headers ?? {}),
      ...(config.headers ?? {}),
    },
    params:
      defaults.params || config.params
        ? { ...(defaults.params ?? {}), ...(config.params ?? {}) }
        : undefined,
  });

  const invoke = (<T = unknown>(
    configOrUrl: HttpRequestConfig | string,
    maybeConfig?: Omit<HttpRequestConfig, 'url'>,
  ): Promise<HttpResponse<T>> => {
    const config: HttpRequestConfig =
      typeof configOrUrl === 'string'
        ? { ...(maybeConfig ?? {}), url: configOrUrl }
        : configOrUrl;
    return requester<T>(mergeConfig(config));
  }) as AxiosCompatInstance;

  invoke.request = <T = unknown>(config: HttpRequestConfig) =>
    requester<T>(mergeConfig(config));
  invoke.get = <T = unknown>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method'>,
  ) => requester<T>(mergeConfig({ ...config, url, method: 'GET' }));
  invoke.delete = <T = unknown>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method'>,
  ) => requester<T>(mergeConfig({ ...config, url, method: 'DELETE' }));
  invoke.head = <T = unknown>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method'>,
  ) => requester<T>(mergeConfig({ ...config, url, method: 'HEAD' }));
  invoke.post = <T = unknown>(
    url: string,
    data?: unknown,
    config?: Omit<HttpRequestConfig, 'url' | 'method' | 'data'>,
  ) => requester<T>(mergeConfig({ ...config, url, data, method: 'POST' }));
  invoke.put = <T = unknown>(
    url: string,
    data?: unknown,
    config?: Omit<HttpRequestConfig, 'url' | 'method' | 'data'>,
  ) => requester<T>(mergeConfig({ ...config, url, data, method: 'PUT' }));
  invoke.patch = <T = unknown>(
    url: string,
    data?: unknown,
    config?: Omit<HttpRequestConfig, 'url' | 'method' | 'data'>,
  ) => requester<T>(mergeConfig({ ...config, url, data, method: 'PATCH' }));
  invoke.create = (nextDefaults: AxiosCompatDefaults = {}) =>
    createAxiosCompat(requester, {
      baseURL: nextDefaults.baseURL ?? defaults.baseURL,
      timeout: nextDefaults.timeout ?? defaults.timeout,
      headers: {
        ...(defaults.headers ?? {}),
        ...(nextDefaults.headers ?? {}),
      },
      params:
        defaults.params || nextDefaults.params
          ? { ...(defaults.params ?? {}), ...(nextDefaults.params ?? {}) }
          : undefined,
    });
  invoke.defaults = defaults;
  invoke.default = invoke;
  invoke.isAxiosError = (err: unknown) =>
    Boolean(err && typeof err === 'object' && 'isAxiosError' in err);

  return invoke;
}
