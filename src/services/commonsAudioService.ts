import * as he from 'he';
import { APP_VERSION } from '../lib/appMeta';
import { httpRequest, type HttpRequester, type HttpResponse } from '../plugins/httpBridge';
import type { Track } from '../types/music';

export const COMMONS_API_ENDPOINT = 'https://commons.wikimedia.org/w/api.php';
export const COMMONS_PROJECT_URL = 'https://github.com/Xstar-hb/sharkwave';
export const COMMONS_API_USER_AGENT = `SharkWave/${APP_VERSION} (${COMMONS_PROJECT_URL})`;
export const COMMONS_PLATFORM = 'commons';
export const COMMONS_TRACK_ID_PREFIX = 'commons:file:';
export const COMMONS_SEARCH_TIMEOUT_MS = 6000;
export const COMMONS_SEARCH_RETRY_DELAY_MS = 250;
export const COMMONS_SEARCH_MAX_ATTEMPTS = 2;
export const COMMONS_SEARCH_LIMIT = 12;
export const COMMONS_SEARCH_MAX_QUERY_LENGTH = 120;
export const COMMONS_IIPROP = 'url|mime|mediatype|size|extmetadata';
export const COMMONS_EXT_METADATA_FILTER =
  'LicenseShortName|License|UsageTerms|LicenseUrl|AttributionRequired|Copyrighted|Artist|Credit|ObjectName';

export type CommonsSearchErrorKind =
  | 'offline'
  | 'timeout'
  | 'busy'
  | 'permission'
  | 'service'
  | 'invalid'
  | 'cancelled';

export class CommonsSearchError extends Error {
  readonly kind: CommonsSearchErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly retryable: boolean;

  constructor(
    kind: CommonsSearchErrorKind,
    message: string,
    details?: { status?: number; code?: string; retryable?: boolean },
  ) {
    super(message);
    this.name = 'CommonsSearchError';
    this.kind = kind;
    this.status = details?.status;
    this.code = details?.code;
    if (details?.retryable !== undefined) {
      this.retryable = details.retryable;
    } else if (kind === 'timeout') {
      this.retryable = true;
    } else if (kind === 'busy') {
      this.retryable = details?.status !== 429;
    } else {
      this.retryable = false;
    }
  }
}

export function isCommonsSearchCancelled(error: unknown): boolean {
  return error instanceof CommonsSearchError && error.kind === 'cancelled';
}

export type CommonsLicenseFamily = 'cc0' | 'public-domain';

export interface CommonsLicenseValidation {
  accepted: boolean;
  license?: CommonsLicenseFamily;
  reason?: string;
}

export interface CommonsSearchParseResult {
  tracks: Track[];
  rawPageCount: number;
  filteredCount: number;
}

export interface CommonsSearchResult extends CommonsSearchParseResult {}

export interface CommonsSearchOptions {
  /** Injects a fetch implementation; the default production path uses browser/WebView fetch. */
  fetchImpl?: typeof fetch;
  /** Optional bridge requester injection/fallback for environments without fetch. */
  requester?: HttpRequester;
  signal?: AbortSignal;
  timeoutMs?: number;
  retryDelayMs?: number;
  maxAttempts?: number;
  limit?: number;
}

const AUDIO_MIME_ALLOWLIST: ReadonlySet<string> = new Set([
  'audio/ogg',
  'audio/oga',
  'audio/opus',
  'audio/mpeg',
  'audio/mp3',
  'audio/flac',
  'audio/x-flac',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/vorbis',
]);

const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
  'ogg',
  'oga',
  'opus',
  'flac',
  'mp3',
  'wav',
  'webm',
  'm4a',
  'aac',
  'mp4',
  'spx',
]);

const PERMISSION_API_CODES: ReadonlySet<string> = new Set([
  'badaccess',
  'badaccess-group0',
  'badaccess-groups',
  'permissiondenied',
  'readapidenied',
  'notloggedin',
  'login-required',
  'mwoauth-invalid-authorization',
  'mwoauth-invalid-authorization-invalid-user',
]);

const BUSY_API_CODES: ReadonlySet<string> = new Set([
  'cirrussearch-too-busy-error',
  'maxlag',
  'ratelimited',
  'readonly',
]);

const CC0_SHORT_NAMES: ReadonlySet<string> = new Set([
  'cc0',
  'cc0 1.0',
  'cc zero',
  'cc-zero',
]);

