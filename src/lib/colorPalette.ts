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

export interface PaletteRingMarker {
  sector: number;
  angleDeg: number;
  count: number;
  density: number;
  dotCount: 1 | 2 | 3;
  bucket: Exclude<ColorBucketId, 'all'>;
  color: string;
}

export interface PaletteRingSummary {
  markers: PaletteRingMarker[];
  bucketCounts: Record<Exclude<ColorBucketId, 'all'>, number>;
}

const BUCKET_FALLBACK_HUE: Record<Exclude<ColorBucketId, 'all'>, number> = {
  crimson: 350,
  amber: 42,
  emerald: 145,
  ocean: 205,
  violet: 275,
  obsidian: 315,
};

const BUCKET_MARKER_COLOR: Record<Exclude<ColorBucketId, 'all'>, string> = {
  crimson: '#F43F5E',
  amber: '#F59E0B',
  emerald: '#10B981',
  ocean: '#0EA5E9',
  violet: '#8B5CF6',
  obsidian: '#94A3B8',
};

/**
 * Extracts a 0..360 hue angle for placing a card along the conic palette wheel.
 * Low-saturation / neutral covers are placed cleanly in the obsidian slate sector (315 deg).
 */
export function hexToPaletteWheelAngle(hex: string): number {
  if (typeof hex !== 'string') {
    return BUCKET_FALLBACK_HUE.obsidian;
  }
  const match = HEX_COLOR_RE.exec(hex.trim());
  if (!match) {
    return BUCKET_FALLBACK_HUE.obsidian;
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
    return BUCKET_FALLBACK_HUE.obsidian;
  }
  // Map HSL hue into our conic-gradient wheel order (crimson ~0, amber ~42, emerald ~145, ocean ~205, violet ~275)
  if (h >= 335 || h < 20) {
    return (h >= 335 ? h - 335 : h + 25) * (40 / 45) + 340;
  }
  if (h < 70) {
    return 20 + ((h - 20) / 50) * 65;
  }
  if (h < 168) {
    return 85 + ((h - 70) / 98) * 90;
  }
  if (h < 252) {
    return 175 + ((h - 168) / 84) * 70;
  }
  return 245 + ((h - 252) / 83) * 60;
}

/**
 * Bins cards into 24 angular sectors (15 deg each) around the hue ring so users
 * can see at a glance where their music collection concentrates.
 */
export function computePaletteRingMarkers(
  cards: ReadonlyArray<{ dominantColor: string; colorBucket: ColorBucketId }>,
): PaletteRingSummary {
  const bucketCounts: Record<Exclude<ColorBucketId, 'all'>, number> = {
    crimson: 0,
    amber: 0,
    emerald: 0,
    ocean: 0,
    violet: 0,
    obsidian: 0,
  };
  const sectorCounts = new Array<number>(24).fill(0);
  const sectorBuckets: Array<Record<Exclude<ColorBucketId, 'all'>, number>> = Array.from(
    { length: 24 },
    () => ({
      crimson: 0,
      amber: 0,
      emerald: 0,
      ocean: 0,
      violet: 0,
      obsidian: 0,
    }),
  );

  for (const card of cards) {
    const bucket: Exclude<ColorBucketId, 'all'> =
      card.colorBucket === 'all' ? classifyColorBucket(card.dominantColor) : card.colorBucket;
    bucketCounts[bucket] += 1;

    const rawAngle =
      bucket === 'obsidian'
        ? BUCKET_FALLBACK_HUE.obsidian
        : hexToPaletteWheelAngle(card.dominantColor);
    const norm = ((rawAngle % 360) + 360) % 360;
    const sector = Math.min(23, Math.floor(norm / 15));
    sectorCounts[sector] += 1;
    sectorBuckets[sector][bucket] += 1;
  }

  const maxCount = Math.max(1, ...sectorCounts);
  const markers: PaletteRingMarker[] = [];

  for (let s = 0; s < 24; s += 1) {
    const count = sectorCounts[s];
    if (count <= 0) continue;
    const density = count / maxCount;
    const dotCount: 1 | 2 | 3 = density >= 0.72 && count >= 3 ? 3 : density >= 0.36 && count >= 2 ? 2 : 1;
    let dominantBucket: Exclude<ColorBucketId, 'all'> = 'obsidian';
    let bestBucketCount = -1;
    for (const [bKey, bVal] of Object.entries(sectorBuckets[s]) as Array<
      [Exclude<ColorBucketId, 'all'>, number]
    >) {
      if (bVal > bestBucketCount) {
        bestBucketCount = bVal;
        dominantBucket = bKey;
      }
    }
    markers.push({
      sector: s,
      angleDeg: s * 15 + 7.5,
      count,
      density: +density.toFixed(3),
      dotCount,
      bucket: dominantBucket,
      color: BUCKET_MARKER_COLOR[dominantBucket],
    });
  }

  return { markers, bucketCounts };
}
