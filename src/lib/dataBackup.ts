import { isStageBackdrop } from '../types/music';
import { AppUpdater, isNativeAndroid } from '../audio/nativeBridge';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { sanitizeAudioEffects } from './audioEffects';
import { APP_VERSION } from './appMeta';
import { classifyColorBucket } from './colorPalette';
import {
  classifyStorageError,
  getLocalStorage,
  loadJson,
  reportStorageError,
  saveJson,
} from './storage';
import {
  ACCOUNT_STORAGE_KEY,
  CLOUD_PLATFORM_IDS,
  loadAccountsFromStorage,
  normalizeAccountsRecord,
  normalizePlatformAccount,
  useAccountStore,
  type AccountRecord,
} from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type {
  AlbumCard,
  AudioEffectsConfig,
  AudioQuality,
  PluginMeta,
  PluginUserVariable,
  StageBackdropStyle,
  StagePlayerTheme,
  Track,
} from '../types/music';

export const BACKUP_SCHEMA = 'sharkwave-backup-v1' as const;

export const BACKUP_STORAGE_KEYS = [
  'sonra:platform-accounts',
  'sonra:synced-albums',
  'vinyl-stage:playlists',
  'vinyl-stage:plugins',
  'sharkwave:audioQuality',
  'sharkwave:stageBackdropStyle',
  'sharkwave_stage_player_theme_v1',
  'sharkwave:audioEffects',
  'sharkwave:gravitySwitchEnabled',
  'sharkwave:wheelSoundEnabled',
  'vinyl-stage:orientationLocked',
  'sharkwave:autoCheckUpdate',
  'sharkwave:audioCacheLimitMb',
  'sharkwave:lyricPrefs',
] as const;

export type BackupStorageKey = (typeof BACKUP_STORAGE_KEYS)[number];
export type BackupScope = 'export' | 'private-mirror' | 'legacy';

export interface SharkWaveBackupSnapshot {
  schema: typeof BACKUP_SCHEMA;
  version: string;
  exportedAt: number;
  data: Record<string, string>;
  scope?: BackupScope;
  includesCredentials?: boolean;
}

export interface ExportBackupOptions {
  /** Native private mirrors keep credentials; user-facing exports exclude them by default. */
  includeCredentials?: boolean;
}

export interface ParseBackupOptions {
  /** Internal native mirror/private compatibility paths may keep credentials. */
  allowCredentials?: boolean;
}

export interface ApplyBackupOptions extends ParseBackupOptions {}

export interface BackupApplySummary {
  restoredKeys: number;
  accountCount: number;
  playlistCount: number;
  albumCount: number;
}

export interface BackupAppliedEvent {
  summary: BackupApplySummary;
  keys: string[];
  scope: BackupScope;
  includesCredentials: boolean;
}

export type BackupAppliedListener = (event: BackupAppliedEvent) => void;

export const BACKUP_APPLIED_EVENT = 'sharkwave:backup-applied';

const backupAppliedListeners = new Set<BackupAppliedListener>();

export function onBackupApplied(listener: BackupAppliedListener): () => void {
  backupAppliedListeners.add(listener);
  return () => {
    backupAppliedListeners.delete(listener);
  };
}

function emitBackupApplied(event: BackupAppliedEvent): void {
  for (const listener of Array.from(backupAppliedListeners)) {
    try {
      listener(event);
    } catch {
      // Listener failures must not break a completed restore.
    }
  }
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.dispatchEvent === 'function' &&
      typeof CustomEvent !== 'undefined'
    ) {
      window.dispatchEvent(new CustomEvent(BACKUP_APPLIED_EVENT, { detail: event }));
    }
  } catch {
    // Ignore environments that disallow custom events.
  }
}

const MAX_JSON_DEPTH = 64;
const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const SENSITIVE_EXACT_KEYS = new Set([
  'cookie',
  'cookies',
  'token',
  'auth',
  'authorization',
  'password',
  'passwd',
  'pwd',
  'secret',
  'session',
  'sessionid',
  'sessionkey',
  'credential',
  'credentials',
  'apikey',
  'accesskey',
  'privatekey',
  'ticket',
  'csrf',
  'gtk',
  'skey',
  'pskey',
  'qmkeyst',
  'musicu',
  'musickey',
  'qqmusickey',
  'wxskey',
  'viptoken',
  'refreshtoken',
  'accesstoken',
  'idtoken',
]);

const SENSITIVE_KEY_PATTERN =
  /(cookie|token|secret|password|passwd|authorization|credential|session|privatekey|apikey|accesskey|musicu|qmkeyst|qqmusickey|musickey|wxskey|pskey|csrf|skey|gtk)/;
const SECRET_USER_VARIABLE_PATTERN = /cookie|token|secret|key|auth|password/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSensitivePropertyKey(key: string): boolean {
  const normalized = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!normalized) return false;
  return (
    SENSITIVE_EXACT_KEYS.has(normalized) ||
    SENSITIVE_KEY_PATTERN.test(normalized) ||
    normalized.endsWith('auth')
  );
}

function redactPrivateValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_JSON_DEPTH) {
    throw new Error('备份数据结构嵌套过深');
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactPrivateValue(item, depth + 1));
  }
  if (!isPlainRecord(value)) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) continue;
    if (key === 'userVariables' && isPlainRecord(child)) {
      const redactedVars: Record<string, unknown> = {};
      for (const [varKey, varValue] of Object.entries(child)) {
        if (DANGEROUS_OBJECT_KEYS.has(varKey)) continue;
        if (SECRET_USER_VARIABLE_PATTERN.test(varKey)) continue;
        redactedVars[varKey] = redactPrivateValue(varValue, depth + 1);
      }
      out[key] = redactedVars;
      continue;
    }
    if (isSensitivePropertyKey(key)) continue;
    out[key] = redactPrivateValue(child, depth + 1);
  }
  return out;
}

function cloneSafeJson(value: unknown, depth = 0): unknown {
  if (depth > MAX_JSON_DEPTH) {
    throw new Error('备份数据结构嵌套过深');
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneSafeJson(item, depth + 1));
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (DANGEROUS_OBJECT_KEYS.has(key)) continue;
      out[key] = cloneSafeJson(child, depth + 1);
    }
    return out;
  }
  return value;
}

function invalidBackupData(key: string, detail: string): Error {
  return new Error(`备份数据校验失败（${key}）：${detail}`);
}

const VALID_COLOR_BUCKETS = new Set([
  'crimson',
  'amber',
  'emerald',
  'ocean',
  'violet',
  'obsidian',
]);

function normalizeTrack(
  raw: unknown,
  key: string,
  cardIndex: number,
  trackIndex: number,
): Track {
  const where = `第 ${cardIndex + 1} 项第 ${trackIndex + 1} 首曲目`;
  if (!isPlainRecord(raw)) {
    throw invalidBackupData(key, `${where}不是有效对象`);
  }
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id.trim()) {
    throw invalidBackupData(key, `${where}缺少有效 id`);
  }
  const readString = (field: string, fallback = ''): string => {
    const value = raw[field];
    if (value === undefined) return fallback;
    if (typeof value !== 'string') {
      throw invalidBackupData(key, `${where}的 ${field} 字段无效`);
    }
    return value;
  };
  const title = readString('title');
  const artist = readString('artist');
  const album = readString('album');
  const artwork = readString('artwork');
  const platform = readString('platform');

  const durationRaw = raw.duration === undefined ? 0 : raw.duration;
  if (
    typeof durationRaw !== 'number' ||
    !Number.isFinite(durationRaw) ||
    durationRaw < 0
  ) {
    throw invalidBackupData(key, `${where}的 duration 字段无效`);
  }

  const track: Track = {
    id,
    title,
    artist,
    album,
    artwork,
    duration: durationRaw,
    platform,
  };

  if (raw.url !== undefined) {
    if (typeof raw.url !== 'string') {
      throw invalidBackupData(key, `${where}的 url 字段无效`);
    }
    track.url = raw.url;
  }
  if (raw.headers !== undefined) {
    if (!isPlainRecord(raw.headers)) {
      throw invalidBackupData(key, `${where}的 headers 字段无效`);
    }
    const headers: Record<string, string> = {};
    for (const [headerKey, headerValue] of Object.entries(raw.headers)) {
      if (DANGEROUS_OBJECT_KEYS.has(headerKey)) continue;
      if (typeof headerValue !== 'string') {
        throw invalidBackupData(key, `${where}的 headers 字段无效`);
      }
      headers[headerKey] = headerValue;
    }
    if (Object.keys(headers).length > 0) {
      track.headers = headers;
    }
  }
  if (raw.rawLrc !== undefined) {
    if (typeof raw.rawLrc !== 'string') {
      throw invalidBackupData(key, `${where}的 rawLrc 字段无效`);
    }
    track.rawLrc = raw.rawLrc;
  }
  if (raw.quality !== undefined) {
    if (
      raw.quality !== 'low' &&
      raw.quality !== 'standard' &&
      raw.quality !== 'high' &&
      raw.quality !== 'super'
    ) {
      throw invalidBackupData(key, `${where}的 quality 字段无效`);
    }
    track.quality = raw.quality;
  }
  if (raw.dominantColor !== undefined) {
    if (typeof raw.dominantColor !== 'string') {
      throw invalidBackupData(key, `${where}的 dominantColor 字段无效`);
    }
    track.dominantColor = raw.dominantColor;
  }
  if (raw.localUri !== undefined) {
    if (typeof raw.localUri !== 'string') {
      throw invalidBackupData(key, `${where}的 localUri 字段无效`);
    }
    track.localUri = raw.localUri;
  }
  if (raw.rawPluginItem !== undefined) {
    if (!isPlainRecord(raw.rawPluginItem)) {
      throw invalidBackupData(key, `${where}的 rawPluginItem 字段无效`);
    }
    track.rawPluginItem = cloneSafeJson(raw.rawPluginItem) as Record<string, unknown>;
  }
  return track;
}

