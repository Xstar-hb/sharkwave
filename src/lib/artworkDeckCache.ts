import { getOptimizedArtworkUrl } from './artworkUrl';

const FALLBACK_SVG_CACHE = new Map<string, string>();
const MAX_FALLBACK_CACHE = 80;

const WARM_IMAGE_LRU = new Map<string, HTMLImageElement>();
const MAX_WARM_CACHE = 160;
const ARTWORK_CACHE_NAME = 'sharkwave-artwork-v1';

function prefetchToCacheStorage(url: string): void {
  if (typeof caches === 'undefined' || typeof fetch !== 'function') return;
  if (!/^https?:\/\//i.test(url)) return;
  void caches
    .open(ARTWORK_CACHE_NAME)
    .then(async (cache) => {
      const existing = await cache.match(url);
      if (existing) return;
      const resp = await fetch(url, { mode: 'no-cors' });
      await cache.put(url, resp);
    })
    .catch(() => {
      // Ignore quota or offline prefetch errors
    });
}

/**
 * Builds a deterministic dark-obsidian vinyl fallback SVG data URI so cards without cover art
 * still render cleanly inside a single-leaf <img> element with zero nested DOM wrappers.
 */
export function buildFallbackCoverSvgDataUri(dominantColor: string, title: string): string {
  const safeColor = /^#[0-9a-fA-F]{3,6}$/.test((dominantColor || '').trim())
    ? dominantColor.trim()
    : '#3a3e47';
  const cleanTitle = (title || 'SharkWave')
    .replace(/[<>&"']/g, '')
    .trim()
    .slice(0, 14);
  const cacheKey = `${safeColor}:${cleanTitle}`;
  const cached = FALLBACK_SVG_CACHE.get(cacheKey);
  if (cached) {
    return cached;
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0%" stop-color="${safeColor}" stop-opacity="0.58"/>` +
    `<stop offset="100%" stop-color="#0d0e13"/>` +
    `</linearGradient></defs>` +
    `<rect width="300" height="300" fill="#0d0e13"/>` +
    `<rect width="300" height="300" fill="url(#g)"/>` +
    `<circle cx="150" cy="142" r="54" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="6"/>` +
    `<circle cx="150" cy="142" r="22" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="2"/>` +
    `<circle cx="150" cy="142" r="5" fill="rgba(255,255,255,0.45)"/>` +
    `</svg>`;
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  if (FALLBACK_SVG_CACHE.size >= MAX_FALLBACK_CACHE) {
    const oldest = FALLBACK_SVG_CACHE.keys().next().value;
    if (oldest !== undefined) FALLBACK_SVG_CACHE.delete(oldest);
  }
  FALLBACK_SVG_CACHE.set(cacheKey, uri);
  return uri;
}

/**
 * Gently preloads and decodes optimized deck thumbnails in staggered small batches
 * so rapid scrolling along an 80-card shelf never flashes unloaded frames or spikes decode CPU.
 */
export function warmDeckArtworks(rawUrls: Array<string | undefined>): () => void {
  if (typeof Image === 'undefined' || rawUrls.length === 0) {
    return () => {};
  }

  const queue: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawUrls) {
    const opt = getOptimizedArtworkUrl(raw, 300);
    if (!opt || opt.startsWith('data:') || seen.has(opt)) continue;
    seen.add(opt);
    const existing = WARM_IMAGE_LRU.get(opt);
    if (existing) {
      WARM_IMAGE_LRU.delete(opt);
      WARM_IMAGE_LRU.set(opt, existing);
      continue;
    }
    queue.push(opt);
  }

  if (queue.length === 0) {
    return () => {};
  }

  let cancelled = false;
  let timerId: number | null = null;
  let cursor = 0;

  const pumpBatch = () => {
    timerId = null;
    if (cancelled || cursor >= queue.length) return;
    const end = Math.min(queue.length, cursor + 5);
    while (cursor < end) {
      const url = queue[cursor++];
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      if (typeof img.decode === 'function') {
        void img.decode().catch(() => {});
      }
      prefetchToCacheStorage(url);
      if (WARM_IMAGE_LRU.size >= MAX_WARM_CACHE) {
        const oldest = WARM_IMAGE_LRU.keys().next().value;
        if (oldest !== undefined) WARM_IMAGE_LRU.delete(oldest);
      }
      WARM_IMAGE_LRU.set(url, img);
    }
    if (cursor < queue.length && !cancelled) {
      timerId = window.setTimeout(pumpBatch, 28);
    }
  };

  timerId = window.setTimeout(pumpBatch, 16);
  return () => {
    cancelled = true;
    if (timerId !== null) {
      window.clearTimeout(timerId);
    }
  };
}
