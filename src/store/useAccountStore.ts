import { create } from 'zustand';
import { loadJson, saveJson } from '../lib/storage';
import type { CloudPlatformId, PlatformAccount } from '../services/platforms/types';

const STORAGE_KEY = 'sonra:platform-accounts';

interface AccountState {
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>;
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

function loadInitialAccounts(): Partial<Record<CloudPlatformId, PlatformAccount>> {
  const raw = loadJson<Record<string, PlatformAccount>>(STORAGE_KEY, {});
  const clean: Partial<Record<CloudPlatformId, PlatformAccount>> = {};
  for (const key of ['netease', 'qq', 'kugou'] as const) {
    const item = raw[key];
    if (item && item.uid && item.nickname) {
      clean[key] = item;
    }
  }
  return clean;
}

export const useAccountStore = create<AccountState>((set, get) => ({
  accounts: loadInitialAccounts(),

  setAccount: (account) => {
    set((state) => {
      const next = { ...state.accounts, [account.platform]: account };
      saveJson(STORAGE_KEY, next);
      return { accounts: next };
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
      saveJson(STORAGE_KEY, next);
      return { accounts: next };
    });
  },

  removeAccount: (platform) => {
    set((state) => {
      const next = { ...state.accounts };
      delete next[platform];
      saveJson(STORAGE_KEY, next);
      return { accounts: next };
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
      saveJson(STORAGE_KEY, next);
      return { accounts: next };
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
      saveJson(STORAGE_KEY, next);
      return { accounts: next };
    });
  },

  getPrimaryAccount: () => {
    const { accounts } = get();
    return accounts.netease ?? accounts.qq ?? accounts.kugou ?? null;
  },
}));