const PD_SHORT_NAMES: ReadonlySet<string> = new Set([
  'public domain',
  'pd',
  'pdm',
  'pdm owner',
  'pdm-owner',
  'public domain mark',
  'public domain mark 1.0',
]);

const CC0_USAGE_TERMS: ReadonlySet<string> = new Set([
  'cc0',
  'cc0 1.0',
  'cc zero',
  'cc-zero',
  'creative commons zero public domain dedication',
  'creative commons public domain dedication',
  'creative commons cc0 1.0 universal public domain dedication',
  'cc0 1.0 universal public domain dedication',
]);

const PD_USAGE_TERMS: ReadonlySet<string> = new Set([
  'public domain',
  'public domain mark',
  'public domain mark 1.0',
  'pdm',
  'pdm owner',
  'pdm-owner',
]);

const CC0_LICENSE_CODES: ReadonlySet<string> = new Set(['cc0']);
const PD_LICENSE_CODES: ReadonlySet<string> = new Set(['pd', 'pdm', 'pdm-owner']);

const INITIAL_FETCH: typeof fetch | null =
  typeof globalThis.fetch === 'function' ? globalThis.fetch : null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function errorDetailText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

/**
 * Decodes HTML entities, removes executable blocks and all markup, then collapses whitespace.
 * API metadata is untrusted HTML; only plain text should ever reach the UI.
 */
export function sanitizeCommonsText(raw: unknown, maxLength = 200): string {
  if (typeof raw !== 'string' || !raw) {
    return '';
  }
  const limit = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : 200;
  let text = raw;
  text = text.replace(
    /<(script|style|iframe|object|embed|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    ' ',
  );
  text = text.replace(/<[^>]*>/g, ' ');
  try {
    text = he.decode(text);
  } catch {
    // Keep the stripped text when an entity is malformed.
  }
  text = text.replace(
    /<(script|style|iframe|object|embed|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    ' ',
  );
  text = text.replace(/<[^>]*>/g, ' ');
  text = text.replace(/[<>]/g, ' ');
  text = text.replace(/[\u0000-\u001F\u007F]/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > limit) {
    const sliced = text.slice(0, Math.max(0, limit - 1)).trimEnd();
    return `${sliced}…`;
  }
  return text;
}

function readExtMetadataValue(extmetadata: Record<string, unknown>, key: string): string {
  const entry = extmetadata[key];
  if (typeof entry === 'string') {
    return entry.trim();
  }
  if (isRecord(entry)) {
    return errorDetailText(entry.value).trim();
  }
  return errorDetailText(entry).trim();
}

function normalizeLicenseText(raw: string): string {
  return sanitizeCommonsText(raw, 300)
    .toLowerCase()
    .replace(/_+/g, ' ')
    .replace(/\s*,\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/g, '')
    .trim();
}

function normalizeLicenseCode(raw: string): string {
  return sanitizeCommonsText(raw, 120).toLowerCase().replace(/\s+/g, ' ').trim();
}

function classifyLicenseUrl(raw: string): CommonsLicenseFamily | 'other' {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'other';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'other';
  }
  if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
    return 'other';
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'creativecommons.org' && host !== 'www.creativecommons.org') {
    return 'other';
  }
  const path = parsed.pathname.toLowerCase();
  // Exact canonical Creative Commons deed paths only; prefix tricks like zero-fake are rejected.
  if (/^\/publicdomain\/zero\/1\.0(?:\/deed\.[a-z]{2}(?:-[a-z]{2,4})?)?\/?$/.test(path)) {
    return 'cc0';
  }
  if (/^\/publicdomain\/mark\/1\.0(?:\/deed\.[a-z]{2}(?:-[a-z]{2,4})?)?\/?$/.test(path)) {
    return 'public-domain';
  }
  return 'other';
}

/**
 * Strict field-specific whitelist matching. Substring checks are intentionally not used:
 * values such as "Not public domain", "non-PD", "CC0 disputed", or zero-fake URL paths
 * must be rejected as unknown.
 */
