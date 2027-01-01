import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlatformAccount } from '../services/platforms';
import App from '../App';
import { audioEngine } from '../audio/audioEngine';
import { PlatformConnectPane } from '../components/drawers/PlatformConnectPane';
import { CoverFlowStage } from '../components/stage/CoverFlowStage';
import { FluidRippleBackdrop } from '../components/stage/FluidRippleBackdrop';
import { StartupSplashOverlay } from '../components/stage/StartupSplashOverlay';
import {
  CELESTIAL_STARDUST_DOTS,
  DISC_CIRCLE_RY_PCT,
  DISC_CUT_LEFT_PCT,
  DISC_MASK_RX_PCT,
  DISC_RY_PCT,
  DISC_SAMPLE_INNER_PCT,
  DISC_VIDEO_ASPECT_Y,
  DISC_VIDEO_RX_PCT,
  paintHalfVinylRotor,
} from '../lib/splashRotorPainter';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import * as httpBridge from '../plugins/httpBridge';
import { useLibraryStore } from '../store/useLibraryStore';
import { usePlayerStore } from '../store/usePlayerStore';
import {
  getCanvasCalls,
  getCanvasPixels,
  getCanvasSurface,
} from '../test/canvas2dStub';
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

  it('follows the presented video frame and skips missed startup accents', () => {
    const haptics = vi.spyOn(audioEngine, 'playStartupHaptics').mockImplementation(() => {});
    const frames: VideoFrameRequestCallback[] = [];
    const cancel = vi.fn();
    const prototype = HTMLVideoElement.prototype;
    const previousRequest = prototype.requestVideoFrameCallback;
    const previousCancel = prototype.cancelVideoFrameCallback;
    prototype.requestVideoFrameCallback = callback => frames.push(callback);
    prototype.cancelVideoFrameCallback = cancel;
    try {
      const view = render(<StartupSplashOverlay open onEnter={vi.fn()} />);
      frames[0](0, { mediaTime: 0.45 } as VideoFrameCallbackMetadata);
      expect(haptics.mock.calls).toEqual([['second']]);
      view.unmount();
      expect(cancel).toHaveBeenCalled();
    } finally {
      prototype.requestVideoFrameCallback = previousRequest;
      prototype.cancelVideoFrameCallback = previousCancel;
    }
  });

  it('prevents startup video play-button flash with pure black poster + opacity gate, plays startup haptics, and shows stardust orbit', () => {
    const startHapticSpy = vi.spyOn(audioEngine, 'playStartupHaptics').mockImplementation(() => {});
    const cancelHapticSpy = vi
      .spyOn(audioEngine, 'cancelStartupHaptics')
      .mockImplementation(() => {});
    const onEnter = vi.fn();
    render(<StartupSplashOverlay open={true} onEnter={onEnter} />);

    const video = screen.getByTestId('startup-splash-video') as HTMLVideoElement;
    expect(video.getAttribute('src')).toBe('./assets/sharkwave-startup-4k.mp4');
    expect(video.getAttribute('poster')).toMatch(/^data:image\/gif;base64,/);
    expect(video.className).toContain('startup-video-clean');
    expect(video.className).toContain('opacity-0');
    expect(screen.getByTestId('startup-celestial-field')).toBeInTheDocument();
    expect(screen.getAllByTestId('startup-stardust-dot')).toHaveLength(48);

    // No long vibration on playback start. Accents follow the two visible strokes.
    fireEvent.playing(video);
    fireEvent.playing(video);
    expect(video.className).toContain('opacity-100');
    expect(startHapticSpy).not.toHaveBeenCalled();
    for (const time of [0.1, 0.18, 0.19, 0.45, 0.46, 0.9]) {
      video.currentTime = time;
      fireEvent.timeUpdate(video);
    }
    expect(startHapticSpy.mock.calls).toEqual([['first'], ['second']]);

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
    // Rotor painting is real drawing code on the recording Canvas 2D surface.
    const rotorCanvasEl = rotorCanvas as HTMLCanvasElement;
    expect(rotorCanvasEl.width).toBe(720);
    expect(rotorCanvasEl.height).toBe(720);
    expect(getCanvasSurface(rotorCanvasEl)).toBeDefined();
    const rotorCalls = getCanvasCalls(rotorCanvasEl);
    expect(rotorCalls[0]).toMatchObject({ name: 'clearRect', args: [0, 0, 720, 720] });
    expect(getCanvasCalls(rotorCanvasEl, 'createRadialGradient')).toHaveLength(1);
    expect(getCanvasCalls(rotorCanvasEl, 'createRadialGradient')[0].args).toEqual([
      360,
      360,
      720 * 0.14,
      360,
      360,
      360,
    ]);
    expect(getCanvasCalls(rotorCanvasEl, 'moveTo')).toEqual([
      expect.objectContaining({ args: [360, 360] }),
    ]);
    expect(getCanvasCalls(rotorCanvasEl, 'lineTo')).toHaveLength(23);
    expect(
      getCanvasCalls(rotorCanvasEl, 'arc').some(
        (call) => JSON.stringify(call.args) === JSON.stringify([360, 360, 720 * 0.145, 0, Math.PI * 2]),
      ),
    ).toBe(true);

    // Double clicking triggers cancelStartupHaptics and invokes onEnter strictly once
    fireEvent.click(enterBtn);
    fireEvent.click(enterBtn);
    expect(cancelHapticSpy).toHaveBeenCalled();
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
    const rotorCanvas = screen.getByTestId('startup-vinyl-rotor');
    expect(rotorCanvas).toHaveStyle({
      animationPlayState: 'running',
    });
    expect(getCanvasSurface(rotorCanvas as HTMLCanvasElement)).toBeDefined();
    expect(getCanvasCalls(rotorCanvas as HTMLCanvasElement, 'fillRect')).toContainEqual(
      expect.objectContaining({ args: [0, 0, 720, 720], fillStyle: '#000000' }),
    );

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

  it.each(['ambient', 'ripple', 'veil', 'satin', 'silk'] as const)(
    'reacts to changing spectrum levels in %s and stops sampling while paused',
    async backdropStyle => {
      const read = vi.spyOn(audioEngine, 'readSpectrum');
      let callback: FrameRequestCallback | undefined;
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation(next => { callback = next; return 1; });
      const sample = async (strength: number) => {
        read.mockResolvedValue({ bands: Array(16).fill(strength) });
        const element = (playing: boolean) => (
          <FluidRippleBackdrop dominantColor="#ab414d" isPlaying={playing} backdropStyle={backdropStyle} />
        );
        const view = render(element(true));
        await act(async () => {
          for (const time of [0, 16, 35, 55, 75]) {
            callback!(time);
            await Promise.resolve();
          }
        });
        const canvas = view.container.querySelector('canvas');
        const result = canvas ? getCanvasPixels(canvas).slice() :
          view.container.querySelector('.fluid-mesh-orbit-a, .fluid-aurora-glide-a')?.parentElement?.style.transform;
        view.rerender(element(false));
        const calls = read.mock.calls.length;
        callback!(105);
        expect(read).toHaveBeenCalledTimes(calls);
        view.unmount();
        return result;
      };
      const silent = await sample(0);
      const music = await sample(90);
      expect(read).toHaveBeenCalledWith(true);
      expect(music).not.toEqual(silent);
    },
  );

  it('keeps an opaque painted layer below the incoming backdrop until the fade finishes', () => {
    const anim = { cancel: vi.fn(), onfinish: null as null | (() => void) };
    const original = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(() => anim as unknown as Animation);
    try {
      const view = render(<FluidRippleBackdrop dominantColor="#442233" backdropStyle="ripple" />);
      const before = screen.getByTestId('water-ripple-canvas') as HTMLCanvasElement;
      const lastPaint = getCanvasCalls(before, 'putImageData').length;
      view.rerender(<FluidRippleBackdrop dominantColor="#442233" backdropStyle="silk" />);
      expect(before.isConnected).toBe(true);
      expect(getCanvasCalls(before, 'putImageData')).toHaveLength(lastPaint);
      const next = screen.getByTestId('water-ripple-canvas') as HTMLCanvasElement;
      expect(next).not.toBe(before);
      expect(getCanvasCalls(next, 'putImageData').length).toBeGreaterThan(0);
      act(() => { anim.onfinish?.(); });
      expect(before.isConnected).toBe(false);
      expect(next.isConnected).toBe(true);
    } finally {
      HTMLElement.prototype.animate = original;
    }
  });

  it.each([120, 144])('presents each display tick at %i Hz and stops on pause', hz => {
    let callback: FrameRequestCallback | undefined;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(next => { callback = next; return 1; });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    const backdrop = (playing: boolean) => (
      <FluidRippleBackdrop dominantColor="#2c7a8c" isPlaying={playing} backdropStyle="ripple" />
    );
    const view = render(backdrop(true));
    const canvas = screen.getByTestId('water-ripple-canvas') as HTMLCanvasElement;
    act(() => {
      for (let tick = 0; tick <= 52; tick++) callback!(tick * 1000 / hz);
    });
    expect(getCanvasCalls(canvas, 'putImageData')).toHaveLength(53);
    expect(getCanvasCalls(canvas, 'createImageData')).toHaveLength(1);
    view.rerender(backdrop(false));
    expect(cancel).toHaveBeenCalledWith(1);
  });

  it('FluidRippleBackdrop animates continuously in ambient mode and renders low-res caustic canvas in ripple mode', () => {
    const { rerender, container } = render(
      <FluidRippleBackdrop
        dominantColor="#b84245"
        artwork="https://example.com/cover.jpg"
        isPlaying={true}
      />,
    );

    const backdrop = screen.getByTestId('fluid-ripple-backdrop');
    expect(backdrop).toHaveAttribute('data-motion-state', 'running');
    expect(container.querySelector('canvas')).toBeNull();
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

    rerender(
      <FluidRippleBackdrop
        dominantColor="#2c7a8c"
        artwork="https://example.com/cover.jpg"
        isPlaying={true}
        backdropStyle="ripple"
      />,
    );
    expect(screen.getByTestId('fluid-ripple-backdrop')).toHaveAttribute(
      'data-backdrop-style',
      'ripple',
    );
    expect(screen.getByTestId('water-ripple-layer')).toBeInTheDocument();
    expect(screen.getByTestId('water-ripple-canvas')).toBeInTheDocument();
    expect(container.querySelectorAll('.water-ripple-ring')).toHaveLength(0);

    const causticCanvas = screen.getByTestId('water-ripple-canvas') as HTMLCanvasElement;
    expect(causticCanvas.width).toBe(240);
    expect(causticCanvas.height).toBe(135);
    expect(getCanvasSurface(causticCanvas)).toBeDefined();
    expect(getCanvasCalls(causticCanvas, 'createImageData')).toEqual([
      expect.objectContaining({ args: [240, 135] }),
    ]);
    const initialFrames = getCanvasCalls(causticCanvas, 'putImageData');
    expect(initialFrames).toHaveLength(1);
    expect(initialFrames[0].args.slice(1)).toEqual([0, 0]);
    expect(initialFrames[0].args[0]).toMatchObject({ width: 240, height: 135 });

    const pixels = getCanvasPixels(causticCanvas);
    expect(pixels).toHaveLength(240 * 135 * 4);
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    const colors = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) {
      expect(pixels[i + 3]).toBe(255);
      sumR += pixels[i];
      sumG += pixels[i + 1];
      sumB += pixels[i + 2];
      colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
    }
    const pixelCount = pixels.length / 4;
    expect(colors.size).toBeGreaterThan(32);
    // Album teal #2c7a8c must dominate the rendered fluid plumes.
    expect(sumG / pixelCount).toBeGreaterThan(sumR / pixelCount);
    expect(sumB / pixelCount).toBeGreaterThan(sumR / pixelCount);

    act(() => {
      vi.advanceTimersByTime(120);
    });
    const animatedFrames = getCanvasCalls(causticCanvas, 'putImageData');
    expect(animatedFrames.length).toBeGreaterThan(initialFrames.length);
    expect(getCanvasPixels(causticCanvas)).not.toEqual(pixels);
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
    expect(screen.getByRole('button', { name: '扫码登录' })).toBeInTheDocument();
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

  it('KuGou 20028 opens the current official challenge only on tap and resyncs only on confirmation', async () => {
    let reads = 0;
    const event = 'gz_tx_event_' + 'a'.repeat(32);
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async cfg => {
      const path = new URL(cfg.url).pathname;
      if (path.endsWith('get_all_list')) {
        reads++;
        return { status: 200, headers: {}, data: { status: 1, data: { info: [
          { listid: 1, name: '默认收藏', count: 1 }, { listid: 2, name: '我喜欢', count: 1 },
        ] } } as never };
      }
      if (path.endsWith('get_verify_info')) {
        return { status: 200, headers: {}, data: { status: 1, data: { v_type: 23 } } as never };
      }
      const id = JSON.parse(String(cfg.data ?? '{}')).listid;
      if (reads === 1 && id === 1) return { status: 200, headers: { 'ssa-code': event } as Record<string, string>,
        data: { status: 0, errcode: 20028 } as never };
      return { status: 200, headers: {}, data: { status: 1, data: { info: [
        { hash: '1111111' + id, filename: '示例' },
      ] } } as never };
    });
    const open = vi.spyOn(audioEngine, 'openKuGouVerification').mockResolvedValueOnce(false).mockResolvedValueOnce('sms').mockResolvedValueOnce(true);
    const sync = vi.fn();
    const account: PlatformAccount = { platform: 'kugou', uid: '90001', loginMethod: 'qr',
      token: 'fixture', nickname: 'Test', connectedAt: 5, visible: true };
    const pane = (a: PlatformAccount) => <PlatformConnectPane platform="kugou"
      account={a} isActiveScope={false} onAccountConnected={vi.fn()} onAccountSynced={sync}
      onAccountLogout={vi.fn()} onSelectScope={vi.fn()} onStatusMessage={vi.fn()} />;
    const { rerender } = render(pane(account));
    const click = async (name: string) => {
      fireEvent.click(screen.getByRole('button', { name }));
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    };
    await click('同步数据');
    const partial = sync.mock.calls[0][0].account;
    expect(JSON.stringify(partial)).not.toContain(event);
    rerender(pane({ ...partial, uid: '90002' }));
    expect(screen.queryByRole('button', { name: '去验证' })).toBeNull();
    rerender(pane(partial));
    expect(open).not.toHaveBeenCalled();
    await click('去验证');
    expect(open).toHaveBeenCalledWith(event);
    expect(reads).toBe(1);
    await click('去验证');
    expect(screen.getByTestId('kugou-sms-login-card')).toBeInTheDocument();
    expect(reads).toBe(1);
    await click('取消重新授权');
    await click('去验证');
    expect(reads).toBe(2);
    expect(sync.mock.calls[1][0].trackCount).toBe(2);
    rerender(pane(sync.mock.calls[1][0].account));
    expect(screen.queryByRole('button', { name: '去验证' })).toBeNull();
  });

  it('KuGou 34175 waits for account selection and confirms only the chosen identity', async () => {
    const ids: unknown[] = [];
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async cfg => {
      if (cfg.url.includes('login_by_verifycode')) {
        const id = JSON.parse(String(cfg.data)).userid;
        ids.push(id);
        const data = id ? { status: 1, data: { userid: id, token: 'fixture' } }
          : { status: 0, error_code: '34175', data: { info_list: [
            { userid: 10001, nickname: '测试甲' }, { userid: '3000000011', nickname: '测试乙' },
            { userid: 0 }, { userid: '3000000011', nickname: '重复' },
          ] } };
        return { status: 200, headers: {}, data: JSON.stringify(data) as never };
      }
      const info = cfg.url.includes('get_all_list') ? [{ listid: 2, name: '我喜欢' }]
        : [{ hash: '11111111', filename: '示例' }];
      return { status: 200, headers: {}, data: { status: 1, data: { info } } as never };
    });
    const connected = vi.fn();
    render(<PlatformConnectPane platform="kugou" account={undefined} isActiveScope={false}
      onAccountConnected={connected} onAccountSynced={vi.fn()} onAccountLogout={vi.fn()}
      onSelectScope={vi.fn()} onStatusMessage={vi.fn()} />);
    const submit = async () => {
      fireEvent.change(screen.getByLabelText('酷狗手机号'), { target: { value: '13900139000' } });
      fireEvent.change(screen.getByLabelText('短信验证码'), { target: { value: '123456' } });
      fireEvent.click(screen.getByRole('button', { name: '登录酷狗' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    };
    await submit();
    expect(screen.getByText('测试甲')).toBeVisible();
    expect(screen.queryByText('重复')).toBeNull();
    expect(connected).not.toHaveBeenCalled();
    expect(ids).toEqual([undefined]);
    fireEvent.click(screen.getByText('重新输入'));
    expect(screen.getByLabelText('短信验证码')).toHaveValue('');
    await submit();
    fireEvent.click(screen.getByText('测试乙'));
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(ids).toEqual([undefined, undefined, 3000000011]);
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({ uid: '3000000011' }),
      expect.objectContaining({ trackCount: 1 }));
  });

  it('PlatformConnectPane renders inline SMS verification form for KuGou and logs in without WebView traps', async () => {
    const httpSpy = vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async (cfg) => {
      if (cfg.url.includes('send_mobile_code')) {
        return { status: 200, headers: {}, data: { status: 1, msg: '短信验证码已发送' } as never };
      }
      if (cfg.url.includes('login_by_verifycode')) {
        return {
          status: 200,
          headers: {},
          data: {
            status: 1,
            data: { userid: 665544, token: 'kg-sms-ok', nickname: '酷狗海浪' },
          } as never,
        };
      }
      return { status: 200, headers: {}, data: { data: { info: [] } } as never };
    });

    const onAccountConnected = vi.fn();
    const onStatusMessage = vi.fn();
    render(
      <PlatformConnectPane
        platform="kugou"
        account={undefined}
        isActiveScope={false}
        onAccountConnected={onAccountConnected}
        onAccountSynced={vi.fn()}
        onAccountLogout={vi.fn()}
        onSelectScope={vi.fn()}
        onStatusMessage={onStatusMessage}
      />,
    );

    expect(screen.getByTestId('kugou-sms-login-card')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '手机号登录' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '扫码登录' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('酷狗手机号'), { target: { value: '13900139000' } });
    fireEvent.click(screen.getByRole('button', { name: '获取验证码' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onStatusMessage).toHaveBeenCalledWith('验证码已发送');
    expect(screen.getByRole('button', { name: '60s 后重发' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('短信验证码'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '登录酷狗' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(httpSpy).toHaveBeenCalled();
    expect(onAccountConnected).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: 'kugou',
        uid: '665544',
        token: 'kg-sms-ok',
        loginMethod: 'sms',
      }),
      undefined,
    );
  });

  it('paintHalfVinylRotor renders fallback single-sawtooth rotor, resets canvas black on read error, and keeps square stardust wrappers', () => {
    expect(paintHalfVinylRotor(null, null)).toBe(false);
    expect(DISC_CUT_LEFT_PCT).toBe(52.583);
    expect(DISC_SAMPLE_INNER_PCT).toBe(DISC_CUT_LEFT_PCT);
    expect(DISC_MASK_RX_PCT).toBeLessThan(DISC_VIDEO_RX_PCT);
    expect(DISC_VIDEO_ASPECT_Y).toBeCloseTo(DISC_RY_PCT / DISC_CIRCLE_RY_PCT, 4);
    expect(CELESTIAL_STARDUST_DOTS).toHaveLength(48);
    expect(CELESTIAL_STARDUST_DOTS.every((dot) => dot.radiusPct >= 39)).toBe(true);
    expect(CELESTIAL_STARDUST_DOTS.some((dot) => dot.tier === 'bright')).toBe(true);
    expect(CELESTIAL_STARDUST_DOTS.some((dot) => dot.tier === 'medium')).toBe(true);
    expect(CELESTIAL_STARDUST_DOTS.some((dot) => dot.tier === 'micro')).toBe(true);

    const makeMockCtx = (throwOnGetImageData: boolean) => {
      const fillRect = vi.fn();
      const drawImage = vi.fn();
      const gradient = { addColorStop: vi.fn() };
      return {
        fillRect,
        drawImage,
        ctx: {
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          clearRect: vi.fn(),
          save: vi.fn(),
          restore: vi.fn(),
          beginPath: vi.fn(),
          arc: vi.fn(),
          clip: vi.fn(),
          fillRect,
          fill: vi.fn(),
          stroke: vi.fn(),
          moveTo: vi.fn(),
          lineTo: vi.fn(),
          closePath: vi.fn(),
          createLinearGradient: vi.fn(() => gradient),
          createRadialGradient: vi.fn(() => gradient),
          drawImage,
          getImageData: vi.fn(() => {
            if (throwOnGetImageData) {
              throw new DOMException('Blocked by CORS', 'SecurityError');
            }
            return { data: new Uint8ClampedArray(720 * 720 * 4) };
          }),
          putImageData: vi.fn(),
        } as unknown as CanvasRenderingContext2D,
      };
    };

    const fallbackMock = makeMockCtx(false);
    const canvasFallback = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => fallbackMock.ctx),
    } as unknown as HTMLCanvasElement;
    expect(paintHalfVinylRotor(canvasFallback, null)).toBe(false);
    expect(canvasFallback.width).toBe(720);
    expect(canvasFallback.height).toBe(720);
    expect(fallbackMock.ctx.clearRect).toHaveBeenCalledWith(0, 0, 720, 720);
    expect(fallbackMock.ctx.createRadialGradient).toHaveBeenCalledWith(
      360,
      360,
      720 * 0.14,
      360,
      360,
      360,
    );
    expect(fallbackMock.fillRect).toHaveBeenCalledWith(0, 0, 720, 720);
    expect(fallbackMock.ctx.moveTo).toHaveBeenCalledWith(360, 360);
    expect(fallbackMock.ctx.lineTo).toHaveBeenCalledTimes(23);
    expect(fallbackMock.ctx.arc).toHaveBeenCalledWith(360, 360, 720 * 0.145, 0, Math.PI * 2);
    expect(fallbackMock.ctx.putImageData).not.toHaveBeenCalled();

    const errMock = makeMockCtx(true);
    const canvasWithVideo = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => errMock.ctx),
    } as unknown as HTMLCanvasElement;
    const settledVideo = {
      videoWidth: 3840,
      videoHeight: 2160,
      currentTime: 2.5,
      ended: false,
    } as unknown as HTMLVideoElement;
    expect(paintHalfVinylRotor(canvasWithVideo, settledVideo)).toBe(false);
    expect(errMock.drawImage).toHaveBeenCalledTimes(1);
    expect(errMock.drawImage).toHaveBeenCalledWith(
      settledVideo,
      3840 * (52.583 / 100),
      2160 * (36.921 / 100) - 2160 * (27.894 / 100),
      3840 * (17.344 / 100),
      2160 * (27.894 / 100) * 2,
      360,
      0,
      360,
      720,
    );
    expect(errMock.ctx.getImageData).toHaveBeenCalledWith(0, 0, 720, 720);
    expect(errMock.fillRect).toHaveBeenCalledTimes(2);
    expect(errMock.fillRect).toHaveBeenNthCalledWith(1, 0, 0, 720, 720);
    expect(errMock.fillRect).toHaveBeenNthCalledWith(2, 0, 0, 720, 720);

    const { container } = render(<StartupSplashOverlay open={true} onEnter={vi.fn()} />);
    const ringA = container.querySelector('.startup-stardust-orbit-a') as HTMLElement | null;
    const ringB = container.querySelector('.startup-stardust-orbit-b') as HTMLElement | null;
    const ringC = container.querySelector('.startup-stardust-orbit-c') as HTMLElement | null;
    expect(ringA?.parentElement?.style.aspectRatio).toBe('1 / 1');
    expect(ringB?.parentElement?.style.aspectRatio).toBe('1 / 1');
    expect(ringC?.parentElement?.style.aspectRatio).toBe('1 / 1');
    expect(ringA?.parentElement?.style.marginTop).toBe('');
    const rotorFrame = screen.getByTestId('startup-vinyl-rotor-frame');
    expect(screen.getByTestId('startup-splash-video').style.transform).toBe('scaleX(' + DISC_VIDEO_ASPECT_Y + ')');
    expect(rotorFrame.style.width).toBeTruthy();
    expect(rotorFrame.style.height).toBeTruthy();
    expect(rotorFrame.style.transform).toBe('translate(-50%, -50%)');
    const fixedShadow = screen.getByTestId('startup-vinyl-fixed-shadow');
    const fixedSheen = screen.getByTestId('startup-vinyl-fixed-sheen');
    expect(rotorFrame.contains(fixedShadow)).toBe(true);
    expect(rotorFrame.contains(fixedSheen)).toBe(true);
    expect(fixedShadow.style.mixBlendMode).toBe('multiply');
    expect(fixedSheen.style.mixBlendMode).toBe('color-dodge');
    expect(fixedSheen.style.mixBlendMode).not.toBe('overlay');
    expect(fixedSheen.className).not.toContain('startup-vinyl-spin');

    fireEvent.error(screen.getByTestId('startup-splash-video'));
    act(() => {
      vi.advanceTimersByTime(260);
    });
    expect(rotorFrame.style.transform).toBe('translate(-50%, -50%)');
  });

  it.each(['qr', 'web'])('retains a nonempty KuGou library on 30227 and syncs only after %s recovery', async mode => {
    let granted = false;
    vi.spyOn(audioEngine, 'openPlatformWebLogin').mockImplementation(async () => {
      granted = true;
      return 'userid=121212; token=fixture; kg_dfid=issued-test';
    });
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async cfg => {
      const url = new URL(cfg.url);
      const path = url.pathname;
      let data: unknown = {};
      if (path.endsWith('/qrcode')) data = { qrcode: 'mock', qrcode_img: 'AAAA', dfid: 'issued-test' };
      if (path.endsWith('/get_userinfo_qrcode')) {
        granted = url.searchParams.get('dfid') === 'issued-test';
        data = { status: 4, userid: 121212, token: 'fixture' };
      }
      if (path.endsWith('get_all_list')) {
        if (!granted) return { status: 200, headers: {}, data: { status: 0, error_code: 30227 } as never };
        data = { info: [{ listid: 4, name: 'fixture' }] };
      }
      if (path.includes('get_list_all_file')) data = { info: [{ hash: '12345678', filename: 'demo' }] };
      return { status: 200, headers: {}, data: { status: 1, data } as never };
    });
    const apply = vi.fn();
    const logout = vi.fn();
    const sync = vi.fn();
    render(<PlatformConnectPane platform="kugou" isActiveScope={false}
      account={{ platform: 'kugou', uid: '121212', nickname: 'Test', token: 'fixture', visible: true,
        connectedAt: 1, lastSyncedAt: 1, syncedPlaylistCount: 2, syncedTrackCount: 13, loginMethod: 'qr' }}
      onAccountConnected={apply} onAccountSynced={sync}
      onAccountLogout={logout} onSelectScope={vi.fn()} onStatusMessage={vi.fn()} />);
    const click = async (name: string) => {
      fireEvent.click(screen.getByRole('button', { name }));
      await act(async () => { await vi.advanceTimersByTimeAsync(40); });
    };
    await click('同步数据');
    expect(screen.getByRole('alert')).toHaveTextContent('30227');
    expect(screen.getByTestId('account-auth-status-badge')).toHaveTextContent('未读取到歌单目录');
    expect(sync).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    await click('更换登录方式');
    if (mode === 'qr') {
      await act(async () => { await vi.advanceTimersByTimeAsync(2400); });
    } else {
      await click('网页登录');
      await click('直接登录酷狗');
    }
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ uid: '121212' }),
      expect.objectContaining({ trackCount: 1 }));
    expect(logout).not.toHaveBeenCalled();
  });

  it('previews another scanned KuGou library after 30227 and switches only on confirmation', async () => {
    const logout = vi.fn();
    const connect = vi.fn();
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async cfg => {
      const path = new URL(cfg.url).pathname;
      const data = path.endsWith('/qrcode') ? { qrcode: 'demo', qrcode_img: 'AAAA' } :
        path.endsWith('get_userinfo_qrcode') ? { status: 4, userid: 234567, token: 'fixture' } :
        path.endsWith('get_all_list') ? { info: [{ listid: 4, name: '自建' }] } :
        path.includes('get_list_all_file') ? { info: [{ hash: '11111111', filename: '示例' }] } :
        { nickname: '示例歌单账号' };
      return { status: 200, headers: {}, data: { status: 1, data } as never };
    });
    render(<PlatformConnectPane platform="kugou" isActiveScope={false}
      account={{ platform: 'kugou', uid: '121212', nickname: 'Test', token: 'fixture', visible: true,
        connectedAt: 1, loginMethod: 'sms', syncWarning: '酷狗歌单目录请求失败（30227）' }}
      onAccountConnected={connect} onAccountSynced={vi.fn()} onAccountLogout={logout}
      onSelectScope={vi.fn()} onStatusMessage={vi.fn()} />);
    const scan = async () => {
      fireEvent.click(screen.getByRole('button', { name: '更换登录方式' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(40); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2400); });
      expect(screen.getByText(/1 个歌单 · 1 首/)).toBeVisible();
      expect(connect).not.toHaveBeenCalled();
      expect(logout).not.toHaveBeenCalled();
    };
    await scan();
    fireEvent.click(screen.getByRole('button', { name: '保留当前账号' }));
    await scan();
    fireEvent.click(screen.getByRole('button', { name: '切换并导入' }));
    expect(logout).toHaveBeenCalledWith('kugou');
    expect(connect).toHaveBeenCalledWith(expect.objectContaining({ uid: '234567' }),
      expect.objectContaining({ trackCount: 1 }));
  });

  it('offers same-account reauthorization on KuGou 20017 without clearing the library', async () => {
    const calls: string[] = [];
    let loginUid = 777777;
    let granted = false;
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async cfg => {
      const path = new URL(cfg.url).pathname;
      calls.push(path);
      if (path.includes('login_by_verifycode')) {
        granted = loginUid === 123456;
        return { status: 200, headers: {}, data: {
          status: 1, data: { userid: loginUid, token: 'mock-renewed' },
        } as never };
      }
      if (granted) {
        const info = path.includes('get_all_list') ? [{ listid: 55, name: '自建' }]
          : [{ file_hash: '11111111', song_name: '示例' }];
        return { status: 200, headers: {}, data: { status: 1, data: { info } } as never };
      }
      return { status: 200, headers: {}, data: { status: 0, error_code: 20017 } as never };
    });
    const onLogout = vi.fn();
    const onConnect = vi.fn();
    const onSync = vi.fn();
    render(<PlatformConnectPane platform="kugou" isActiveScope={false}
      account={{ platform: 'kugou', uid: '123456', token: 'fixture', nickname: 'Test',
        loginMethod: 'sms', connectedAt: 1, visible: true, lastSyncedAt: 1 }}
      onAccountConnected={onConnect} onAccountSynced={onSync}
      onAccountLogout={onLogout} onSelectScope={vi.fn()} onStatusMessage={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '同步数据' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(screen.getByRole('alert')).toHaveTextContent('重新授权');
    expect(calls.some(path => path.includes('get_list_all_file'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '重新授权' }));
    expect(screen.getByLabelText('酷狗手机号')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '取消重新授权' }));
    expect(screen.getByRole('button', { name: '同步数据' })).toBeVisible();
    expect(onLogout).not.toHaveBeenCalled();
    expect(onConnect).not.toHaveBeenCalled();
    expect(onSync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重新授权' }));
    fireEvent.change(screen.getByLabelText('酷狗手机号'), { target: { value: '13900139000' } });
    const confirm = async () => {
      fireEvent.change(screen.getByLabelText('短信验证码'), { target: { value: '123456' } });
      fireEvent.click(screen.getByRole('button', { name: '登录酷狗' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    };
    await confirm();
    expect(screen.getByRole('alert')).toHaveTextContent('原酷狗账号');
    expect(onConnect).not.toHaveBeenCalled();
    loginUid = 123456;
    await confirm();
    expect(onConnect).toHaveBeenCalledWith(expect.objectContaining({ uid: '123456' }),
      expect.objectContaining({ trackCount: 1 }));
    expect(onLogout).not.toHaveBeenCalled();
  });

  it('PlatformConnectPane shows inline SMS error alert and warns gracefully when post-login sync fails', async () => {
    vi.spyOn(httpBridge, 'httpRequest').mockImplementation(async (cfg) => {
      if (cfg.url.includes('send_mobile_code')) {
        return { status: 200, headers: {}, data: { status: 0, msg: '发送过于频繁' } as never };
      }
      if (cfg.url.includes('login_by_verifycode')) {
        return {
          status: 200,
          headers: {},
          data: {
            status: 1,
            data: { userid: 665599, token: 'kg-sms-warn', nickname: '酷狗海浪' },
          } as never,
        };
      }
      throw new Error('歌单服务维护中');
    });

    const onAccountConnected = vi.fn();
    const onStatusMessage = vi.fn();
    render(
      <PlatformConnectPane
        platform="kugou"
        account={undefined}
        isActiveScope={false}
        onAccountConnected={onAccountConnected}
        onAccountSynced={vi.fn()}
        onAccountLogout={vi.fn()}
        onSelectScope={vi.fn()}
        onStatusMessage={onStatusMessage}
      />,
    );

    fireEvent.change(screen.getByLabelText('酷狗手机号'), { target: { value: '13900139000' } });
    fireEvent.click(screen.getByRole('button', { name: '获取验证码' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('发送过于频繁');

    fireEvent.change(screen.getByLabelText('短信验证码'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '登录酷狗' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(onAccountConnected).toHaveBeenCalledWith(
      expect.objectContaining({ uid: '665599', platform: 'kugou' }),
      undefined,
    );
    expect(onStatusMessage).toHaveBeenCalledWith(
      expect.stringContaining('酷狗已登录，但歌单同步未完成'),
    );
  });
});
