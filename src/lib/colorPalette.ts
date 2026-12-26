import type { ColorBucketId } from '../types/music';

export interface ColorBucketInfo {
  id: ColorBucketId;
  label: string;
  swatch: string;
  glow: string;
}

export const COLOR_BUCKETS: ColorBucketInfo[] = [
  {
    id: 'all',
    label: '全部',
    swatch: 'linear-gradient(135deg, #f59e0b 0%, #c8324b 38%, #0e78a8 72%, #7c3aed 100%)',
    glow: 'rgba(212, 175, 130, 0.32)',
  },
  {
    id: 'crimson',
    label: '暖红',
    swatch: '#C8324B',
    glow: 'rgba(200, 50, 75, 0.45)',
  },
  {
    id: 'amber',
    label: '琥珀',
    swatch: '#D97706',
    glow: 'rgba(217, 119, 6, 0.45)',
  },
  {
    id: 'emerald',
    label: '翠绿',
    swatch: '#16A36E',
    glow: 'rgba(22, 163, 110, 0.42)',
  },
  {
    id: 'ocean',
    label: '深海',
    swatch: '#0E78A8',
    glow: 'rgba(14, 120, 168, 0.45)',
  },
  {
    id: 'violet',
    label: '紫罗兰',
    swatch: '#7C3AED',
    glow: 'rgba(124, 58, 237, 0.45)',
  },
  {
    id: 'obsidian',
    label: '极夜灰',
    swatch: '#3A3E47',
    glow: 'rgba(120, 128, 145, 0.36)',
  },
];

const HEX_COLOR_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  if (delta === 0) {
    return { h: 0, s: 0, l };
  }

  const s = delta / (1 - Math.abs(2 * l - 1));
  let h = 0;

  if (max === rn) {
    h = ((gn - bn) / delta) % 6;
  } else if (max === gn) {
    h = (bn - rn) / delta + 2;
  } else {
    h = (rn - gn) / delta + 4;
  }

  h *= 60;
  if (h < 0) {
    h += 360;
  }

  return { h, s, l };
}

/**
 * Classifies a hex color string into one of the 6 non-'all' palette buckets.
 * Low-saturation (< 0.14), very dark/light, or invalid values map to 'obsidian'.
 */
export function classifyColorBucket(hex: string): Exclude<ColorBucketId, 'all'> {
  if (typeof hex !== 'string') {
    return 'obsidian';
  }

  const match = HEX_COLOR_RE.exec(hex.trim());
  if (!match) {
    return 'obsidian';
  }

  const digits = match[1];
  const full =
    digits.length === 3
      ? `${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`
      : digits;

  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  const { h, s, l } = rgbToHsl(r, g, b);

  if (s < 0.14 || l < 0.08 || l > 0.94) {
    return 'obsidian';
  }
  if (h >= 335 || h < 20) {
    return 'crimson';
  }
  if (h < 70) {
    return 'amber';
  }
  if (h < 168) {
    return 'emerald';
  }
  if (h < 252) {
    return 'ocean';
  }
  return 'violet';
}
