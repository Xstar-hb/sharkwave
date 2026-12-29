import { getOptimizedArtworkUrl } from './artworkUrl';

const FALLBACK_SVG_CACHE = new Map<string, string>();
const MAX_FALLBACK_CACHE = 80;

const WARM_IMAGE_LRU = new Map<string, HTMLImageElement>();
const MAX_WARM_CACHE = 160;

/** URLs verified 100% loaded & decoded (maps requested URL -> safe displayable URL or dataURI) */
const VERIFIED_ARTWORK_SRC = new Map<string, string>();
const MAX_VERIFIED_CACHE = 240;

export function getVerifiedArtworkSrc(url: string | undefined): string | null {
  if (!url) return null;
  return VERIFIED_ARTWORK_SRC.get(url) ?? null;
}

export function markVerifiedArtworkSrc(keyUrl: string, resolvedSrc: string): void {
  if (!keyUrl || !resolvedSrc) return;
  if (VERIFIED_ARTWORK_SRC.size >= MAX_VERIFIED_CACHE) {
    const oldest = VERIFIED_ARTWORK_SRC.keys().next().value;
    if (oldest !== undefined) VERIFIED_ARTWORK_SRC.delete(oldest);
  }
  VERIFIED_ARTWORK_SRC.set(keyUrl, resolvedSrc);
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
 * Gently pre-warms nearby 300px thumbnails expanding outward from `centerIndex`
 * with strictly bounded concurrency (max 2 inflight sockets, max 24 nearby cards).
 *
 * Prevents flooding Android WebView's 6-socket-per-host pool on 90+ album libraries,
 * eliminating half-black progressive JPEG scanline stalls during active playback.
 */
export function warmDeckArtworks(
  rawUrls: Array<string | undefined>,
  centerIndex = 0,
): () => void {
  if (typeof Image === 'undefined' || rawUrls.length === 0) {
    return () => {};
  }

  const orderedRaw: Array<string | undefined> = [];
  const total = rawUrls.length;
  const safeCenter = Math.max(0, Math.min(total - 1, Math.floor(centerIndex) || 0));
  orderedRaw.push(rawUrls[safeCenter]);
  for (let offset = 1; offset < total && orderedRaw.length < 28; offset += 1) {
    const right = (safeCenter + offset) % total;
    const left = (safeCenter - offset + total) % total;
    orderedRaw.push(rawUrls[right]);
    if (left !== right && orderedRaw.length < 28) {
      orderedRaw.push(rawUrls[left]);
    }
  }

  const queue: string[] = [];
  const seen = new Set<string>();
  for (const raw of orderedRaw) {
    const opt = getOptimizedArtworkUrl(raw, 300);
    if (!opt || opt.startsWith('data:') || seen.has(opt)) continue;
    seen.add(opt);
    if (VERIFIED_ARTWORK_SRC.has(opt) || WARM_IMAGE_LRU.has(opt)) {
      const existing = WARM_IMAGE_LRU.get(opt);
      if (existing) {
        WARM_IMAGE_LRU.delete(opt);
        WARM_IMAGE_LRU.set(opt, existing);
      }
      continue;
    }
    queue.push(opt);
  }

  if (queue.length === 0) {
    return () => {};
  }

  let cancelled = false;
  let cursor = 0;
  let inflight = 0;
  const MAX_CONCURRENCY = 2;

  const pump = () => {
    if (cancelled) return;
    while (inflight < MAX_CONCURRENCY && cursor < queue.length) {
      const url = queue[cursor++];
      inflight += 1;
      const img = new Image();
      img.decoding = 'async';
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        inflight -= 1;
        if (ok && img.naturalWidth > 0) {
          markVerifiedArtworkSrc(url, url);
          if (WARM_IMAGE_LRU.size >= MAX_WARM_CACHE) {
            const oldest = WARM_IMAGE_LRU.keys().next().value;
            if (oldest !== undefined) WARM_IMAGE_LRU.delete(oldest);
          }
          WARM_IMAGE_LRU.set(url, img);
        }
        if (!cancelled) {
          pump();
        }
      };
      const timeoutId = window.setTimeout(() => finish(false), 3200);
      img.onload = () => {
        if (typeof img.decode === 'function') {
          img.decode().then(() => finish(true)).catch(() => finish(img.naturalWidth > 0));
        } else {
          finish(true);
        }
      };
      img.onerror = () => finish(false);
      img.src = url;
    }
  };

  const startTimer = window.setTimeout(pump, 32);
  return () => {
    cancelled = true;
    window.clearTimeout(startTimer);
  };
}
