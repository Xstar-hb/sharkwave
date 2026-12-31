import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import * as dataBackup from '../lib/dataBackup';
import {
  AUTO_SYNC_COOLDOWN_MS,
  AUTO_SYNC_SUCCESS_KEY,
  AccountSyncGuard,
  isSamePlatformAccount,
  readRestoredAppSettings,
  reconcilePlaylistResyncPlayback,
  recordAutoSyncSuccess,
  selectAutoSyncTargets,
} from '../lib/appSyncHelpers';
import * as platformServices from '../services/platforms';
import type { PlatformAccount, PlatformSyncResult } from '../services/platforms';
import * as playlistSync from '../plugins/playlistSync';
import { useAccountStore } from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { AlbumCard, Track } from '../types/music';

function makeAccount(
  platform: 'netease' | 'qq' | 'kugou',
  uid: string,
  nickname: string,
  connectedAt = 1,
): PlatformAccount {
  return {
    platform,
    uid,
    nickname,
    cookie: `uid=${uid}; token=tok-${uid}`,
    loginMethod: 'cookie',
    authStatus: 'authenticated',
    connectedAt,
    visible: true,
  };
}

function makeTrack(id: string, title: string): Track {
  return {
    id,
    title,
    artist: 'Tester',
    album: 'Sync Album',
    artwork: '',
    duration: 180,
    platform: 'netease',
  };
}

function makePlaylistCard(id: string, title: string, tracks: Track[]): AlbumCard {
  return {
    id,
    title,
    subtitle: `${tracks.length} 首`,
    artwork: '',
    dominantColor: '#C8324B',
    colorBucket: 'crimson',
    platform: 'netease',
    kind: 'playlist',
    syncedAt: Date.now(),
    tracks,
  };
}

function makeSyncResult(
  account: PlatformAccount,
  playlists: AlbumCard[],
  lastSyncedAt: number,
): PlatformSyncResult {
  return {
    account: {
      ...account,
      lastSyncedAt,
      syncedPlaylistCount: playlists.length,
      syncedTrackCount: playlists.reduce((sum, playlist) => sum + playlist.tracks.length, 0),
    },
    playlists,
    albums: [],
    trackCount: playlists.reduce((sum, playlist) => sum + playlist.tracks.length, 0),
  };
}

function resetStores(): void {
  useLibraryStore.setState({
    albums: DEMO_ALBUMS,
    playlists: [],
    exploreCards: [],
    plugins: [],
    activeTab: 'albums',
    wallView: false,
    sourceScope: 'all',
    colorFilter: 'all',
    activeIndex: 0,
    gravitySwitchEnabled: false,
    orientationLocked: true,
    wheelSoundEnabled: true,
    searchOpen: false,
    pluginModalOpen: false,
    queueOpen: false,
  });
  useAccountStore.setState({ accounts: {} });
  usePlayerStore.setState({
    currentTrack: null,
    currentCardId: null,
    queue: [],
    queueIndex: -1,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    playMode: 'sequence',
    quality: 'high',
    stageBackdropStyle: 'ambient',
    stagePlayerTheme: 'classic',
    showLyricTranslation: true,
    lyricOffsetSec: 0,
    lyricsOpen: false,
    vinylMode: true,
    statusMessage: null,
  });
}

async function flushMicrotasks(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
}

