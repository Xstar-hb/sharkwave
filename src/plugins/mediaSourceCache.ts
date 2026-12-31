import type { AudioQuality } from '../types/music';

/**
 * Cross-module cache for resolved (temporary) media URLs. Each entry records the
 * acquisition time, a validity window, the resolved quality, the source that
 * produced it, and the account context it was resolved under. Reads are only
 * valid when every recorded dimension still matches, so a URL never survives a
 * track switch, account switch, quality change, or source reload.
 *
 * Credential-bearing headers (Cookie/Authorization) are stripped on write so the
 * temporary-address cache never becomes a place that forwards account credentials
 * to the native playback queue or the media proxy.
 */

export const RESOLVED_MEDIA_TTL_MS = 30 * 60 * 1000;

const CREDENTIAL_HEADER_NAMES = new Set([
  'cookie',
  'set-cookie',
  'authorization',
  'proxy-authorization',
]);

export interface ResolvedMediaEntry {
  url: string;
  headers?: Record<string, string>;
  /** The quality the caller requested (used for dedup and snapshot filtering). */
  quality: AudioQuality;
  /** The quality actually returned after fallback; may be lower than `quality`. */
  resolvedQuality: AudioQuality;
  source: string;
  /** Undefined means the entry is account-agnostic (plugin-resolved). */
  accountKey?: string;
  acquiredAt: number;
  expiresAt: number;
}

export interface ResolvedMediaReadContext {
  accountKey?: string;
  quality?: AudioQuality;
  source?: string;
}

export interface ResolvedMediaSnapshotEntry {
  url: string;
  headers?: Record<string, string>;
  quality: AudioQuality;
  resolvedQuality: AudioQuality;
  source: string;
  expiresAt: number;
}

/** Strips credential-bearing headers while preserving safe media headers. */
export function stripCredentialHeaders(
  headers?: Record<string, string>,
): Record<string, string> | undefined {
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (CREDENTIAL_HEADER_NAMES.has(name.toLowerCase())) {
      continue;
    }
    out[name] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

type AccountFingerprintEntry = {
  cookie?: string;
  token?: string;
  authStatus?: string;
  canPlayFormalTracks?: boolean;
};

export type AccountFingerprintInput = Partial<Record<'netease' | 'qq' | 'kugou', AccountFingerprintEntry>>;

/**
 * Stable fingerprint of the cloud-account session. It changes when any platform
 * credential or playback permission changes, invalidating account-bound media without
 * ever storing the raw credential itself.
 */
export function accountFingerprint(accounts: AccountFingerprintInput): string {
  const parts = ['netease', 'qq', 'kugou'].map((platform) => {
    const acc = accounts[platform as 'netease' | 'qq' | 'kugou'];
    const credential = acc?.cookie || acc?.token || '';
    return JSON.stringify([platform, credential, acc?.authStatus, acc?.canPlayFormalTracks]);
  });
  return hashString(parts.join('|'));
}

export class ResolvedMediaCache {
  private readonly entries = new Map<string, ResolvedMediaEntry>();
  private readonly clock: () => number;

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  set(trackId: string, entry: ResolvedMediaEntry): void {
    this.entries.set(trackId, entry);
  }

  has(trackId: string): boolean {
    return this.entries.has(trackId);
  }

  get size(): number {
    return this.entries.size;
  }

  peek(trackId: string): ResolvedMediaEntry | undefined {
    return this.entries.get(trackId);
  }

  get(trackId: string, ctx: ResolvedMediaReadContext = {}): ResolvedMediaEntry | undefined {
    const entry = this.entries.get(trackId);
    if (!entry || !this.isValid(entry, ctx)) {
      return undefined;
    }
    return entry;
  }

  isValid(entry: ResolvedMediaEntry, ctx: ResolvedMediaReadContext, now = this.clock()): boolean {
    if (now >= entry.expiresAt) {
      return false;
    }
    if (entry.accountKey !== undefined && entry.accountKey !== ctx.accountKey) {
      return false;
    }
    if (ctx.quality !== undefined && entry.quality !== ctx.quality) {
      return false;
    }
    if (ctx.source !== undefined && entry.source !== ctx.source) {
      return false;
    }
    return true;
  }

  invalidate(trackId: string): void {
    this.entries.delete(trackId);
  }

  clear(): void {
    this.entries.clear();
  }

  pruneExpired(now = this.clock()): number {
    let removed = 0;
    for (const [id, entry] of this.entries) {
      if (now >= entry.expiresAt) {
        this.entries.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  toSnapshot(
    ctx: ResolvedMediaReadContext = {},
    now = this.clock(),
  ): Map<string, ResolvedMediaSnapshotEntry> {
    const out = new Map<string, ResolvedMediaSnapshotEntry>();
    for (const [id, entry] of this.entries) {
      if (this.isValid(entry, ctx, now)) {
        out.set(id, {
          url: entry.url,
          headers: entry.headers,
          quality: entry.quality,
          resolvedQuality: entry.resolvedQuality,
          source: entry.source,
          expiresAt: entry.expiresAt,
        });
      }
    }
    return out;
  }
}
