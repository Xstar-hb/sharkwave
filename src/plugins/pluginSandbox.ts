import { createMusicUrlHost } from './sourceRoutes';
import bigInt from 'big-integer';
import * as cheerio from 'cheerio';
import CryptoJS from 'crypto-js';
import dayjs from 'dayjs';
import * as he from 'he';
import qs from 'qs';
import type { AudioQuality, PluginMeta, PluginUserVariable } from '../types/music';
import { createAxiosCompat, httpRequest, type HttpRequester } from './httpBridge';

export interface ResolvedMediaSource {
  url: string;
  headers?: Record<string, string>;
  quality: AudioQuality;
  userAgent?: string;
  expiresAt?: number;
  /** Id of the plugin that produced this source (undefined for direct platform resolution). */
  source?: string;
}

export interface MusicFreeSearchResult {
  isEnd?: boolean;
  data?: Array<Record<string, unknown>>;
}

export interface MusicFreeMediaSourceResult {
  isTrial?: boolean;
  isPreview?: boolean;
  expiresAt?: number;
  url?: string;
  headers?: Record<string, string>;
  userAgent?: string;
}

export interface MusicFreeLyricResult {
  rawLrc?: string;
  lrc?: string;
  translation?: string;
}

export interface MusicFreeSheetInfoResult {
  isEnd?: boolean;
  musicList?: Array<Record<string, unknown>>;
  sheetItem?: Record<string, unknown>;
}

export interface MusicFreeAlbumInfoResult {
  isEnd?: boolean;
  musicList?: Array<Record<string, unknown>>;
  albumItem?: Record<string, unknown>;
}

export interface MusicFreePluginModule {
  musicUrlSources?: string[];
  platform: string;
  version: string;
  author?: string;
  srcUrl?: string;
  cacheControl?: string;
  primaryKey?: string[];
  userVariables?: PluginUserVariable[];
  search?: (
    query: string,
    page: number,
    type: 'music' | 'album' | 'sheet' | 'artist' | 'lyric',
  ) => Promise<MusicFreeSearchResult>;
  getMediaSource?: (
    musicItem: Record<string, unknown>,
    quality: AudioQuality,
  ) => Promise<MusicFreeMediaSourceResult | null | undefined>;
  getLyric?: (
    musicItem: Record<string, unknown>,
  ) => Promise<MusicFreeLyricResult | string | null | undefined>;
  getTopLists?: () => Promise<Array<Record<string, unknown>>>;
  getTopListDetail?: (
    topListItem: Record<string, unknown>,
    page?: number,
  ) => Promise<Record<string, unknown>>;
  getRecommendSheetTags?: () => Promise<Record<string, unknown>>;
  getRecommendSheetsByTag?: (
    tag?: Record<string, unknown>,
    page?: number,
  ) => Promise<MusicFreeSearchResult>;
  getMusicSheetInfo?: (
    sheetItem: Record<string, unknown>,
    page?: number,
  ) => Promise<MusicFreeSheetInfoResult>;
  getAlbumInfo?: (
    albumItem: Record<string, unknown>,
    page?: number,
  ) => Promise<MusicFreeAlbumInfoResult>;
  importMusicSheet?: (
    urlLike: string,
  ) => Promise<Array<Record<string, unknown>>>;
}

export interface LoadedPlugin {
  meta: PluginMeta;
  instance: MusicFreePluginModule;
}

export interface LoadPluginOptions {
  id?: string;
  enabled?: boolean;
  addedAt?: number;
  sourceUrl?: string;
  userVariables?: Record<string, string>;
  requester?: HttpRequester;
}

function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function createPluginId(platform: string, sourceUrl?: string): string {
  const asciiSlug = platform
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const hashSeed = sourceUrl ? `${platform}:${sourceUrl}` : platform;
  const suffix = hashString(hashSeed);
  return asciiSlug ? `${asciiSlug}-${suffix}` : `plugin-${suffix}`;
}

function normalizeUserVariablesSpec(raw: unknown): PluginUserVariable[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const spec: PluginUserVariable[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.key === 'string' && typeof candidate.name === 'string') {
      spec.push({
        key: candidate.key,
        name: candidate.name,
        ...(typeof candidate.hint === 'string' ? { hint: candidate.hint } : {}),
      });
    }
  }
  return spec;
}

function asOptionalFn<T>(
  value: unknown,
  thisArg: Record<string, unknown>,
): T | undefined {
  return typeof value === 'function' ? (value.bind(thisArg) as T) : undefined;
}