function classifyLicenseValue(
  raw: string,
  kind: 'short' | 'code' | 'usage' | 'url',
): CommonsLicenseFamily | 'other' {
  if (kind === 'url') {
    return classifyLicenseUrl(raw);
  }
  if (kind === 'code') {
    const code = normalizeLicenseCode(raw);
    if (CC0_LICENSE_CODES.has(code)) {
      return 'cc0';
    }
    if (PD_LICENSE_CODES.has(code)) {
      return 'public-domain';
    }
    return 'other';
  }
  const text = normalizeLicenseText(raw);
  if (!text) {
    return 'other';
  }
  if (kind === 'short') {
    if (CC0_SHORT_NAMES.has(text)) {
      return 'cc0';
    }
    if (PD_SHORT_NAMES.has(text)) {
      return 'public-domain';
    }
    return 'other';
  }
  if (CC0_USAGE_TERMS.has(text)) {
    return 'cc0';
  }
  if (PD_USAGE_TERMS.has(text)) {
    return 'public-domain';
  }
  return 'other';
}

function isTruthyFlag(raw: string): boolean {
  const value = raw.trim().toLowerCase();
  return value === 'true' || value === 'yes' || value === '1';
}

/**
 * Accepts only recordings with explicit, mutually consistent CC0 or public-domain metadata.
 * Any other license, missing license, conflicting field, attribution requirement, or
 * copyrighted public-domain claim is rejected.
 */
export function validateCommonsLicense(
  extmetadata: Record<string, unknown>,
): CommonsLicenseValidation {
  const fields: ReadonlyArray<{
    key: string;
    kind: 'short' | 'code' | 'usage' | 'url';
  }> = [
    { key: 'LicenseShortName', kind: 'short' },
    { key: 'License', kind: 'code' },
    { key: 'UsageTerms', kind: 'usage' },
    { key: 'LicenseUrl', kind: 'url' },
  ];

  const families = new Set<CommonsLicenseFamily>();
  let sawSignal = false;
  for (const field of fields) {
    const raw = readExtMetadataValue(extmetadata, field.key);
    if (!raw.trim()) {
      continue;
    }
    sawSignal = true;
    const family = classifyLicenseValue(raw, field.kind);
    if (family === 'other') {
      return { accepted: false, reason: `unsupported-license:${field.key}` };
    }
    families.add(family);
    if (families.size > 1) {
      return { accepted: false, reason: 'conflicting-licenses' };
    }
  }

  if (!sawSignal || families.size === 0) {
    return { accepted: false, reason: 'missing-license' };
  }

  if (isTruthyFlag(readExtMetadataValue(extmetadata, 'AttributionRequired'))) {
    return { accepted: false, reason: 'attribution-required' };
  }

  const license = families.values().next().value as CommonsLicenseFamily;
  // Commons marks CC0 files as Copyrighted=True, while public-domain files must be False.
  if (license === 'public-domain' && isTruthyFlag(readExtMetadataValue(extmetadata, 'Copyrighted'))) {
    return { accepted: false, reason: 'copyrighted-conflict' };
  }

  return { accepted: true, license };
}

/**
 * Strict allowlist for direct media links: https://upload.wikimedia.org/wikipedia/commons/...
 * No credentials, other hosts, non-https schemes, ports, or traversal segments are accepted.
 */
export function isTrustedCommonsUploadUrl(
  raw: unknown,
  kind: 'audio' | 'image' = 'audio',
): raw is string {
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed || /[\s\u0000-\u001F\u007F]/.test(trimmed)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.port) {
    return false;
  }
  if (parsed.hostname.toLowerCase() !== 'upload.wikimedia.org') {
    return false;
  }
  const path = parsed.pathname;
  if (!path.startsWith('/wikipedia/commons/')) {
    return false;
  }
  if (path.includes('/../') || path.endsWith('/..')) {
    return false;
  }
  if (kind === 'audio') {
    const lower = path.toLowerCase();
    const lastSegment = lower.slice(lower.lastIndexOf('/') + 1);
    const dot = lastSegment.lastIndexOf('.');
    if (dot <= 0) {
      return false;
    }
    const extension = lastSegment.slice(dot + 1);
    if (!AUDIO_EXTENSIONS.has(extension)) {
      return false;
    }
  }
  return true;
}

function normalizeMime(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.trim().toLowerCase().split(';')[0]?.trim() ?? '';
}

