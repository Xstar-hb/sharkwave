import { describe, expect, it } from 'vitest';
import {
  ResolvedMediaCache,
  RESOLVED_MEDIA_TTL_MS,
  accountFingerprint,
  stripCredentialHeaders,
  type ResolvedMediaEntry,
} from '../plugins/mediaSourceCache';

function entry(overrides: Partial<ResolvedMediaEntry> = {}): ResolvedMediaEntry {
  const now = 1_000_000;
  return {
    url: 'https://cdn.example.com/stream.mp3',
    headers: { Referer: 'https://music.example.com/', 'User-Agent': 'Test/1.0' },
    quality: 'high',
    resolvedQuality: 'high',
    source: 'plugin-x',
    accountKey: undefined,
    acquiredAt: now,
    expiresAt: now + RESOLVED_MEDIA_TTL_MS,
    ...overrides,
  };
}

describe('stripCredentialHeaders', () => {
  it('removes cookie/authorization while keeping safe media headers', () => {
    expect(
      stripCredentialHeaders({
        Referer: 'https://music.example.com/',
        Cookie: 'MUSIC_U=secret',
        'Set-Cookie': 'sid=1',
        Authorization: 'Bearer token',
        'Proxy-Authorization': 'Basic abc',
      }),
    ).toEqual({ Referer: 'https://music.example.com/' });
  });

  it('returns undefined when nothing remains', () => {
    expect(stripCredentialHeaders({ Cookie: 'a=b' })).toBeUndefined();
    expect(stripCredentialHeaders(undefined)).toBeUndefined();
  });
});

describe('accountFingerprint', () => {
  it('changes when any platform credential changes and ignores credential shape', () => {
    const a = accountFingerprint({ netease: { cookie: 'c1' }, qq: { cookie: 'q1' } });
    const b = accountFingerprint({ netease: { cookie: 'c1' }, qq: { cookie: 'q2' } });
    const c = accountFingerprint({ netease: { cookie: 'c1' }, qq: { cookie: 'q1' } });
    expect(a).not.toBe(b);
    expect(a).toBe(c);
  });

  it('is stable and includes kugou token', () => {
    const withToken = accountFingerprint({ kugou: { token: 'tok-1' } });
    const without = accountFingerprint({ kugou: {} });
    expect(withToken).not.toBe(without);
  });

  it('invalidates cached account media if playback permission changes while the cookie stays the same', () => {
    const qq = { cookie: 'fixture', authStatus: 'authenticated', canPlayFormalTracks: true };
    const original = accountFingerprint({ qq });
    expect(accountFingerprint({ qq: { ...qq, canPlayFormalTracks: false } })).not.toBe(original);
    expect(accountFingerprint({ qq: { ...qq, authStatus: 'expired' } })).not.toBe(original);
  });
});

describe('ResolvedMediaCache', () => {
  it('is invalidated by TTL, quality, source, and account context independently', () => {
    let now = 1_000_000;
    const cache = new ResolvedMediaCache(() => now);
    cache.set('t1', entry({ accountKey: 'acctA', quality: 'high', source: 'srcA' }));

    // Valid read.
    expect(
      cache.get('t1', { accountKey: 'acctA', quality: 'high', source: 'srcA' })?.url,
    ).toBe('https://cdn.example.com/stream.mp3');

    // Account mismatch.
    expect(cache.get('t1', { accountKey: 'acctB', quality: 'high', source: 'srcA' })).toBeUndefined();
    // Quality mismatch.
    expect(cache.get('t1', { accountKey: 'acctA', quality: 'super', source: 'srcA' })).toBeUndefined();
    // Source mismatch.
    expect(cache.get('t1', { accountKey: 'acctA', quality: 'high', source: 'srcB' })).toBeUndefined();

    // Expiry.
    now = 1_000_000 + RESOLVED_MEDIA_TTL_MS;
    expect(cache.get('t1', { accountKey: 'acctA', quality: 'high', source: 'srcA' })).toBeUndefined();
  });

  it('treats undefined accountKey as account-agnostic', () => {
    let now = 5_000;
    const cache = new ResolvedMediaCache(() => now);
    cache.set('p1', entry({ accountKey: undefined }));
    expect(cache.get('p1', { accountKey: 'acctA' })?.url).toBe('https://cdn.example.com/stream.mp3');
    expect(cache.get('p1', { accountKey: 'acctB' })?.url).toBe('https://cdn.example.com/stream.mp3');
  });

  it('toSnapshot only emits entries matching the read context', () => {
    let now = 10_000;
    const cache = new ResolvedMediaCache(() => now);
    cache.set('cloud', entry({ accountKey: 'acctA', quality: 'high', source: 'netease' }));
    cache.set('plugin', entry({ accountKey: undefined, quality: 'high', source: 'plugin-x' }));
    cache.set('expired', entry({
      accountKey: 'acctA',
      quality: 'high',
      source: 'qq',
      acquiredAt: 0,
      expiresAt: 1,
    }));

    const snapshot = cache.toSnapshot({ accountKey: 'acctA', quality: 'high' });
    expect(snapshot.has('cloud')).toBe(true);
    expect(snapshot.has('plugin')).toBe(true);
    expect(snapshot.has('expired')).toBe(false);

    const switched = cache.toSnapshot({ accountKey: 'acctB', quality: 'high' });
    expect(switched.has('cloud')).toBe(false);
    expect(switched.has('plugin')).toBe(true);
  });

  it('pruneExpired removes only expired entries and reports the count', () => {
    let now = 1000;
    const cache = new ResolvedMediaCache(() => now);
    cache.set('a', entry({ expiresAt: 500 }));
    cache.set('b', entry({ expiresAt: 5000 }));
    expect(cache.pruneExpired()).toBe(1);
    expect(cache.has('a')).toBe(false);
    expect(cache.has('b')).toBe(true);
  });

  it('invalidate and clear remove entries', () => {
    const cache = new ResolvedMediaCache();
    cache.set('a', entry());
    cache.set('b', entry());
    cache.invalidate('a');
    expect(cache.has('a')).toBe(false);
    expect(cache.size).toBe(1);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
