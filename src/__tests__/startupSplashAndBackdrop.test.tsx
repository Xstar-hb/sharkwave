import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { PlatformConnectPane } from '../components/drawers/PlatformConnectPane';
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
    artwork: `https://p1.music.126.net/demo/${idx + 1}.jpg`,
    dominantColor: '#4a3d34',
    colorBucket: 'amber',
    platform: 'netease',
    kind: 'album',
    tracks: [
      {
        id: `deck-track-${idx}`,
        title: `曲目 ${idx + 1}`,
        artist: `Artist ${idx + 1}`,
        album: `唱片 ${idx + 1}`,
        artwork: `https://p1.music.126.net/demo/${idx + 1}.jpg`,
        duration: 180,
        platform: 'netease',
      },
    ],
  }));
}

describe('StartupSplashOverlay, CoverFlow Single-Leaf Pool, KeepScreenOn & Direct Login UI', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'loadAndPlay').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'pause').mockResolvedValue(undefined);
    vi.spyOn(audioEngine, 'setKeepScreenOn').mockResolvedValue(undefined);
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

  it('prevents startup video play-button flash with pure black poster + opacity gate and spins half-vinyl rotor until 点击进入', () => {
    const onEnter = vi.fn();
    render(<StartupSplashOverlay open={true} onEnter={onEnter} />);

    const video = screen.getByTestId('startup-splash-video') as HTMLVideoElement;
    expect(video.getAttribute('src')).toBe('./assets/sharkwave-startup-4k.mp4');
    expect(video.getAttribute('poster')).toMatch(/^data:image\/gif;base64,/);
    expect(video.className).toContain('startup-video-clean');
    expect(video.className).toContain('opacity-0');

    // Video reveals cleanly on playing event
    fireEvent.playing(video);
    expect(video.className).toContain('opacity-100');

    const enterBtn = screen.getByTestId('startup-enter-btn') as HTMLButtonElement;
    const rotorCanvas = screen.getByTestId('startup-vinyl-rotor');
    expect(enterBtn).toBeDisabled();
    expect(rotorCanvas).toHaveStyle({ animationPlayState: 'paused' });

    // Time update >= 2.18s activates continuous spinning half-vinyl + CTA cleanly
    Object.defineProperty(video, 'currentTime', { value: 2.25, configurable: true });
    fireEvent.timeUpdate(video);

    expect(enterBtn).not.toBeDisabled();
    expect(enterBtn.className).toContain('pointer-events-auto');
    expect(rotorCanvas).toHaveClass('startup-vinyl-spin');
    expect(rotorCanvas).toHaveStyle({ animationPlayState: 'running' });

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
    expect(screen.getByTestId('startup-vinyl-rotor')).toHaveStyle({
      animationPlayState: 'running',
    });

    fireEvent.keyDown(window, { key: 'Enter' });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it('gates CoverFlow play disc during splash, unlocks on enter, and keeps screen awake on playback stage', () => {
    const keepScreenSpy = vi.mocked(audioEngine.setKeepScreenOn);
    render(<App initialSplashOpen={true} />);

    expect(screen.getByTestId('startup-splash-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute(
      'data-play-visible',
      'false',
    );
    expect(keepScreenSpy).toHaveBeenLastCalledWith(false);

    act(() => {
      vi.advanceTimersByTime(2700);
    });
    fireEvent.click(screen.getByTestId('startup-enter-btn'));
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.queryByTestId('startup-splash-overlay')).not.toBeInTheDocument();
    expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute(
      'data-play-visible',
      'true',
    );

    // Expanding into FullScreen playback stage acquires keep-screen-on
    fireEvent.click(screen.getByTestId('dock-expand-trigger'));
    expect(usePlayerStore.getState().lyricsOpen).toBe(true);
    expect(keepScreenSpy).toHaveBeenLastCalledWith(true);

    // Returning to CoverFlow while paused releases keep-screen-on
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(usePlayerStore.getState().lyricsOpen).toBe(false);
    expect(keepScreenSpy).toHaveBeenLastCalledWith(false);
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

  it('CoverFlowStage keeps slot stability across steps and restores valid img.src after empty deck transition', () => {
    const deck = buildDeck(80);
    const onIndexChange = vi.fn();
    const onPlayCard = vi.fn();
    const onHapticTick = vi.fn();

    const { rerender, container } = render(
      <CoverFlowStage
        cards={deck}
        activeIndex={79}
        currentCardId={null}
        isPlaying={false}
        onIndexChange={onIndexChange}
        onPlayCard={onPlayCard}
        onHapticTick={onHapticTick}
      />,
    );

    expect(container.querySelectorAll('img[data-pool-slot]')).toHaveLength(19);
    expect(container.querySelectorAll('img[data-reflect-slot]')).toHaveLength(7);

    // Record exact DOM slot node bound to '唱片 1' (index 0) before stepping 79 -> 0
    const initialCard1El = Array.from(
      container.querySelectorAll('img[data-pool-slot]'),
    ).find((el) => el.getAttribute('alt') === '唱片 1');
    expect(initialCard1El).toBeTruthy();
    const initialSlotId = initialCard1El?.getAttribute('data-pool-slot');

    rerender(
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

    // In-view card MUST stay on the exact same DOM node & slot without churning
    const afterStepCard1El = Array.from(
      container.querySelectorAll('img[data-pool-slot]'),
    ).find((el) => el.getAttribute('alt') === '唱片 1');
    expect(afterStepCard1El).toBe(initialCard1El);
    expect(afterStepCard1El?.getAttribute('data-pool-slot')).toBe(initialSlotId);

    // Transition through empty deck (unmounting CoverFlowDomPool), then back to non-empty deck
    rerender(
      <CoverFlowStage
        cards={[]}
        activeIndex={0}
        currentCardId={null}
        isPlaying={false}
        onIndexChange={onIndexChange}
        onPlayCard={onPlayCard}
        onHapticTick={onHapticTick}
      />,
    );
    expect(screen.getByText('暂无可展示的唱片')).toBeInTheDocument();

    rerender(
      <CoverFlowStage
        cards={deck}
        activeIndex={45}
        currentCardId={null}
        isPlaying={false}
        onIndexChange={onIndexChange}
        onPlayCard={onPlayCard}
        onHapticTick={onHapticTick}
      />,
    );

    const visibleSlots = Array.from(container.querySelectorAll('img[data-pool-slot]')).filter(
      (el) => (el as HTMLImageElement).style.visibility === 'visible',
    );
    expect(visibleSlots.length).toBeGreaterThan(8);
    expect(visibleSlots.every((el) => Boolean(el.getAttribute('src')))).toBe(true);
    expect(screen.getByTestId('coverflow-active-card')).toHaveAttribute('aria-label', '播放 唱片 46');
  });

  it('PlatformConnectPane renders clean, self-explanatory one-click login button without verbose instruction paragraphs', () => {
    const { rerender } = render(
      <PlatformConnectPane
        platform="netease"
        account={undefined}
        isActiveScope={false}
        onAccountConnected={vi.fn()}
        onAccountSynced={vi.fn()}
        onAccountLogout={vi.fn()}
        onSelectScope={vi.fn()}
        onStatusMessage={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '直接登录网易云' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '扫码备用' })).toBeInTheDocument();
    expect(screen.getByTestId('direct-login-card')).not.toHaveTextContent('无需截图扫码');

    rerender(
      <PlatformConnectPane
        platform="qq"
        account={undefined}
        isActiveScope={false}
        onAccountConnected={vi.fn()}
        onAccountSynced={vi.fn()}
        onAccountLogout={vi.fn()}
        onSelectScope={vi.fn()}
        onStatusMessage={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '直接登录QQ音乐' })).toBeInTheDocument();
    expect(screen.getByTestId('direct-login-card')).not.toHaveTextContent('官方授权页');
  });
});