function isAllowedAudioInfo(imageInfo: Record<string, unknown>): boolean {
  const mime = normalizeMime(imageInfo.mime);
  const mediatype =
    typeof imageInfo.mediatype === 'string' ? imageInfo.mediatype.trim().toUpperCase() : '';
  if (mediatype && mediatype !== 'AUDIO') {
    return false;
  }
  if (mime === 'application/ogg') {
    // MediaWiki reports Ogg Vorbis as application/ogg; require explicit AUDIO evidence
    // (requested via iiprop=...|mediatype) so Ogg video is never accepted.
    return mediatype === 'AUDIO';
  }
  return AUDIO_MIME_ALLOWLIST.has(mime);
}

function firstImageInfo(raw: unknown): Record<string, unknown> | null {
  const list = Array.isArray(raw) ? raw : [raw];
  for (const item of list) {
    if (isRecord(item)) {
      return item;
    }
  }
  return null;
}

function parseDuration(raw: unknown): number {
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value);
}

function buildDisplayTitle(rawTitle: string, pageId: number): string {
  let title = sanitizeCommonsText(rawTitle, 160);
  title = title.replace(/^(?:file|image|文件|檔案)\s*[:：]\s*/i, '');
  title = title.replace(/\.(?:ogg|oga|opus|flac|mp3|wav|webm|m4a|aac|mp4|spx)$/i, '');
  title = title.replace(/_+/g, ' ');
  title = title.replace(/\s+/g, ' ').trim();
  return title || `开放曲库曲目 ${pageId}`;
}

function mapCommonsPage(raw: unknown): Track | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (raw.missing === true || raw.missing === '') {
    return null;
  }
  if (raw.ns !== undefined && Number(raw.ns) !== 6) {
    return null;
  }
  const pageId = Number(raw.pageid);
  if (!Number.isSafeInteger(pageId) || pageId <= 0) {
    return null;
  }
  const imageInfo = firstImageInfo(raw.imageinfo);
  if (!imageInfo || !isAllowedAudioInfo(imageInfo)) {
    return null;
  }
  const url = typeof imageInfo.url === 'string' ? imageInfo.url.trim() : '';
  if (!isTrustedCommonsUploadUrl(url, 'audio')) {
    return null;
  }
  const extmetadata = isRecord(imageInfo.extmetadata) ? imageInfo.extmetadata : {};
  const license = validateCommonsLicense(extmetadata);
  if (!license.accepted) {
    return null;
  }

  const pageTitle = typeof raw.title === 'string' ? raw.title : '';
  const objectName = sanitizeCommonsText(
    readExtMetadataValue(extmetadata, 'ObjectName'),
    160,
  );
  const title = buildDisplayTitle(objectName || pageTitle, pageId);
  const artist =
    sanitizeCommonsText(
      readExtMetadataValue(extmetadata, 'Artist') ||
        readExtMetadataValue(extmetadata, 'Credit'),
      120,
    ) || '未知作者';
  const rawThumb = typeof imageInfo.thumburl === 'string' ? imageInfo.thumburl.trim() : '';
  const artwork = rawThumb && isTrustedCommonsUploadUrl(rawThumb, 'image') ? rawThumb : '';

  // Quality is intentionally omitted: Commons metadata cannot guarantee audio bitrate/lossless status.
  return {
    id: `${COMMONS_TRACK_ID_PREFIX}${pageId}`,
    title,
    artist,
    album: 'Wikimedia Commons',
    artwork,
    duration: parseDuration(imageInfo.duration),
    platform: COMMONS_PLATFORM,
    url,
  };
}

function extractPages(data: Record<string, unknown>): unknown[] {
  const query = data.query;
  if (!isRecord(query)) {
    return [];
  }
  const rawPages = query.pages;
  let pages: unknown[] = [];
  if (Array.isArray(rawPages)) {
    pages = rawPages;
  } else if (isRecord(rawPages)) {
    pages = Object.values(rawPages);
  }
  const ordered = pages.map((page, index) => ({
    page,
    index,
    sortIndex:
      isRecord(page) && typeof page.index === 'number' && Number.isFinite(page.index)
        ? page.index
        : index,
  }));
  ordered.sort((a, b) => a.sortIndex - b.sortIndex || a.index - b.index);
  return ordered.map((entry) => entry.page);
}

/**
 * Validates and converts an Action API JSON payload into open-library tracks.
 * Throws CommonsSearchError for HTTP-200 API errors or malformed payloads; an empty
 * successful payload returns tracks: [] with rawPageCount: 0.
 */
