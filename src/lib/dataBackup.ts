import { AppUpdater, isNativeAndroid } from '../audio/nativeBridge';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { sanitizeAudioEffects } from './audioEffects';
import { APP_VERSION } from './appMeta';
import { loadJson, saveJson } from './storage';
import { useAccountStore } from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { CloudPlatformId, PlatformAccount } from '../services/platforms/types';
import type {
  AlbumCard,
  AudioEffectsConfig,
  AudioQuality,
  PluginMeta,
  StageBackdropStyle,
  StagePlayerTheme,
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

export interface SharkWaveBackupSnapshot {
  schema: typeof BACKUP_SCHEMA;
  version: string;
  exportedAt: number;
  data: Record<string, string>;
}

export function exportBackupSnapshot(): string {
  const data: Record<string, string> = {};
  if (typeof window !== 'undefined' && window.localStorage) {
    for (const key of BACKUP_STORAGE_KEYS) {
      try {
        const val = window.localStorage.getItem(key);
        if (val !== null) {
          data[key] = val;
        }
      } catch {
        // Ignore restricted storage reads
      }
    }
  }
  const snapshot: SharkWaveBackupSnapshot = {
    schema: BACKUP_SCHEMA,
    version: APP_VERSION,
    exportedAt: Date.now(),
    data,
  };
  return JSON.stringify(snapshot, null, 2);
}

export function parseAndValidateBackup(raw: string): SharkWaveBackupSnapshot {
  if (!raw || typeof raw !== 'string') {
    throw new Error('备份内容为空');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('备份数据结构无效');
  }
  const obj = parsed as Partial<SharkWaveBackupSnapshot>;
  if (obj.schema !== BACKUP_SCHEMA || !obj.data || typeof obj.data !== 'object') {
    throw new Error('不支持的备份格式，请选择 SharkWave 导出的备份文件');
  }
  const cleanData: Record<string, string> = {};
  for (const key of BACKUP_STORAGE_KEYS) {
    const val = (obj.data as Record<string, unknown>)[key];
    if (typeof val === 'string') {
      cleanData[key] = val;
    }
  }
  if (Object.keys(cleanData).length === 0) {
    throw new Error('备份文件中没有可恢复的 SharkWave 数据');
  }
  return {
    schema: BACKUP_SCHEMA,
    version: typeof obj.version === 'string' ? obj.version : 'unknown',
    exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
    data: cleanData,
  };
}

function hydrateStoresFromLocalStorage(): void {
  const rawAccounts = loadJson<Record<string, PlatformAccount>>('sonra:platform-accounts', {});
  const cleanAccounts: Partial<Record<CloudPlatformId, PlatformAccount>> = {};
  for (const key of ['netease', 'qq', 'kugou'] as const) {
    const item = rawAccounts[key];
    if (item && item.uid && item.nickname) {
      cleanAccounts[key] = item;
    }
  }
  useAccountStore.setState({ accounts: cleanAccounts });

  const syncedAlbums = loadJson<AlbumCard[]>('sonra:synced-albums', []);
  const playlists = loadJson<AlbumCard[]>('vinyl-stage:playlists', []);
  const plugins = loadJson<PluginMeta[]>('vinyl-stage:plugins', []);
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
  const stageBackdropStyle: StageBackdropStyle = b === 'ripple' ? 'ripple' : 'ambient';
  const t = loadJson<string>('sharkwave_stage_player_theme_v1', 'classic');
  const stagePlayerTheme: StagePlayerTheme = t === 'walnut' ? 'walnut' : 'classic';
  const fx = loadJson<Partial<AudioEffectsConfig> | null>('sharkwave:audioEffects', null);
  const audioEffects = sanitizeAudioEffects(fx ?? undefined);
  usePlayerStore.setState({
    quality,
    stageBackdropStyle,
    stagePlayerTheme,
    audioEffects,
  });
}

export function applyBackupSnapshot(raw: string): {
  restoredKeys: number;
  accountCount: number;
  playlistCount: number;
  albumCount: number;
} {
  const snapshot = parseAndValidateBackup(raw);
  if (typeof window !== 'undefined' && window.localStorage) {
    for (const [key, val] of Object.entries(snapshot.data)) {
      window.localStorage.setItem(key, val);
    }
  }
  hydrateStoresFromLocalStorage();
  const accounts = useAccountStore.getState().accounts;
  const { playlists, albums } = useLibraryStore.getState();
  return {
    restoredKeys: Object.keys(snapshot.data).length,
    accountCount: Object.keys(accounts).length,
    playlistCount: playlists.length,
    albumCount: albums.filter((a) => a.platform !== 'demo').length,
  };
}

export function downloadBackupFile(): string {
  const json = exportBackupSnapshot();
  if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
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
    const json = exportBackupSnapshot();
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
  const hasAccounts = Object.keys(useAccountStore.getState().accounts).length > 0;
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
    const summary = applyBackupSnapshot(res.json);
    return summary.accountCount > 0 || summary.playlistCount > 0 || summary.albumCount > 0;
  } catch {
    return false;
  }
}

export function getAutoCheckUpdateEnabled(): boolean {
  return loadJson<boolean>('sharkwave:autoCheckUpdate', true);
}

export function setAutoCheckUpdateEnabled(enabled: boolean): void {
  saveJson('sharkwave:autoCheckUpdate', enabled);
}