function normalizeAlbumCard(raw: unknown, key: string, index: number): AlbumCard {
  const where = `第 ${index + 1} 项`;
  if (!isPlainRecord(raw)) {
    throw invalidBackupData(key, `${where}不是有效对象`);
  }
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id.trim()) {
    throw invalidBackupData(key, `${where}缺少有效 id`);
  }
  const readString = (field: string, fallback = ''): string => {
    const value = raw[field];
    if (value === undefined) return fallback;
    if (typeof value !== 'string') {
      throw invalidBackupData(key, `${where}的 ${field} 字段无效`);
    }
    return value;
  };
  const title = readString('title');
  const subtitle = readString('subtitle');
  const artwork = readString('artwork');
  const dominantColor = readString('dominantColor', '#3A3E47');
  const platform = readString('platform');

  let colorBucket: AlbumCard['colorBucket'];
  if (raw.colorBucket === undefined) {
    colorBucket = classifyColorBucket(dominantColor);
  } else {
    if (typeof raw.colorBucket !== 'string' || !VALID_COLOR_BUCKETS.has(raw.colorBucket)) {
      throw invalidBackupData(key, `${where}的 colorBucket 字段无效`);
    }
    colorBucket = raw.colorBucket as AlbumCard['colorBucket'];
  }

  const kind = raw.kind === undefined ? 'playlist' : raw.kind;
  if (kind !== 'album' && kind !== 'playlist' && kind !== 'single') {
    throw invalidBackupData(key, `${where}的 kind 字段无效`);
  }

  const tracksRaw = raw.tracks === undefined ? [] : raw.tracks;
  if (!Array.isArray(tracksRaw)) {
    throw invalidBackupData(key, `${where}的 tracks 字段无效`);
  }
  const tracks = tracksRaw.map((track, trackIndex) =>
    normalizeTrack(track, key, index, trackIndex),
  );

  const card: AlbumCard = {
    id,
    title,
    subtitle,
    artwork,
    dominantColor,
    colorBucket,
    platform,
    kind,
    tracks,
  };

  if (raw.sourceUrl !== undefined) {
    if (typeof raw.sourceUrl !== 'string') {
      throw invalidBackupData(key, `${where}的 sourceUrl 字段无效`);
    }
    card.sourceUrl = raw.sourceUrl;
  }
  if (raw.syncedAt !== undefined) {
    if (typeof raw.syncedAt !== 'number' || !Number.isFinite(raw.syncedAt)) {
      throw invalidBackupData(key, `${where}的 syncedAt 字段无效`);
    }
    card.syncedAt = raw.syncedAt;
  }
  if (raw.rawPluginItem !== undefined) {
    if (!isPlainRecord(raw.rawPluginItem)) {
      throw invalidBackupData(key, `${where}的 rawPluginItem 字段无效`);
    }
    card.rawPluginItem = cloneSafeJson(raw.rawPluginItem) as Record<string, unknown>;
  }
  if (raw.exploreKind !== undefined) {
    if (raw.exploreKind !== 'sheet' && raw.exploreKind !== 'toplist') {
      throw invalidBackupData(key, `${where}的 exploreKind 字段无效`);
    }
    card.exploreKind = raw.exploreKind;
  }
  return card;
}

function normalizeAlbumCardList(raw: unknown, key: string): AlbumCard[] {
  if (!Array.isArray(raw)) {
    throw invalidBackupData(key, '必须是数组');
  }
  return raw.map((item, index) => normalizeAlbumCard(item, key, index));
}

function normalizePluginMeta(raw: unknown, index: number): PluginMeta {
  const key = 'vinyl-stage:plugins';
  const where = `第 ${index + 1} 项`;
  if (!isPlainRecord(raw)) {
    throw invalidBackupData(key, `${where}不是有效对象`);
  }
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id.trim()) {
    throw invalidBackupData(key, `${where}缺少有效 id`);
  }
  const readString = (field: string, fallback = ''): string => {
    const value = raw[field];
    if (value === undefined) return fallback;
    if (typeof value !== 'string') {
      throw invalidBackupData(key, `${where}的 ${field} 字段无效`);
    }
    return value;
  };
  const name = readString('name');
  const version = readString('version');
  const platform = readString('platform');
  const code = readString('code');

  const enabledRaw = raw.enabled === undefined ? false : raw.enabled;
  if (typeof enabledRaw !== 'boolean') {
    throw invalidBackupData(key, `${where}的 enabled 字段无效`);
  }
  const addedAtRaw = raw.addedAt === undefined ? 0 : raw.addedAt;
  if (typeof addedAtRaw !== 'number' || !Number.isFinite(addedAtRaw) || addedAtRaw < 0) {
    throw invalidBackupData(key, `${where}的 addedAt 字段无效`);
  }

  const plugin: PluginMeta = {
    id,
    name,
    version,
    platform,
    enabled: enabledRaw,
    code,
    addedAt: addedAtRaw,
  };

  if (raw.sourceUrl !== undefined) {
    if (typeof raw.sourceUrl !== 'string') {
      throw invalidBackupData(key, `${where}的 sourceUrl 字段无效`);
    }
    plugin.sourceUrl = raw.sourceUrl;
  }

  if (raw.userVariablesSpec !== undefined) {
    if (!Array.isArray(raw.userVariablesSpec)) {
      throw invalidBackupData(key, `${where}的 userVariablesSpec 字段无效`);
    }
    const spec: PluginUserVariable[] = [];
    for (const item of raw.userVariablesSpec) {
      if (!isPlainRecord(item)) continue;
      if (typeof item.key !== 'string' || typeof item.name !== 'string') continue;
      spec.push({
        key: item.key,
        name: item.name,
        ...(typeof item.hint === 'string' ? { hint: item.hint } : {}),
      });
    }
    plugin.userVariablesSpec = spec;
  }

  if (raw.userVariables !== undefined) {
    if (!isPlainRecord(raw.userVariables)) {
      throw invalidBackupData(key, `${where}的 userVariables 字段无效`);
    }
    const variables: Record<string, string> = {};
    for (const [varKey, varValue] of Object.entries(raw.userVariables)) {
      if (DANGEROUS_OBJECT_KEYS.has(varKey)) continue;
      if (typeof varValue !== 'string') {
        throw invalidBackupData(key, `${where}的 userVariables 字段无效`);
      }
      variables[varKey] = varValue;
    }
    plugin.userVariables = variables;
  }

  return plugin;
}

