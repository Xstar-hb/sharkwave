import { sampleArtworkPixels } from './artworkPixels';

const colorCache = new Map<string, string>();
const MAX_COLOR_CACHE = 400;

function setCachedColor(key: string, hex: string) {
  if (colorCache.size >= MAX_COLOR_CACHE) {
    const oldest = colorCache.keys().next().value;
    if (oldest !== undefined) {
      colorCache.delete(oldest);
    }
  }
  colorCache.set(key, hex);
}

function toHex(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');
}

export function getCachedArtworkDominantColor(artworkUrl: string | undefined): string | null {
  if (!artworkUrl) return null;
  return colorCache.get(artworkUrl) ?? null;
}

/**
 * Extracts a true perceptual representative color from an artwork URL/dataURI.
 * Uses true RGB chroma + center-focal weighting so dark muddy shadow corners
 * never distort pastel/portrait covers.
 */
export async function extractArtworkDominantColor(
  artworkUrl: string | undefined,
  fallbackColor: string,
): Promise<string> {
  if (!artworkUrl) {
    return fallbackColor;
  }
  const cached = colorCache.get(artworkUrl);
  if (cached) {
    return cached;
  }

  const size = 28;
  const data = await sampleArtworkPixels(artworkUrl, size);
  if (!data) {
    return fallbackColor;
  }

  const sectors = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let neutralR = 0;
  let neutralG = 0;
  let neutralB = 0;
  let neutralW = 0;

  const pixelCount = Math.floor(data.length / 4);
  for (let p = 0; p < pixelCount; p += 1) {
    const i = p * 4;
    const a = data[i + 3];
    if (a < 180) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = (max - min) / 255;
    const l = (max + min) / 510;
    if (l < 0.06 || l > 0.95) continue;

    const px = (p % size) / size;
    const py = Math.floor(p / size) / size;
    const spatial = 1.3 - 0.5 * Math.min(1, Math.hypot(px - 0.5, py - 0.5) * 1.45);

    neutralW += spatial;
    neutralR += r * spatial;
    neutralG += g * spatial;
    neutralB += b * spatial;

    if (chroma < 0.055 || (l < 0.2 && chroma < 0.145) || (l > 0.91 && chroma < 0.12)) {
      continue;
    }

    let h = 0;
    const d = max - min;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;

    const vis = Math.sin(Math.PI * Math.max(0.1, Math.min(0.9, l)));
    const vote = spatial * vis * (0.15 + Math.pow(chroma, 1.3) * 4.2);
    const idx = Math.floor(((h % 360) + 360) % 360 / 30) % 12;
    sectors[idx].w += vote;
    sectors[idx].r += r * vote;
    sectors[idx].g += g * vote;
    sectors[idx].b += b * vote;
  }

  let bestIdx = 0;
  let bestScore = 0;
  for (let i = 0; i < 12; i += 1) {
    const score =
      sectors[i].w +
      (sectors[(i + 11) % 12].w + sectors[(i + 1) % 12].w) * 0.25;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestScore > 0) {
    let w = 0;
    let rS = 0;
    let gS = 0;
    let bS = 0;
    for (const off of [-1, 0, 1]) {
      const s = sectors[(bestIdx + off + 12) % 12];
      const f = off === 0 ? 1 : 0.45;
      w += s.w * f;
      rS += s.r * f;
      gS += s.g * f;
      bS += s.b * f;
    }
    const hex = `#${toHex(rS / w)}${toHex(gS / w)}${toHex(bS / w)}`;
    setCachedColor(artworkUrl, hex);
    return hex;
  }

  if (neutralW > 0) {
    const hex = `#${toHex(neutralR / neutralW)}${toHex(neutralG / neutralW)}${toHex(neutralB / neutralW)}`;
    setCachedColor(artworkUrl, hex);
    return hex;
  }

  return fallbackColor;
}
