import { describe, expect, it } from 'vitest';
import {
  COLOR_BUCKETS,
  classifyColorBucket,
  computePaletteRingMarkers,
  hexToPaletteWheelAngle,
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

  it('computes ring concentration markers and bucket counts accurately', () => {
    const sample = [
      { dominantColor: '#C8324B', colorBucket: 'crimson' as const },
      { dominantColor: '#CC334F', colorBucket: 'crimson' as const },
      { dominantColor: '#D03452', colorBucket: 'crimson' as const },
      { dominantColor: '#0E78A8', colorBucket: 'ocean' as const },
      { dominantColor: '#6B7280', colorBucket: 'obsidian' as const },
    ];
    const summary = computePaletteRingMarkers(sample);
    expect(summary.bucketCounts.crimson).toBe(3);
    expect(summary.bucketCounts.ocean).toBe(1);
    expect(summary.bucketCounts.obsidian).toBe(1);
    expect(summary.markers.length).toBeGreaterThanOrEqual(3);
    const peak = summary.markers.reduce((a, b) => (a.count >= b.count ? a : b));
    expect(peak.bucket).toBe('crimson');
    expect(peak.density).toBe(1);
    expect(peak.dotCount).toBe(3);
    expect(hexToPaletteWheelAngle('#6B7280')).toBe(315);
  });
});
