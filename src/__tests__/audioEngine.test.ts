import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { PluginListenerHandle } from '@capacitor/core';
import type { Track } from '../types/music';
import {
  buildMediaProxyUrl,
  type LocalAudioNativePlugin,
  type VinylAudioNativePlugin,
} from '../audio/nativeBridge';
import { AudioEngine } from '../audio/audioEngine';

function decodeBase64UrlJson(encoded: string): Record<string, string> {
  const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(atob(padded)) as Record<string, string>;
}

class MockAudioElement {
  src = '';
  currentTime = 0;
  duration = 180;
  paused = true;
  preload = '';
  crossOrigin: string | null = null;
  playCalls = 0;
  pauseCalls = 0;
  private listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, cb: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }

  removeEventListener(type: string, cb: () => void): void {
    this.listeners.get(type)?.delete(cb);
  }

  emit(type: string): void {
    this.listeners.get(type)?.forEach((cb) => cb());
  }

  async play(): Promise<void> {
    this.playCalls += 1;
    this.paused = false;
    this.emit('play');
  }

  pause(): void {
    this.pauseCalls += 1;
    this.paused = true;
    this.emit('pause');
  }

  load(): void {
    // no-op mock
  }
}

function createBaseTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    title: 'Midnight Vinyl',
    artist: 'Nocturne Band',
    album: 'Warm Grooves',
    artwork: 'https://img.example.com/cover.jpg',
    duration: 215,
    platform: 'demo',
    url: 'https://cdn.example.com/audio/midnight.mp3',
    ...overrides,
  };
}

function createMockNativePlugins() {
  const listeners = new Map<string, Set<(data?: unknown) => void>>();

  const vinylAudio: VinylAudioNativePlugin = {
    play: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    seek: vi.fn(async () => undefined),
    setOrientationLock: vi.fn(async () => undefined),
    setKeepScreenOn: vi.fn(async () => ({ active: true })),
    playStartupHaptics: vi.fn(async () => undefined),
    cancelStartupHaptics: vi.fn(async () => undefined),
    syncPlaybackContext: vi.fn(async () => undefined),
    getState: vi.fn(async () => ({ isPlaying: false, currentTime: 0, duration: 0 })),
    addListener: vi.fn(
      async (
        eventName: string,
        listenerFunc: (data?: unknown) => void,
      ): Promise<PluginListenerHandle> => {
        let set = listeners.get(eventName);
        if (!set) {
          set = new Set();
          listeners.set(eventName, set);
        }
        set.add(listenerFunc);
        return {
          remove: async () => {
            set?.delete(listenerFunc);
          },
        };
      },
    ) as VinylAudioNativePlugin['addListener'],
  };

  const localAudio: LocalAudioNativePlugin = {
    scanMediaStore: vi.fn(async () => ({
      granted: true,
      tracks: [
        createBaseTrack({
          id: 'local-42',
          platform: 'local',
          localUri: 'content://media/external/audio/media/42',
          url: 'content://media/external/audio/media/42',
        }),
      ],
    })),
  };

  const emit = (eventName: string, data?: unknown) => {
    listeners.get(eventName)?.forEach((cb) => cb(data));
  };

  return { vinylAudio, localAudio, emit };
}

describe('buildMediaProxyUrl', () => {
  it('encodes sanitized allowed headers as base64url JSON and strips forbidden/non-ASCII values', () => {
    const target = 'https://cdn.example.com/stream.mp3?token=abc&sig=123';
    const proxied = buildMediaProxyUrl(target, {
      Referer: 'https://music.example.com/',
      'User-Agent': 'VinylStage/1.0\r\n中文Agent',
      Cookie: 'sid=xyz_123',
      Host: 'evil.example.com',
      'X-Custom-Blocked': 'nope',
      'Transfer-Encoding': 'chunked',
    });

    expect(proxied.startsWith('/api/media-proxy?')).toBe(true);
    const parsed = new URL(proxied, 'http://127.0.0.1');
    expect(parsed.pathname).toBe('/api/media-proxy');
    expect(parsed.searchParams.get('url')).toBe(target);

    const encodedHeaders = parsed.searchParams.get('headers');
    expect(encodedHeaders).toBeTruthy();
    expect(encodedHeaders).not.toMatch(/[+/=]/);

    const decoded = decodeBase64UrlJson(encodedHeaders!);
    expect(decoded).toEqual({
      Referer: 'https://music.example.com/',
      'User-Agent': 'VinylStage/1.0 Agent',
      Cookie: 'sid=xyz_123',
    });
  });

  it('omits headers query param when no valid allowed headers remain', () => {
    const target = 'https://cdn.example.com/plain.mp3';
    const proxied = buildMediaProxyUrl(target, {
      Host: 'blocked.example.com',
      'X-Other': 'ignored',
      Referer: '中文\r\n',
    });

    const parsed = new URL(proxied, 'http://127.0.0.1');
    expect(parsed.searchParams.get('url')).toBe(target);
    expect(parsed.searchParams.has('headers')).toBe(false);
  });
});

