import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrandMenuModal } from '../components/drawers/BrandMenuModal';
import { FullScreenStage } from '../components/lyrics/FullScreenStage';
import { PaletteRadioView } from '../components/stage/PaletteRadioView';
import { StandbyClockOverlay } from '../components/stage/StandbyClockOverlay';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import {
  applyBackupSnapshot,
  exportBackupSnapshot,
  parseAndValidateBackup,
} from '../lib/dataBackup';
import {
  buildApkFallbackUrls,
  checkLatestRelease,
  compareSemver,
} from '../services/appUpdater';
import {
  scoreTrackMatch,
} from '../services/platforms/crossPlatformRescue';
import { useAccountStore } from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { Track } from '../types/music';

const SAMPLE_TRACK: Track = {
  id: 'netease:1001',
  title: '晴天',
  artist: '周杰伦',
  album: '叶惠美',
  artwork: 'https://example.com/cover.jpg',
  duration: 269,
  platform: 'netease',
  rawLrc: '[00:01.00]故事的小黄花\n[00:05.00]从出生那年就飘着',
};

describe('v0.9.5 features', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAccountStore.setState({ accounts: {} });
    useLibraryStore.setState({ albums: DEMO_ALBUMS, playlists: [] });
    usePlayerStore.setState({
      currentTrack: SAMPLE_TRACK,
      quality: 'high',
      showLyricTranslation: true,
      lyricOffsetSec: 0,
      sleepTimerMode: 'off',
      sleepTimerEndAt: null,
    });
  });

  it('PaletteRadioView Plan A renders symmetric 6-pill grid and resets via wheel center', () => {
    const onSelectColor = vi.fn();
    render(
      <PaletteRadioView
        cards={DEMO_ALBUMS}
        allCards={DEMO_ALBUMS}
        activeColor="amber"
        currentCardId={null}
        isPlaying={false}
        onSelectColor={onSelectColor}
        onPlayCard={vi.fn()}
        onPlayAllColorCards={vi.fn()}
      />,
    );

    const grid = screen.getByTestId('palette-bucket-grid');
    expect(grid.querySelectorAll('button')).toHaveLength(6);

    fireEvent.click(screen.getByTestId('palette-wheel-reset-btn'));
    expect(onSelectColor).toHaveBeenCalledWith('all');
  });

  it('appUpdater compares semver strings and builds fallback URLs cleanly', async () => {
    expect(compareSemver('v0.9.5', 'v0.9.4')).toBe(1);
    expect(compareSemver('0.9.4', 'v0.9.4')).toBe(0);
    expect(compareSemver('v0.9.3', '0.10.0')).toBe(-1);

    const fallbacks = buildApkFallbackUrls('https://github.com/Xstar-hb/sharkwave/releases/download/v0.9.6/SharkWave-debug.apk');
    expect(fallbacks.length).toBeGreaterThanOrEqual(2);
    expect(fallbacks[0]).toContain('gh-proxy.com');

    const res = await checkLatestRelease('0.9.5', async () => ({
      status: 200,
      headers: {},
      data: {
        tag_name: 'v0.9.6',
        name: 'SharkWave v0.9.6',
        body: '修复若干问题',
        html_url: 'https://github.com/Xstar-hb/sharkwave/releases/tag/v0.9.6',
        assets: [
          {
            name: 'SharkWave-debug.apk',
            browser_download_url: 'https://github.com/Xstar-hb/sharkwave/releases/download/v0.9.6/SharkWave-debug.apk',
            size: 9_000_000,
          },
        ],
      } as never,
    }));
    expect(res.hasUpdate).toBe(true);
    expect(res.latestVersion).toBe('0.9.6');
    expect(res.apkAsset?.name).toBe('SharkWave-debug.apk');
  });

  it('dataBackup round-trips credential-free account metadata and settings and rejects invalid JSON', () => {
    useAccountStore.getState().setAccount({
      platform: 'netease',
      uid: '42',
      nickname: 'TestUser',
      cookie: 'MUSIC_U=abc',
      loginMethod: 'cookie',
      connectedAt: 1000,
      visible: true,
    });
    usePlayerStore.getState().setQuality('super');

    const raw = exportBackupSnapshot();
    expect(raw).not.toContain('MUSIC_U=abc');
    const parsed = parseAndValidateBackup(raw);
    expect(parsed.schema).toBe('sharkwave-backup-v1');
    expect(parsed.scope).toBe('export');
    expect(parsed.includesCredentials).toBe(false);
    expect(parsed.data['sonra:platform-accounts']).not.toContain('MUSIC_U=abc');
    const parsedAccount = JSON.parse(parsed.data['sonra:platform-accounts']).netease;
    expect(parsedAccount.nickname).toBe('TestUser');
    expect(parsedAccount.cookie).toBeUndefined();
    expect(parsedAccount.token).toBeUndefined();

    window.localStorage.clear();
    useAccountStore.setState({ accounts: {} });
    usePlayerStore.setState({ quality: 'low' });

    const summary = applyBackupSnapshot(raw);
    expect(summary.accountCount).toBe(1);
    expect(useAccountStore.getState().accounts.netease?.nickname).toBe('TestUser');
    expect(useAccountStore.getState().accounts.netease?.cookie).toBeUndefined();
    const storedAccounts = window.localStorage.getItem('sonra:platform-accounts') ?? '';
    expect(storedAccounts).not.toContain('MUSIC_U=abc');
    expect(JSON.parse(storedAccounts).netease.cookie).toBeUndefined();
    expect(usePlayerStore.getState().quality).toBe('super');

    expect(() => parseAndValidateBackup('not-json')).toThrow();
    expect(() => parseAndValidateBackup(JSON.stringify({ schema: 'other', data: {} }))).toThrow();
  });

  it('scoreTrackMatch rewards exact match and penalizes live/DJ variants', () => {
    const exactCand: Track = {
      ...SAMPLE_TRACK,
      id: 'qq:001',
      platform: 'qq',
      duration: 270,
    };
    const liveCand: Track = {
      ...SAMPLE_TRACK,
      id: 'qq:002',
      platform: 'qq',
      title: '晴天 (Live)',
      duration: 270,
    };
    expect(scoreTrackMatch(SAMPLE_TRACK, exactCand)).toBeGreaterThan(0.95);
    expect(scoreTrackMatch(SAMPLE_TRACK, liveCand)).toBeLessThan(0.72);
  });

  it('BrandMenuModal and StandbyClockOverlay render and fire actions', () => {
    const onCheckUpdate = vi.fn();
    const onOpenStandby = vi.fn();
    render(
      <BrandMenuModal
        open={true}
        currentVersion="0.9.5"
        accountCount={2}
        syncedAlbumCount={12}
        playlistCount={5}
        releaseInfo={{
          hasUpdate: true,
          currentVersion: '0.9.5',
          latestVersion: '0.9.6',
          releaseName: 'v0.9.6',
          notes: '优化音质与缓存',
          publishedAt: '',
          releaseUrl: 'https://github.com/Xstar-hb/sharkwave/releases',
        }}
        checkingUpdate={false}
        updateError={null}
        downloadState={null}
        autoCheckUpdate={true}
        onClose={vi.fn()}
        onCheckUpdate={onCheckUpdate}
        onStartUpdate={vi.fn()}
        onCancelDownload={vi.fn()}
        onResumeInstall={vi.fn()}
        onToggleAutoCheck={vi.fn()}
        onOpenStandby={onOpenStandby}
        onStatusMessage={vi.fn()}
      />,
    );
    expect(screen.getByTestId('brand-menu-modal')).toBeInTheDocument();
    expect(screen.getByText('发现新版本 v0.9.6')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    expect(onCheckUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('open-standby-btn'));
    expect(onOpenStandby).toHaveBeenCalledTimes(1);

    const onExit = vi.fn();
    render(
      <StandbyClockOverlay
        open={true}
        track={SAMPLE_TRACK}
        dominantColor="#3b82f6"
        rawLrc={SAMPLE_TRACK.rawLrc}
        isPlaying={true}
        onExit={onExit}
        onTogglePlay={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
      />,
    );
    expect(screen.getByTestId('standby-clock-overlay')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('exit-standby-btn'));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('FullScreenStage exposes lyric toolbar and sleep timer badge when active', () => {
    const onToggleTrans = vi.fn();
    const onAdjustOffset = vi.fn();
    const onResetOffset = vi.fn();
    render(
      <FullScreenStage
        open={true}
        track={SAMPLE_TRACK}
        dominantColor="#334155"
        rawLrc={SAMPLE_TRACK.rawLrc}
        isPlaying={true}
        playMode="sequence"
        quality="high"
        vinylMode={true}
        isBookmarked={false}
        showLyricTranslation={true}
        lyricOffsetSec={0.5}
        sleepTimerMode="duration"
        sleepTimerRemainLabel="14:58"
        onToggleLyricTranslation={onToggleTrans}
        onAdjustLyricOffset={onAdjustOffset}
        onResetLyricOffset={onResetOffset}
        onClose={vi.fn()}
        onTogglePlay={vi.fn()}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onCyclePlayMode={vi.fn()}
        onSeek={vi.fn()}
        onSetVinylMode={vi.fn()}
        onBookmarkTrack={vi.fn()}
        onOpenQueue={vi.fn()}
      />,
    );
    expect(screen.getByTestId('stage-sleep-timer-badge')).toHaveTextContent('14:58');
    fireEvent.click(screen.getByRole('button', { name: '切换多行歌词' }));
    expect(screen.getByTestId('lyric-micro-toolbar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '切换歌词翻译' }));
    expect(onToggleTrans).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '歌词延后 0.5 秒' }));
    expect(onAdjustOffset).toHaveBeenCalledWith(0.5);
    fireEvent.click(screen.getByRole('button', { name: '重置歌词时间偏移' }));
    expect(onResetOffset).toHaveBeenCalledTimes(1);
  });
});