function normalizePluginModule(rawExports: unknown): MusicFreePluginModule {
  if (!rawExports || typeof rawExports !== 'object' || Array.isArray(rawExports)) {
    throw new Error('Invalid MusicFree plugin: module.exports must be an object');
  }

  const mod = rawExports as Record<string, unknown>;
  const platform = typeof mod.platform === 'string' ? mod.platform.trim() : '';
  if (!platform) {
    throw new Error('Invalid MusicFree plugin: missing non-empty "platform" string');
  }

  const version = typeof mod.version === 'string' && mod.version.trim()
    ? mod.version.trim()
    : '0.0.0';

  return {
    ...mod,
    platform,
    version,
    author: typeof mod.author === 'string' ? mod.author : undefined,
    srcUrl: typeof mod.srcUrl === 'string' ? mod.srcUrl : undefined,
    cacheControl: typeof mod.cacheControl === 'string' ? mod.cacheControl : undefined,
    primaryKey: Array.isArray(mod.primaryKey)
      ? mod.primaryKey.filter((key): key is string => typeof key === 'string')
      : undefined,
    userVariables: normalizeUserVariablesSpec(mod.userVariables),
    search: asOptionalFn<MusicFreePluginModule['search']>(mod.search, mod),
    getMediaSource: asOptionalFn<MusicFreePluginModule['getMediaSource']>(mod.getMediaSource, mod),
    getLyric: asOptionalFn<MusicFreePluginModule['getLyric']>(mod.getLyric, mod),
    getTopLists: asOptionalFn<MusicFreePluginModule['getTopLists']>(mod.getTopLists, mod),
    getTopListDetail: asOptionalFn<MusicFreePluginModule['getTopListDetail']>(
      mod.getTopListDetail,
      mod,
    ),
    getRecommendSheetTags: asOptionalFn<MusicFreePluginModule['getRecommendSheetTags']>(
      mod.getRecommendSheetTags,
      mod,
    ),
    getRecommendSheetsByTag: asOptionalFn<MusicFreePluginModule['getRecommendSheetsByTag']>(
      mod.getRecommendSheetsByTag,
      mod,
    ),
    getMusicSheetInfo: asOptionalFn<MusicFreePluginModule['getMusicSheetInfo']>(
      mod.getMusicSheetInfo,
      mod,
    ),
    getAlbumInfo: asOptionalFn<MusicFreePluginModule['getAlbumInfo']>(mod.getAlbumInfo, mod),
    importMusicSheet: asOptionalFn<MusicFreePluginModule['importMusicSheet']>(
      mod.importMusicSheet,
      mod,
    ),
  };
}

export function loadMusicFreePlugin(
  code: string,
  options?: LoadPluginOptions,
): LoadedPlugin {
  if (typeof code !== 'string' || !code.trim()) {
    throw new Error('Invalid MusicFree plugin: source code is empty');
  }

  const requester = options?.requester ?? httpRequest;
  const axiosCompat = createAxiosCompat(requester);
  const allowlist: Record<string, unknown> = {
    axios: axiosCompat,
    cheerio,
    'crypto-js': CryptoJS,
    dayjs,
    qs,
    he,
    'big-integer': bigInt,
  };

  const sandboxRequire = (moduleName: string): unknown => {
    if (typeof moduleName === 'string' && Object.prototype.hasOwnProperty.call(allowlist, moduleName)) {
      return allowlist[moduleName];
    }
    throw new Error(`Disallowed module requested by plugin: "${String(moduleName)}"`);
  };

  const userVariables = { ...(options?.userVariables ?? {}) };
  const env = {
    getUserVariables: () => ({ ...userVariables }),
    os: 'android',
  };

  const moduleObj: { exports: unknown } = { exports: {} };

  let rawExports: unknown;
  try {
    const host = /\bglobalThis\.lx\b/.test(code) ? createMusicUrlHost(requester) : null;
    const factory = new Function('require', 'module', 'exports', 'env', 'globalThis', code) as (
      req: typeof sandboxRequire,
      mod: typeof moduleObj,
      exp: unknown,
      pluginEnv: typeof env,
      globals: unknown,
    ) => unknown;
    factory(sandboxRequire, moduleObj, moduleObj.exports, env, host ? { lx: host.lx } : globalThis);
    rawExports = host ? host.asModule() : moduleObj.exports;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to evaluate MusicFree plugin: ${detail}`, { cause: err });
  }

  const instance = normalizePluginModule(rawExports);
  const sourceUrl = options?.sourceUrl ?? instance.srcUrl;
  const meta: PluginMeta = {
    id: options?.id ?? createPluginId(instance.platform, sourceUrl),
    name: instance.platform,
    version: instance.version,
    platform: instance.platform,
    musicUrlSources: instance.musicUrlSources,
    enabled: options?.enabled ?? true,
    sourceUrl,
    code,
    userVariablesSpec: instance.userVariables,
    userVariables,
    addedAt: options?.addedAt ?? Date.now(),
  };

  return { meta, instance };
}