describe('app sync regression helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetStores();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('invalidates stale account sync requests on logout, account switch and duplicate requests', () => {
    const guard = new AccountSyncGuard();
    const accountA = makeAccount('netease', '100', 'A', 1000);
    const accountB = makeAccount('netease', '200', 'B', 2000);
    expect(isSamePlatformAccount(accountA, accountB)).toBe(false);
    expect(isSamePlatformAccount(accountA, { ...accountA, connectedAt: 9000 })).toBe(true);

    const first = guard.beginRequest('netease', accountA);
    expect(guard.isRequestCurrent(first)).toBe(true);
    const duplicate = guard.beginRequest('netease', accountA);
    expect(guard.isRequestCurrent(first)).toBe(false);
    expect(guard.isRequestCurrent(duplicate)).toBe(true);

    const markers = guard.captureSessionMarkers({ netease: accountA });
    expect(
      guard.isRestoredSessionCurrent('netease', markers.netease, { netease: accountA }),
    ).toBe(true);
    expect(
      guard.isRestoredSessionCurrent('netease', markers.netease, { netease: accountB }),
    ).toBe(false);

    guard.noteConnection(accountB);
    expect(guard.isRequestCurrent(duplicate)).toBe(false);
    expect(
      guard.isRestoredSessionCurrent('netease', markers.netease, { netease: accountB }),
    ).toBe(false);

    const afterSwitch = guard.beginRequest('netease', accountB);
    guard.noteLogout('netease');
    expect(guard.isRequestCurrent(afterSwitch)).toBe(false);
    expect(
      guard.isRestoredSessionCurrent('netease', markers.netease, { netease: accountB }),
    ).toBe(false);
  });

  it('selects auto-sync targets per account and only cools down an account after recorded success', () => {
    const accountA = makeAccount('netease', '100', 'A', 1000);
    const accountB = makeAccount('qq', 'o0200', 'B', 2000);
    const expired = { ...makeAccount('kugou', '300', 'C', 3000), authStatus: 'expired' as const };

    expect(selectAutoSyncTargets([accountA, accountB, expired], 10_000)).toHaveLength(2);

    recordAutoSyncSuccess(accountA, 10_000);
    expect(selectAutoSyncTargets([accountA, accountB], 10_000 + 60_000)).toEqual([accountB]);
    expect(selectAutoSyncTargets([accountA, accountB], 10_000 + 60_000, 30_000)).toEqual([
      accountA,
      accountB,
    ]);
    expect(
      selectAutoSyncTargets(
        [accountA, accountB],
        10_000 + AUTO_SYNC_COOLDOWN_MS,
        AUTO_SYNC_COOLDOWN_MS,
      ),
    ).toEqual([accountA, accountB]);

    // QQ uin normalization keeps the same account cooldown key.
    const accountBAlt = makeAccount('qq', '200', 'B', 2000);
    recordAutoSyncSuccess(accountBAlt, 20_000);
    expect(selectAutoSyncTargets([accountB], 20_000 + 1000)).toEqual([]);
    expect(
      JSON.parse(window.localStorage.getItem(AUTO_SYNC_SUCCESS_KEY) ?? '{}') as Record<
        string,
        number
      >,
    ).toMatchObject({ 'netease:100': 10_000, 'qq:200': 20_000 });
  });

  it('keeps the currently playing track aligned when a playlist re-sync removes it', () => {
    const trackA = makeTrack('netease:a', 'A');
    const trackB = makeTrack('netease:b', 'B');
    const trackC = makeTrack('netease:c', 'C');

    const removedAtMiddle = reconcilePlaylistResyncPlayback('playlist-1', [trackA, trackC], {
      currentCardId: 'playlist-1',
      currentTrack: trackB,
      queue: [trackA, trackB, trackC],
      queueIndex: 1,
    });
    expect(removedAtMiddle?.queueIndex).toBe(1);
    expect(removedAtMiddle?.queue.map((track) => track.id)).toEqual([
      'netease:a',
      'netease:b',
      'netease:c',
    ]);
    expect(removedAtMiddle?.queue[removedAtMiddle.queueIndex].id).toBe(trackB.id);

    const stillPresent = reconcilePlaylistResyncPlayback('playlist-1', [trackC, trackA, trackB], {
      currentCardId: 'playlist-1',
      currentTrack: trackB,
      queue: [trackA, trackB, trackC],
      queueIndex: 1,
    });
    expect(stillPresent?.queueIndex).toBe(2);
    expect(stillPresent?.queue[2].id).toBe(trackB.id);

    const removedAtEnd = reconcilePlaylistResyncPlayback('playlist-1', [trackA, trackB], {
      currentCardId: 'playlist-1',
      currentTrack: trackC,
      queue: [trackA, trackB, trackC],
      queueIndex: 2,
    });
    expect(removedAtEnd?.queueIndex).toBe(2);
    expect(removedAtEnd?.queue[2].id).toBe(trackC.id);

    expect(
      reconcilePlaylistResyncPlayback('other-card', [trackA], {
        currentCardId: 'playlist-1',
        currentTrack: trackB,
        queue: [trackA, trackB],
        queueIndex: 1,
      }),
    ).toBeNull();
  });

  it('reads restored app-owned settings including audio cache limit with safe fallbacks', () => {
    window.localStorage.setItem('sharkwave:autoCheckUpdate', JSON.stringify(false));
    window.localStorage.setItem('sharkwave:audioCacheLimitMb', JSON.stringify(2048));
    window.localStorage.setItem(
      'sharkwave:lyricPrefs',
      JSON.stringify({ showLyricTranslation: false, lyricOffsetSec: 1.5 }),
    );
    expect(readRestoredAppSettings()).toEqual({
      autoCheckUpdate: false,
      cacheLimitMb: 2048,
      showLyricTranslation: false,
      lyricOffsetSec: 1.5,
    });

    window.localStorage.setItem('sharkwave:autoCheckUpdate', 'not-json');
    window.localStorage.setItem('sharkwave:audioCacheLimitMb', 'not-json');
    window.localStorage.setItem('sharkwave:lyricPrefs', 'not-json');
    expect(readRestoredAppSettings()).toEqual({
      autoCheckUpdate: true,
      cacheLimitMb: 1024,
      showLyricTranslation: true,
      lyricOffsetSec: 0,
    });
  });
});

