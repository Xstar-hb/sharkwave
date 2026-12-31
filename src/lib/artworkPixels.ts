import { httpRequest } from '../plugins/httpBridge';
import { getOptimizedArtworkUrl } from './artworkUrl';

function decodeImageSourceToPixels(src: string, size: number, useCors: boolean): Promise<Uint8ClampedArray | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !src) {
    return Promise.resolve(null);
  }

  return new Promise<Uint8ClampedArray | null>((resolve) => {
    const img = new Image();
    if (useCors) {
      img.crossOrigin = 'anonymous';
    }
    let settled = false;
    const host = window;
    const finish = (pixels: Uint8ClampedArray | null) => {
      if (settled) return;
      settled = true;
      host.clearTimeout(timer);
      resolve(pixels);
    };

    const timer = host.setTimeout(() => finish(null), 2600);

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        finish(data);
      } catch {
        finish(null);
      }
    };

    img.onerror = () => finish(null);
    img.src = src;
  });
}

function detectImageMime(headers: Record<string, string>, url: string): string {
  const ct = headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (ct && ct.startsWith('image/')) return ct;
  if (/\.png(?:\?|$)/i.test(url)) return 'image/png';
  if (/\.webp(?:\?|$)/i.test(url)) return 'image/webp';
  return 'image/jpeg';
}

const dataUrlCache = new Map<string, string>();
const MAX_DATA_URL_CACHE = 160;

function cacheDataUrl(key: string, dataUrl: string) {
  if (dataUrlCache.size >= MAX_DATA_URL_CACHE) {
    const oldest = dataUrlCache.keys().next().value;
    if (oldest !== undefined) dataUrlCache.delete(oldest);
  }
  dataUrlCache.set(key, dataUrl);
}

/**
 * Fetches an external CDN image as a CORS-free `data:image/...;base64,...` URI
 * via Capacitor native HTTP (Android) or `/api/http-proxy` (Web).
 */
export async function fetchCorsFreeArtworkDataUrl(
  artworkUrl: string | undefined,
  targetSize = 240,
): Promise<string | null> {
  if (!artworkUrl) return null;
  const trimmed = artworkUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;

  const sampleUrl = getOptimizedArtworkUrl(trimmed, targetSize);
  const cached = dataUrlCache.get(sampleUrl);
  if (cached) return cached;

  try {
    const res = await httpRequest<string>({
      url: sampleUrl,
      method: 'GET',
      responseType: 'base64',
      timeout: 4500,
    });
    if (res.status < 200 || res.status >= 300 || typeof res.data !== 'string') {
      return null;
    }
    // Android Base64.DEFAULT inserts line breaks every 76 chars; strip whitespace cleanly
    const cleanB64 = res.data.replace(/\s+/g, '');
    if (!cleanB64) return null;
    if (cleanB64.startsWith('data:image/')) {
      cacheDataUrl(sampleUrl, cleanB64);
      return cleanB64;
    }
    const mime = detectImageMime(res.headers ?? {}, sampleUrl);
    const dataUrl = `data:${mime};base64,${cleanB64}`;
    cacheDataUrl(sampleUrl, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

/**
 * Samples `size × size` RGBA pixels from an artwork URL.
 * Automatically falls back to native/proxy Base64 fetch when music CDNs block WebView CORS.
 */
export async function sampleArtworkPixels(
  artworkUrl: string | undefined,
  size = 28,
): Promise<Uint8ClampedArray | null> {
  if (!artworkUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }
  const trimmed = artworkUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return decodeImageSourceToPixels(trimmed, size, false);
  }

  // Reuse canonical 300px tier so pixel sampling hits the warm CoverFlow HTTP cache in 0ms
  const sampleSrc = getOptimizedArtworkUrl(trimmed, 300);
  const directPixels = await decodeImageSourceToPixels(sampleSrc, size, true);
  if (directPixels) return directPixels;

  // Fallback for NetEase / QQ / KuGou CDNs lacking Access-Control-Allow-Origin in WebView
  const dataUrl = await fetchCorsFreeArtworkDataUrl(trimmed, 300);
  if (!dataUrl) return null;
  return decodeImageSourceToPixels(dataUrl, size, false);
}
