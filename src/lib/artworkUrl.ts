/**
 * Returns a GPU-friendly sized thumbnail URL for known music platform CDNs
 * so Android WebView doesn't decode 2000px-3000px album covers into VRAM
 * for 160px CoverFlow / AlbumWall tiles (preventing compositor tile eviction & flicker).
 */
export function getOptimizedArtworkUrl(url: string | undefined, size = 360): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  // NetEase Cloud Music CDN (p1/p2/p3/p4.music.126.net) natively supports ?param=WxH
  if (/^https?:\/\/[^/]*\.music\.12[67]\.net\//i.test(trimmed)) {
    const existing = /([?&]param=)(\d+)y(\d+)/i.exec(trimmed);
    if (existing) {
      const w = Number.parseInt(existing[2], 10);
      const h = Number.parseInt(existing[3], 10);
      if (Math.max(w, h) <= size) {
        return trimmed;
      }
      return trimmed.replace(/([?&]param=)\d+y\d+/i, `$1${size}y${size}`);
    }
    const sep = trimmed.includes('?') ? '&' : '?';
    return `${trimmed}${sep}param=${size}y${size}`;
  }

  // QQ Music CDN (y.gtimg.cn / y.qq.com) supports T002R300x300M000 vs T002R800x800M000
  if (/^https?:\/\/y\.(?:gtimg|qq)\.(?:cn|com)\//i.test(trimmed)) {
    const qqSize = size <= 160 ? '150x150' : size <= 360 ? '300x300' : '500x500';
    return trimmed.replace(/T002R\d+x\d+/i, `T002R${qqSize}`);
  }

  return trimmed;
}
