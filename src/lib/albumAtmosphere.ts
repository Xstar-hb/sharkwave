import { getOptimizedArtworkUrl } from './artworkUrl';

export interface AlbumAtmosphere {
  /** Layer 1: dark, low-saturation ambient glow behind artwork and vinyl edge */
  ambient: string;
  /** Layer 2: restrained tint blended into vinyl anisotropic specular sheen */
  sheen: string;
  /** Layer 3: balanced interactive accent for progress bar fill, thumb, and active play ring */
  accent: string;
  /** True when the cover is effectively monochrome (e.g. black & white photography) */
  isMonochrome: boolean;
}

export const DEFAULT_ATMOSPHERE: AlbumAtmosphere = {
  ambient: '#16181c',
  sheen: '#a4aab3',
  accent: '#e2e5ea',
  isMonochrome: true,
};

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Hsl {
  h: number;
  s: number;
  l: number;
}

interface Bucket {
  count: number;
  rSum: number;
  gSum: number;
  bSum: number;
  satSum: number;
}

const atmosphereCache = new Map<string, AlbumAtmosphere>();
const MAX_CACHE = 240;

function setCached(key: string, value: AlbumAtmosphere) {
  if (atmosphereCache.size >= MAX_CACHE) {
    const oldest = atmosphereCache.keys().next().value;
    if (oldest !== undefined) atmosphereCache.delete(oldest);
  }
  atmosphereCache.set(key, value);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rgbToHex({ r, g, b }: Rgb): string {
  const hex = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function hexToRgb(hex: string | undefined): Rgb | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned.split('').map((c) => c + c).join('')
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return {
    r: (r + m) * 255,
    g: (g + m) * 255,
    b: (b + m) * 255,
  };
}

function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/** Shapes raw extracted primary/secondary colors into the restrained Balanced 3-layer palette. */
function buildBalancedAtmosphere(primary: Rgb, secondary: Rgb | null, avgSat: number): AlbumAtmosphere {
  const pHsl = rgbToHsl(primary);
  if (avgSat < 0.085 && pHsl.s < 0.14) {
    return DEFAULT_ATMOSPHERE;
  }
  const sHsl = secondary ? rgbToHsl(secondary) : { h: (pHsl.h + 26) % 360, s: pHsl.s * 0.72, l: pHsl.l };

  const ambientHex = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(pHsl.s * 0.58, 0.12, 0.34),
      l: clamp(pHsl.l * 0.42, 0.14, 0.24),
    }),
  );
  const sheenHex = rgbToHex(
    hslToRgb({
      h: sHsl.s >= 0.1 ? sHsl.h : pHsl.h,
      s: clamp(Math.max(sHsl.s, pHsl.s * 0.65) * 0.52, 0.08, 0.28),
      l: 0.62,
    }),
  );
  const accentHex = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(pHsl.s * 0.78, 0.24, 0.56),
      l: 0.68,
    }),
  );

  return {
    ambient: ambientHex,
    sheen: sheenHex,
    accent: accentHex,
    isMonochrome: false,
  };
}

/** Synchronous Balanced palette derived from an existing dominant hex color. */
export function deriveAtmosphereFromHex(hex: string | undefined): AlbumAtmosphere {
  const rgb = hexToRgb(hex);
  if (!rgb) return DEFAULT_ATMOSPHERE;
  const hsl = rgbToHsl(rgb);
  return buildBalancedAtmosphere(rgb, null, hsl.s);
}

export function getCachedAlbumAtmosphere(artworkUrl: string | undefined): AlbumAtmosphere | null {
  if (!artworkUrl) return null;
  return atmosphereCache.get(artworkUrl) ?? null;
}

/** Extracts a clustered Balanced 3-layer atmosphere from sampled RGBA image pixels. */
export function extractAtmosphereFromPixels(
  data: Uint8ClampedArray,
  fallbackHex?: string,
): AlbumAtmosphere {
  const buckets = new Map<string, Bucket>();
  let totalSat = 0;
  let validPixels = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 180) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const hsl = rgbToHsl({ r, g, b });
    if (hsl.l < 0.06 || hsl.l > 0.94) continue;

    validPixels += 1;
    totalSat += hsl.s;

    // 24-step quantized RGB clustering (fast, deterministic, zero deps)
    const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { count: 0, rSum: 0, gSum: 0, bSum: 0, satSum: 0 };
      buckets.set(key, bucket);
    }
    const weight = 0.35 + hsl.s * hsl.s * 2.8;
    bucket.count += weight;
    bucket.rSum += r * weight;
    bucket.gSum += g * weight;
    bucket.bSum += b * weight;
    bucket.satSum += hsl.s * weight;
  }

  if (validPixels === 0 || buckets.size === 0) {
    return deriveAtmosphereFromHex(fallbackHex);
  }

  const ranked = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
  const top = ranked[0];
  const primary: Rgb = {
    r: top.rSum / top.count,
    g: top.gSum / top.count,
    b: top.bSum / top.count,
  };
  const primaryHsl = rgbToHsl(primary);

  let secondary: Rgb | null = null;
  for (let i = 1; i < ranked.length; i += 1) {
    const cand = ranked[i];
    if (cand.count < top.count * 0.14) break;
    const rgb: Rgb = {
      r: cand.rSum / cand.count,
      g: cand.gSum / cand.count,
      b: cand.bSum / cand.count,
    };
    const candHsl = rgbToHsl(rgb);
    if (hueDistance(primaryHsl.h, candHsl.h) >= 24 && candHsl.s >= 0.12) {
      secondary = rgb;
      break;
    }
  }

  return buildBalancedAtmosphere(primary, secondary, totalSat / validPixels);
}

/**
 * Asynchronously samples artwork via offscreen canvas and caches the Balanced palette.
 * Never throws and gracefully falls back to `deriveAtmosphereFromHex(fallbackHex)` on CORS/load failure.
 */
export async function extractAlbumAtmosphere(
  artworkUrl: string | undefined,
  fallbackHex?: string,
): Promise<AlbumAtmosphere> {
  if (!artworkUrl) return deriveAtmosphereFromHex(fallbackHex);
  const cached = atmosphereCache.get(artworkUrl);
  if (cached) return cached;

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return deriveAtmosphereFromHex(fallbackHex);
  }

  const sampleSrc = getOptimizedArtworkUrl(artworkUrl, 96);

  return new Promise<AlbumAtmosphere>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const done = (result: AlbumAtmosphere, cacheResult = false) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (cacheResult) setCached(artworkUrl, result);
      resolve(result);
    };

    const timer = window.setTimeout(() => done(deriveAtmosphereFromHex(fallbackHex)), 2400);

    img.onload = () => {
      try {
        const size = 28;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          done(deriveAtmosphereFromHex(fallbackHex));
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        done(extractAtmosphereFromPixels(data, fallbackHex), true);
      } catch {
        // Likely CORS-tainted canvas: fall back without caching a stale fallback forever
        done(deriveAtmosphereFromHex(fallbackHex));
      }
    };

    img.onerror = () => done(deriveAtmosphereFromHex(fallbackHex));
    img.src = sampleSrc;
  });
}

/** Converts a `#rrggbb` hex string to an `rgba(r, g, b, alpha)` CSS string. */
export function hexWithAlpha(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex) ?? { r: 22, g: 24, b: 28 };
  const a = clamp(alpha, 0, 1).toFixed(3);
  return `rgba(${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)}, ${a})`;
}