export function parseCommonsSearchResponse(data: unknown): CommonsSearchParseResult {
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) {
      throw new CommonsSearchError('invalid', '开放曲库返回了空响应');
    }
    try {
      data = JSON.parse(trimmed);
    } catch {
      throw new CommonsSearchError('invalid', '开放曲库返回了无法解析的数据');
    }
  }
  if (!isRecord(data)) {
    throw new CommonsSearchError('invalid', '开放曲库返回了无效的数据');
  }
  if (data.error) {
    const errorObj = isRecord(data.error) ? data.error : null;
    const code = errorObj ? errorDetailText(errorObj.code).trim() : '';
    const lowerCode = code.toLowerCase();
    if (lowerCode && PERMISSION_API_CODES.has(lowerCode)) {
      throw new CommonsSearchError('permission', '开放曲库接口拒绝访问', { code });
    }
    if (lowerCode && BUSY_API_CODES.has(lowerCode)) {
      throw new CommonsSearchError('busy', '开放曲库服务繁忙', {
        code,
        retryable: true,
      });
    }
    // Other HTTP-200 API errors are non-busy service errors and are not auto-retried.
    throw new CommonsSearchError('service', '开放曲库服务返回错误', {
      code: code || undefined,
      retryable: false,
    });
  }

  const hasQuery = isRecord(data.query);
  if (!hasQuery) {
    if ('batchcomplete' in data || Object.keys(data).length === 0) {
      return { tracks: [], rawPageCount: 0, filteredCount: 0 };
    }
    throw new CommonsSearchError('invalid', '开放曲库返回了未知结构');
  }

  const pages = extractPages(data);
  const tracks: Track[] = [];
  const seenIds = new Set<string>();
  let filteredCount = 0;

  for (const page of pages) {
    const track = mapCommonsPage(page);
    if (!track) {
      filteredCount += 1;
      continue;
    }
    if (seenIds.has(track.id)) {
      filteredCount += 1;
      continue;
    }
    seenIds.add(track.id);
    tracks.push(track);
  }

  return { tracks, rawPageCount: pages.length, filteredCount };
}

export function buildCommonsSearchParams(
  query: string,
  limit = COMMONS_SEARCH_LIMIT,
): Record<string, string> {
  const trimmed = query.trim().slice(0, COMMONS_SEARCH_MAX_QUERY_LENGTH);
  const safeLimit = Number.isFinite(limit)
    ? Math.min(Math.max(Math.floor(limit), 1), 50)
    : COMMONS_SEARCH_LIMIT;
  return {
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'search',
    gsrsearch: `${trimmed} filetype:audio`,
    gsrnamespace: '6',
    gsrlimit: String(safeLimit),
    prop: 'imageinfo',
    iiprop: COMMONS_IIPROP,
    iiextmetadatafilter: COMMONS_EXT_METADATA_FILTER,
    origin: '*',
  };
}

function buildCommonsApiUrl(query: string, limit: number): string {
  const url = new URL(COMMONS_API_ENDPOINT);
  for (const [key, value] of Object.entries(buildCommonsSearchParams(query, limit))) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function coerceStatus(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function normalizeRequestFailure(
  error: unknown,
  externallyAborted: boolean,
): CommonsSearchError {
  if (externallyAborted) {
    return new CommonsSearchError('cancelled', '已取消开放曲库搜索');
  }
  if (error instanceof CommonsSearchError) {
    return error;
  }
  const candidate = isRecord(error)
    ? (error as {
        name?: unknown;
        message?: unknown;
        status?: unknown;
        statusCode?: unknown;
        code?: unknown;
        response?: { status?: unknown };
      })
    : null;
  const name = typeof candidate?.name === 'string' ? candidate.name : '';
  const message = typeof candidate?.message === 'string' ? candidate.message : '';
  const status = coerceStatus(
    candidate?.status ?? candidate?.statusCode ?? candidate?.response?.status,
  );
  const code = typeof candidate?.code === 'string' ? candidate.code : undefined;

  if (status === 401 || status === 403) {
    return new CommonsSearchError('permission', '开放曲库接口拒绝访问', {
      status,
      code,
      retryable: false,
    });
  }
  if (status === 429) {
    return new CommonsSearchError('busy', '开放曲库服务繁忙', {
      status,
      code,
      retryable: false,
    });
  }
  if (status !== undefined && status >= 500) {
    return new CommonsSearchError('busy', '开放曲库服务繁忙', {
      status,
      code,
      retryable: true,
    });
  }
  if (status !== undefined && (status < 200 || status >= 300)) {
    return new CommonsSearchError('service', '开放曲库服务返回异常', {
      status,
      code,
      retryable: false,
    });
  }
  if (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    /timed?\s*out|timeout|超时/i.test(message)
  ) {
    return new CommonsSearchError('timeout', '开放曲库请求超时', {
      code,
      retryable: true,
    });
  }
  if (
    name === 'TypeError' ||
    /failed to fetch|fetch failed|networkerror|network request failed|offline|网络/i.test(message)
  ) {
    return new CommonsSearchError('offline', '无法连接开放曲库', {
      code,
      retryable: false,
    });
  }
  return new CommonsSearchError('service', '开放曲库请求失败', {
    status,
    code,
    retryable: false,
  });
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new CommonsSearchError('cancelled', '已取消开放曲库搜索'));
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(new CommonsSearchError('cancelled', '已取消开放曲库搜索'));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
  });
}

