import { sampleArtworkPixels } from './artworkPixels';

export interface AlbumAtmosphere {
  /** Layer 1: deep album-toned ambient glow behind artwork and vinyl horizon */
  ambient: string;
  /** Smoked translucent vinyl lacquer undertone echoing the album palette */
  vinylLacquer: string;
  /** Layer 2A: primary album-tinted anisotropic specular groove reflections */
  sheen: string;
  /** Layer 2B: secondary/complementary focal hue reflected on the counter-fan */
  secondarySheen: string;
  /** Atmospheric cloud/mist tint drifting from the album onto the vinyl grooves */
  cloudMist: string;
  /** Layer 3: interactive accent for progress bar fill, thumb, and active play ring */
  accent: string;
  /** True when the cover is genuinely black & white / monochrome */
  isMonochrome: boolean;
}

export const DEFAULT_ATMOSPHERE: AlbumAtmosphere = {
  ambient: '#16181c',
  vinylLacquer: '#0c0e12',
  sheen: '#aeb5bf',
  secondarySheen: '#98a0ab',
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

interface HueSector {
  weight: number;
  rSum: number;
  gSum: number;
  bSum: number;
  chromaSum: number;
}

const NUM_SECTORS = 12; // 30-degree perceptual hue bins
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
 * Shapes primary & secondary perceptual clusters into a dark-editorial palette.
 * Scales saturation proportionally to true perceptual chroma (`primaryChroma`) so pastel/lilac
 * covers stay delicately smoky while vivid jewel-toned covers shine richly without hue distortion.
 */
function buildBalancedAtmosphere(
  primary: Rgb,
  primaryChroma: number,
  secondary: Rgb | null,
  secondaryChroma: number,
): AlbumAtmosphere {
  const pHsl = rgbToHsl(primary);
  if (primaryChroma < 0.055) {
    return DEFAULT_ATMOSPHERE;
  }

  // Proportional intensity factor (0.0 for subtle pastel -> 1.0 for vivid chromatic covers)
  const intensity = clamp((primaryChroma - 0.055) / 0.36, 0.16, 1);
  const sHsl = secondary ? rgbToHsl(secondary) : null;
  const secIntensity = secondary ? clamp((secondaryChroma - 0.055) / 0.36, 0.16, 1) : intensity * 0.85;

  const ambient = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(0.16 + intensity * 0.38, 0.18, 0.54),
      l: clamp(pHsl.l * 0.45 + 0.08, 0.16, 0.26),
    }),
  );
  const vinylLacquer = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(0.14 + intensity * 0.3, 0.15, 0.44),
      l: 0.085,
    }),
  );
  const sheen = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(0.18 + intensity * 0.38, 0.2, 0.56),
      l: clamp(0.49 + (pHsl.l - 0.5) * 0.14, 0.46, 0.58),
    }),
  );
  const secondarySheen = sHsl
    ? rgbToHex(
        hslToRgb({
          h: sHsl.h,
          s: clamp(0.18 + secIntensity * 0.36, 0.2, 0.54),
          l: 0.52,
        }),
      )
    : sheen;
  const cloudMist = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(0.16 + intensity * 0.34, 0.18, 0.5),
      l: clamp(0.28 + (pHsl.l - 0.5) * 0.12, 0.25, 0.36),
    }),
  );
  const accent = rgbToHex(
    hslToRgb({
      h: pHsl.h,
      s: clamp(0.22 + intensity * 0.44, 0.24, 0.66),
      l: 0.68,
    }),
  );

  return {
    ambient,
    vinylLacquer,
    sheen,
    secondarySheen,
    cloudMist,
    accent,
    isMonochrome: false,
  };
}

export function deriveAtmosphereFromHex(hex: string | undefined): AlbumAtmosphere {
  const rgb = hexToRgb(hex);
  if (!rgb) return DEFAULT_ATMOSPHERE;
  const chroma = (Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b)) / 255;
  return buildBalancedAtmosphere(rgb, chroma, null, 0);
}

export function getCachedAlbumAtmosphere(artworkUrl: string | undefined): AlbumAtmosphere | null {
  if (!artworkUrl) return null;
  return atmosphereCache.get(artworkUrl) ?? null;
}

/**
 * Extracts perceptual primary & secondary colors using:
 *   1. True RGB chroma `(max - min) / 255` instead of HSL saturation (prevents dark muddy
 *      olive/brown shadows near L->0 from outvoting soft pastel/lavender subjects).
 *   2. Center-subject spatial weighting so central portraits/icons outrank dark vignette corners.
 *   3. 12-sector (30°) Gaussian-smoothed hue voting so light/mid/shadow tones of the same
 *      hue pool together coherently.
 */
