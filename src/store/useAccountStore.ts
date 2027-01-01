import { create } from 'zustand';
import { loadJson, reportStorageError, saveJson } from '../lib/storage';
import type {
  AccountAuthStatus,
  AccountLoginMethod,
  CloudPlatformId,
  PlatformAccount,
} from '../services/platforms/types';

export const ACCOUNT_STORAGE_KEY = 'sonra:platform-accounts';
export const CLOUD_PLATFORM_IDS = ['netease', 'qq', 'kugou'] as const;

const LOGIN_METHODS: readonly AccountLoginMethod[] = ['qr', 'cookie', 'uid', 'sms', 'web'];
const AUTH_STATUSES: readonly AccountAuthStatus[] = [
  'unauthenticated',
  'authorizing',
  'authenticated',
  'partial',
  'expired',
];
const STORAGE_WRITE_ERROR_MESSAGE = '本地存储写入失败，账号改动仅在本次运行内有效';

export type AccountRecord = Partial<Record<CloudPlatformId, PlatformAccount>>;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Validates and normalizes a single persisted/imported platform account.
 * Returns null when the entry is malformed so callers can skip or reject it
 * instead of booting with corrupt account state.
 */
export function normalizePlatformAccount(
  platform: CloudPlatformId,
  raw: unknown,
): PlatformAccount | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (raw.platform !== undefined && raw.platform !== platform) {
    return null;
  }

  const uid = typeof raw.uid === 'string' ? raw.uid.trim() : '';
  const nickname = typeof raw.nickname === 'string' ? raw.nickname.trim() : '';
  if (!uid || !nickname) {
    return null;
  }

  const loginMethod = raw.loginMethod === undefined ? 'cookie' : raw.loginMethod;
  if (
    typeof loginMethod !== 'string' ||
    !LOGIN_METHODS.includes(loginMethod as AccountLoginMethod)
  ) {
    return null;
  }

  const connectedAt = raw.connectedAt === undefined ? 0 : raw.connectedAt;
  if (!isFiniteNonNegativeNumber(connectedAt)) {
    return null;
  }

  const visible = raw.visible === undefined ? true : raw.visible;
  if (typeof visible !== 'boolean') {
    return null;
  }

  const account: PlatformAccount = {
    platform,
    uid,
    nickname,
    loginMethod: loginMethod as AccountLoginMethod,
    connectedAt,
    visible,
  };

  const avatarUrl = raw.avatarUrl;
  if (avatarUrl !== undefined) {
    if (typeof avatarUrl !== 'string') return null;
    account.avatarUrl = avatarUrl;
  }

  const cookie = raw.cookie;
  if (cookie !== undefined) {
    if (typeof cookie !== 'string') return null;
    account.cookie = cookie;
  }

  const token = raw.token;
  if (token !== undefined) {
    if (typeof token !== 'string') return null;
    account.token = token;
  }

  const vip = raw.vip;
  if (vip !== undefined) {
    if (typeof vip !== 'boolean') return null;
    account.vip = vip;
  }

  const authStatus = raw.authStatus;
  if (authStatus !== undefined) {
    if (
      typeof authStatus !== 'string' ||
      !AUTH_STATUSES.includes(authStatus as AccountAuthStatus)
    ) {
      return null;
    }
    account.authStatus = authStatus as AccountAuthStatus;
  }

  const playbackKeyReady = raw.playbackKeyReady;
  if (playbackKeyReady !== undefined) {
    if (typeof playbackKeyReady !== 'boolean') return null;
    account.playbackKeyReady = playbackKeyReady;
  }

  const canReadPlaylists = raw.canReadPlaylists;
  if (canReadPlaylists !== undefined) {
    if (typeof canReadPlaylists !== 'boolean') return null;
    account.canReadPlaylists = canReadPlaylists;
  }

  const canPlayFormalTracks = raw.canPlayFormalTracks;
  if (canPlayFormalTracks !== undefined) {
    if (typeof canPlayFormalTracks !== 'boolean') return null;
    account.canPlayFormalTracks = canPlayFormalTracks;
  }

  const statusReason = raw.statusReason;
  if (statusReason !== undefined) {
    if (typeof statusReason !== 'string') return null;
    account.statusReason = statusReason;
  }

  if (typeof raw.syncWarning === 'string' && raw.syncWarning) {
    account.syncWarning = raw.syncWarning;
  }

  const lastSyncedAt = raw.lastSyncedAt;
  if (lastSyncedAt !== undefined) {
    if (!isFiniteNonNegativeNumber(lastSyncedAt)) return null;
    account.lastSyncedAt = lastSyncedAt;
  }

  const syncedPlaylistCount = raw.syncedPlaylistCount;
  if (syncedPlaylistCount !== undefined) {
    if (!isFiniteNonNegativeNumber(syncedPlaylistCount)) return null;
    account.syncedPlaylistCount = syncedPlaylistCount;
  }

  if (isFiniteNonNegativeNumber(raw.syncedPlaylistEntryCount)) {
    account.syncedPlaylistEntryCount = raw.syncedPlaylistEntryCount;
  }
  const syncedTrackCount = raw.syncedTrackCount;
  if (syncedTrackCount !== undefined) {
    if (!isFiniteNonNegativeNumber(syncedTrackCount)) return null;
    account.syncedTrackCount = syncedTrackCount;
  }

  return account;
}

