export type StorageErrorOperation = 'read' | 'write';

export type StorageErrorReason =
  | 'unavailable'
  | 'denied'
  | 'quota'
  | 'corrupt'
  | 'invalid-shape'
  | 'unknown';

export interface StorageErrorInfo {
  operation: StorageErrorOperation;
  key: string;
  reason: StorageErrorReason;
  message: string;
  cause?: unknown;
}

export type StorageErrorListener = (info: StorageErrorInfo) => void;

const storageErrorListeners = new Set<StorageErrorListener>();
let lastStorageError: StorageErrorInfo | null = null;

export function classifyStorageError(error: unknown): StorageErrorReason {
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const combined = `${name} ${message}`;
  if (/quota|exceeded|storage full/i.test(combined)) {
    return 'quota';
  }
  if (/security|denied|not allowed|permission|disabled|invalid access/i.test(combined)) {
    return 'denied';
  }
  return 'unknown';
}

export function reportStorageError(info: StorageErrorInfo): void {
  lastStorageError = info;
  for (const listener of Array.from(storageErrorListeners)) {
    try {
      listener(info);
    } catch {
      // A failing listener must never break persistence callers.
    }
  }
}

export function onStorageError(listener: StorageErrorListener): () => void {
  storageErrorListeners.add(listener);
  return () => {
    storageErrorListeners.delete(listener);
  };
}

export function getLastStorageError(): StorageErrorInfo | null {
  return lastStorageError;
}

export function clearLastStorageError(): void {
  lastStorageError = null;
}

export function getLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined') {
      const fromWindow = window.localStorage;
      if (
        fromWindow &&
        typeof fromWindow.getItem === 'function' &&
        typeof fromWindow.setItem === 'function'
      ) {
        return fromWindow;
      }
    }
  } catch {
    // Accessing window.localStorage can throw SecurityError in restricted WebViews.
  }
  try {
    const fromGlobal = (globalThis as { localStorage?: Storage }).localStorage;
    if (
      fromGlobal &&
      typeof fromGlobal.getItem === 'function' &&
      typeof fromGlobal.setItem === 'function'
    ) {
      return fromGlobal;
    }
  } catch {
    // Ignore restricted global storage getters.
  }
  return null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAlbumCardLike(value: unknown): boolean {
  return (
    isPlainRecord(value) &&
    typeof value.id === 'string' &&
    value.id.trim().length > 0 &&
    Array.isArray(value.tracks)
  );
}

function isPluginMetaLike(value: unknown): boolean {
  return (
    isPlainRecord(value) &&
    typeof value.id === 'string' &&
    value.id.trim().length > 0 &&
    typeof value.code === 'string'
  );
}

const ARRAY_ITEM_GUARDS: Record<string, (item: unknown) => boolean> = {
  'sonra:synced-albums': isAlbumCardLike,
  'vinyl-stage:playlists': isAlbumCardLike,
  'vinyl-stage:plugins': isPluginMetaLike,
};

function sanitizeKnownStructure(key: string, value: unknown): unknown {
  if (Array.isArray(value)) {
    const guard = ARRAY_ITEM_GUARDS[key];
    if (!guard) return value;
    const filtered = value.filter(guard);
    return filtered.length === value.length ? value : filtered;
  }
  if (key === 'sharkwave:play-stats' && isPlainRecord(value)) {
    const cleaned: Record<string, unknown> = {};
    let removed = false;
    for (const [entryKey, entry] of Object.entries(value)) {
      if (
        isPlainRecord(entry) &&
        isPlainRecord(entry.track) &&
        typeof entry.lastPlayedAt === 'number' &&
        Number.isFinite(entry.lastPlayedAt) &&
        typeof entry.count === 'number' &&
        Number.isFinite(entry.count)
      ) {
        cleaned[entryKey] = entry;
      } else {
        removed = true;
      }
    }
    return removed ? cleaned : value;
  }
  return value;
}

function matchesFallbackShape(value: unknown, fallback: unknown): boolean {
  if (Array.isArray(fallback)) {
    return Array.isArray(value);
  }
  if (fallback === null) {
    // All callers using a null fallback expect a persisted record/object.
    return isPlainRecord(value);
  }
  if (typeof fallback === 'object') {
    return isPlainRecord(value);
  }
  if (typeof fallback === 'boolean') {
    return typeof value === 'boolean';
  }
  if (typeof fallback === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  if (typeof fallback === 'string') {
    return typeof value === 'string';
  }
  return true;
}

export function loadJson<T>(
  key: string,
  fallback: T,
  validator?: (value: unknown) => boolean,
): T {
  const storage = getLocalStorage();
  if (!storage) {
    reportStorageError({
      operation: 'read',
      key,
      reason: 'unavailable',
      message: '本地存储不可用，已使用默认数据',
    });
    return fallback;
  }

  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch (error) {
    reportStorageError({
      operation: 'read',
      key,
      reason: classifyStorageError(error),
      message: '读取本地存储失败，已使用默认数据',
      cause: error,
    });
    return fallback;
  }

  if (raw === null) {
    return fallback;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    reportStorageError({
      operation: 'read',
      key,
      reason: 'corrupt',
      message: '本地数据已损坏，已回退为默认值',
      cause: error,
    });
    return fallback;
  }

  if (!matchesFallbackShape(parsed, fallback)) {
    reportStorageError({
      operation: 'read',
      key,
      reason: 'invalid-shape',
      message: '本地数据结构无效，已回退为默认值',
    });
    return fallback;
  }

  const sanitized = sanitizeKnownStructure(key, parsed);
  if (sanitized !== parsed) {
    reportStorageError({
      operation: 'read',
      key,
      reason: 'invalid-shape',
      message: '本地数据包含无效条目，已自动忽略',
    });
  }

  if (validator && !validator(sanitized)) {
    reportStorageError({
      operation: 'read',
      key,
      reason: 'invalid-shape',
      message: '本地数据内容无效，已回退为默认值',
    });
    return fallback;
  }

  return sanitized as T;
}

export function saveJson<T>(key: string, value: T): boolean {
  const storage = getLocalStorage();
  if (!storage) {
    reportStorageError({
      operation: 'write',
      key,
      reason: 'unavailable',
      message: '本地存储不可用，数据未能保存',
    });
    return false;
  }

  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch (error) {
    reportStorageError({
      operation: 'write',
      key,
      reason: 'unknown',
      message: '本地数据序列化失败，数据未能保存',
      cause: error,
    });
    return false;
  }

  if (typeof serialized !== 'string') {
    reportStorageError({
      operation: 'write',
      key,
      reason: 'invalid-shape',
      message: '本地数据内容不可序列化，数据未能保存',
    });
    return false;
  }

  try {
    storage.setItem(key, serialized);
    return true;
  } catch (error) {
    reportStorageError({
      operation: 'write',
      key,
      reason: classifyStorageError(error),
      message: '写入本地存储失败，数据未能保存',
      cause: error,
    });
    return false;
  }
}
