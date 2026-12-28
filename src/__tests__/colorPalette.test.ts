import { describe, expect, it } from 'vitest';
import {
  COLOR_BUCKETS,
  classifyColorBucket,
  computePaletteRingMarkers,
  extractHexAngleDeg,
} from '../lib/colorPalette';
import type { AlbumCard } from '../types/music';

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

  it('computes hue angles and ring concentration density markers accurately', () => {
    expect(extractHexAngleDeg('#FF0000')).toBeCloseTo(0, 1);
    expect(extractHexAngleDeg('#00FF00')).toBeCloseTo(120, 1);
    expect(extractHexAngleDeg('#0000FF')).toBeCloseTo(240, 1);

    const cards: AlbumCard[] = [
      {
        id: 'c1',
        title: 'Crimson 1',
        subtitle: '',
        artwork: '',
        dominantColor: '#C8324B',
        colorBucket: 'crimson',
        platform: 'demo',
        kind: 'album',
        tracks: [],
      },
      {
        id: 'c2',
        title: 'Crimson 2',
        subtitle: '',
        artwork: '',
        dominantColor: '#D03040',
        colorBucket: 'crimson',
        platform: 'demo',
        kind: 'album',
        tracks: [],
      },
      {
        id: 'c3',
        title: 'Ocean 1',
        subtitle: '',
        artwork: '',
        dominantColor: '#0E78A8',
        colorBucket: 'ocean',
        platform: 'demo',
        kind: 'album',
        tracks: [],
      },
    ];

    const res = computePaletteRingMarkers(cards);
    expect(res.bucketCounts.crimson).toBe(2);
    expect(res.bucketCounts.ocean).toBe(1);
    expect(res.markers.some((m) => m.dotCount === 3 && m.count === 2)).toBe(true);
    expect(res.markers.some((m) => m.count === 1)).toBe(true);
  });
});
