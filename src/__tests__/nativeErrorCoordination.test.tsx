import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { PluginManager } from '../plugins/pluginManager';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { Track } from '../types/music';

// The foreground must treat Android as native-owned error recovery.
vi.mock('../audio/nativeBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../audio/nativeBridge')>();
  return { ...actual, isNativeAndroid: () => true };
});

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

describe('native error recovery coordination', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'seek').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'stopForSwitch').mockImplementation(() => undefined);
    vi.spyOn(audioEngine, 'syncPlaybackContext').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'getNativeState').mockResolvedValue(null);
    vi.spyOn(audioEngine, 'setOrientationLock').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setWheelSoundEnabled').mockImplementation(() => undefined);
    vi.spyOn(audioEngine, 'applyAudioEffects').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setKeepScreenOn').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setGravitySensor').mockResolvedValue(false);
    vi.spyOn(audioEngine, 'setPlaybackVolume').mockResolvedValue(undefined);
    resetStores();
  });

  it('defers to native recovery on Android and only surfaces terminal stalls', async () => {
    let errorCb: ((msg: string) => void) | null = null;
    vi.spyOn(audioEngine, 'onError').mockImplementation((cb) => {
      errorCb = cb;
      return () => {
        errorCb = null;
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

    // A per-track ExoPlayer error: native owns recovery; JS must not retry or skip.
    act(() => {
      errorCb?.('Source error (ERROR_CODE_IO_BAD_HTTP_STATUS)');
    });
    await flush();

    expect(resolveSpy).not.toHaveBeenCalled();
    expect(audioEngine.loadAndPlay).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().statusMessage).toBeNull();

    // A terminal native stall is surfaced to the user.
    act(() => {
      errorCb?.('后台未能获取到可播放音频流');
    });
    await flush();
    expect(usePlayerStore.getState().statusMessage).toBe('后台未能获取到可播放音频流');
  });
});