export function normalizeAccountsRecord(raw: unknown): AccountRecord {
  if (!isPlainRecord(raw)) {
    return {};
  }
  const clean: AccountRecord = {};
  for (const platform of CLOUD_PLATFORM_IDS) {
    if (!Object.prototype.hasOwnProperty.call(raw, platform)) {
      continue;
    }
    const item = normalizePlatformAccount(platform, raw[platform]);
    if (item) {
      clean[platform] = item;
    }
  }
  return clean;
}

export function loadAccountsFromStorage(): AccountRecord {
  const raw = loadJson<unknown>(ACCOUNT_STORAGE_KEY, {}, (value) => isPlainRecord(value));
  const clean = normalizeAccountsRecord(raw);
  if (isPlainRecord(raw)) {
    let hadInvalidEntry = false;
    for (const platform of CLOUD_PLATFORM_IDS) {
      if (!Object.prototype.hasOwnProperty.call(raw, platform)) continue;
      if (!clean[platform]) {
        hadInvalidEntry = true;
        break;
      }
    }
    if (hadInvalidEntry) {
      reportStorageError({
        operation: 'read',
        key: ACCOUNT_STORAGE_KEY,
        reason: 'invalid-shape',
        message: '本地账号数据包含无效条目，已自动忽略',
      });
    }
  }
  return clean;
}

export interface AccountState {
  accounts: AccountRecord;
  storageError: string | null;
  setAccount: (account: PlatformAccount) => void;
  patchAccount: (platform: CloudPlatformId, patch: Partial<PlatformAccount>) => void;
  removeAccount: (platform: CloudPlatformId) => void;
  toggleVisible: (platform: CloudPlatformId) => void;
  updateSyncMeta: (
    platform: CloudPlatformId,
    meta: { syncedPlaylistCount: number; syncedTrackCount: number; lastSyncedAt: number },
  ) => void;
  getPrimaryAccount: () => PlatformAccount | null;
}

function persistAccounts(
  accounts: AccountRecord,
): { accounts: AccountRecord; storageError: string | null } {
  const saved = saveJson(ACCOUNT_STORAGE_KEY, accounts);
  return {
    accounts,
    storageError: saved ? null : STORAGE_WRITE_ERROR_MESSAGE,
  };
}

export const useAccountStore = create<AccountState>((set, get) => ({
  accounts: loadAccountsFromStorage(),
  storageError: null,

  setAccount: (account) => {
    set((state) => {
      const next = { ...state.accounts, [account.platform]: account };
      return persistAccounts(next);
    });
  },

  patchAccount: (platform, patch) => {
    set((state) => {
      const existing = state.accounts[platform];
      if (!existing) return state;
      const next = {
        ...state.accounts,
        [platform]: { ...existing, ...patch, platform },
      };
      return persistAccounts(next);
    });
  },

  removeAccount: (platform) => {
    set((state) => {
      const next = { ...state.accounts };
      delete next[platform];
      return persistAccounts(next);
    });
  },

  toggleVisible: (platform) => {
    set((state) => {
      const existing = state.accounts[platform];
      if (!existing) return state;
      const next = {
        ...state.accounts,
        [platform]: { ...existing, visible: !existing.visible },
      };
      return persistAccounts(next);
    });
  },

  updateSyncMeta: (platform, meta) => {
    set((state) => {
      const existing = state.accounts[platform];
      if (!existing) return state;
      const next = {
        ...state.accounts,
        [platform]: { ...existing, ...meta },
      };
      return persistAccounts(next);
    });
  },

  getPrimaryAccount: () => {
    const { accounts } = get();
    return accounts.netease ?? accounts.qq ?? accounts.kugou ?? null;
  },
}));
