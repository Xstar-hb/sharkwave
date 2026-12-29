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
 * Extracts a vivid representative color from an artwork URL/dataURI.
 * Uses `sampleArtworkPixels` so external NetEase/QQ/KuGou CDNs bypass WebView CORS cleanly.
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

  const data = await sampleArtworkPixels(artworkUrl, 24);
  if (!data) {
    return fallbackColor;
  }

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let weightSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 180) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const luma = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
    if (luma < 0.07 || luma > 0.94) continue;

    const weight = 0.25 + sat * sat * 3.5;
    rSum += r * weight;
    gSum += g * weight;
    bSum += b * weight;
    weightSum += weight;
  }

  if (weightSum <= 0) {
    return fallbackColor;
  }

  const hex = `#${toHex(rSum / weightSum)}${toHex(gSum / weightSum)}${toHex(bSum / weightSum)}`;
  setCachedColor(artworkUrl, hex);
  return hex;
}