export function extractAtmosphereFromPixels(
  data: Uint8ClampedArray,
  fallbackHex?: string,
): AlbumAtmosphere {
  const pixelCount = Math.floor(data.length / 4);
  if (pixelCount === 0) return deriveAtmosphereFromHex(fallbackHex);

  const side = Math.max(1, Math.round(Math.sqrt(pixelCount)));
  const sectors: HueSector[] = Array.from({ length: NUM_SECTORS }, () => ({
    weight: 0,
    rSum: 0,
    gSum: 0,
    bSum: 0,
    chromaSum: 0,
  }));

  let validPixels = 0;
  let chromaticPixels = 0;

  for (let p = 0; p < pixelCount; p += 1) {
    const i = p * 4;
    const a = data[i + 3];
    if (a < 180) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = (max - min) / 255; // True perceptual color span [0..1]
    const l = (max + min) / 510;

    if (l < 0.05 || l > 0.96) continue;
    validPixels += 1;

    // Filter out near-black muddy shadow noise & near-white paper grain
    if (chroma < 0.055 || (l < 0.2 && chroma < 0.145) || (l > 0.91 && chroma < 0.12)) {
      continue;
    }

    chromaticPixels += 1;
    const hsl = rgbToHsl({ r, g, b });

    // Spatial focal weight: favor the central subject of the cover over outer vignette corners
    const px = (p % side) / side;
    const py = Math.floor(p / side) / side;
    const distFromCenter = Math.hypot(px - 0.5, py - 0.5);
    const spatialWeight = side >= 4 ? 1.35 - 0.55 * Math.min(1, distFromCenter * 1.45) : 1;

    // Mid-lightness visibility curve so readable midtones & pastels beat murky shadows
    const lumaVis = Math.sin(Math.PI * clamp(l, 0.1, 0.9));
    const vote = spatialWeight * lumaVis * (0.14 + Math.pow(chroma, 1.3) * 4.2);

    const sectorIdx = Math.floor(((hsl.h % 360) + 360) % 360 / 30) % NUM_SECTORS;
    const sec = sectors[sectorIdx];
    sec.weight += vote;
    sec.rSum += r * vote;
    sec.gSum += g * vote;
    sec.bSum += b * vote;
    sec.chromaSum += chroma * vote;
  }

  if (validPixels === 0) {
    return deriveAtmosphereFromHex(fallbackHex);
  }
  // True monochrome / B&W cover if fewer than 4.5% of valid pixels carry meaningful chroma
  if (chromaticPixels === 0 || chromaticPixels / validPixels < 0.045) {
    return DEFAULT_ATMOSPHERE;
  }

  // Smooth sector scores with immediate neighbors (0.22, 1.0, 0.22) so hues straddling a 30° boundary unite
  const smoothedScores = sectors.map((sec, idx) => {
    const prev = sectors[(idx - 1 + NUM_SECTORS) % NUM_SECTORS].weight;
    const next = sectors[(idx + 1) % NUM_SECTORS].weight;
    return sec.weight + (prev + next) * 0.24;
  });

  let bestIdx = 0;
  for (let i = 1; i < NUM_SECTORS; i += 1) {
    if (smoothedScores[i] > smoothedScores[bestIdx]) bestIdx = i;
  }

  // Pool winning sector with its immediate neighbors for an accurate average RGB & chroma
  const poolSector = (centerIdx: number): { rgb: Rgb; avgChroma: number; totalW: number } => {
    let w = 0;
    let rS = 0;
    let gS = 0;
    let bS = 0;
    let cS = 0;
    for (const offset of [-1, 0, 1]) {
      const idx = (centerIdx + offset + NUM_SECTORS) % NUM_SECTORS;
      const factor = offset === 0 ? 1 : 0.45;
      const s = sectors[idx];
      w += s.weight * factor;
      rS += s.rSum * factor;
      gS += s.gSum * factor;
      bS += s.bSum * factor;
      cS += s.chromaSum * factor;
    }
    if (w <= 0) return { rgb: { r: 128, g: 128, b: 128 }, avgChroma: 0, totalW: 0 };
    return {
      rgb: { r: rS / w, g: gS / w, b: bS / w },
      avgChroma: cS / w,
      totalW: w,
    };
  };

  const primaryPool = poolSector(bestIdx);
  const primaryHsl = rgbToHsl(primaryPool.rgb);

  // Look for a distinct secondary focal hue (at least 45° away, >= 16% of primary score)
  let secondIdx = -1;
  let secondBest = 0;
  for (let i = 0; i < NUM_SECTORS; i += 1) {
    const distSectors = Math.min(Math.abs(i - bestIdx), NUM_SECTORS - Math.abs(i - bestIdx));
    if (distSectors < 2) continue;
    if (smoothedScores[i] > secondBest) {
      secondBest = smoothedScores[i];
      secondIdx = i;
    }
  }

  let secondaryRgb: Rgb | null = null;
  let secondaryChroma = 0;
  if (secondIdx >= 0 && secondBest >= smoothedScores[bestIdx] * 0.16) {
    const secPool = poolSector(secondIdx);
    const secHsl = rgbToHsl(secPool.rgb);
    if (hueDistance(primaryHsl.h, secHsl.h) >= 36 && secPool.avgChroma >= 0.08) {
      secondaryRgb = secPool.rgb;
      secondaryChroma = secPool.avgChroma;
    }
  }

  return buildBalancedAtmosphere(
    primaryPool.rgb,
    primaryPool.avgChroma,
    secondaryRgb,
    secondaryChroma,
  );
}

export async function extractAlbumAtmosphere(
  artworkUrl: string | undefined,
  fallbackHex?: string,
): Promise<AlbumAtmosphere> {
  if (!artworkUrl) return deriveAtmosphereFromHex(fallbackHex);
  const cached = atmosphereCache.get(artworkUrl);
  if (cached) return cached;

  const pixels = await sampleArtworkPixels(artworkUrl, 32);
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
