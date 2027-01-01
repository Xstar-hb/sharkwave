import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { PluginManager } from '../plugins/pluginManager';
import type { ResolvedMediaSource } from '../plugins/pluginSandbox';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import * as netease from '../services/platforms/neteaseService';
import * as platforms from '../services/platforms';
import * as onlineLx from '../services/platforms/crossPlatformRescue';
import type { Track } from '../types/music';

function resetStores() {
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
    orientationLocked: false,
    searchOpen: false,
    pluginModalOpen: false,
    queueOpen: false,
  });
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
    lyricsOpen: false,
    vinylMode: true,
    statusMessage: null,
  });
}

async function flush(times = 8) {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
}

const PLUGIN_TRACK: Track = {
  id: 'custom:1',
  title: 'Plugin Song',
  artist: 'Artist',
  album: 'Album',
  artwork: '',
  duration: 180,
  platform: 'custom',
};

describe('recoverable stream error retry (real event order)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'seek').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'stopForSwitch').mockImplementation(() => undefined);
    vi.spyOn(audioEngine, 'syncPlaybackContext').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'getNativeState').mockResolvedValue(null);
    resetStores();
  });

  it('loads the online LX result after original platform resolution fails and preserves the queue entry', async () => {
    let ended: (() => void) | undefined;
    vi.spyOn(audioEngine, 'onEnded').mockImplementation(cb => {
      ended = cb;
      return () => { ended = undefined; };
    });
    const original = { ...PLUGIN_TRACK, id: 'netease:12345', platform: 'netease' as const };
    const direct = vi.spyOn(platforms, 'resolveDirectPlatformTrack').mockResolvedValue(null);
    const alternate = {
      source: 'lx-online:qq', url: 'https://ws.stream.qqmusic.qq.com/fixture.mp3',
      matchedTitle: original.title, matchedPlatform: 'qq' as const, matchedPlatformLabel: 'QQ音乐',
    };
    const rescue = vi.spyOn(onlineLx, 'rescueTrackAcrossPlatforms').mockResolvedValue(alternate);
    vi.spyOn(PluginManager.prototype, 'resolveMediaSourceWithFallback').mockResolvedValue(null);
    vi.spyOn(PluginManager.prototype, 'rescueTrack').mockResolvedValue(null);
    usePlayerStore.setState({ currentTrack: original, queue: [original], queueIndex: 0, playMode: 'sequence' });

    render(<App />);
    await act(async () => { ended?.(); });

    expect(direct).toHaveBeenCalledWith(original, expect.any(Object), 'high', undefined, expect.any(Object));
    expect(direct.mock.invocationCallOrder[0]).toBeLessThan(rescue.mock.invocationCallOrder[0]);
    expect(audioEngine.loadAndPlay).toHaveBeenCalledWith(original, expect.objectContaining(alternate));
    expect(usePlayerStore.getState().queue).toEqual([original]);
    expect(usePlayerStore.getState().statusMessage).toContain('LX 在线音源');
  });

  it.each([
    ['netease:2659565914', 'vip', 'VIP 歌曲，请先登录网易云'],
    ['netease:186016', 'unavailable', '网易云暂时无法播放这个版本'],
  ] as const)('shows a brief catalog-based notice after full playback fails for %s', async (id, reason, expected) => {
    let ended: (() => void) | undefined;
    vi.spyOn(audioEngine, 'onEnded').mockImplementation(cb => {
      ended = cb;
      return () => { ended = undefined; };
    });
    const song = { ...PLUGIN_TRACK, id, platform: 'netease' as const };
    vi.spyOn(platforms, 'resolveDirectPlatformTrack').mockImplementation(async (_t, _a, _q, _r, lookup) => {
      lookup?.onIssue?.('preview');
      return { url: 'https://example.invalid/preview', isTrial: true };
    });
    vi.spyOn(netease, 'neteaseCatalogIssue').mockResolvedValue(reason);
    vi.spyOn(onlineLx, 'rescueTrackAcrossPlatforms').mockResolvedValue(null);
    vi.spyOn(PluginManager.prototype, 'resolveMediaSourceWithFallback').mockResolvedValue(null);
    vi.spyOn(PluginManager.prototype, 'rescueTrack').mockResolvedValue(null);
    usePlayerStore.setState({ currentTrack: song, queue: [song], queueIndex: 0, playMode: 'sequence' });
    render(<App />);
    await act(async () => { ended?.(); await flush(); });
    expect(netease.neteaseCatalogIssue).toHaveBeenCalledWith(id);
    expect(usePlayerStore.getState().statusMessage).toBe(expected);
    expect(audioEngine.loadAndPlay).not.toHaveBeenCalled();
  });

  it('re-resolves the current track once and resumes real progress when stateChange(false) precedes the error', async () => {
    let stateCb: ((playing: boolean) => void) | null = null;
    let errorCb: ((msg: string) => void) | null = null;
    let endedCb: (() => void) | null = null;

    vi.spyOn(audioEngine, 'onStateChange').mockImplementation((cb) => {
      stateCb = cb;
      return () => {
        stateCb = null;
      };
    });
    vi.spyOn(audioEngine, 'onError').mockImplementation((cb) => {
      errorCb = cb;
      return () => {
        errorCb = null;
      };
    });
    vi.spyOn(audioEngine, 'onEnded').mockImplementation((cb) => {
      endedCb = cb;
      return () => {
        endedCb = null;
      };
    });

    const resolveSpy = vi
      .spyOn(PluginManager.prototype, 'resolveMediaSourceWithFallback')
      .mockResolvedValue({
        url: 'https://cdn.example.com/fresh.mp3',
        quality: 'high',
        source: 'custom',
      });

    usePlayerStore.setState({
      currentTrack: PLUGIN_TRACK,
      queue: [PLUGIN_TRACK],
      queueIndex: 0,
      isPlaying: true,
      currentTime: 0,
      duration: 180,
      playMode: 'sequence',
    });

    render(<App />);
    await flush();

    // Establish playback intent + loadedTrackId via a normal auto-advance.
    act(() => {
      endedCb?.();
    });
    await flush();
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(usePlayerStore.getState().currentTrack?.id).toBe(PLUGIN_TRACK.id);

    // Simulate real playback progress before the stream dies.
    usePlayerStore.getState().setProgress(42, 180);

    // Real event order: the engine emits stateChange(false) BEFORE the error.
    act(() => {
      stateCb?.(false);
      errorCb?.('网络错误，音频流读取失败');
    });
    await flush();

    expect(resolveSpy).toHaveBeenCalledTimes(2);
    expect(audioEngine.loadAndPlay).toHaveBeenCalledTimes(2);
    expect(audioEngine.seek).toHaveBeenCalledWith(42);

    // A second error for the same track must NOT retry again (bounded to once).
    act(() => {
      stateCb?.(false);
      errorCb?.('网络错误，音频流读取失败');
    });
    await flush();
    expect(resolveSpy).toHaveBeenCalledTimes(2);
  });

  it('excludes the failed source after a decode error', async () => {
    let stateCb: ((playing: boolean) => void) | null = null;
    let errorCb: ((msg: string) => void) | null = null;
    let endedCb: (() => void) | null = null;

    vi.spyOn(audioEngine, 'onStateChange').mockImplementation((cb) => {
      stateCb = cb;
      return () => {
        stateCb = null;
      };
    });
    vi.spyOn(audioEngine, 'onError').mockImplementation((cb) => {
      errorCb = cb;
      return () => {
        errorCb = null;
      };
    });
    vi.spyOn(audioEngine, 'onEnded').mockImplementation((cb) => {
      endedCb = cb;
      return () => {
        endedCb = null;
      };
    });

    const resolveSpy = vi
      .spyOn(PluginManager.prototype, 'resolveMediaSourceWithFallback')
      .mockResolvedValueOnce({
        url: 'https://cdn.example.com/fresh.mp3',
        quality: 'high',
        source: 'custom',
      }).mockResolvedValue(null);

    usePlayerStore.setState({
      currentTrack: PLUGIN_TRACK,
      queue: [PLUGIN_TRACK],
      queueIndex: 0,
      isPlaying: true,
      currentTime: 0,
      duration: 180,
      playMode: 'sequence',
    });

    render(<App />);
    await flush();

    act(() => {
      endedCb?.();
    });
    await flush();
    expect(resolveSpy).toHaveBeenCalledTimes(1);

    act(() => {
      stateCb?.(false);
      errorCb?.('音频解码失败');
    });
    await flush();

    expect(resolveSpy).toHaveBeenCalledTimes(2);
    expect(resolveSpy).toHaveBeenLastCalledWith(PLUGIN_TRACK, 'high', expect.objectContaining({
      excludeSource: 'custom',
    }));
    expect(audioEngine.loadAndPlay).toHaveBeenCalledTimes(1);
    expect(usePlayerStore.getState().currentTrack?.id).toBe(PLUGIN_TRACK.id);
  });

  it('discards an expired foreground resolve result after the track changes', async () => {
    let endedCb: (() => void) | null = null;
    vi.spyOn(audioEngine, 'onEnded').mockImplementation((cb) => {
      endedCb = cb;
      return () => {
        endedCb = null;
      };
    });

    const trackA: Track = {
      id: 'custom:1',
      title: 'A',
      artist: 'X',
      album: 'Y',
      artwork: '',
      duration: 180,
      platform: 'custom',
    };
    const trackB: Track = {
      id: 'custom:2',
      title: 'B',
      artist: 'X',
      album: 'Y',
      artwork: '',
      duration: 180,
      platform: 'custom',
    };

    let resolveB!: (value: ResolvedMediaSource | null) => void;
    const resolveSpy = vi
      .spyOn(PluginManager.prototype, 'resolveMediaSourceWithFallback')
      .mockImplementation(
        () => new Promise<ResolvedMediaSource | null>((resolve) => {
          resolveB = resolve;
        }),
      );

    usePlayerStore.setState({
      currentTrack: trackA,
      queue: [trackA, trackB],
      queueIndex: 0,
      isPlaying: true,
      currentTime: 0,
      duration: 180,
      playMode: 'sequence',
    });

    render(<App />);
    await flush();

    // Natural advance starts resolving B (in-flight).
    act(() => {
      endedCb?.();
    });
    await flush();
    expect(usePlayerStore.getState().currentTrack?.id).toBe(trackB.id);
    expect(resolveSpy).toHaveBeenCalledTimes(1);

    // User switches back to A before B's result returns.
    usePlayerStore.getState().playTrack(trackA, [trackA, trackB], null, 'playlist');

    // B's stale result now lands and must be discarded.
    act(() => {
      resolveB({ url: 'https://cdn.example.com/b.mp3', quality: 'high', source: 'custom' });
    });
    await flush();

    expect(audioEngine.loadAndPlay).not.toHaveBeenCalled();
    expect(resolveSpy).toHaveBeenCalledTimes(1);
  });
});
