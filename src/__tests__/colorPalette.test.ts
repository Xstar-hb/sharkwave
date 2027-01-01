import { DEMO_ALBUMS } from '../data/demoLibrary';
import { describe, expect, it } from 'vitest';
import {
  COLOR_BUCKETS,
  classifyColorBucket,
  computePaletteRingMarkers,
  uniquePaletteTracks,
} from '../lib/colorPalette';

describe('colorPalette', () => {
  it('exposes all 7 ordered color buckets with localized labels', () => {
    expect(COLOR_BUCKETS.map((b) => b.id)).toEqual([
      'all',
      'crimson',
      'amber',
      'emerald',
      'ocean',
      'violet',
      'obsidian',
    ]);
    expect(COLOR_BUCKETS.map((b) => b.label)).toEqual([
      '全部',
      '暖红',
      '琥珀',
      '翠绿',
      '深海',
      '紫罗兰',
      '极夜灰',
    ]);
    for (const bucket of COLOR_BUCKETS) {
      expect(bucket.swatch.length).toBeGreaterThan(0);
      expect(bucket.glow.length).toBeGreaterThan(0);
    }
  });

  it('classifies chromatic hex values into their matching hue buckets', () => {
    expect(classifyColorBucket('#C8324B')).toBe('crimson');
    expect(classifyColorBucket('#E11D48')).toBe('crimson');
    expect(classifyColorBucket('#D97706')).toBe('amber');
    expect(classifyColorBucket('#F59E0B')).toBe('amber');
    expect(classifyColorBucket('#16A36E')).toBe('emerald');
    expect(classifyColorBucket('#22C55E')).toBe('emerald');
    expect(classifyColorBucket('#0E78A8')).toBe('ocean');
    expect(classifyColorBucket('#2563EB')).toBe('ocean');
    expect(classifyColorBucket('#7C3AED')).toBe('violet');
    expect(classifyColorBucket('#C026D3')).toBe('violet');
  });

  it('classifies low-saturation, very dark, very light, and invalid hex inputs as obsidian', () => {
    expect(classifyColorBucket('#6B7280')).toBe('obsidian');
    expect(classifyColorBucket('#2E3138')).toBe('obsidian');
    expect(classifyColorBucket('#0B0B0D')).toBe('obsidian');
    expect(classifyColorBucket('#F5F5F7')).toBe('obsidian');
    expect(classifyColorBucket('#12345')).toBe('obsidian');
    expect(classifyColorBucket('#GGGGGG')).toBe('obsidian');
    expect(classifyColorBucket('invalid')).toBe('obsidian');
    expect(classifyColorBucket('')).toBe('obsidian');
  });

  it('scales a single marker per hue and counts a shared track once per queue', () => {
    const [a, b, c] = DEMO_ALBUMS.map(card => card.tracks[0]);
    const sample = [
      { colorBucket: 'crimson' as const, tracks: [a, b] },
      { colorBucket: 'crimson' as const, tracks: [b, c] },
      { colorBucket: 'ocean' as const, tracks: [c] },
      { colorBucket: 'obsidian' as const, tracks: [] },
    ];
    const { markers, bucketCounts } = computePaletteRingMarkers(sample);
    expect(uniquePaletteTracks(sample)).toEqual([a, b, c]);
    expect(bucketCounts).toMatchObject({ crimson: 3, ocean: 1, obsidian: 0 });
    expect(markers).toEqual([
      { bucket: 'crimson', angleDeg: 350, count: 3, density: 1 },
      { bucket: 'ocean', angleDeg: 205, count: 1, density: 1 / 3 },
    ]);
    expect(computePaletteRingMarkers([]).markers).toEqual([]);
  });
});