function normalizePluginList(raw: unknown): PluginMeta[] {
  const key = 'vinyl-stage:plugins';
  if (!Array.isArray(raw)) {
    throw invalidBackupData(key, '必须是数组');
  }
  return raw.map((item, index) => normalizePluginMeta(item, index));
}

function normalizePlatformAccountsPayload(raw: unknown, key: string): AccountRecord {
  if (!isPlainRecord(raw)) {
    throw invalidBackupData(key, '账号数据必须是对象');
  }
  const accounts: AccountRecord = {};
  for (const platform of CLOUD_PLATFORM_IDS) {
    if (!Object.prototype.hasOwnProperty.call(raw, platform)) continue;
    const normalized = normalizePlatformAccount(platform, raw[platform]);
    if (!normalized) {
      throw invalidBackupData(key, `账号 ${platform} 数据无效`);
    }
    accounts[platform] = normalized;
  }
  return accounts;
}

function clampLyricOffsetSec(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.max(-5, Math.min(5, Math.round(sec * 2) / 2));
}

function normalizeLyricPrefs(raw: unknown): {
  showLyricTranslation: boolean;
  lyricOffsetSec: number;
} {
  const key = 'sharkwave:lyricPrefs';
  if (!isPlainRecord(raw)) {
    throw invalidBackupData(key, '歌词偏好必须是对象');
  }
  const showRaw = raw.showLyricTranslation === undefined ? true : raw.showLyricTranslation;
  if (typeof showRaw !== 'boolean') {
    throw invalidBackupData(key, 'showLyricTranslation 字段无效');
  }
  const offsetRaw = raw.lyricOffsetSec === undefined ? 0 : raw.lyricOffsetSec;
  if (typeof offsetRaw !== 'number' || !Number.isFinite(offsetRaw)) {
    throw invalidBackupData(key, 'lyricOffsetSec 字段无效');
  }
  return {
    showLyricTranslation: showRaw,
    lyricOffsetSec: clampLyricOffsetSec(offsetRaw),
  };
}

const BOOLEAN_BACKUP_KEYS = new Set<string>([
  'sharkwave:gravitySwitchEnabled',
  'sharkwave:wheelSoundEnabled',
  'vinyl-stage:orientationLocked',
  'sharkwave:autoCheckUpdate',
]);

function normalizeBackupValue(key: BackupStorageKey, value: unknown): unknown {
  switch (key) {
    case 'sonra:platform-accounts':
      return normalizePlatformAccountsPayload(value, key);
    case 'sonra:synced-albums':
    case 'vinyl-stage:playlists':
      return normalizeAlbumCardList(value, key);
    case 'vinyl-stage:plugins':
      return normalizePluginList(value);
    case 'sharkwave:audioQuality':
      if (value !== 'low' && value !== 'standard' && value !== 'high' && value !== 'super') {
        throw invalidBackupData(key, '音质设置无效');
      }
      return value;
    case 'sharkwave:stageBackdropStyle':
      if (!isStageBackdrop(value)) {
        throw invalidBackupData(key, '背景样式设置无效');
      }
      return value;
    case 'sharkwave_stage_player_theme_v1':
      if (value !== 'classic' && value !== 'walnut') {
        throw invalidBackupData(key, '播放器主题设置无效');
      }
      return value;
    case 'sharkwave:audioEffects':
      if (!isPlainRecord(value)) {
        throw invalidBackupData(key, '音效设置必须是对象');
      }
      return sanitizeAudioEffects(value as Partial<AudioEffectsConfig>);
    case 'sharkwave:audioCacheLimitMb': {
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        !Number.isInteger(value) ||
        value < 64 ||
        value > 16384
      ) {
        throw invalidBackupData(key, '缓存上限设置无效');
      }
      return value;
    }
    case 'sharkwave:lyricPrefs':
      return normalizeLyricPrefs(value);
    default:
      if (BOOLEAN_BACKUP_KEYS.has(key)) {
        if (typeof value !== 'boolean') {
          throw invalidBackupData(key, '开关设置必须是布尔值');
        }
        return value;
      }
      throw invalidBackupData(key, '不支持的存储键');
  }
}

