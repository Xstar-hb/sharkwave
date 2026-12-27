import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { CoverFlowStage } from '../components/stage/CoverFlowStage';
import { FluidRippleBackdrop } from '../components/stage/FluidRippleBackdrop';
import { StartupSplashOverlay } from '../components/stage/StartupSplashOverlay';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import type { AlbumCard } from '../types/music';

function buildDeck(count: number): AlbumCard[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `deck-album-${idx}`,
    title: `唱片 ${idx + 1}`,
    subtitle: `Artist ${idx + 1}`,
    artwork: '',
    dominantColor: '#4a3d34',
    colorBucket: 'amber',
    platform: 'demo',
    kind: 'album',
    tracks: [
      {
        id: `deck-track-${idx}`,
        title: `曲目 ${idx + 1}`,
        artist: `Artist ${idx + 1}`,
        album: `唱片 ${idx + 1}`,
        artwork: '',
        duration: 180,
        platform: 'demo',
      },
    ],
  }));
}

describe('StartupSplashOverlay, Dynamic FluidRippleBackdrop & CoverFlow Hysteresis', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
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
      isPlaying: false,
      lyricsOpen: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('plays uncompressed 4K startup video, disables hidden button, reveals 点击进入 on timeUpdate/fallback, and dismisses idempotently', () => {
    const onEnter = vi.fn();
    render(<StartupSplashOverlay open={true} onEnter={onEnter} />);

    const video = screen.getByTestId('startup-splash-video') as HTMLVideoElement;
    expect(video.getAttribute('src')).toBe('./assets/sharkwave-startup-4k.mp4');

    const enterBtn = screen.getByTestId('startup-enter-btn') as HTMLButtonElement;
    expect(enterBtn).toHaveTextContent('点击进入');
    expect(enterBtn).toBeDisabled();
    expect(enterBtn.className).toContain('pointer-events-none');
    expect(enterBtn.className).not.toContain('pointer-events-auto');

    // Time update >= 2.25s reveals CTA cleanly and moves focus
    Object.defineProperty(video, 'currentTime', { value: 2.3, configurable: true });
    fireEvent.timeUpdate(video);

    expect(enterBtn).not.toBeDisabled();
    expect(enterBtn.className).toContain('pointer-events-auto');
    expect(enterBtn.className).toContain('opacity-100');

    // Double clicking triggers onEnter strictly once
    fireEvent.click(enterBtn);
    fireEvent.click(enterBtn);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it('reveals 点击进入 immediately on video error and supports Enter/Space dismissal', () => {
    const onEnter = vi.fn();
    render(<StartupSplashOverlay open={true} onEnter={onEnter} />);

    fireEvent.error(screen.getByTestId('startup-splash-video'));
    const enterBtn = screen.getByTestId('startup-enter-btn');
    expect(enterBtn).not.toBeDisabled();

    fireEvent.keyDown(window, { key: 'Enter' });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it('integrates StartupSplashOverlay in App when initialSplashOpen is true and unlocks stage after clicking enter', () => {
    render(<App initialSplashOpen={true} />);

    expect(screen.getByTestId('startup-splash-overlay')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2700);
    });
    fireEvent.click(screen.getByTestId('startup-enter-btn'));
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.queryByTestId('startup-splash-overlay')).not.toBeInTheDocument();
  });

  it('FluidRippleBackdrop animates continuously while playing and pauses smoothly when paused', () => {
    const { rerender, container } = render(
      <FluidRippleBackdrop
        dominantColor="#b84245"
        artwork="https://example.com/cover.jpg"
        isPlaying={true}
      />,
    );

    const backdrop = screen.getByTestId('fluid-ripple-backdrop');
    expect(backdrop).toHaveAttribute('data-motion-state', 'running');
    expect(container.querySelector('.fluid-mesh-orbit-a')).toBeInTheDocument();
    expect(container.querySelector('.fluid-mesh-orbit-b')).toBeInTheDocument();
    expect(container.querySelector('.fluid-aurora-glide-a')).toBeInTheDocument();
    expect(container.querySelector('.fluid-aurora-glide-b')).toBeInTheDocument();

    rerender(
      <FluidRippleBackdrop
        dominantColor="#b84245"
        artwork="https://example.com/cover.jpg"
        isPlaying={false}
      />,
    );
    expect(screen.getByTestId('fluid-ripple-backdrop')).toHaveAttribute(
      'data-motion-state',
      'paused',
    );
  });

  it('CoverFlowStage keeps large-deck (>29 cards) hysteresis window mounted and handles large external jumps cleanly', () => {
    const deck = buildDeck(40);
    const onIndexChange = vi.fn();
    const onPlayCard = vi.fn();
    const onHapticTick = vi.fn();

    const { rerender } = render(
      <CoverFlowStage
        cards={deck}
        activeIndex={0}
        currentCardId={null}
        isPlaying={false}
        onIndexChange={onIndexChange}
        onPlayCard={onPlayCard}
        onHapticTick={onHapticTick}
      />,
    );

    expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute('aria-label', '播放 唱片 1');

    // Large external jump across 25 cards pre-syncs window to destination cleanly
    rerender(
      <CoverFlowStage
        cards={deck}
        activeIndex={25}
        currentCardId={null}
        isPlaying={false}
        onIndexChange={onIndexChange}
        onPlayCard={onPlayCard}
        onHapticTick={onHapticTick}
      />,
    );

    expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute('aria-label', '播放 唱片 26');
    expect(onHapticTick).toHaveBeenCalledTimes(1);
  });
});
