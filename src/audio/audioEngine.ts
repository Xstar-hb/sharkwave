import type { PluginListenerHandle } from '@capacitor/core';
import { DEFAULT_AUDIO_EFFECTS, EQ_BAND_FREQUENCIES } from '../lib/audioEffects';
import { MEDIA_ALLOWED_HEADER_NAMES, sanitizeHeaders } from '../lib/proxyUtils';
import type { ResolvedMediaSource } from '../plugins/pluginSandbox';
import { isFullStream, streamExpiry } from '../plugins/streamAvailability';
import type { AudioEffectsConfig, AudioQuality, PlayMode, Track } from '../types/music';
import {
  LocalAudio,
  VinylAudio,
  buildMediaProxyUrl,
  isNativeAndroid,
  type LocalAudioNativePlugin,
  type VinylAudioNativePlugin,
  type VinylAudioNativeState,
} from './nativeBridge';

export interface TimeUpdatePayload {
  currentTime: number;
  duration: number;
}

export interface AudioEngineOptions {
  isNative?: () => boolean;
  vinylAudio?: VinylAudioNativePlugin;
  localAudio?: LocalAudioNativePlugin;
  createAudio?: () => HTMLAudioElement;
}

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.webm',
]);

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(0, idx) : filename;
}

function hashKey(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function parseTrackMetaFromName(baseName: string): { artist: string; title: string } {
  const cleaned = baseName.trim();
  const sepIdx = cleaned.indexOf(' - ');
  if (sepIdx > 0) {
    const artist = cleaned.slice(0, sepIdx).trim();
    const title = cleaned.slice(sepIdx + 3).trim();
    if (artist && title) {
      return { artist, title };
    }
  }
  return { artist: '本地音乐', title: cleaned || '未命名曲目' };
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file text'));
    reader.readAsText(file, 'utf-8');
  });
}

function mergeMediaHeaders(
  track: Track,
  resolved?: ResolvedMediaSource | null,
): Record<string, string> {
  const merged: Record<string, string> = {
    ...(track.headers ?? {}),
    ...(resolved?.headers ?? {}),
  };

  if (resolved?.userAgent && resolved.userAgent.trim()) {
    const hasUserAgent = Object.keys(merged).some(
      (key) => key.toLowerCase() === 'user-agent',
    );
    if (!hasUserAgent) {
      merged['User-Agent'] = resolved.userAgent.trim();
    }
  }

  return sanitizeHeaders(merged, { allowedNames: MEDIA_ALLOWED_HEADER_NAMES });
}

function getWebAudioErrorMessage(el: HTMLAudioElement): string {
  const code = el.error?.code;
  switch (code) {
    case 1:
      return '音频加载已中止';
    case 2:
      return '网络错误，音频流读取失败';
    case 3:
      return '音频解码失败';
    case 4:
      return '不支持的音频格式或音源无法访问';
    default:
      return '音频播放失败';
  }
}

export class AudioEngine {
  private readonly checkNative: () => boolean;
  private readonly vinylAudio: VinylAudioNativePlugin;
  private readonly localAudio: LocalAudioNativePlugin;
  private readonly createAudio: () => HTMLAudioElement;

  private audioEl: HTMLAudioElement | null = null;
  private audioEventCleanup: (() => void) | null = null;
  private currentWebSrc = '';
  private currentTrack: Track | null = null;
  private lastKnownDuration = 0;
  private acceptingPlaybackEvents = true;
  private playbackEpoch = 0;
  private lastHapticAt = 0;
  private tickAudioCtx: AudioContext | null = null;
  private tickClickBuffer: AudioBuffer | null = null;
  private audioEffects: AudioEffectsConfig = {
    ...DEFAULT_AUDIO_EFFECTS,
    eqBands: [...DEFAULT_AUDIO_EFFECTS.eqBands],
  };
  private webFadeTimer: number | null = null;
  private spectrumNode: AnalyserNode | null = null;
  private webFxCtx: AudioContext | null = null;
  private webFxSource: MediaElementAudioSourceNode | null = null;
  private webEqFilters: BiquadFilterNode[] = [];
  private webCompressor: DynamicsCompressorNode | null = null;
  private gravityHandle: PluginListenerHandle | null = null;
  private gravityOpEpoch = 0;
  private readonly gravityListeners = new Set<
    (tiltDeg: number, resetBaseline?: boolean) => void
  >();
  private keepScreenOnDesired = false;
  private wakeLockEpoch = 0;
  private webWakeLock: {
    release: () => Promise<void>;
    addEventListener?: (type: string, cb: () => void) => void;
  } | null = null;
  private wakeLockVisCleanup: (() => void) | null = null;

  private nativeListenersPromise: Promise<void> | null = null;
  private nativeHandles: PluginListenerHandle[] = [];

  private readonly timeListeners = new Set<(payload: TimeUpdatePayload) => void>();
  private readonly stateListeners = new Set<(isPlaying: boolean) => void>();
  private readonly endedListeners = new Set<() => void>();
  private readonly errorListeners = new Set<(message: string) => void>();
  private readonly trackChangedListeners = new Set<
    (payload: { trackId: string; queueIndex: number }) => void
  >();

