import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StandbyClockOverlay } from '../components/stage/StandbyClockOverlay';
import { PaletteRadioView } from '../components/stage/PaletteRadioView';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import {
  DEFAULT_ATMOSPHERE,
  deriveAtmosphereFromHex,
  extractAtmosphereFromPixels,
  hexToRgbTuple,
  hexWithAlpha,
} from '../lib/albumAtmosphere';
import { buildVinylSheenGradient } from '../lib/vinylSurfaceRenderer';
import type { HttpRequester } from '../plugins/httpBridge';
import { PluginManager } from '../plugins/pluginManager';
import { syncExternalPlaylist } from '../plugins/playlistSync';
import { toggleNeteaseTrackLike } from '../services/platforms/neteaseService';
import { usePlayerStore } from '../store/usePlayerStore';
import {
  getCanvasCalls,
  getCanvasPixels,
  getCanvasSurface,
} from '../test/canvas2dStub';
import type { Track } from '../types/music';

const SAMPLE_TRACK: Track = {
  id: 'netease:2001',
  title: '流年似水',
  artist: '春风',
  album: '流年似水',
  artwork: '',
  duration: 215,
  platform: 'netease',
};

function makePixels(r: number, g: number, b: number, count = 64): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

describe('Vinyl Ambient Lock Screen, NetEase Sync & Balanced Atmosphere', () => {
  beforeEach(() => {
    usePlayerStore.setState({
      currentTrack: SAMPLE_TRACK,
      currentTime: 31,
      duration: 215,
      isPlaying: true,
    });
  });

  it('extractAtmosphereFromPixels detects monochrome covers and keeps default silver palette', () => {
    const mono = extractAtmosphereFromPixels(makePixels(128, 128, 128));
    expect(mono).toEqual(DEFAULT_ATMOSPHERE);
    expect(mono.isMonochrome).toBe(true);
  });

  it('extractAtmosphereFromPixels infuses vinylLacquer, sheen, and cloudMist with album color', () => {
    const forestGreen = extractAtmosphereFromPixels(makePixels(48, 112, 68));
    expect(forestGreen.isMonochrome).toBe(false);
    expect(forestGreen.vinylLacquer).not.toBe(DEFAULT_ATMOSPHERE.vinylLacquer);
    expect(forestGreen.sheen).not.toBe(DEFAULT_ATMOSPHERE.sheen);
    expect(forestGreen.cloudMist).not.toBe(DEFAULT_ATMOSPHERE.cloudMist);

    const fromHex = deriveAtmosphereFromHex('#2f6b48');
    expect(fromHex.isMonochrome).toBe(false);
    expect(hexWithAlpha(fromHex.accent, 0.5)).toMatch(/^rgba\(\d+, \d+, \d+, 0\.500\)$/);
    expect(buildVinylSheenGradient(fromHex.sheen, false)).toContain('conic-gradient');
  });

  it('StandbyClockOverlay renders single zero-flicker player block, cloud bridge, and album-tinted vinyl', () => {
    const onExit = vi.fn();
    const onTogglePlay = vi.fn();
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const onSeek = vi.fn();

    render(
      <StandbyClockOverlay
        open={true}
        track={SAMPLE_TRACK}
        dominantColor="#2f6b48"
        isPlaying={true}
        onExit={onExit}
        onTogglePlay={onTogglePlay}
        onPrev={onPrev}
        onNext={onNext}
        onSeek={onSeek}
      />,
    );

    expect(screen.getByTestId('standby-clock-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('lockscreen-cloud-bridge')).toBeInTheDocument();
    // Single unified player block (never duplicated across media queries -> prevents Android flicker)
    expect(screen.getAllByTestId('lockscreen-player-block')).toHaveLength(1);
    const vinyl = screen.getByTestId('ambient-vinyl-disc');
    expect(vinyl).toHaveAttribute('data-spinning', 'true');
    expect(vinyl.getAttribute('data-sheen-color')).not.toBe(DEFAULT_ATMOSPHERE.sheen);

    // All three vinyl canvases (two lighting layers + one groove layer) must actually paint.
    const vinylCanvases = Array.from(vinyl.querySelectorAll('canvas')) as HTMLCanvasElement[];
    expect(vinylCanvases).toHaveLength(3);
    for (const canvas of vinylCanvases) {
      expect(getCanvasSurface(canvas)).toBeDefined();
      expect(getCanvasCalls(canvas, 'clearRect')).toEqual([
        expect.objectContaining({ args: [0, 0, 896, 896] }),
      ]);
    }
    for (const lightingCanvas of vinylCanvases.slice(0, 2)) {
      expect(getCanvasCalls(lightingCanvas, 'createConicGradient')).toHaveLength(1);
      expect(getCanvasCalls(lightingCanvas, 'createConicGradient')[0].args).toEqual([
        -0.18,
        448,
        448,
      ]);
      expect(getCanvasCalls(lightingCanvas, 'createConicGradient')[0].result).toMatchObject({
        kind: 'conic',
        stops: expect.arrayContaining([
          expect.objectContaining({ offset: 0, color: 'rgba(2, 3, 5, 0.62)' }),
        ]),
      });
      expect(getCanvasCalls(lightingCanvas, 'fillRect')).toHaveLength(2);
      expect(getCanvasCalls(lightingCanvas, 'stroke')).toHaveLength(1);
    }
    const grooveCanvas = vinylCanvases[2];
    expect(getCanvasCalls(grooveCanvas, 'stroke').length).toBeGreaterThan(100);
    expect(getCanvasCalls(grooveCanvas, 'fillRect')).toHaveLength(520);
    expect(getCanvasCalls(grooveCanvas, 'arc').length).toBeGreaterThan(150);

    // Cloud attachment canvas is also painted (fallback mist when no artwork URL).
    const cloudCanvas = screen
      .getByTestId('lockscreen-cloud-bridge')
      .querySelector('canvas') as HTMLCanvasElement;
    expect(cloudCanvas.width).toBe(480);
    expect(cloudCanvas.height).toBe(300);
    expect(getCanvasCalls(cloudCanvas, 'drawImage')).toHaveLength(0);
    expect(getCanvasCalls(cloudCanvas, 'createImageData').length).toBeGreaterThanOrEqual(1);
    const cloudPuts = getCanvasCalls(cloudCanvas, 'putImageData');
    expect(cloudPuts.length).toBeGreaterThanOrEqual(1);
    expect(cloudPuts[cloudPuts.length - 1].args.slice(1)).toEqual([0, 0]);
    expect(cloudPuts[cloudPuts.length - 1].args[0]).toMatchObject({ width: 480, height: 300 });
    const cloudPixels = getCanvasPixels(cloudCanvas);
    expect(cloudPixels).toHaveLength(480 * 300 * 4);
    expect(cloudPixels[3]).toBe(0); // Feathered transparent album-side edge
    let opaquePixels = 0;
    for (let i = 3; i < cloudPixels.length; i += 4) {
      if (cloudPixels[i] > 0) opaquePixels += 1;
    }
    expect(opaquePixels).toBeGreaterThan(0);
    expect(opaquePixels).toBeLessThan(480 * 300);

    expect(screen.getByText('流年似水')).toBeInTheDocument();
    expect(screen.getByText('00:31 / 03:35')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '上一首' }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '下一首' }));
    expect(onNext).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('slider', { name: '锁屏播放进度' }), {
      target: { value: '120' },
    });
    expect(onSeek).toHaveBeenCalledWith(120);
    fireEvent.click(screen.getByTestId('exit-standby-btn'));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('toggleNeteaseTrackLike forces os=pc, carries csrf_token, and falls back to playlist/manipulate/tracks', async () => {
    const seenUrls: string[] = [];
    const seenCookies: string[] = [];
    const req: HttpRequester = vi.fn(async (cfg) => {
      seenUrls.push(cfg.url);
      seenCookies.push(cfg.headers?.Cookie || '');
      if (cfg.url.includes('/radio/like')) {
        // Simulate radio/like rejecting with anti-bot 250
        return { status: 200, headers: {}, data: { code: 250, message: '风险操作' } as never };
      }
      if (cfg.url.includes('/weapi/user/playlist')) {
        return {
          status: 200,
          headers: {},
          data: { playlist: [{ id: 888999, specialType: 5 }] } as never,
        };
      }
      if (cfg.url.includes('/playlist/manipulate/tracks')) {
        return { status: 200, headers: {}, data: { code: 200 } as never };
      }
      throw new Error(`Unexpected URL: ${cfg.url}`);
    });

    const res = await toggleNeteaseTrackLike(
      'netease:1901371647',
      true,
      'MUSIC_U=tok123; __csrf=csrf999; os=h5',
      req,
      '645769173',
    );
    expect(res.ok).toBe(true);
    expect(seenUrls[0]).toContain('csrf_token=csrf999');
    // Mobile os=h5 must be overridden to os=pc
    expect(seenCookies[0]).toContain('os=pc');
    expect(seenUrls.some((u) => u.includes('/playlist/manipulate/tracks'))).toBe(true);
  });

  it('syncExternalPlaylist resolves 163cn.tv short share links to numeric NetEase playlist IDs', async () => {
    const req: HttpRequester = vi.fn(async (cfg) => {
      if (cfg.url.includes('163cn.tv/abcXYZ')) {
        const redirectHeaders: Record<string, string> = {
          location: 'https://y.music.163.com/m/playlist?id=76543210&userid=1',
        };
        return {
          status: 302,
          headers: redirectHeaders,
          data: '' as never,
        };
      }
      if (cfg.url.includes('/weapi/v6/playlist/detail')) {
        return {
          status: 200,
          headers: {},
          data: {
            code: 200,
            playlist: {
              id: 76543210,
              name: '春风精选',
              coverImgUrl: 'https://p1.music.126.net/cover.jpg',
              tracks: [
                {
                  id: 101,
                  name: '流年似水',
                  dt: 215000,
                  ar: [{ name: '春风' }],
                  al: { id: 11, name: '流年似水', picUrl: 'https://p1.music.126.net/cover.jpg' },
                },
              ],
            },
          } as never,
        };
      }
      throw new Error(`Unexpected URL: ${cfg.url}`);
    });

    const card = await syncExternalPlaylist(
      '分享歌单 https://163cn.tv/abcXYZ (@网易云音乐)',
      new PluginManager(),
      req,
    );
    expect(card.title).toBe('春风精选');
    expect(card.tracks).toHaveLength(1);
    expect(card.tracks[0].title).toBe('流年似水');
  });

  it('extractAtmosphereFromPixels picks central lavender portrait over dark muddy olive shadows', () => {
    // 16x16 grid: outer dark muddy olive-brown background (46, 48, 30) + central lavender portrait (186, 174, 214)
    const side = 16;
    const pixels = new Uint8ClampedArray(side * side * 4);
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const idx = (y * side + x) * 4;
        const inCenter = x >= 4 && x <= 11 && y >= 4 && y <= 11;
        pixels[idx] = inCenter ? 186 : 46;
        pixels[idx + 1] = inCenter ? 174 : 48;
        pixels[idx + 2] = inCenter ? 214 : 30;
        pixels[idx + 3] = 255;
      }
    }
    const atm = extractAtmosphereFromPixels(pixels);
    expect(atm.isMonochrome).toBe(false);
    const [sr, sg, sb] = hexToRgbTuple(atm.sheen);
    // Must be lavender/violet (blue & red dominate green), NEVER olive-green (sg > sb)
    expect(sb).toBeGreaterThan(sg);
    expect(sr).toBeGreaterThan(sg - 6);
  });

  it('PaletteRadioView renders symmetric 2-column hue-tinted action buttons without harsh white bg', () => {
    const onPlayAll = vi.fn();
    render(
      <PaletteRadioView
        cards={DEMO_ALBUMS}
        allCards={DEMO_ALBUMS}
        activeColor="ocean"
        currentCardId={null}
        isPlaying={false}
        onSelectColor={vi.fn()}
        onPlayCard={vi.fn()}
        onPlayAllColorCards={onPlayAll}
      />,
    );

    const actionGrid = screen.getByTestId('palette-action-grid');
    expect(actionGrid.className).toContain('grid-cols-2');
    const buttons = actionGrid.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].className).not.toContain('bg-white');
    fireEvent.click(buttons[0]);
    expect(onPlayAll).toHaveBeenCalledTimes(1);
  });
});
