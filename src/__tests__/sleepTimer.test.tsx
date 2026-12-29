import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { useAccountStore } from '../store/useAccountStore';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { Track } from '../types/music';

const SLEEP_TRACK: Track = {
  id: 'sleep-track-1',
  title: 'Night Drive',
  artist: 'Sleep Band',
  album: 'Quiet Album',
  artwork: '',
  duration: 240,
  platform: 'demo',
  url: 'data:audio/wav;base64,UklGRg==',
};

async function openSleepTimerSection(): Promise<HTMLElement> {
  fireEvent.click(screen.getByTestId('stage-audio-settings-btn'));
  await act(async () => {
    await Promise.resolve();
  });
  return screen.getByTestId('sleep-timer-section');
}

function startSleepTimerInFinalFade(): void {
  render(<App initialSplashOpen={false} />);
  act(() => {
    usePlayerStore.setState({
      currentTrack: SLEEP_TRACK,
      queue: [SLEEP_TRACK],
      queueIndex: 0,
      isPlaying: true,
      lyricsOpen: true,
      sleepTimerMode: 'duration',
      sleepTimerEndAt: Date.now() + 20_000,
    });
  });
  act(() => {
    vi.advanceTimersByTime(6_000);
  });
}

describe('sleep timer volume restoration and timer cleanup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
    window.localStorage.clear();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setPlaybackVolume').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'getNativeState').mockResolvedValue(null);
    vi.spyOn(audioEngine, 'setOrientationLock').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'applyAudioEffects').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setKeepScreenOn').mockResolvedValue(undefined);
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

  it('restores playback volume when canceling the sleep timer during the final 15s fade', async () => {
    const volumeSpy = vi.mocked(audioEngine.setPlaybackVolume);
    const pauseSpy = vi.mocked(audioEngine.pause);
    startSleepTimerInFinalFade();

    const fadeVolume = volumeSpy.mock.calls.at(-1)?.[0] ?? 1;
    expect(fadeVolume).toBeLessThan(1);
    expect(fadeVolume).toBeGreaterThanOrEqual(0.05);

    const section = await openSleepTimerSection();
    fireEvent.click(within(section).getByRole('button', { name: '关闭' }));

    expect(usePlayerStore.getState().sleepTimerMode).toBe('off');
    expect(usePlayerStore.getState().sleepTimerEndAt).toBeNull();
    expect(volumeSpy).toHaveBeenLastCalledWith(1);

    // The old 1s interval must be cleared: advancing past the original deadline changes nothing.
    pauseSpy.mockClear();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(pauseSpy).not.toHaveBeenCalled();
    expect(volumeSpy).toHaveBeenLastCalledWith(1);
  });

  it('restores playback volume and replaces the timer when resetting during the final 15s fade', async () => {
    const volumeSpy = vi.mocked(audioEngine.setPlaybackVolume);
    const pauseSpy = vi.mocked(audioEngine.pause);
    startSleepTimerInFinalFade();

    expect(volumeSpy.mock.calls.at(-1)?.[0] ?? 1).toBeLessThan(1);

    const section = await openSleepTimerSection();
    const resetAt = Date.now();
    fireEvent.click(within(section).getByRole('button', { name: '15分' }));

    const state = usePlayerStore.getState();
    expect(state.sleepTimerMode).toBe('duration');
    expect(state.sleepTimerEndAt).toBe(resetAt + 15 * 60_000);
    expect(volumeSpy).toHaveBeenLastCalledWith(1);

    // Neither the fade range nor the old deadline may fire after reset.
    pauseSpy.mockClear();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(pauseSpy).not.toHaveBeenCalled();
    expect(volumeSpy).toHaveBeenLastCalledWith(1);
    expect(usePlayerStore.getState().sleepTimerMode).toBe('duration');
  });

  it('pauses and restores volume when the duration timer actually expires', () => {
    const volumeSpy = vi.mocked(audioEngine.setPlaybackVolume);
    const pauseSpy = vi.mocked(audioEngine.pause);
    startSleepTimerInFinalFade();

    act(() => {
      vi.advanceTimersByTime(14_000);
    });

    expect(usePlayerStore.getState().sleepTimerMode).toBe('off');
    expect(usePlayerStore.getState().sleepTimerEndAt).toBeNull();
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().statusMessage).toBe('睡眠定时已到，已暂停播放');
    expect(pauseSpy).toHaveBeenCalled();
    expect(volumeSpy).toHaveBeenLastCalledWith(1);
  });
});
