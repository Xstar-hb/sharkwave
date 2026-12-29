import { sampleArtworkPixels } from './artworkPixels';

export interface AlbumAtmosphere {
  /** Layer 1: deep album-toned ambient glow behind artwork and vinyl horizon */
  ambient: string;
  /** Smoked translucent vinyl lacquer undertone echoing the album palette */
  vinylLacquer: string;
  /** Layer 2: album-tinted anisotropic specular groove reflections */
  sheen: string;
  /** Atmospheric cloud/mist tint drifting from the album onto the vinyl grooves */
  cloudMist: string;
  /** Layer 3: interactive accent for progress bar fill, thumb, and active play ring */
  accent: string;
  /** True when the cover is genuinely black & white / monochrome */
  isMonochrome: boolean;
}

export const DEFAULT_ATMOSPHERE: AlbumAtmosphere = {
  ambient: '#16181c',
  vinylLacquer: '#0e1014',
  sheen: '#aeb5bf',
  cloudMist: '#2a2e36',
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

export function hexToRgbTuple(hex: string | undefined): [number, number, number] {
  if (!hex) return [22, 24, 28];
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned.split('').map((c) => c + c).join('')
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [22, 24, 28];
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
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

/**
 * Shapes extracted primary/secondary colors into a Balanced dark-editorial palette
 * where the vinyl lacquer, groove reflections, and cloud mist unmistakably echo the album.
 */
function buildBalancedAtmosphere(primary: Rgb, secondary: Rgb | null, avgSat: number): AlbumAtmosphere {
  const pHsl = rgbToHsl(primary);
  if (avgSat < 0.065 && pHsl.s < 0.1) {
    return DEFAULT_ATMOSPHERE;
  }
  const sHsl = secondary
    ? rgbToHsl(secondary)
    : { h: (pHsl.h + 18) % 360, s: pHsl.s * 0.9, l: pHsl.l };
  const sheenHue = sHsl.s >= 0.14 ? (pHsl.h * 0.65 + sHsl.h * 0.35) : pHsl.h;

  const ambient = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(pHsl.s * 0.92 + 0.12, 0.24, 0.56),
      l: clamp(pHsl.l * 0.55, 0.17, 0.27),
    }),
  );
  const vinylLacquer = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(pHsl.s * 0.72 + 0.08, 0.18, 0.42),
      l: 0.085,
    }),
  );
  const sheen = rgbToHex(
    hslToRgb({
      h: sheenHue,
      s: clamp(Math.max(pHsl.s, sHsl.s) * 0.92 + 0.12, 0.3, 0.58),
      l: 0.52,
    }),
  );
  const cloudMist = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(pHsl.s * 0.84 + 0.1, 0.24, 0.52),
      l: 0.34,
    }),
  );
  const accent = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(pHsl.s * 0.96 + 0.14, 0.36, 0.68),
      l: 0.68,
    }),
  );

  return {
    ambient,
    vinylLacquer,
    sheen,
    cloudMist,
    accent,
    isMonochrome: false,
  };
}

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

    const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { count: 0, rSum: 0, gSum: 0, bSum: 0, satSum: 0 };
      buckets.set(key, bucket);
    }
    // Strongly favor chromatic album regions over skin tones or white/black borders
    const weight = 0.3 + hsl.s * hsl.s * 3.4;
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
    if (hueDistance(primaryHsl.h, candHsl.h) >= 22 && candHsl.s >= 0.14) {
      secondary = rgb;
      break;
    }
  }

  return buildBalancedAtmosphere(primary, secondary, totalSat / validPixels);
}

/**
 * Extracts and caches the Balanced 3-layer atmosphere from an album cover URL.
 * Uses CORS-proof pixel sampling (with native/proxy Base64 fallback) so real
 * NetEase / QQ / KuGou covers always resolve their true colors.
 */
export async function extractAlbumAtmosphere(
  artworkUrl: string | undefined,
  fallbackHex?: string,
): Promise<AlbumAtmosphere> {
  if (!artworkUrl) return deriveAtmosphereFromHex(fallbackHex);
  const cached = atmosphereCache.get(artworkUrl);
  if (cached) return cached;

  const pixels = await sampleArtworkPixels(artworkUrl, 28);
  if (!pixels) {
    return deriveAtmosphereFromHex(fallbackHex);
  }

  const resolved = extractAtmosphereFromPixels(pixels, fallbackHex);
  setCached(artworkUrl, resolved);
  return resolved;
}

export function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgbTuple(hex);
  const a = clamp(alpha, 0, 1).toFixed(3);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