export function exportBackupSnapshot(options: ExportBackupOptions = {}): string {
  const includeCredentials = options.includeCredentials === true;
  const storage = getLocalStorage();
  if (!storage) {
    reportStorageError({
      operation: 'read',
      key: '*',
      reason: 'unavailable',
      message: '本地存储不可用，无法导出备份',
    });
    throw new Error('本地存储不可用，无法导出备份');
  }

  const data: Record<string, string> = {};
  for (const key of BACKUP_STORAGE_KEYS) {
    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch (error) {
      reportStorageError({
        operation: 'read',
        key,
        reason: classifyStorageError(error),
        message: '读取本地数据失败，无法导出备份',
        cause: error,
      });
      throw new Error('读取本地数据失败，无法导出备份');
    }
    if (raw === null) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Skip corrupt keys so the exported snapshot remains restorable.
      continue;
    }
    try {
      const candidate = includeCredentials ? parsed : redactPrivateValue(parsed);
      const normalized = normalizeBackupValue(key, candidate);
      // Private mirrors keep full fidelity (including nested private fields);
      // public exports only contain the validated, redacted shape.
      data[key] = JSON.stringify(
        includeCredentials ? cloneSafeJson(parsed) : normalized,
      );
    } catch {
      // Skip invalid persisted entries; import validation would reject them.
    }
  }

  const snapshot: SharkWaveBackupSnapshot = {
    schema: BACKUP_SCHEMA,
    version: APP_VERSION,
    exportedAt: Date.now(),
    scope: includeCredentials ? 'private-mirror' : 'export',
    includesCredentials: includeCredentials,
    data,
  };
  return JSON.stringify(snapshot, null, 2);
}

export function parseAndValidateBackup(
  raw: string,
  options: ParseBackupOptions = {},
): SharkWaveBackupSnapshot {
  if (!raw || typeof raw !== 'string') {
    throw new Error('备份内容为空');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式');
  }
  if (!isPlainRecord(parsed)) {
    throw new Error('备份数据结构无效');
  }
  const obj = parsed;
  if (obj.schema !== BACKUP_SCHEMA || !isPlainRecord(obj.data)) {
    throw new Error('不支持的备份格式，请选择 SharkWave 导出的备份文件');
  }

  let scope: BackupScope = 'legacy';
  if (obj.scope !== undefined) {
    if (obj.scope !== 'export' && obj.scope !== 'private-mirror') {
      throw new Error('备份元数据无效');
    }
    scope = obj.scope;
  }
  let includesCredentials: boolean | undefined;
  if (obj.includesCredentials !== undefined) {
    if (typeof obj.includesCredentials !== 'boolean') {
      throw new Error('备份元数据无效');
    }
    includesCredentials = obj.includesCredentials;
  }
  if (scope === 'export' && includesCredentials === true) {
    throw new Error('备份元数据不一致');
  }
  if (scope === 'private-mirror' && includesCredentials === false) {
    throw new Error('备份元数据不一致');
  }
  if (includesCredentials === undefined) {
    if (scope === 'export') includesCredentials = false;
    if (scope === 'private-mirror') includesCredentials = true;
  }

  let version = 'unknown';
  if (obj.version !== undefined) {
    if (typeof obj.version !== 'string') {
      throw new Error('备份元数据无效');
    }
    version = obj.version;
  }
  let exportedAt = Date.now();
  if (obj.exportedAt !== undefined) {
    if (typeof obj.exportedAt !== 'number' || !Number.isFinite(obj.exportedAt)) {
      throw new Error('备份元数据无效');
    }
    exportedAt = obj.exportedAt;
  }

  const allowCredentials = options.allowCredentials === true;
  // Only internal callers that explicitly opt in may keep credentials;
  // forged private-mirror files and legacy snapshots are sanitized by default.
  const preserveCredentials = allowCredentials;

  const dataObj = obj.data;
  const cleanData: Record<string, string> = {};
  for (const key of BACKUP_STORAGE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(dataObj, key)) continue;
    const rawValue = dataObj[key];
    if (typeof rawValue !== 'string') {
      throw invalidBackupData(key, '存储值必须是 JSON 字符串');
    }
    let parsedValue: unknown;
    try {
      parsedValue = JSON.parse(rawValue);
    } catch {
      throw invalidBackupData(key, 'JSON 内容已损坏');
    }
    let normalized = normalizeBackupValue(key, parsedValue);
    if (!preserveCredentials) {
      normalized = normalizeBackupValue(key, redactPrivateValue(normalized));
    }
    cleanData[key] = JSON.stringify(normalized);
  }
  if (Object.keys(cleanData).length === 0) {
    throw new Error('备份文件中没有可恢复的 SharkWave 数据');
  }

  const snapshot: SharkWaveBackupSnapshot = {
    schema: BACKUP_SCHEMA,
    version,
    exportedAt,
    data: cleanData,
    scope,
  };
  if (includesCredentials !== undefined) {
    snapshot.includesCredentials = includesCredentials;
  }
  return snapshot;
}

