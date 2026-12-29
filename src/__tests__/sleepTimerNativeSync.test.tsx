import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type NativeSleepEvent = { mode: 'duration' | 'end-of-album'; endAt?: number };

const nativeSleepMocks = vi.hoisted(() => {
  const mocks = {
    sync: vi.fn(),
    unsubscribe: vi.fn(),
    listener: null as ((event: NativeSleepEvent) => void) | null,
    subscribe: vi.fn((cb: (event: NativeSleepEvent) => void) => {
      mocks.listener = cb;
      return mocks.unsubscribe;
    }),
  };
  return mocks;
});

vi.mock('../audio/nativeBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../audio/nativeBridge')>();
  return {
    ...actual,
    isNativeAndroid: () => true,
    syncNativeSleepTimer: nativeSleepMocks.sync,
    subscribeNativeSleepTimerEnded: nativeSleepMocks.subscribe,
  };
});

import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { useAccountStore } from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';

describe('Android native sleep timer state reconciliation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
    window.localStorage.clear();
    nativeSleepMocks.sync.mockClear();
    nativeSleepMocks.subscribe.mockClear();
    nativeSleepMocks.unsubscribe.mockClear();
    nativeSleepMocks.listener = null;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setOrientationLock').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'applyAudioEffects').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setKeepScreenOn').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setPlaybackVolume').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'getNativeState').mockResolvedValue(null);
    vi.spyOn(audioEngine, 'setGravitySensor').mockResolvedValue(false);
    useAccountStore.setState({ accounts: {} });
    useLibraryStore.setState({
      albums: DEMO_ALBUMS,
      playlists: [],
      exploreCards: [],
      activeTab: 'albums',
      wallView: false,
      activeIndex: 0,
    });
    usePlayerStore.setState({
      currentTrack: null,
      currentCardId: null,
      queue: [],
      queueIndex: -1,
      isPlaying: false,
      lyricsOpen: false,
      sleepTimerMode: 'off',
      sleepTimerEndAt: null,
      statusMessage: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('pushes timer changes to native and clears the matching state on native completion', async () => {
    render(<App initialSplashOpen={false} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(nativeSleepMocks.subscribe).toHaveBeenCalledTimes(1);
    expect(nativeSleepMocks.sync).toHaveBeenLastCalledWith({ mode: 'off', endAt: null });

    const firstEndAt = Date.now() + 60_000;
    act(() => {
      usePlayerStore.setState({ sleepTimerMode: 'duration', sleepTimerEndAt: firstEndAt });
    });
    expect(nativeSleepMocks.sync).toHaveBeenLastCalledWith({
      mode: 'duration',
      endAt: firstEndAt,
    });

    act(() => {
      nativeSleepMocks.listener?.({ mode: 'duration', endAt: firstEndAt });
    });
    expect(usePlayerStore.getState().sleepTimerMode).toBe('off');
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().statusMessage).toBe('睡眠定时已到，已暂停播放');
    expect(audioEngine.setPlaybackVolume).toHaveBeenLastCalledWith(1);

    // A stale native completion must not cancel a newly reset timer.
    const secondEndAt = Date.now() + 120_000;
    act(() => {
      usePlayerStore.setState({
        sleepTimerMode: 'duration',
        sleepTimerEndAt: secondEndAt,
        isPlaying: true,
      });
    });
    act(() => {
      nativeSleepMocks.listener?.({ mode: 'duration', endAt: firstEndAt });
    });
    expect(usePlayerStore.getState().sleepTimerMode).toBe('duration');
    expect(usePlayerStore.getState().sleepTimerEndAt).toBe(secondEndAt);

    act(() => {
      usePlayerStore.setState({ sleepTimerMode: 'end-of-album', sleepTimerEndAt: null });
    });
    // Flush timer sync effect before native reports album completion.
    await act(async () => {
      await Promise.resolve();
    });
    expect(nativeSleepMocks.sync).toHaveBeenLastCalledWith({
      mode: 'end-of-album',
      endAt: null,
    });
    act(() => {
      nativeSleepMocks.listener?.({ mode: 'end-of-album', endAt: 0 });
    });
    expect(usePlayerStore.getState().sleepTimerMode).toBe('off');
    expect(usePlayerStore.getState().statusMessage).toBe('本张专辑已播完，已自动暂停');
    expect(screen.getByTestId('coverflow-active-card')).toBeInTheDocument();
  });

  it('adopts an active native timer when the WebView is recreated', async () => {
    const nativeEndAt = Date.now() + 90_000;
    vi.mocked(audioEngine.getNativeState).mockResolvedValue({
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      sleepTimerMode: 'duration',
      sleepTimerEndAt: nativeEndAt,
    });

    render(<App initialSplashOpen={false} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(usePlayerStore.getState().sleepTimerMode).toBe('duration');
    expect(usePlayerStore.getState().sleepTimerEndAt).toBe(nativeEndAt);
    expect(nativeSleepMocks.sync).toHaveBeenLastCalledWith({
      mode: 'duration',
      endAt: nativeEndAt,
    });
  });
});
