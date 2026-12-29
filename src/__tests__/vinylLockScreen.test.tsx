import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StandbyClockOverlay } from '../components/stage/StandbyClockOverlay';
import {
  DEFAULT_ATMOSPHERE,
  deriveAtmosphereFromHex,
  extractAtmosphereFromPixels,
  hexWithAlpha,
} from '../lib/albumAtmosphere';
import { buildVinylSheenGradient } from '../lib/vinylSurfaceRenderer';
import { usePlayerStore } from '../store/usePlayerStore';
import type { Track } from '../types/music';

const SAMPLE_TRACK: Track = {
  id: 'netease:2001',
  title: 'Bones',
  artist: 'Low Roar / Jofridur Akadottir',
  album: 'Once in a Long, Long While',
  artwork: '',
  duration: 260,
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

describe('Vinyl Ambient Lock Screen & Balanced Atmosphere', () => {
  beforeEach(() => {
    usePlayerStore.setState({
      currentTrack: SAMPLE_TRACK,
      currentTime: 92,
      duration: 260,
      isPlaying: true,
    });
  });

  it('extractAtmosphereFromPixels detects monochrome covers and keeps default silver palette', () => {
    const mono = extractAtmosphereFromPixels(makePixels(128, 128, 128));
    expect(mono).toEqual(DEFAULT_ATMOSPHERE);
    expect(mono.isMonochrome).toBe(true);
  });

  it('extractAtmosphereFromPixels extracts restrained Balanced 3-layer palette for saturated covers', () => {
    const cobalt = extractAtmosphereFromPixels(makePixels(30, 110, 220));
    expect(cobalt.isMonochrome).toBe(false);
    expect(cobalt.ambient).toMatch(/^#[0-9a-f]{6}$/);
    expect(cobalt.sheen).toMatch(/^#[0-9a-f]{6}$/);
    expect(cobalt.accent).toMatch(/^#[0-9a-f]{6}$/);
    expect(cobalt.ambient).not.toBe(DEFAULT_ATMOSPHERE.ambient);

    const fromHex = deriveAtmosphereFromHex('#c8324b');
    expect(fromHex.isMonochrome).toBe(false);
    expect(hexWithAlpha(fromHex.accent, 0.5)).toMatch(/^rgba\(\d+, \d+, \d+, 0\.500\)$/);
    expect(buildVinylSheenGradient(fromHex.sheen, false)).toContain('conic-gradient');
  });

  it('StandbyClockOverlay renders clock, vinyl disc, metadata, seek and transport controls', () => {
    const onExit = vi.fn();
    const onTogglePlay = vi.fn();
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const onSeek = vi.fn();

    render(
      <StandbyClockOverlay
        open={true}
        track={SAMPLE_TRACK}
        dominantColor="#2060a0"
        isPlaying={true}
        onExit={onExit}
        onTogglePlay={onTogglePlay}
        onPrev={onPrev}
        onNext={onNext}
        onSeek={onSeek}
      />,
    );

    expect(screen.getByTestId('standby-clock-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('ambient-vinyl-disc')).toHaveAttribute('data-spinning', 'true');
    expect(screen.getByTestId('standby-clock-date')).toHaveTextContent('星期');
    expect(screen.getAllByText('Bones').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('01:32 / 04:20').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getAllByRole('button', { name: '暂停' })[0]);
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('button', { name: '上一首' })[0]);
    expect(onPrev).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('button', { name: '下一首' })[0]);
    expect(onNext).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getAllByRole('slider', { name: '锁屏播放进度' })[0], {
      target: { value: '140' },
    });
    expect(onSeek).toHaveBeenCalledWith(140);
    fireEvent.click(screen.getByTestId('exit-standby-btn'));
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
