import { useEffect, useState } from 'react';
import { getVerifiedArtworkSrc, markVerifiedArtworkSrc } from './artworkDeckCache';
import { fetchCorsFreeArtworkDataUrl } from './artworkPixels';
import { getOptimizedArtworkUrl } from './artworkUrl';

function isJsdomEnv(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
}

/**
 * Offscreen-loads and completely decodes an image URL before returning it.
 * Never attaches an incomplete streaming JPEG to a visible DOM `<img>`, preventing
 * Chromium / Android WebView from rendering half-loaded covers with a black bottom half.
 */
function decodeCompleteImage(src: string, timeoutMs: number): Promise<string | null> {
  if (!src || typeof Image === 'undefined') return Promise.resolve(null);
  const cached = getVerifiedArtworkSrc(src);
  if (cached) return Promise.resolve(cached);

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (ok && img.naturalWidth > 0 && img.naturalHeight > 0) {
        markVerifiedArtworkSrc(src, src);
        resolve(src);
      } else {
        resolve(null);
      }
    };

    const timer = window.setTimeout(() => {
      // Cancel stalled WebView socket so it doesn't stay wedged half-open
      try {
        img.src = '';
      } catch {
        // ignore
      }
      finish(false);
    }, timeoutMs);

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => finish(true))
          .catch(() => finish(false));
      } else {
        finish(true);
      }
    };
    img.onerror = () => finish(false);
    img.src = src;
  });
}

async function resolveVerifiedTier(
  rawUrl: string,
  targetSize: number,
  timeoutMs: number,
  decodeInline: boolean,
): Promise<string | null> {
  const optUrl = getOptimizedArtworkUrl(rawUrl, targetSize);
  if (!optUrl) return null;
  if (optUrl.startsWith('data:') || optUrl.startsWith('blob:')) {
    return decodeInline ? decodeCompleteImage(optUrl, timeoutMs) : optUrl;
  }

  const existing = getVerifiedArtworkSrc(optUrl);
  if (existing) return existing;

  const direct = await decodeCompleteImage(optUrl, timeoutMs);
  if (direct) return direct;

  // Fallback to native Capacitor OkHttp / proxy Base64 fetch when WebView CDN socket stalls
  const nativeDataUrl = await fetchCorsFreeArtworkDataUrl(rawUrl, targetSize);
  if (!nativeDataUrl) return null;
  const decodedNative = await decodeCompleteImage(nativeDataUrl, 2400);
  if (decodedNative) {
    markVerifiedArtworkSrc(optUrl, nativeDataUrl);
    return nativeDataUrl;
  }
  return null;
}

/**
 * Progressive, stall-proof cover hook:
 *   1. Immediately displays already-verified 600px or 300px cached cover at 0ms.
 *   2. Otherwise atomically decodes the warm 300px thumbnail offscreen first (with native HTTP
 *      fallback if the CDN socket stalls), then seamlessly upgrades to 600px HD once 100% decoded.
 */
export function useDecodedArtwork(
  rawArtworkUrl: string | undefined,
  preferHd = true,
  currentArtworkOnly = false,
): string {
  const trimmed = rawArtworkUrl?.trim() || '';
  const thumbUrl = getOptimizedArtworkUrl(trimmed, 300);
  const hdUrl = preferHd ? getOptimizedArtworkUrl(trimmed, 600) : thumbUrl;

  const getInitialSync = (): string => {
    if (!trimmed) return '';
    if (isJsdomEnv() || (!currentArtworkOnly && /^(data|blob):/.test(trimmed))) {
      return preferHd ? hdUrl : thumbUrl;
    }
    return getVerifiedArtworkSrc(hdUrl) ?? getVerifiedArtworkSrc(thumbUrl) ?? '';
  };

  const [artwork, setArtwork] = useState(() => ({ key: trimmed, src: getInitialSync() }));

  useEffect(() => {
    const setSafeSrc = (src: string) => setArtwork({ key: trimmed, src });
    if (!trimmed) {
      setSafeSrc('');
      return;
    }
    if (isJsdomEnv() || (!currentArtworkOnly && /^(data|blob):/.test(trimmed))) {
      setSafeSrc(preferHd ? hdUrl : thumbUrl);
      return;
    }

    const cachedHd = getVerifiedArtworkSrc(hdUrl);
    if (cachedHd) {
      setSafeSrc(cachedHd);
      return;
    }
    const cachedThumb = getVerifiedArtworkSrc(thumbUrl);
    if (cachedThumb) {
      setSafeSrc(cachedThumb);
    }

    let cancelled = false;

    void (async () => {
      // Stage 1: ensure instant 300px base is 100% decoded (hits CoverFlow cache in ~2ms)
      let hasThumb = Boolean(cachedThumb);
      if (!hasThumb) {
        const resolvedThumb = await resolveVerifiedTier(trimmed, 300, 2200, currentArtworkOnly);
        if (cancelled) return;
        if (resolvedThumb) {
          hasThumb = true;
          setSafeSrc(resolvedThumb);
        }
      }

      // Stage 2: upgrade to 600px HD only after 100% offscreen decode succeeds
      if (preferHd && hdUrl !== thumbUrl) {
        const resolvedHd = await resolveVerifiedTier(trimmed, 600, 3400, currentArtworkOnly);
        if (!cancelled && resolvedHd) {
          setSafeSrc(resolvedHd);
        } else if (!cancelled && !hasThumb) {
          setSafeSrc('');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentArtworkOnly, hdUrl, preferHd, thumbUrl, trimmed]);

  return currentArtworkOnly && artwork.key !== trimmed ? getInitialSync() : artwork.src;
}