function tryParseJson(raw: string | null | undefined): unknown {
  if (raw === null || raw === undefined) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function normalizeAlbumCardsLenient(raw: unknown): AlbumCard[] {
  if (!Array.isArray(raw)) return [];
  const cards: AlbumCard[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    try {
      cards.push(normalizeAlbumCard(raw[i], 'hydrate', i));
    } catch {
      // Skip corrupt cards instead of preventing app startup.
    }
  }
  return cards;
}

function normalizePluginListLenient(raw: unknown): PluginMeta[] {
  if (!Array.isArray(raw)) return [];
  const plugins: PluginMeta[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    try {
      plugins.push(normalizePluginMeta(raw[i], i));
    } catch {
      // Skip corrupt plugins instead of preventing app startup.
    }
  }
  return plugins;
}

function hydrateStoresFromLocalStorage(): void {
  const accounts = loadAccountsFromStorage();
  useAccountStore.setState({ accounts, storageError: null });

  const syncedAlbumsRaw = loadJson<unknown>('sonra:synced-albums', [], Array.isArray);
  const syncedAlbums = normalizeAlbumCardsLenient(syncedAlbumsRaw);
  const playlistsRaw = loadJson<unknown>('vinyl-stage:playlists', [], Array.isArray);
  const playlists = normalizeAlbumCardsLenient(playlistsRaw);
  const pluginsRaw = loadJson<unknown>('vinyl-stage:plugins', [], Array.isArray);
  const plugins = normalizePluginListLenient(pluginsRaw);

  useLibraryStore.setState({
    albums: syncedAlbums.length > 0 ? syncedAlbums : DEMO_ALBUMS,
    playlists,
    plugins,
    orientationLocked: loadJson<boolean>('vinyl-stage:orientationLocked', true),
    gravitySwitchEnabled: loadJson<boolean>('sharkwave:gravitySwitchEnabled', false),
    wheelSoundEnabled: loadJson<boolean>('sharkwave:wheelSoundEnabled', true),
  });

  const q = loadJson<string>('sharkwave:audioQuality', 'high');
  const quality: AudioQuality =
    q === 'low' || q === 'standard' || q === 'high' || q === 'super' ? q : 'high';
  const b = loadJson<string>('sharkwave:stageBackdropStyle', 'ambient');
  const stageBackdropStyle: StageBackdropStyle = isStageBackdrop(b) ? b : 'ambient';
  const t = loadJson<string>('sharkwave_stage_player_theme_v1', 'classic');
  const stagePlayerTheme: StagePlayerTheme = t === 'walnut' ? 'walnut' : 'classic';
  const fx = loadJson<unknown>('sharkwave:audioEffects', null, isPlainRecord);
  const audioEffects = sanitizeAudioEffects(
    isPlainRecord(fx) ? (fx as Partial<AudioEffectsConfig>) : undefined,
  );
  const lyricPrefs = loadJson<unknown>('sharkwave:lyricPrefs', null, isPlainRecord);
  const nextPlayerState: Partial<ReturnType<typeof usePlayerStore.getState>> = {
    quality,
    stageBackdropStyle,
    stagePlayerTheme,
    audioEffects,
  };
  if (isPlainRecord(lyricPrefs)) {
    nextPlayerState.showLyricTranslation =
      typeof lyricPrefs.showLyricTranslation === 'boolean'
        ? lyricPrefs.showLyricTranslation
        : true;
    nextPlayerState.lyricOffsetSec = clampLyricOffsetSec(
      typeof lyricPrefs.lyricOffsetSec === 'number' &&
        Number.isFinite(lyricPrefs.lyricOffsetSec)
        ? lyricPrefs.lyricOffsetSec
        : 0,
    );
  }
  usePlayerStore.setState(nextPlayerState);
}

function readExistingAccountsForMerge(previousRaw: string | null): AccountRecord {
  const fromStorage = normalizeAccountsRecord(tryParseJson(previousRaw));
  const fromStore = normalizeAccountsRecord(useAccountStore.getState().accounts);
  return { ...fromStorage, ...fromStore };
}

function mergeImportedAccounts(imported: AccountRecord, existing: AccountRecord): AccountRecord {
  const merged: AccountRecord = { ...existing };
  for (const platform of CLOUD_PLATFORM_IDS) {
    const next = imported[platform];
    if (!next) continue;
    const prev = existing[platform];
    if (prev && prev.uid === next.uid) {
      // Public exports omit credentials; keep the local session for the same account.
      merged[platform] = { ...prev, ...next };
    } else {
      merged[platform] = next;
    }
  }
  return merged;
}

function readExistingPluginsForMerge(previousRaw: string | null): PluginMeta[] {
  const fromStorage = normalizePluginListLenient(tryParseJson(previousRaw));
  const fromStore = normalizePluginListLenient(useLibraryStore.getState().plugins);
  const map = new Map<string, PluginMeta>();
  for (const plugin of fromStorage) map.set(plugin.id, plugin);
  for (const plugin of fromStore) map.set(plugin.id, plugin);
  return Array.from(map.values());
}

function mergeImportedPlugins(imported: PluginMeta[], existing: PluginMeta[]): PluginMeta[] {
  const existingById = new Map(existing.map((plugin) => [plugin.id, plugin]));
  return imported.map((plugin) => {
    const local = existingById.get(plugin.id);
    if (!local?.userVariables) return plugin;
    // Keep local secret variables that credential-free exports intentionally omitted.
    const mergedVariables: Record<string, string> = { ...(local.userVariables ?? {}) };
    for (const [varKey, varValue] of Object.entries(plugin.userVariables ?? {})) {
      mergedVariables[varKey] = varValue;
    }
    return Object.keys(mergedVariables).length > 0
      ? { ...plugin, userVariables: mergedVariables }
      : plugin;
  });
}

interface StoreStateSnapshot {
  accounts: AccountRecord;
  storageError: string | null;
  albums: AlbumCard[];
  playlists: AlbumCard[];
  plugins: PluginMeta[];
  orientationLocked: boolean;
  gravitySwitchEnabled: boolean;
  wheelSoundEnabled: boolean;
  quality: AudioQuality;
  stageBackdropStyle: StageBackdropStyle;
  stagePlayerTheme: StagePlayerTheme;
  audioEffects: AudioEffectsConfig;
  showLyricTranslation: boolean;
  lyricOffsetSec: number;
}

function captureStoreSnapshot(): StoreStateSnapshot {
  const accountState = useAccountStore.getState();
  const libraryState = useLibraryStore.getState();
  const playerState = usePlayerStore.getState();
  return {
    accounts: { ...accountState.accounts },
    storageError: accountState.storageError,
    albums: libraryState.albums,
    playlists: libraryState.playlists,
    plugins: libraryState.plugins,
    orientationLocked: libraryState.orientationLocked,
    gravitySwitchEnabled: libraryState.gravitySwitchEnabled,
    wheelSoundEnabled: libraryState.wheelSoundEnabled,
    quality: playerState.quality,
    stageBackdropStyle: playerState.stageBackdropStyle,
    stagePlayerTheme: playerState.stagePlayerTheme,
    audioEffects: playerState.audioEffects,
    showLyricTranslation: playerState.showLyricTranslation,
    lyricOffsetSec: playerState.lyricOffsetSec,
  };
}

function restoreStoreSnapshot(snapshot: StoreStateSnapshot): void {
  useAccountStore.setState({
    accounts: snapshot.accounts,
    storageError: snapshot.storageError,
  });
  useLibraryStore.setState({
    albums: snapshot.albums,
    playlists: snapshot.playlists,
    plugins: snapshot.plugins,
    orientationLocked: snapshot.orientationLocked,
    gravitySwitchEnabled: snapshot.gravitySwitchEnabled,
    wheelSoundEnabled: snapshot.wheelSoundEnabled,
  });
  usePlayerStore.setState({
    quality: snapshot.quality,
    stageBackdropStyle: snapshot.stageBackdropStyle,
    stagePlayerTheme: snapshot.stagePlayerTheme,
    audioEffects: snapshot.audioEffects,
    showLyricTranslation: snapshot.showLyricTranslation,
    lyricOffsetSec: snapshot.lyricOffsetSec,
  });
}

export function applyBackupSnapshot(
  raw: string,
  options: ApplyBackupOptions = {},
): BackupApplySummary {
  const allowCredentials = options.allowCredentials === true;
  const snapshot = parseAndValidateBackup(raw, { allowCredentials });
  const storage = getLocalStorage();
  if (!storage) {
    reportStorageError({
      operation: 'read',
      key: '*',
      reason: 'unavailable',
      message: '本地存储不可用，无法恢复备份',
    });
    throw new Error('本地存储不可用，无法恢复备份');
  }

  const keysToWrite = BACKUP_STORAGE_KEYS.filter(
    (key) => snapshot.data[key] !== undefined,
  );
  const previousValues = new Map<string, string | null>();
  for (const key of keysToWrite) {
    try {
      previousValues.set(key, storage.getItem(key));
    } catch (error) {
      reportStorageError({
        operation: 'read',
        key,
        reason: classifyStorageError(error),
        message: '读取本地存储失败，备份未导入',
        cause: error,
      });
      throw new Error('读取本地存储失败，备份未导入');
    }
  }

  const dataToWrite: Record<string, string> = {};
  for (const key of keysToWrite) {
    if (allowCredentials) {
      dataToWrite[key] = snapshot.data[key];
      continue;
    }
    // External imports must never write account/session credentials into storage,
    // even for legacy or hand-crafted files that still contain them.
    const parsedValue = JSON.parse(snapshot.data[key]);
    const sanitized = normalizeBackupValue(key, redactPrivateValue(parsedValue));
    dataToWrite[key] = JSON.stringify(sanitized);
  }

  if (dataToWrite[ACCOUNT_STORAGE_KEY] !== undefined) {
    const importedAccounts = normalizeAccountsRecord(
      JSON.parse(dataToWrite[ACCOUNT_STORAGE_KEY]),
    );
    const existingAccounts = readExistingAccountsForMerge(
      previousValues.get(ACCOUNT_STORAGE_KEY) ?? null,
    );
    dataToWrite[ACCOUNT_STORAGE_KEY] = JSON.stringify(
      mergeImportedAccounts(importedAccounts, existingAccounts),
    );
  }

  if (!allowCredentials && dataToWrite['vinyl-stage:plugins'] !== undefined) {
    const importedPlugins = normalizePluginList(
      JSON.parse(dataToWrite['vinyl-stage:plugins']),
    );
    const existingPlugins = readExistingPluginsForMerge(
      previousValues.get('vinyl-stage:plugins') ?? null,
    );
    dataToWrite['vinyl-stage:plugins'] = JSON.stringify(
      mergeImportedPlugins(importedPlugins, existingPlugins),
    );
  }

  const storeSnapshot = captureStoreSnapshot();
  const attemptedKeys: string[] = [];

  const rollbackStorage = () => {
    for (const key of [...attemptedKeys].reverse()) {
      const previous = previousValues.get(key) ?? null;
      try {
        if (previous === null) {
          storage.removeItem(key);
        } else {
          storage.setItem(key, previous);
        }
      } catch (error) {
        reportStorageError({
          operation: 'write',
          key,
          reason: classifyStorageError(error),
          message: '回滚本地存储失败',
          cause: error,
        });
      }
    }
  };

  try {
    for (const key of keysToWrite) {
      attemptedKeys.push(key);
      storage.setItem(key, dataToWrite[key]);
    }
  } catch (error) {
    const failedKey = attemptedKeys[attemptedKeys.length - 1] ?? '*';
    rollbackStorage();
    reportStorageError({
      operation: 'write',
      key: failedKey,
      reason: classifyStorageError(error),
      message: '写入本地存储失败，已回滚所有更改',
      cause: error,
    });
    throw new Error('写入本地存储失败，已回滚所有更改');
  }

  try {
    hydrateStoresFromLocalStorage();
  } catch (error) {
    rollbackStorage();
    restoreStoreSnapshot(storeSnapshot);
    reportStorageError({
      operation: 'read',
      key: '*',
      reason: classifyStorageError(error),
      message: '恢复备份后刷新应用状态失败，已回滚',
      cause: error,
    });
    throw new Error('恢复备份后刷新应用状态失败，已回滚');
  }

  const accounts = useAccountStore.getState().accounts;
  const { playlists, albums } = useLibraryStore.getState();
  const summary: BackupApplySummary = {
    restoredKeys: keysToWrite.length,
    accountCount: Object.keys(accounts).length,
    playlistCount: playlists.length,
    albumCount: albums.filter((a) => a.platform !== 'demo').length,
  };
  const scope: BackupScope = snapshot.scope ?? 'legacy';
  emitBackupApplied({
    summary,
    keys: [...keysToWrite],
    scope,
    includesCredentials: allowCredentials && snapshot.includesCredentials === true,
  });
  return summary;
}

export function downloadBackupFile(options: ExportBackupOptions = {}): string {
  const json = exportBackupSnapshot(options);
  if (
    typeof document !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    const dateTag = new Date().toISOString().slice(0, 10);
    const filename = `sharkwave-backup-${APP_VERSION}-${dateTag}.json`;
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  return json;
}

export async function syncBackupToNativeMirror(): Promise<boolean> {
  if (!isNativeAndroid() || typeof AppUpdater.saveStateBackup !== 'function') {
    return false;
  }
  try {
    const json = exportBackupSnapshot({ includeCredentials: true });
    const res = await AppUpdater.saveStateBackup({ json });
    return Boolean(res?.saved);
  } catch {
    return false;
  }
}

export async function restoreFromNativeMirrorIfEmpty(): Promise<boolean> {
  if (!isNativeAndroid() || typeof AppUpdater.loadStateBackup !== 'function') {
    return false;
  }
  const beforeAccounts = useAccountStore.getState().accounts;
  const beforeLibrary = useLibraryStore.getState();
  const hasAccounts = Object.keys(beforeAccounts).length > 0;
  const hasSyncedPlaylists = useLibraryStore.getState().playlists.length > 0;
  const hasSyncedAlbums = useLibraryStore
    .getState()
    .albums.some((a) => a.platform !== 'demo');
  if (hasAccounts || hasSyncedPlaylists || hasSyncedAlbums) {
    return false;
  }
  try {
    const res = await AppUpdater.loadStateBackup();
    if (!res?.json) return false;
    // Do not overwrite a login, playlist sync or import completed while awaiting the bridge.
    const current = useLibraryStore.getState();
    if (beforeAccounts !== useAccountStore.getState().accounts ||
        current.playlists !== beforeLibrary.playlists || current.albums !== beforeLibrary.albums) {
      return false;
    }
    const summary = applyBackupSnapshot(res.json, { allowCredentials: true });
    return summary.accountCount > 0 || summary.playlistCount > 0 || summary.albumCount > 0;
  } catch {
    return false;
  }
}

export function getAutoCheckUpdateEnabled(): boolean {
  return loadJson<boolean>('sharkwave:autoCheckUpdate', true);
}

export function setAutoCheckUpdateEnabled(enabled: boolean): boolean {
  return saveJson('sharkwave:autoCheckUpdate', enabled);
}