  constructor(options: AudioEngineOptions = {}) {
    this.checkNative = options.isNative ?? isNativeAndroid;
    this.vinylAudio = options.vinylAudio ?? VinylAudio;
    this.localAudio = options.localAudio ?? LocalAudio;
    this.createAudio =
      options.createAudio ?? (() => new Audio());
  }

  private emitTime(payload: TimeUpdatePayload): void {
    const currentTime =
      Number.isFinite(payload.currentTime) && payload.currentTime >= 0
        ? payload.currentTime
        : 0;
    const duration =
      Number.isFinite(payload.duration) && payload.duration >= 0
        ? payload.duration
        : this.lastKnownDuration;
    if (duration > 0) {
      this.lastKnownDuration = duration;
    }
    const safeTime = duration > 0 ? Math.min(currentTime, duration) : currentTime;
    this.timeListeners.forEach((cb) => cb({ currentTime: safeTime, duration }));
  }

  private emitState(isPlaying: boolean): void {
    this.stateListeners.forEach((cb) => cb(Boolean(isPlaying)));
  }

  private emitEnded(): void {
    this.endedListeners.forEach((cb) => cb());
  }

  private emitError(message: string): void {
    this.errorListeners.forEach((cb) => cb(message));
  }

  private ensureWebAudio(): HTMLAudioElement {
    if (this.audioEl) {
      return this.audioEl;
    }
    const el = this.createAudio();
    el.preload = 'metadata';

    const onPlay = () => {
      if (!this.acceptingPlaybackEvents) return;
      this.emitState(true);
    };
    const onPause = () => {
      if (!this.acceptingPlaybackEvents) return;
      this.emitState(false);
    };
    const onTime = () => {
      if (!this.acceptingPlaybackEvents) return;
      const duration =
        Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : this.currentTrack?.duration || 0;
      const curTime = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      const fadeSec = this.audioEffects.crossfadeSec;
      if (fadeSec > 0 && duration > fadeSec * 2 && !el.paused && this.webFadeTimer === null) {
        const remaining = duration - curTime;
        if (remaining > 0 && remaining <= fadeSec) {
          el.volume = Math.max(0.05, Math.min(1, remaining / fadeSec));
        }
      }
      this.emitTime({
        currentTime: curTime,
        duration,
      });
    };
    const onEnded = () => {
      if (!this.acceptingPlaybackEvents) return;
      this.cancelWebFade();
      el.volume = 1;
      this.emitState(false);
      this.emitEnded();
    };
    const onError = () => {
      if (!this.acceptingPlaybackEvents) return;
      this.emitState(false);
      this.emitError(getWebAudioErrorMessage(el));
    };

    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onTime);
    el.addEventListener('durationchange', onTime);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);

    this.audioEventCleanup = () => {
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('loadedmetadata', onTime);
      el.removeEventListener('durationchange', onTime);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
    };

    this.audioEl = el;
    return el;
  }

  private async ensureNativeListeners(): Promise<void> {
    if (this.nativeListenersPromise) {
      return this.nativeListenersPromise;
    }

    this.nativeListenersPromise = Promise.all([
      this.vinylAudio.addListener('stateChange', (data) => {
        if (!this.acceptingPlaybackEvents) return;
        this.emitState(Boolean(data?.isPlaying));
      }),
      this.vinylAudio.addListener('timeUpdate', (data) => {
        if (!this.acceptingPlaybackEvents) return;
        this.emitTime({
          currentTime: data?.currentTime ?? 0,
          duration: data?.duration ?? 0,
        });
      }),
      this.vinylAudio.addListener('ended', (data) => {
        if (!this.acceptingPlaybackEvents) return;
        this.emitState(false);
        const stalled =
          typeof data?.stalledMessage === 'string' ? data.stalledMessage.trim() : '';
        if (stalled) {
          this.emitError(stalled);
          return;
        }
        this.emitEnded();
      }),
      this.vinylAudio.addListener('error', (data) => {
        if (!this.acceptingPlaybackEvents) return;
        this.emitState(false);
        this.emitError(data?.message || '原生音频播放失败');
      }),
      this.vinylAudio.addListener('trackChanged', (data) => {
        const trackId = String(data?.trackId ?? '').trim();
        const queueIndex = Number(data?.queueIndex ?? -1);
        if (!trackId) return;
        this.acceptingPlaybackEvents = true;
        this.trackChangedListeners.forEach((cb) => cb({ trackId, queueIndex }));
      }),
    ])
      .then((handles) => {
        this.nativeHandles = handles;
      })
      .catch((err) => {
        this.nativeListenersPromise = null;
        throw err;
      });

    return this.nativeListenersPromise;
  }

  private updateWebMediaSession(track: Track): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    const session = navigator.mediaSession;
    try {
      if (typeof MediaMetadata !== 'undefined') {
        const artwork = track.artwork
          ? [{ src: track.artwork, sizes: '512x512' }]
          : [];
        session.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: track.album,
          artwork,
        });
      }
      session.setActionHandler('play', () => {
        void this.play();
      });
      session.setActionHandler('pause', () => {
        void this.pause();
      });
      session.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          void this.seek(details.seekTime);
        }
      });
    } catch {
      // Some WebViews restrict MediaSession handlers; ignore gracefully.
    }
  }

  stopForSwitch(): void {
    this.playbackEpoch += 1;
    this.acceptingPlaybackEvents = false;
    this.currentTrack = null;
    this.lastKnownDuration = 0;

    if (this.checkNative()) {
      void this.vinylAudio.pause().catch(() => {
        // Ignore pause error if controller wasn't bound yet.
      });
      return;
    }

    this.cancelWebFade();
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.volume = 1;
    }
  }

  async loadAndPlay(
    track: Track,
    resolved?: ResolvedMediaSource | null,
  ): Promise<void> {
    const rawUrl = (resolved?.url || track.url || track.localUri || '').trim();
    if (!rawUrl) {
      this.stopForSwitch();
      this.emitState(false);
      this.emitError('当前曲目缺少可播放的音频地址');
      return;
    }

    const epoch = ++this.playbackEpoch;
    const headers = mergeMediaHeaders(track, resolved);
    this.currentTrack = track;
    this.lastKnownDuration =
      Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0;

    if (this.checkNative()) {
      try {
        await this.ensureNativeListeners();
        if (this.playbackEpoch !== epoch) {
          return;
        }
        this.acceptingPlaybackEvents = true;
        await this.vinylAudio.play({
          trackId: track.id,
          url: rawUrl,
          title: track.title,
          artist: track.artist,
          album: track.album,
          artwork: track.artwork || undefined,
          headers: Object.keys(headers).length > 0 ? headers : undefined,
        });
      } catch (err) {
        if (this.playbackEpoch !== epoch) {
          return;
        }
        const msg = err instanceof Error ? err.message : '原生播放器启动失败';
        this.emitState(false);
        this.emitError(msg);
      }
      return;
    }

    const playbackUrl =
      isHttpUrl(rawUrl) && Object.keys(headers).length > 0
        ? buildMediaProxyUrl(rawUrl, headers)
        : rawUrl;

    const el = this.ensureWebAudio();
    this.acceptingPlaybackEvents = true;
    if (this.currentWebSrc !== playbackUrl) {
      this.currentWebSrc = playbackUrl;
      el.src = playbackUrl;
    }

    try {
      el.currentTime = 0;
    } catch {
      // Ignore InvalidStateError before metadata is ready.
    }

    this.updateWebMediaSession(track);
    this.maybeAttachWebAudioFx(el, playbackUrl);
    if (this.webFxCtx && this.webFxCtx.state === 'suspended') {
      void this.webFxCtx.resume().catch(() => {});
    }
    this.syncWebFxNodes();

    const fadeSec = this.audioEffects.crossfadeSec;
    el.volume = fadeSec > 0 ? 0.08 : 1;

    try {
      await el.play();
      if (fadeSec > 0 && this.playbackEpoch === epoch) {
        this.startWebFadeIn(el, fadeSec);
      }
    } catch (err) {
      this.cancelWebFade();
      el.volume = 1;
      if (this.playbackEpoch !== epoch) {
        return;
      }
      const msg = err instanceof Error ? err.message : '浏览器阻止了自动播放，请点击播放';
      this.emitState(false);
      this.emitError(msg);
    }
  }

  async play(): Promise<void> {
    this.acceptingPlaybackEvents = true;
    if (this.checkNative()) {
      try {
        await this.ensureNativeListeners();
        await this.vinylAudio.resume();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '恢复播放失败';
        this.emitError(msg);
      }
      return;
    }

    const el = this.ensureWebAudio();
    if (!el.src && !this.currentWebSrc) {
      return;
    }
    if (this.webFxCtx && this.webFxCtx.state === 'suspended') {
      void this.webFxCtx.resume().catch(() => {});
    }
    try {
      await el.play();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '播放失败';
      this.emitState(false);
      this.emitError(msg);
    }
  }

  async pause(): Promise<void> {
    if (this.checkNative()) {
      try {
        await this.vinylAudio.pause();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '暂停失败';
        this.emitError(msg);
      }
      return;
    }

    this.cancelWebFade();
    if (this.audioEl) {
      this.audioEl.volume = 1;
    }
    this.audioEl?.pause();
  }

  async seek(sec: number): Promise<void> {
    const rawSec = Number.isFinite(sec) ? Math.max(0, sec) : 0;

    if (this.checkNative()) {
      const target =
        this.lastKnownDuration > 0
          ? Math.min(rawSec, this.lastKnownDuration)
          : rawSec;
      try {
        await this.vinylAudio.seek({ positionSec: target });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '进度跳转失败';
        this.emitError(msg);
      }
      return;
    }

    const el = this.ensureWebAudio();
    const knownDuration =
      Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : this.lastKnownDuration;
    const target = knownDuration > 0 ? Math.min(rawSec, knownDuration) : rawSec;

    this.cancelWebFade();
    if (this.audioEl) {
      this.audioEl.volume = 1;
    }
    try {
      el.currentTime = target;
    } catch {
      // Ignore InvalidStateError if media is not ready yet.
    }
    this.emitTime({ currentTime: target, duration: knownDuration });
  }

  async setOrientationLock(locked = true): Promise<void> {
    const enforceLandscape = Boolean(locked || true);
    if (this.checkNative()) {
      try {
        await this.vinylAudio.setOrientationLock({ locked: enforceLandscape });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '屏幕方向锁定失败';
        this.emitError(msg);
      }
      return;
    }

    if (typeof screen !== 'undefined' && screen.orientation) {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      try {
        if (typeof orientation.lock === 'function') {
          await orientation.lock('landscape');
        }
      } catch {
        // Orientation lock API is unsupported on desktop browsers / non-fullscreen pages.
      }
    }
  }

  setWheelSoundEnabled(_enabled = true): void {
    // Mechanical wheel sound is permanently enabled by product specification.
  }

  private ensureTickBuffer(ctx: AudioContext): AudioBuffer {
    if (this.tickClickBuffer && this.tickClickBuffer.sampleRate === ctx.sampleRate) {
      return this.tickClickBuffer;
    }
    // Synthesize a 9.5ms physical mechanical detent impulse (escapement transient + damped wheel body)
    const durationSec = 0.0095;
    const length = Math.max(32, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    let seed = 0x5a17c3;
    for (let i = 0; i < length; i += 1) {
      const t = i / ctx.sampleRate;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      // Ultra-short crisp escapement snap (decays in ~1.8ms, zero electronic pitch)
      const clickEnv = Math.exp(-t / 0.0011);
      // Subtle damped mechanical body thud (880Hz -> 290Hz pitch drop in ~6ms)
      const phase = 2 * Math.PI * (290 * t + 0.52 * (1 - Math.exp(-t / 0.0024)));
      const bodyEnv = Math.exp(-t / 0.0025);
      const attack = Math.min(1, t / 0.00035);
      channel[i] = attack * (white * 0.58 * clickEnv + Math.sin(phase) * 0.48 * bodyEnv);
    }
    this.tickClickBuffer = buffer;
    return buffer;
  }

  warmMechanicalAudio(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!this.tickAudioCtx) {
        this.tickAudioCtx = new AudioCtx();
      }
      this.ensureTickBuffer(this.tickAudioCtx);
      if (this.tickAudioCtx.state === 'suspended') {
        void this.tickAudioCtx.resume().catch(() => {});
      }
    } catch {
      // Ignore Web Audio hardware limits
    }
  }

  private playAppleWheelTickSound(intensity: number): void {
    if (typeof window === 'undefined') {
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return;
    }
    try {
      if (!this.tickAudioCtx) {
        this.tickAudioCtx = new AudioCtx();
      }
      const ctx = this.tickAudioCtx;
      const dispatchTick = () => {
        const now = ctx.currentTime;
        const src = ctx.createBufferSource();
        src.buffer = this.ensureTickBuffer(ctx);
        src.playbackRate.setValueAtTime(0.96 + 0.08 * intensity, now);

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1750 + 420 * intensity, now);
        filter.Q.setValueAtTime(1.45, now);

        const gain = ctx.createGain();
        // Subtle mechanical click (~0.04..0.095 peak) so it never overpowers playing music
        const peak = 0.038 + 0.056 * intensity;
        gain.gain.setValueAtTime(peak, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.011);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        src.start(now);
      };

      if (ctx.state === 'running') {
        dispatchTick();
      } else {
        void ctx
          .resume()
          .then(() => {
            if (ctx.state === 'running') dispatchTick();
          })
          .catch(() => {});
      }
    } catch {
      // Ignore Web Audio autoplay/hardware limits.
    }
  }

  hapticTick(speedCardsPerSec?: number): void {
    const now = Date.now();
    const dtMs = this.lastHapticAt > 0 ? now - this.lastHapticAt : 200;
    const inferredSpeed =
      typeof speedCardsPerSec === 'number' && Number.isFinite(speedCardsPerSec) && speedCardsPerSec > 0
        ? speedCardsPerSec
        : dtMs < 160
          ? Math.min(24, 1000 / Math.max(16, dtMs))
          : 2.0;

    // Velocity-adaptive cadence & amplitude:
    // - Slow drag: clear tactile detent (minGap 26ms, intensity ~0.92)
    // - Fast flick: softer & spaced ticks (minGap up to 48ms, intensity ~0.34) to avoid harsh buzz/noise
    const minGapMs = inferredSpeed > 12 ? 48 : inferredSpeed > 5.5 ? 35 : 26;
    if (dtMs < minGapMs) {
      return;
    }
    this.lastHapticAt = now;

    const intensity =
      inferredSpeed <= 3.2
        ? 0.92
        : inferredSpeed >= 15
          ? 0.32
          : 0.92 - ((inferredSpeed - 3.2) / 11.8) * 0.6;

    this.playAppleWheelTickSound(intensity);

    if (this.checkNative() && typeof this.vinylAudio.hapticTick === 'function') {
      void this.vinylAudio.hapticTick({ intensity }).catch(() => {});
      return;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(intensity < 0.45 ? 5 : 7);
      } catch {
        // Ignore browser vibration permissions
      }
    }
  }

  playStartupHaptics(): void {
    if (this.checkNative() && typeof this.vinylAudio.playStartupHaptics === 'function') {
      void this.vinylAudio.playStartupHaptics().catch(() => {});
      return;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([
          16, 120, 14, 140, 20, 110, 14, 150, 14, 150, 16, 155, 16, 155, 18, 160, 18, 180, 65, 140,
          18,
        ]);
      } catch {
        // Ignore browser vibration permissions
      }
    }
  }

  cancelStartupHaptics(): void {
    if (this.checkNative() && typeof this.vinylAudio.cancelStartupHaptics === 'function') {
      void this.vinylAudio.cancelStartupHaptics().catch(() => {});
      return;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore browser vibration permissions
      }
    }
  }

  async clearPlatformWebSession(platform: 'netease' | 'qq' | 'kugou'): Promise<void> {
    if (
      this.checkNative() &&
      typeof this.vinylAudio.clearWebLoginSession === 'function'
    ) {
      await this.vinylAudio.clearWebLoginSession({ platform }).catch(() => {});
    }
  }

  async openKuGouVerification(eventId: string): Promise<boolean | 'sms'> {
    if (!this.checkNative() || !this.vinylAudio.openKuGouVerification) {
      throw new Error('请在 Android 客户端内完成酷狗验证');
    }
    const result = await this.vinylAudio.openKuGouVerification({ eventId });
    return result.sms ? 'sms' : result.retry === true;
  }

  async openPlatformWebLogin(platform: 'netease' | 'qq' | 'kugou'): Promise<string> {
    if (
      this.checkNative() &&
      typeof this.vinylAudio.openWebLogin === 'function'
    ) {
      const res = await this.vinylAudio.openWebLogin({ platform });
      return res.cookie;
    }
    throw new Error('应用内一键免扫码登录仅在 Android 客户端中可用，桌面浏览器请使用 Cookie 或 UID');
  }

  private async syncWebWakeLock(enabled: boolean, epoch: number): Promise<void> {
    if (typeof navigator === 'undefined') return;
    const wakeLockApi = (
      navigator as unknown as {
        wakeLock?: {
          request?: (type: 'screen') => Promise<{
            release: () => Promise<void>;
            addEventListener?: (type: string, cb: () => void) => void;
          }>;
        };
      }
    ).wakeLock;

    if (!enabled) {
      if (this.webWakeLock) {
        const existing = this.webWakeLock;
        this.webWakeLock = null;
        try {
          await existing.release();
        } catch {
          // Ignore wake lock release errors
        }
      }
      return;
    }

    if (
      wakeLockApi?.request &&
      !this.webWakeLock &&
      (typeof document === 'undefined' || document.visibilityState === 'visible')
    ) {
      try {
        const sentinel = await wakeLockApi.request('screen');
        if (this.wakeLockEpoch !== epoch || !this.keepScreenOnDesired) {
          await sentinel.release().catch(() => {});
          return;
        }
        const currentSentinel = this.webWakeLock as {
          release: () => Promise<void>;
          addEventListener?: (type: string, cb: () => void) => void;
        } | null;
        if (currentSentinel && currentSentinel !== sentinel) {
          await currentSentinel.release().catch(() => {});
        }
        sentinel.addEventListener?.('release', () => {
          if (this.webWakeLock === sentinel) {
            this.webWakeLock = null;
          }
        });
        this.webWakeLock = sentinel;
      } catch {
        // Browser wake lock unsupported or blocked by power-saver policy
      }
    }
  }

  async setKeepScreenOn(enabled: boolean): Promise<void> {
    this.keepScreenOnDesired = enabled;
    const epoch = ++this.wakeLockEpoch;

    if (this.checkNative()) {
      try {
        await this.vinylAudio.setKeepScreenOn?.({ enabled });
      } catch {
        // Ignore if native plugin method unavailable
      }
      return;
    }

    if (!enabled) {
      this.wakeLockVisCleanup?.();
      this.wakeLockVisCleanup = null;
      await this.syncWebWakeLock(false, epoch);
      return;
    }

    if (typeof document !== 'undefined' && !this.wakeLockVisCleanup) {
      const onVisibility = () => {
        if (document.visibilityState === 'visible' && this.keepScreenOnDesired) {
          const prev = this.webWakeLock;
          this.webWakeLock = null;
          if (prev) {
            void prev.release().catch(() => {});
          }
          void this.syncWebWakeLock(true, ++this.wakeLockEpoch);
        }
      };
      document.addEventListener('visibilitychange', onVisibility);
      this.wakeLockVisCleanup = () => {
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }

    await this.syncWebWakeLock(true, epoch);
  }

  async setGravitySensor(enabled: boolean): Promise<boolean> {
    if (!this.checkNative() || typeof this.vinylAudio.setGravitySensor !== 'function') {
      return false;
    }
    const opEpoch = ++this.gravityOpEpoch;
    if (enabled && !this.gravityHandle) {
      const handle = await this.vinylAudio.addListener('gravityTilt', (data) => {
        const tiltDeg = Number(data?.tiltDeg ?? 0);
        const resetBaseline = Boolean(data?.resetBaseline);
        if (Number.isFinite(tiltDeg)) {
          this.gravityListeners.forEach((cb) => cb(tiltDeg, resetBaseline));
        }
      });
      if (this.gravityOpEpoch !== opEpoch) {
        void handle.remove();
        return false;
      }
      this.gravityHandle = handle;
    } else if (!enabled && this.gravityHandle) {
      void this.gravityHandle.remove();
      this.gravityHandle = null;
    }
    const res = await this.vinylAudio.setGravitySensor({ enabled });
    if (this.gravityOpEpoch !== opEpoch) {
      return false;
    }
    return Boolean(res?.active);
  }

  onGravityTilt(cb: (tiltDeg: number, resetBaseline?: boolean) => void): () => void {
    this.gravityListeners.add(cb);
    return () => {
      this.gravityListeners.delete(cb);
    };
  }

  async saveImageToGallery(dataUrl: string, fileName: string): Promise<boolean> {
    if (
      this.checkNative() &&
      typeof this.vinylAudio.saveImageToGallery === 'function'
    ) {
      await this.vinylAudio.saveImageToGallery({ dataUrl, fileName });
      return true;
    }
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = fileName;
    link.click();
    return true;
  }

  async scanLocalAudio(): Promise<{ tracks: Track[]; granted: boolean }> {
    if (!this.checkNative()) {
      return { tracks: [], granted: true };
    }
    return this.localAudio.scanMediaStore();
  }

  async importLocalWebFiles(files: FileList | File[]): Promise<Track[]> {
    const fileList = Array.from(files);
    const lrcByBaseName = new Map<string, File>();
    const audioFiles: File[] = [];

    for (const file of fileList) {
      const ext = getFileExtension(file.name);
      if (ext === '.lrc') {
        const key = stripExtension(file.name).trim().toLowerCase();
        if (key) {
          lrcByBaseName.set(key, file);
        }
        continue;
      }

      const isAudioExt =
        AUDIO_EXTENSIONS.has(ext) && !(ext === '.webm' && file.type.startsWith('video/'));
      const isAudioMime = file.type.startsWith('audio/');
      if (isAudioExt || isAudioMime) {
        audioFiles.push(file);
      }
    }

    const tracks: Track[] = [];
    for (let i = 0; i < audioFiles.length; i += 1) {
      const file = audioFiles[i];
      const baseName = stripExtension(file.name);
      const key = baseName.trim().toLowerCase();
      const { artist, title } = parseTrackMetaFromName(baseName);
      const objectUrl = URL.createObjectURL(file);

      let rawLrc: string | undefined;
      const pairedLrc = lrcByBaseName.get(key);
      if (pairedLrc) {
        try {
          const text = await readFileText(pairedLrc);
          if (text.trim()) {
            rawLrc = text;
          }
        } catch {
          rawLrc = undefined;
        }
      }

      const id = `local-web-${hashKey(`${file.name}:${file.size}:${file.lastModified}:${i}`)}`;
      tracks.push({
        id,
        title,
        artist,
        album: '本地文件',
        artwork: '',
        duration: 0,
        platform: 'local',
        url: objectUrl,
        localUri: objectUrl,
        rawLrc,
        dominantColor: '#3a4654',
      });
    }

    return tracks;
  }

  async syncPlaybackContext(params: {
    queue: Track[];
    queueIndex: number;
    playMode: PlayMode;
    quality: AudioQuality;
    cookies: Record<string, string>;
    isSourceEnabled?: (source: string) => boolean;
    resolvedMedia?: ReadonlyMap<
      string,
      {
        url: string;
        headers?: Record<string, string>;
        quality?: AudioQuality;
        resolvedQuality?: AudioQuality;
        source?: string;
        expiresAt?: number;
      }
    >;
  }): Promise<void> {
    if (!this.checkNative() || typeof this.vinylAudio.syncPlaybackContext !== 'function') {
      return;
    }
    const items = params.queue.slice(0, 500).map((t) => {
      const stream = params.resolvedMedia?.get(t.id);
      const cached = stream?.source && params.isSourceEnabled?.(stream.source) === false ? undefined : stream;
      const platformEnabled = params.isSourceEnabled?.(t.platform) !== false;
      const rawItem = t.rawPluginItem as
        | { songmid?: string; mid?: string; hash?: string; isTrial?: boolean; isPreview?: boolean; expiresAt?: number }
        | undefined;
      const original = { ...rawItem, url: t.url };
      const directUrl = cached?.url || t.localUri ||
        (platformEnabled && (t.platform === 'local' || t.platform === 'demo' || isFullStream(original)) ? t.url : '');
      const expiresAt = cached?.expiresAt ?? (directUrl ? streamExpiry(original) : undefined);
      return {
        id: t.id,
        title: t.title,
        artist: t.artist,
        album: t.album,
        artwork: t.artwork || '',
        duration: Number.isFinite(t.duration) ? t.duration : 0,
        platform: t.platform,
        directUrl: (directUrl || '').trim(),
        ...(!platformEnabled ? { allowPlatformResolve: false } : {}),
        songmid: String(rawItem?.songmid || rawItem?.mid || ''),
        hash: String(rawItem?.hash || ''),
        headers: cached?.headers ?? t.headers,
        directUrlQuality: cached?.resolvedQuality ?? cached?.quality,
        directUrlSource: cached?.source,
        directUrlExpiresAt:
          typeof expiresAt === 'number' && Number.isFinite(expiresAt)
            ? expiresAt
            : 0,
      };
    });
    const clampedIndex =
      items.length > 0
        ? Math.min(Math.max(0, params.queueIndex), items.length - 1)
        : -1;
    await this.vinylAudio
      .syncPlaybackContext({
        queue: items,
        queueIndex: clampedIndex,
        playMode: params.playMode,
        quality: params.quality,
        cookies: params.cookies,
      })
      .catch(() => {});
  }

  async applyAudioEffects(cfg: AudioEffectsConfig): Promise<void> {
    this.audioEffects = {
      ...cfg,
      eqBands: [...cfg.eqBands] as [number, number, number, number, number],
    };
    if (cfg.crossfadeSec <= 0) {
      this.cancelWebFade();
      if (this.audioEl) {
        this.audioEl.volume = 1;
      }
    }
    if (this.checkNative()) {
      if (typeof this.vinylAudio.updateAudioEffects === 'function') {
        const effectiveBands = cfg.eqEnabled ? [...cfg.eqBands] : [0, 0, 0, 0, 0];
        await this.vinylAudio
          .updateAudioEffects({
            eqBands: effectiveBands,
            spatialAudio: cfg.spatialAudio,
            concertHall: cfg.concertHall,
            stereoReverb: cfg.stereoReverb,
            compressor: cfg.compressor,
            volumeNormalize: cfg.volumeNormalize,
            crossfadeSec: cfg.crossfadeSec,
          })
          .catch(() => {});
      }
      return;
    }
    if (this.audioEl && this.currentWebSrc) {
      this.maybeAttachWebAudioFx(this.audioEl, this.currentWebSrc);
    }
    this.syncWebFxNodes();
  }

  private cancelWebFade(): void {
    if (this.webFadeTimer !== null) {
      window.clearInterval(this.webFadeTimer);
      this.webFadeTimer = null;
    }
  }

  private startWebFadeIn(el: HTMLAudioElement, fadeSec: number): void {
    this.cancelWebFade();
    const durationMs = Math.max(200, fadeSec * 1000);
    const startAt = Date.now();
    this.webFadeTimer = window.setInterval(() => {
      if (el.paused) {
        this.cancelWebFade();
        el.volume = 1;
        return;
      }
      const t = Math.min(1, (Date.now() - startAt) / durationMs);
      el.volume = Math.max(0.08, Math.sin(t * Math.PI * 0.5));
      if (t >= 1) {
        el.volume = 1;
        this.cancelWebFade();
      }
    }, 32);
  }

  private isSameOriginOrLocalUrl(url: string): boolean {
    if (!url) return false;
    if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('/')) {
      return true;
    }
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      return Boolean(origin) && new URL(url, origin).origin === origin;
    } catch {
      return false;
    }
  }

  private hasActiveWebFx(cfg: AudioEffectsConfig): boolean {
    return (
      (cfg.eqEnabled && cfg.eqBands.some((b) => b !== 0)) ||
      cfg.compressor ||
      cfg.volumeNormalize
    );
  }

  private maybeAttachWebAudioFx(el: HTMLAudioElement, src: string): void {
    if (this.webFxSource || !this.hasActiveWebFx(this.audioEffects)) return;
    if (!this.isSameOriginOrLocalUrl(src)) return;
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaElementSource(el);
      const filters = EQ_BAND_FREQUENCIES.map((freq, idx) => {
        const node = ctx.createBiquadFilter();
        node.type = idx === 0 ? 'lowshelf' : idx === EQ_BAND_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
        node.frequency.value = freq;
        node.Q.value = 1.0;
        node.gain.value = 0;
        return node;
      });
      const compressor = ctx.createDynamicsCompressor();
      let cursor: AudioNode = source;
      for (const f of filters) {
        cursor.connect(f);
        cursor = f;
      }
      cursor.connect(compressor);
      compressor.connect(ctx.destination);
      this.webFxCtx = ctx;
      this.webFxSource = source;
      this.webEqFilters = filters;
      this.webCompressor = compressor;
    } catch {
      // Ignore Web Audio graph failures on restricted browsers
    }
  }

  private syncWebFxNodes(): void {
    if (!this.webFxCtx) return;
    const cfg = this.audioEffects;
    this.webEqFilters.forEach((node, idx) => {
      node.gain.value = cfg.eqEnabled ? cfg.eqBands[idx] ?? 0 : 0;
    });
    if (this.webCompressor) {
      if (cfg.compressor || cfg.volumeNormalize) {
        this.webCompressor.threshold.value = cfg.compressor ? -24 : -14;
        this.webCompressor.ratio.value = cfg.compressor ? 4 : 2;
      } else {
        this.webCompressor.threshold.value = 0;
        this.webCompressor.ratio.value = 1;
      }
    }
  }

  async readSpectrum(animate: boolean): Promise<{ bands?: number[]; sampleRate?: number }> {
    if (this.checkNative()) {
      return await this.vinylAudio.readSpectrum?.({ animate }) ?? {};
    }
    // Tap the existing Web Audio graph only. Attaching to a remote media element
    // that lacks CORS permission can permanently mute it.
    if (!this.webFxCtx || !this.webFxSource) return {};
    const sampleRate = this.webFxCtx.sampleRate;
    if (!animate) return { sampleRate };
    if (!this.spectrumNode) {
      this.spectrumNode = this.webFxCtx.createAnalyser();
      this.spectrumNode.fftSize = 1024;
      this.spectrumNode.smoothingTimeConstant = 0.5;
      this.webFxSource.connect(this.spectrumNode);
    }
    const bins = new Uint8Array(this.spectrumNode.frequencyBinCount);
    this.spectrumNode.getByteFrequencyData(bins);
    let bin = 1;
    const bands = [90, 140, 205, 285, 390, 540, 740, 1020, 1400, 1930, 2660, 3660, 5040, 6940, 9560, 16000]
      .map((edge) => {
        let peak = 0;
        while (bin < bins.length && bin * sampleRate < edge * 1024) {
          peak = Math.max(peak, bins[bin++]);
        }
        return peak * 100 / 255;
      });
    return { bands, sampleRate };
  }

  async getNativeState(): Promise<VinylAudioNativeState | null> {
    if (!this.checkNative() || typeof this.vinylAudio.getState !== 'function') {
      return null;
    }
    try {
      return await this.vinylAudio.getState();
    } catch {
      return null;
    }
  }

  onTrackChanged(
    cb: (payload: { trackId: string; queueIndex: number }) => void,
  ): () => void {
    this.trackChangedListeners.add(cb);
    return () => {
      this.trackChangedListeners.delete(cb);
    };
  }

  onTimeUpdate(cb: (payload: TimeUpdatePayload) => void): () => void {
    this.timeListeners.add(cb);
    return () => {
      this.timeListeners.delete(cb);
    };
  }

  onStateChange(cb: (isPlaying: boolean) => void): () => void {
    this.stateListeners.add(cb);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  onEnded(cb: () => void): () => void {
    this.endedListeners.add(cb);
    return () => {
      this.endedListeners.delete(cb);
    };
  }

  onError(cb: (message: string) => void): () => void {
    this.errorListeners.add(cb);
    return () => {
      this.errorListeners.delete(cb);
    };
  }

  async setPlaybackVolume(volume: number): Promise<void> {
    const clamped = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1;
    if (this.checkNative()) {
      await this.vinylAudio.setVolume?.({ volume: clamped }).catch(() => {});
      return;
    }
    if (this.audioEl) {
      this.audioEl.volume = clamped;
    }
  }

  async getAudioCacheStats(): Promise<{ usedBytes: number; limitBytes: number; fileCount: number }> {
    if (this.checkNative() && typeof this.vinylAudio.getAudioCacheStats === 'function') {
      try {
        return await this.vinylAudio.getAudioCacheStats();
      } catch {
        // Fallback below
      }
    }
    return { usedBytes: 0, limitBytes: 1024 * 1024 * 1024, fileCount: 0 };
  }

  async setAudioCacheLimit(limitMb: number): Promise<number> {
    const clamped = Math.max(128, Math.min(4096, Math.round(limitMb)));
    if (this.checkNative() && typeof this.vinylAudio.setAudioCacheLimit === 'function') {
      try {
        const res = await this.vinylAudio.setAudioCacheLimit({ limitMb: clamped });
        return res.limitBytes;
      } catch {
        // Fallback below
      }
    }
    return clamped * 1024 * 1024;
  }

  async clearAudioCache(): Promise<boolean> {
    if (this.checkNative() && typeof this.vinylAudio.clearAudioCache === 'function') {
      try {
        const res = await this.vinylAudio.clearAudioCache();
        return Boolean(res.cleared);
      } catch {
        return false;
      }
    }
    return true;
  }

  dispose(): void {
    this.cancelWebFade();
    this.audioEventCleanup?.();
    this.audioEventCleanup = null;
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.volume = 1;
    }
    this.audioEl = null;
    this.currentWebSrc = '';
    try {
      void this.webFxCtx?.close();
    } catch {
      // Ignore
    }
    this.spectrumNode?.disconnect();
    this.spectrumNode = null;
    this.webFxCtx = null;
    this.webFxSource = null;
    this.webEqFilters = [];
    this.webCompressor = null;

    for (const handle of this.nativeHandles) {
      void handle.remove();
    }
    this.nativeHandles = [];
    this.nativeListenersPromise = null;

    if (this.gravityHandle) {
      void this.gravityHandle.remove();
      this.gravityHandle = null;
    }
    this.gravityListeners.clear();
    if (this.tickAudioCtx) {
      void this.tickAudioCtx.close().catch(() => {});
      this.tickAudioCtx = null;
    }
    this.keepScreenOnDesired = false;
    this.wakeLockVisCleanup?.();
    this.wakeLockVisCleanup = null;
    if (this.webWakeLock) {
      void this.webWakeLock.release().catch(() => {});
      this.webWakeLock = null;
    }
    this.cancelStartupHaptics();

    this.timeListeners.clear();
    this.stateListeners.clear();
    this.endedListeners.clear();
    this.errorListeners.clear();
    this.trackChangedListeners.clear();
  }
}

export const audioEngine = new AudioEngine();
