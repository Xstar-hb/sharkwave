import { isValidHttpUrl } from '../lib/proxyUtils';

interface StreamAvailability {
  url?: string;
  isTrial?: boolean;
  isPreview?: boolean;
  expiresAt?: number;
}

export function streamExpiry(stream: StreamAvailability): number | undefined {
  const normalize = (value: number) => value >= 1e9 && value < 1e10 ? value * 1000 : value;
  let expiry = stream.expiresAt === undefined ? undefined : normalize(stream.expiresAt);
  if (!stream.url || !isValidHttpUrl(stream.url)) return expiry;
  for (const [key, value] of new URL(stream.url).searchParams) {
    if (!/^(exp|expires)$/i.test(key) || !/^(\d{10}|\d{13})$/.test(value)) continue;
    const urlExpiry = normalize(Number(value));
    expiry = expiry === undefined ? urlExpiry : Math.min(expiry, urlExpiry);
  }
  return expiry;
}

export function isFullStream<T extends StreamAvailability>(
  stream: T | null | undefined,
): stream is T & { url: string } {
  if (!stream?.url || !isValidHttpUrl(stream.url) || stream.isTrial || stream.isPreview) return false;
  const expiry = streamExpiry(stream);
  return expiry === undefined || (Number.isFinite(expiry) && expiry > Date.now());
}