function isJsdomEnvironment(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
}

async function requestCommonsViaFetch(
  query: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  limit: number,
  externalSignal?: AbortSignal,
): Promise<HttpResponse<unknown>> {
  if (externalSignal?.aborted) {
    throw new CommonsSearchError('cancelled', '已取消开放曲库搜索');
  }
  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;
  let rejectGuard: ((error: CommonsSearchError) => void) | null = null;
  const guardPromise = new Promise<never>((_, reject) => {
    rejectGuard = reject;
  });
  const onExternalAbort = () => {
    externallyAborted = true;
    controller.abort();
    rejectGuard?.(new CommonsSearchError('cancelled', '已取消开放曲库搜索'));
  };
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
    rejectGuard?.(new CommonsSearchError('timeout', '开放曲库请求超时', { retryable: true }));
  }, timeoutMs);

  try {
    const operation = (async () => {
      // Action API origin=* enables anonymous CORS (Access-Control-Allow-Origin: *),
      // and MediaWiki's allowed author headers include Api-User-Agent for preflight.
      const response = await fetchImpl(buildCommonsApiUrl(query, limit), {
        method: 'GET',
        headers: {
          'Api-User-Agent': COMMONS_API_USER_AGENT,
          Accept: 'application/json',
        },
        credentials: 'omit',
        mode: 'cors',
        signal: controller.signal,
      });
      const status = coerceStatus(response.status) ?? 0;
      let data: unknown = '';
      if (status >= 200 && status < 300) {
        if (typeof response.text === 'function') {
          const text = await response.text();
          if (text.trim()) {
            try {
              data = JSON.parse(text);
            } catch {
              data = text;
            }
          }
        } else if (typeof response.json === 'function') {
          data = await response.json();
        }
      }
      return { status, data };
    })();
    const result = await Promise.race([operation, guardPromise]);
    return { status: result.status, headers: {}, data: result.data };
  } catch (error) {
    if (externallyAborted || externalSignal?.aborted) {
      throw new CommonsSearchError('cancelled', '已取消开放曲库搜索');
    }
    if (timedOut) {
      throw new CommonsSearchError('timeout', '开放曲库请求超时', { retryable: true });
    }
    throw normalizeRequestFailure(error, false);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function requestCommonsViaRequester(
  query: string,
  requester: HttpRequester,
  timeoutMs: number,
  limit: number,
  externalSignal?: AbortSignal,
): Promise<HttpResponse<unknown>> {
  if (externalSignal?.aborted) {
    throw new CommonsSearchError('cancelled', '已取消开放曲库搜索');
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  let externallyAborted = false;
  let rejectCancel: ((error: CommonsSearchError) => void) | null = null;
  const cancelPromise = new Promise<never>((_, reject) => {
    rejectCancel = reject;
  });
  const onAbort = () => {
    externallyAborted = true;
    rejectCancel?.(new CommonsSearchError('cancelled', '已取消开放曲库搜索'));
  };
  externalSignal?.addEventListener('abort', onAbort, { once: true });

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new CommonsSearchError('timeout', '开放曲库请求超时', { retryable: true }));
    }, timeoutMs);
  });

  try {
    const requestPromise = requester<unknown>({
      url: COMMONS_API_ENDPOINT,
      method: 'GET',
      params: buildCommonsSearchParams(query, limit),
      headers: {
        'Api-User-Agent': COMMONS_API_USER_AGENT,
        Accept: 'application/json',
      },
      responseType: 'json',
      timeout: timeoutMs,
    });
    return await Promise.race([requestPromise, timeoutPromise, cancelPromise]);
  } catch (error) {
    throw normalizeRequestFailure(error, externallyAborted || Boolean(externalSignal?.aborted));
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

function interpretCommonsResponse(response: HttpResponse<unknown>): CommonsSearchParseResult {
  const status = coerceStatus(response.status);
  if (status === 401 || status === 403) {
    throw new CommonsSearchError('permission', '开放曲库接口拒绝访问', {
      status,
      retryable: false,
    });
  }
  if (status === 429) {
    throw new CommonsSearchError('busy', '开放曲库服务繁忙', {
      status,
      retryable: false,
    });
  }
  if (status !== undefined && status >= 500) {
    throw new CommonsSearchError('busy', '开放曲库服务繁忙', {
      status,
      retryable: true,
    });
  }
  if (status !== undefined && (status < 200 || status >= 300)) {
    throw new CommonsSearchError('service', '开放曲库服务返回异常', {
      status,
      retryable: false,
    });
  }
  return parseCommonsSearchResponse(response.data);
}

function selectAttempt(
  query: string,
  options: CommonsSearchOptions,
  timeoutMs: number,
  limit: number,
  signal?: AbortSignal,
): () => Promise<HttpResponse<unknown>> {
  if (options.fetchImpl) {
    const fetchImpl = options.fetchImpl;
    return () => requestCommonsViaFetch(query, fetchImpl, timeoutMs, limit, signal);
  }
  if (options.requester) {
    const requester = options.requester;
    return () => requestCommonsViaRequester(query, requester, timeoutMs, limit, signal);
  }
  const currentFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch : null;
  // jsdom/Vitest has a Node fetch global but no browser CORS stack; if tests did not
  // replace it, fall back to the existing bridge so tests never hit the real network.
  const jsdomUntouchedFetch =
    currentFetch !== null && currentFetch === INITIAL_FETCH && isJsdomEnvironment();
  if (currentFetch && !jsdomUntouchedFetch) {
    return () => requestCommonsViaFetch(query, currentFetch, timeoutMs, limit, signal);
  }
  return () => requestCommonsViaRequester(query, httpRequest, timeoutMs, limit, signal);
}

export async function searchCommonsAudio(
  query: string,
  options: CommonsSearchOptions = {},
): Promise<CommonsSearchResult> {
  const trimmed = query.trim().slice(0, COMMONS_SEARCH_MAX_QUERY_LENGTH);
  if (!trimmed) {
    return { tracks: [], rawPageCount: 0, filteredCount: 0 };
  }
  if (options.signal?.aborted) {
    throw new CommonsSearchError('cancelled', '已取消开放曲库搜索');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new CommonsSearchError('offline', '网络不可用');
  }

  const timeoutMs =
    Number.isFinite(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
      ? Math.floor(options.timeoutMs as number)
      : COMMONS_SEARCH_TIMEOUT_MS;
  const retryDelayMs =
    Number.isFinite(options.retryDelayMs) && (options.retryDelayMs ?? 0) >= 0
      ? Math.floor(options.retryDelayMs as number)
      : COMMONS_SEARCH_RETRY_DELAY_MS;
  const maxAttempts = Math.min(
    Math.max(Math.floor(options.maxAttempts ?? COMMONS_SEARCH_MAX_ATTEMPTS), 1),
    3,
  );
  const limit = options.limit ?? COMMONS_SEARCH_LIMIT;

  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      const attemptRequest = selectAttempt(trimmed, options, timeoutMs, limit, options.signal);
      const response = await attemptRequest();
      return interpretCommonsResponse(response);
    } catch (error) {
      const failure =
        error instanceof CommonsSearchError
          ? error
          : new CommonsSearchError('service', '开放曲库请求失败', { retryable: false });
      if (failure.kind === 'cancelled') {
        throw failure;
      }
      if (!failure.retryable || attempt >= maxAttempts) {
        throw failure;
      }
      await delayWithSignal(retryDelayMs, options.signal);
      if (options.signal?.aborted) {
        throw new CommonsSearchError('cancelled', '已取消开放曲库搜索');
      }
    }
  }
}