describe('AudioEngine (Web adapter)', () => {
  let mockAudio: MockAudioElement;
  let originalCreateObjectURL: typeof URL.createObjectURL | undefined;

  beforeEach(() => {
    mockAudio = new MockAudioElement();
    originalCreateObjectURL = URL.createObjectURL;
  });

  afterEach(() => {
    if (originalCreateObjectURL) {
      URL.createObjectURL = originalCreateObjectURL;
    }
    vi.restoreAllMocks();
  });

  it('routes HTTP tracks with custom headers through /api/media-proxy', async () => {
    const engine = new AudioEngine({
      isNative: () => false,
      createAudio: () => mockAudio as unknown as HTMLAudioElement,
    });

    const track = createBaseTrack({
      headers: { Referer: 'https://origin.example.com/' },
    });

    await engine.loadAndPlay(track, {
      url: 'https://stream.example.com/track.m4a',
      quality: 'super',
      userAgent: 'CustomUA/2.0',
      headers: { Cookie: 'auth=1' },
    });

    expect(mockAudio.src.startsWith('/api/media-proxy?')).toBe(true);
    const parsed = new URL(mockAudio.src, 'http://127.0.0.1');
    expect(parsed.searchParams.get('url')).toBe('https://stream.example.com/track.m4a');
    const decoded = decodeBase64UrlJson(parsed.searchParams.get('headers')!);
    expect(decoded).toEqual({
      Referer: 'https://origin.example.com/',
      Cookie: 'auth=1',
      'User-Agent': 'CustomUA/2.0',
    });
    expect(mockAudio.playCalls).toBe(1);
  });

  it('uses direct URL for data:audio/wav or HTTP tracks without custom headers', async () => {
    const engine = new AudioEngine({
      isNative: () => false,
      createAudio: () => mockAudio as unknown as HTMLAudioElement,
    });

    const wavUri = 'data:audio/wav;base64,UklGRg==';
    await engine.loadAndPlay(createBaseTrack({ url: wavUri, headers: { Referer: 'https://ignored' } }));
    expect(mockAudio.src).toBe(wavUri);

    const directUrl = 'https://cdn.example.com/open.mp3';
    await engine.loadAndPlay(createBaseTrack({ url: directUrl, headers: undefined }));
    expect(mockAudio.src).toBe(directUrl);
  });

  it('emits stateChange, timeUpdate, ended, and seeks safely on Web', async () => {
    const engine = new AudioEngine({
      isNative: () => false,
      createAudio: () => mockAudio as unknown as HTMLAudioElement,
    });

    const states: boolean[] = [];
    const updates: Array<{ currentTime: number; duration: number }> = [];
    const ended = vi.fn();

    const offState = engine.onStateChange((v) => states.push(v));
    const offTime = engine.onTimeUpdate((p) => updates.push(p));
    const offEnd = engine.onEnded(ended);

    await engine.loadAndPlay(createBaseTrack());
    expect(states).toEqual([true]);

    mockAudio.currentTime = 42.5;
    mockAudio.duration = 200;
    mockAudio.emit('timeupdate');
    expect(updates[updates.length - 1]).toEqual({ currentTime: 42.5, duration: 200 });

    await engine.seek(999);
    expect(mockAudio.currentTime).toBe(200);

    await engine.seek(-5);
    expect(mockAudio.currentTime).toBe(0);

    await engine.pause();
    expect(states).toEqual([true, false]);

    mockAudio.emit('ended');
    expect(ended).toHaveBeenCalledTimes(1);

    offState();
    offTime();
    offEnd();
    mockAudio.emit('ended');
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('importLocalWebFiles creates object URL tracks and pairs same-basename .lrc files', async () => {
    let counter = 0;
    URL.createObjectURL = vi.fn(() => `blob:vinylstage/${++counter}`);

    const engine = new AudioEngine({
      isNative: () => false,
      createAudio: () => mockAudio as unknown as HTMLAudioElement,
    });

    const audioFile = new File(['fake-mp3-bytes'], 'City Nights - Blue Train.mp3', {
      type: 'audio/mpeg',
    });
    const flacFile = new File(['fake-flac-bytes'], 'SoloTrack.flac', {
      type: 'audio/flac',
    });
    const lrcFile = new File(
      ['[00:01.00]Walking under neon rain'],
      'city nights - blue train.LRC',
      { type: 'text/plain' },
    );

    const tracks = await engine.importLocalWebFiles([audioFile, flacFile, lrcFile]);
    expect(tracks).toHaveLength(2);

    const paired = tracks.find((t) => t.title === 'Blue Train');
    expect(paired).toBeDefined();
    expect(paired?.artist).toBe('City Nights');
    expect(paired?.platform).toBe('local');
    expect(paired?.url).toBe('blob:vinylstage/1');
    expect(paired?.localUri).toBe('blob:vinylstage/1');
    expect(paired?.rawLrc).toBe('[00:01.00]Walking under neon rain');

    const solo = tracks.find((t) => t.title === 'SoloTrack');
    expect(solo).toBeDefined();
    expect(solo?.artist).toBe('本地音乐');
    expect(solo?.rawLrc).toBeUndefined();
  });

  it('scanLocalAudio returns empty granted result on Web', async () => {
    const engine = new AudioEngine({
      isNative: () => false,
      createAudio: () => mockAudio as unknown as HTMLAudioElement,
    });
    await expect(engine.scanLocalAudio()).resolves.toEqual({ tracks: [], granted: true });
  });
});

describe('AudioEngine (Native Android adapter)', () => {
  it('delegates playback, seek, orientation lock, scanLocalAudio, and events to Capacitor plugins', async () => {
    const { vinylAudio, localAudio, emit } = createMockNativePlugins();
    const engine = new AudioEngine({
      isNative: () => true,
      vinylAudio,
      localAudio,
    });

    const states: boolean[] = [];
    const updates: Array<{ currentTime: number; duration: number }> = [];
    const errors: string[] = [];
    const ended = vi.fn();

    engine.onStateChange((v) => states.push(v));
    engine.onTimeUpdate((p) => updates.push(p));
    engine.onError((msg) => errors.push(msg));
    engine.onEnded(ended);

    const track = createBaseTrack({
      headers: { Referer: 'https://native.example.com/' },
    });

    await engine.loadAndPlay(track, {
      url: 'https://cdn.example.com/hls/master.m3u8',
      quality: 'super',
      headers: { Cookie: 's=abc' },
    });

    expect(vinylAudio.play).toHaveBeenCalledWith({
      trackId: track.id,
      url: 'https://cdn.example.com/hls/master.m3u8',
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: track.artwork,
      headers: {
        Referer: 'https://native.example.com/',
        Cookie: 's=abc',
      },
    });

    await engine.pause();
    expect(vinylAudio.pause).toHaveBeenCalledTimes(1);

    await engine.play();
    expect(vinylAudio.resume).toHaveBeenCalledTimes(1);

    await engine.seek(65.2);
    expect(vinylAudio.seek).toHaveBeenCalledWith({ positionSec: 65.2 });

    await engine.setOrientationLock(true);
    expect(vinylAudio.setOrientationLock).toHaveBeenCalledWith({ locked: true });

    const scanned = await engine.scanLocalAudio();
    expect(localAudio.scanMediaStore).toHaveBeenCalledTimes(1);
    expect(scanned.granted).toBe(true);
    expect(scanned.tracks).toHaveLength(1);

    emit('stateChange', { isPlaying: true });
    emit('timeUpdate', { currentTime: 12.5, duration: 215 });
    emit('ended');
    emit('error', { message: 'Stream unavailable' });

    expect(states).toEqual([true, false, false]);
    expect(updates).toEqual([{ currentTime: 12.5, duration: 215 }]);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(errors).toEqual(['Stream unavailable']);

    await engine.setKeepScreenOn(true);
    expect(vinylAudio.setKeepScreenOn).toHaveBeenCalledWith({ enabled: true });
    await engine.setKeepScreenOn(false);
    expect(vinylAudio.setKeepScreenOn).toHaveBeenCalledWith({ enabled: false });

    const trackEvents: Array<{ trackId: string; queueIndex: number }> = [];
    engine.onTrackChanged((ev) => trackEvents.push(ev));
    const qTrack = createBaseTrack({
      id: 'qq:001Qu4I30eVFYb',
      platform: 'qq',
      url: undefined,
      rawPluginItem: { songmid: '001Qu4I30eVFYb' },
    });
    const resolvedCache = new Map([
      ['qq:001Qu4I30eVFYb', { url: 'https://ws.stream.qqmusic.qq.com/x.m4a' }],
    ]);
    await engine.syncPlaybackContext({
      queue: [track, qTrack],
      queueIndex: 0,
      playMode: 'shuffle',
      quality: 'super',
      cookies: { qq: 'uin=100; qm_keyst=abc' },
      resolvedMedia: resolvedCache,
    });
    expect(vinylAudio.syncPlaybackContext).toHaveBeenCalledWith({
      queue: [
        expect.objectContaining({ id: track.id, directUrl: track.url }),
        expect.objectContaining({
          id: 'qq:001Qu4I30eVFYb',
          songmid: '001Qu4I30eVFYb',
          directUrl: 'https://ws.stream.qqmusic.qq.com/x.m4a',
        }),
      ],
      queueIndex: 0,
      playMode: 'shuffle',
      quality: 'super',
      cookies: { qq: 'uin=100; qm_keyst=abc' },
    });

    emit('trackChanged', { trackId: 'qq:001Qu4I30eVFYb', queueIndex: 1 });
    expect(trackEvents).toEqual([{ trackId: 'qq:001Qu4I30eVFYb', queueIndex: 1 }]);
  });

  it('acquires and releases navigator.wakeLock cleanly on Web when setKeepScreenOn toggles', async () => {
    const releaseMock = vi.fn(async () => undefined);
    const requestMock = vi.fn<() => Promise<{ release: () => Promise<void> }>>(async () => ({
      release: releaseMock,
    }));
    const origWakeLock = (navigator as { wakeLock?: unknown }).wakeLock;
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: requestMock },
      configurable: true,
    });

    try {
      const engine = new AudioEngine({
        isNative: () => false,
        createAudio: () => new MockAudioElement() as unknown as HTMLAudioElement,
      });

      await engine.setKeepScreenOn(true);
      expect(requestMock).toHaveBeenCalledWith('screen');

      await engine.setKeepScreenOn(false);
      expect(releaseMock).toHaveBeenCalledTimes(1);

      // Rapid toggle true -> false while wakeLock.request is still pending releases late sentinel cleanly
      let resolvePending!: (s: { release: () => Promise<void> }) => void;
      const pendingRelease = vi.fn(async () => undefined);
      requestMock.mockImplementationOnce(
        () =>
          new Promise<{ release: () => Promise<void> }>((resolve) => {
            resolvePending = resolve;
          }),
      );
      const enablePromise = engine.setKeepScreenOn(true);
      await engine.setKeepScreenOn(false);
      resolvePending({ release: pendingRelease });
      await enablePromise;
      expect(pendingRelease).toHaveBeenCalledTimes(1);

      engine.dispose();
    } finally {
      Object.defineProperty(navigator, 'wakeLock', {
        value: origWakeLock,
        configurable: true,
      });
    }
  });

  it('routes stalledMessage from native ended event to onError without triggering onEnded', async () => {
    const { vinylAudio, localAudio, emit } = createMockNativePlugins();
    const engine = new AudioEngine({
      isNative: () => true,
      vinylAudio,
      localAudio,
    });

    const track = createBaseTrack();
    await engine.loadAndPlay(track);

    const endedSpy = vi.fn();
    const errorSpy = vi.fn();
    const offEnded = engine.onEnded(endedSpy);
    const offError = engine.onError(errorSpy);

    emit('ended', { stalledMessage: '后台播放连续异常，请检查网络或重新登录音源' });
    expect(endedSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('后台播放连续异常，请检查网络或重新登录音源');

    emit('ended', {});
    expect(endedSpy).toHaveBeenCalledTimes(1);

    offEnded();
    offError();
    engine.dispose();
  });
});