describe('app sync regression integration', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetStores();
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'clearPlatformWebSession').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('ignores a late account sync result after logout instead of resurrecting account and playlists', async () => {
    const accountA = makeAccount('netease', '100', '网易A', 1000);
    let resolveSync!: (result: PlatformSyncResult) => void;
    const syncSpy = vi.spyOn(platformServices, 'syncPlatformAccount').mockImplementation(
      () =>
        new Promise<PlatformSyncResult>((resolve) => {
          resolveSync = resolve;
        }),
    );
    act(() => {
      useAccountStore.setState({ accounts: { netease: accountA } });
      useLibraryStore.setState({ pluginModalOpen: true, activeTab: 'albums' });
    });

    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole('button', { name: '同步数据' }));
    expect(syncSpy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }));
    expect(useAccountStore.getState().accounts.netease).toBeUndefined();

    const stalePlaylist = makePlaylistCard('synced:netease:late', '过期歌单', [
      makeTrack('netease:late-1', '过期曲目'),
    ]);
    await act(async () => {
      resolveSync(makeSyncResult(accountA, [stalePlaylist], 5000));
      await flushMicrotasks();
    });

    expect(useAccountStore.getState().accounts.netease).toBeUndefined();
    expect(useLibraryStore.getState().playlists).toHaveLength(0);
    expect(usePlayerStore.getState().statusMessage).toBe('已退出该平台账号并清理同步数据');
  });

  it('does not let an old account sync overwrite state after switching to another account', async () => {
    const accountA = makeAccount('netease', '100', '网易A', 1000);
    const accountB = makeAccount('netease', '200', '网易B', 2000);
    let resolveSync!: (result: PlatformSyncResult) => void;
    vi.spyOn(platformServices, 'syncPlatformAccount').mockImplementation(
      () =>
        new Promise<PlatformSyncResult>((resolve) => {
          resolveSync = resolve;
        }),
    );
    act(() => {
      useAccountStore.setState({ accounts: { netease: accountA } });
      useLibraryStore.setState({ pluginModalOpen: true });
    });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '同步数据' }));
    act(() => {
      useAccountStore.getState().setAccount(accountB);
    });

    const stalePlaylist = makePlaylistCard('synced:netease:old-account', '旧账号歌单', [
      makeTrack('netease:old-1', '旧账号曲目'),
    ]);
    await act(async () => {
      resolveSync(makeSyncResult(accountA, [stalePlaylist], 5000));
      await flushMicrotasks();
    });

    const live = useAccountStore.getState().accounts.netease;
    expect(live?.uid).toBe('200');
    expect(live?.nickname).toBe('网易B');
    expect(useLibraryStore.getState().playlists).toHaveLength(0);
  });

  it('ignores the older duplicate sync response when a newer response already applied', async () => {
    const accountA = makeAccount('netease', '100', '网易A', 1000);
    const syncResolvers: Array<(result: PlatformSyncResult) => void> = [];
    const syncSpy = vi.spyOn(platformServices, 'syncPlatformAccount').mockImplementation(
      () =>
        new Promise<PlatformSyncResult>((resolve) => {
          syncResolvers.push(resolve);
        }),
    );
    vi.spyOn(platformServices, 'createPlatformQr').mockResolvedValue({
      platform: 'netease',
      token: 'qr-token',
      qrImageDataUrl: 'data:image/png;base64,AAAA',
    });
    vi.spyOn(platformServices, 'pollPlatformQr').mockResolvedValue({
      status: 'confirmed',
      message: '已确认',
      account: accountA,
    });
    act(() => {
      useLibraryStore.setState({ pluginModalOpen: true });
    });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '扫码登录' }));
    await act(async () => {
      await flushMicrotasks();
    });
    fireEvent.click(screen.getByRole('button', { name: '我已扫码' }));
    await act(async () => {
      await flushMicrotasks();
    });
    expect(syncSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '同步数据' }));
    expect(syncSpy).toHaveBeenCalledTimes(2);

    const newerPlaylist = makePlaylistCard('synced:netease:new', '新歌单', [
      makeTrack('netease:new-1', '新曲目'),
    ]);
    const olderPlaylist = makePlaylistCard('synced:netease:old', '旧歌单', [
      makeTrack('netease:old-1', '旧曲目'),
    ]);

    await act(async () => {
      syncResolvers[1](makeSyncResult(accountA, [newerPlaylist], 2000));
      await flushMicrotasks();
    });
    expect(useLibraryStore.getState().playlists.map((item) => item.id)).toContain(
      'synced:netease:new',
    );

    await act(async () => {
      syncResolvers[0](makeSyncResult(accountA, [olderPlaylist], 1000));
      await flushMicrotasks();
    });
    expect(useLibraryStore.getState().playlists.map((item) => item.id)).toEqual([
      'synced:netease:new',
    ]);
    expect(useAccountStore.getState().accounts.netease?.lastSyncedAt).toBe(2000);
  });

  it('keeps the currently playing removed track aligned and preserves the active playlist index on resync', async () => {
    const trackA = makeTrack('netease:run-1', '起跑线');
    const trackB = makeTrack('netease:run-2', '在播曲目');
    const trackC = makeTrack('netease:run-3', '冲刺节奏');
    const firstPlaylist = makePlaylistCard('playlist-first', '置顶歌单', [
      makeTrack('netease:first-1', '第一首'),
    ]);
    firstPlaylist.sourceUrl = 'https://music.163.com/playlist?id=10001';
    const secondPlaylist = makePlaylistCard('playlist-second', '夜跑歌单', [
      trackA,
      trackB,
      trackC,
    ]);
    secondPlaylist.sourceUrl = 'https://music.163.com/playlist?id=20002';
    const refreshedSecond = makePlaylistCard('playlist-second', '夜跑歌单', [trackA, trackC]);
    refreshedSecond.sourceUrl = secondPlaylist.sourceUrl;

    vi.spyOn(playlistSync, 'resyncPlaylist').mockResolvedValue(refreshedSecond);
    act(() => {
      useLibraryStore.setState({
        playlists: [firstPlaylist, secondPlaylist],
        activeTab: 'playlists',
        activeIndex: 1,
        pluginModalOpen: true,
      });
      usePlayerStore.setState({
        currentCardId: secondPlaylist.id,
        currentTrack: trackB,
        queue: [trackA, trackB, trackC],
        queueIndex: 1,
      });
    });

    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: '歌单同步' }));
    const resyncButtons = screen.getAllByRole('button', { name: '重新同步' });
    fireEvent.click(resyncButtons[1]);

    await waitFor(() => {
      expect(useLibraryStore.getState().playlists[1]?.tracks).toHaveLength(2);
    });
    const player = usePlayerStore.getState();
    expect(useLibraryStore.getState().activeIndex).toBe(1);
    expect(player.currentTrack?.id).toBe(trackB.id);
    expect(player.queueIndex).toBe(1);
    expect(player.queue[player.queueIndex]?.id).toBe(player.currentTrack?.id);
    expect(player.queue.map((track) => track.id)).toEqual([
      'netease:run-1',
      'netease:run-2',
      'netease:run-3',
    ]);
  });

  it('gates startup mirror backup until restore resolves and applies restored cached settings', async () => {
    vi.useFakeTimers();
    window.localStorage.setItem('sharkwave:autoCheckUpdate', JSON.stringify(false));
    window.localStorage.setItem('sharkwave:audioCacheLimitMb', JSON.stringify(2048));
    window.localStorage.setItem(
      'sharkwave:lyricPrefs',
      JSON.stringify({ showLyricTranslation: false, lyricOffsetSec: 1.5 }),
    );
    let resolveRestore!: (value: boolean) => void;
    const restoreSpy = vi
      .spyOn(dataBackup, 'restoreFromNativeMirrorIfEmpty')
      .mockReturnValue(
        new Promise<boolean>((resolve) => {
          resolveRestore = resolve;
        }),
      );
    const backupSpy = vi
      .spyOn(dataBackup, 'syncBackupToNativeMirror')
      .mockResolvedValue(true);
    const cacheLimitSpy = vi
      .spyOn(audioEngine, 'setAudioCacheLimit')
      .mockResolvedValue(2048 * 1024 * 1024);

    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(restoreSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(backupSpy).not.toHaveBeenCalled();

    await act(async () => {
      resolveRestore(true);
      await flushMicrotasks();
    });
    expect(cacheLimitSpy).toHaveBeenCalledWith(2048);
    expect(usePlayerStore.getState().showLyricTranslation).toBe(false);
    expect(usePlayerStore.getState().lyricOffsetSec).toBe(1.5);
    expect(usePlayerStore.getState().statusMessage).toBe('已自动恢复本地账号与同步曲库');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(backupSpy).toHaveBeenCalledTimes(1);

    backupSpy.mockClear();
    act(() => {
      useLibraryStore.getState().setGravitySwitchEnabled(true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(backupSpy).toHaveBeenCalledTimes(1);

    backupSpy.mockClear();
    act(() => {
      usePlayerStore.getState().toggleLyricTranslation();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(backupSpy).toHaveBeenCalledTimes(1);
  });

  it('refreshes cached settings immediately on backup-applied window event and cleans up listener', async () => {
    vi.spyOn(audioEngine, 'getAudioCacheStats').mockResolvedValue({
      usedBytes: 0,
      limitBytes: 0,
      fileCount: 0,
    });
    const cacheLimitSpy = vi
      .spyOn(audioEngine, 'setAudioCacheLimit')
      .mockResolvedValue(2048 * 1024 * 1024);

    const { unmount } = render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    cacheLimitSpy.mockClear();

    window.localStorage.setItem('sharkwave:autoCheckUpdate', JSON.stringify(false));
    window.localStorage.setItem('sharkwave:audioCacheLimitMb', JSON.stringify(2048));
    window.localStorage.setItem(
      'sharkwave:lyricPrefs',
      JSON.stringify({ showLyricTranslation: false, lyricOffsetSec: 2 }),
    );
    await act(async () => {
      window.dispatchEvent(new Event('sharkwave:backup-applied'));
      await flushMicrotasks();
    });

    expect(cacheLimitSpy).toHaveBeenCalledTimes(1);
    expect(cacheLimitSpy).toHaveBeenCalledWith(2048);
    expect(usePlayerStore.getState().showLyricTranslation).toBe(false);
    expect(usePlayerStore.getState().lyricOffsetSec).toBe(2);

    fireEvent.click(screen.getByTestId('brand-menu-trigger'));
    fireEvent.click(await screen.findByRole('button', { name: '版本与更新' }));
    expect(
      await screen.findByRole('switch', { name: '启动时自动检查更新' }),
    ).toHaveAttribute('aria-checked', 'false');

    unmount();
    cacheLimitSpy.mockClear();
    window.localStorage.setItem('sharkwave:audioCacheLimitMb', JSON.stringify(512));
    await act(async () => {
      window.dispatchEvent(new Event('sharkwave:backup-applied'));
      await flushMicrotasks();
    });
    expect(cacheLimitSpy).not.toHaveBeenCalled();
  });

  it('does not let a stale cache stats response overwrite settings refreshed by backup-applied event', async () => {
    const track = DEMO_ALBUMS[0].tracks[0];
    let resolveStats!: (stats: {
      usedBytes: number;
      limitBytes: number;
      fileCount: number;
    }) => void;
    const statsSpy = vi
      .spyOn(audioEngine, 'getAudioCacheStats')
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveStats = resolve;
          }),
      );
    const cacheLimitSpy = vi
      .spyOn(audioEngine, 'setAudioCacheLimit')
      .mockResolvedValue(2048 * 1024 * 1024);
    act(() => {
      usePlayerStore.setState({
        currentTrack: track,
        currentCardId: DEMO_ALBUMS[0].id,
        queue: DEMO_ALBUMS[0].tracks,
        queueIndex: 0,
        isPlaying: true,
        lyricsOpen: true,
      });
    });

    render(<App />);
    fireEvent.click(screen.getByTestId('stage-audio-settings-btn'));
    expect(await screen.findByTestId('audio-cache-section')).toHaveTextContent('/ 1024 MB');
    expect(statsSpy).toHaveBeenCalledTimes(1);

    window.localStorage.setItem('sharkwave:autoCheckUpdate', JSON.stringify(false));
    window.localStorage.setItem('sharkwave:audioCacheLimitMb', JSON.stringify(2048));
    await act(async () => {
      window.dispatchEvent(new Event('sharkwave:backup-applied'));
      await flushMicrotasks();
    });
    expect(cacheLimitSpy).toHaveBeenCalledWith(2048);
    expect(screen.getByTestId('audio-cache-section')).toHaveTextContent('/ 2048 MB');

    await act(async () => {
      resolveStats({
        usedBytes: 100 * 1024 * 1024,
        limitBytes: 1024 * 1024 * 1024,
        fileCount: 3,
      });
      await flushMicrotasks();
    });
    expect(screen.getByTestId('audio-cache-section')).toHaveTextContent('0.0 / 2048 MB');
    expect(screen.getByTestId('audio-cache-section')).not.toHaveTextContent('100.0 MB');
  });

  it('does not double-apply cached settings when backup-applied fires during startup restore', async () => {
    let restoreCalls = 0;
    window.localStorage.setItem('sharkwave:autoCheckUpdate', JSON.stringify(false));
    window.localStorage.setItem('sharkwave:audioCacheLimitMb', JSON.stringify(2048));
    vi.spyOn(dataBackup, 'restoreFromNativeMirrorIfEmpty').mockImplementation(() => {
      restoreCalls += 1;
      window.dispatchEvent(new Event('sharkwave:backup-applied'));
      return Promise.resolve(true);
    });
    vi.spyOn(dataBackup, 'syncBackupToNativeMirror').mockResolvedValue(true);
    const cacheLimitSpy = vi
      .spyOn(audioEngine, 'setAudioCacheLimit')
      .mockResolvedValue(2048 * 1024 * 1024);

    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await act(async () => {
      await flushMicrotasks();
    });

    expect(restoreCalls).toBe(1);
    expect(cacheLimitSpy).toHaveBeenCalledTimes(1);
    expect(cacheLimitSpy).toHaveBeenCalledWith(2048);
    expect(usePlayerStore.getState().statusMessage).toBe('已自动恢复本地账号与同步曲库');
  });

  it('auto-sync retries failed accounts without cooldown and records success per account (StrictMode safe)', async () => {
    vi.useFakeTimers();
    vi.stubEnv('MODE', 'development');
    window.localStorage.setItem('sharkwave:autoCheckUpdate', JSON.stringify(false));
    const accountA = makeAccount('netease', '100', '网易A', 1000);
    const accountB = makeAccount('qq', '200', 'QQB', 2000);
    let failNetease = true;
    const restoreSpy = vi
      .spyOn(platformServices, 'restoreAllPlatformSessions')
      .mockImplementation(async (accounts) => accounts);
    const syncSpy = vi
      .spyOn(platformServices, 'syncPlatformAccount')
      .mockImplementation(async (account) => {
        if (account.platform === 'netease' && failNetease) {
          throw new Error('network down');
        }
        return makeSyncResult(
          account,
          [
            makePlaylistCard(`synced:${account.platform}:auto`, `${account.platform} 歌单`, [
              makeTrack(`${account.platform}:auto-1`, '自动同步曲目'),
            ]),
          ],
          5000,
        );
      });
    act(() => {
      useAccountStore.setState({ accounts: { netease: accountA, qq: accountB } });
    });

    const first = render(
      <StrictMode>
        <App initialSplashOpen={false} />
      </StrictMode>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200);
      await flushMicrotasks();
    });
    expect(restoreSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledTimes(2);
    expect(
      useLibraryStore.getState().playlists.some((item) => item.id === 'synced:netease:auto'),
    ).toBe(false);
    expect(
      useLibraryStore.getState().playlists.some((item) => item.id === 'synced:qq:auto'),
    ).toBe(true);
    const firstSuccessMap = JSON.parse(
      window.localStorage.getItem(AUTO_SYNC_SUCCESS_KEY) ?? '{}',
    ) as Record<string, number>;
    expect(firstSuccessMap['qq:200']).toBeGreaterThan(0);
    expect(firstSuccessMap['netease:100']).toBeUndefined();
    first.unmount();

    failNetease = false;
    restoreSpy.mockClear();
    syncSpy.mockClear();
    const second = render(
      <StrictMode>
        <App initialSplashOpen={false} />
      </StrictMode>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200);
      await flushMicrotasks();
    });
    expect(restoreSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy.mock.calls[0][0].platform).toBe('netease');
    expect(
      useLibraryStore.getState().playlists.some((item) => item.id === 'synced:netease:auto'),
    ).toBe(true);
    second.unmount();

    syncSpy.mockClear();
    const third = render(
      <StrictMode>
        <App initialSplashOpen={false} />
      </StrictMode>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200);
      await flushMicrotasks();
    });
    expect(syncSpy).not.toHaveBeenCalled();
    third.unmount();
  });
});
