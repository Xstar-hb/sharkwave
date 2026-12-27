import { getOptimizedArtworkUrl } from './artworkUrl';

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
 * Extracts a vivid representative color from an artwork URL/dataURI via an offscreen canvas.
 * Falls back gracefully to the provided fallbackColor on CORS/headless environments.
 */
export async function extractArtworkDominantColor(
  artworkUrl: string | undefined,
  fallbackColor: string,
): Promise<string> {
  if (!artworkUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return fallbackColor;
  }
  const cached = colorCache.get(artworkUrl);
  if (cached) {
    return cached;
  }

  const sampleSrc = getOptimizedArtworkUrl(artworkUrl, 96);

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timeout = window.setTimeout(() => resolve(fallbackColor), 2500);

    img.onload = () => {
      window.clearTimeout(timeout);
      try {
        const size = 20;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(fallbackColor);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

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
          if (luma < 0.08 || luma > 0.94) continue;

          // Prefer richer saturated hues so cover mood strongly tints the stage glow
          const weight = 0.25 + sat * sat * 3.5;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          weightSum += weight;
        }

        if (weightSum <= 0) {
          resolve(fallbackColor);
          return;
        }
        const hex = `#${toHex(rSum / weightSum)}${toHex(gSum / weightSum)}${toHex(bSum / weightSum)}`;
        setCachedColor(artworkUrl, hex);
        resolve(hex);
      } catch {
        resolve(fallbackColor);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeout);
      resolve(fallbackColor);
    };

    img.src = sampleSrc;
  });
}
