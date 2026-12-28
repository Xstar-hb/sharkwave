import type { AlbumCard, ColorBucketId } from '../types/music';

export interface PaletteRingMarker {
  sector: number;
  angleDeg: number;
  count: number;
  trackCount: number;
  density: number; // 0..1 normalized
  dotCount: 1 | 2 | 3;
  color: string;
}

export interface PaletteRingDensityResult {
  markers: PaletteRingMarker[];
  bucketCounts: Record<ColorBucketId, number>;
}

const RING_SECTOR_COUNT = 24;
const SECTOR_DEG = 360 / RING_SECTOR_COUNT;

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

function hashObsidianSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

/**
 * Maps any hex cover color onto the 0..360° hue wheel (consistent with PaletteRadioView's conic gradient).
 * Low-saturation / obsidian colors cluster cleanly inside 308..332°.
 */
export function extractHexAngleDeg(hex: string, seed = ''): number {
  if (typeof hex !== 'string') {
    return 320;
  }
  const match = HEX_COLOR_RE.exec(hex.trim());
  if (!match) {
    return 320;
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
    return 308 + hashObsidianSeed(seed || hex) * 24;
  }
  return ((h % 360) + 360) % 360;
}

/**
 * Bins cards into 24 angular sectors (15° each) to highlight song concentration clusters on the color wheel.
 */
export function computePaletteRingMarkers(cards: AlbumCard[]): PaletteRingDensityResult {
  const bucketCounts: Record<ColorBucketId, number> = {
    all: cards.length,
    crimson: 0,
    amber: 0,
    emerald: 0,
    ocean: 0,
    violet: 0,
    obsidian: 0,
  };

  const buckets = Array.from({ length: RING_SECTOR_COUNT }, (_, sector) => ({
    sector,
    count: 0,
    trackCount: 0,
    sumR: 0,
    sumG: 0,
    sumB: 0,
  }));

  for (const card of cards) {
    bucketCounts[card.colorBucket] = (bucketCounts[card.colorBucket] ?? 0) + 1;
    const angle = extractHexAngleDeg(card.dominantColor, card.id);
    const sector = Math.min(RING_SECTOR_COUNT - 1, Math.floor(angle / SECTOR_DEG));
    const entry = buckets[sector];
    const trackLen = Math.max(1, card.tracks.length);
    entry.count += 1;
    entry.trackCount += trackLen;

    const match = HEX_COLOR_RE.exec((card.dominantColor || '').trim());
    if (match) {
      const digits = match[1];
      const full =
        digits.length === 3
          ? `${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`
          : digits;
      entry.sumR += Number.parseInt(full.slice(0, 2), 16);
      entry.sumG += Number.parseInt(full.slice(2, 4), 16);
      entry.sumB += Number.parseInt(full.slice(4, 6), 16);
    } else {
      entry.sumR += 180;
      entry.sumG += 186;
      entry.sumB += 198;
    }
  }

  let maxWeight = 0;
  for (const b of buckets) {
    if (b.count > maxWeight) {
      maxWeight = b.count;
    }
  }

  const markers: PaletteRingMarker[] = [];
  if (maxWeight > 0) {
    for (const b of buckets) {
      if (b.count === 0) continue;
      const density = b.count / maxWeight;
      const dotCount: 1 | 2 | 3 = density >= 0.68 ? 3 : density >= 0.34 ? 2 : 1;
      const avgR = Math.min(255, Math.round(b.sumR / b.count + 42));
      const avgG = Math.min(255, Math.round(b.sumG / b.count + 42));
      const avgB = Math.min(255, Math.round(b.sumB / b.count + 42));
      markers.push({
        sector: b.sector,
        angleDeg: b.sector * SECTOR_DEG + SECTOR_DEG / 2,
        count: b.count,
        trackCount: b.trackCount,
        density,
        dotCount,
        color: `rgb(${avgR}, ${avgG}, ${avgB})`,
      });
    }
  }

  return { markers, bucketCounts };
}
