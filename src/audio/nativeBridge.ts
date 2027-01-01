import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { MEDIA_ALLOWED_HEADER_NAMES, sanitizeHeaders } from '../lib/proxyUtils';
import type { Track } from '../types/music';

export interface VinylAudioPlayOptions {
  trackId?: string;
  url: string;
  title: string;
  artist: string;
  album: string;
  artwork?: string;
  headers?: Record<string, string>;
}

export interface NativeQueueTrackPayload {
  id: string;
  title: string;
  artist: string;
  album: string;
  artwork?: string;
  duration?: number;
  platform: string;
  directUrl?: string;
  songmid?: string;
  hash?: string;
  headers?: Record<string, string>;
  directUrlQuality?: string;
  directUrlSource?: string;
  allowPlatformResolve?: boolean;
  directUrlExpiresAt?: number;
}

export interface SyncPlaybackContextOptions {
  queue: NativeQueueTrackPayload[];
  queueIndex: number;
  playMode: string;
  quality: string;
  cookies?: Record<string, string>;
}

export type NativeSleepTimerMode = 'off' | 'duration' | 'end-of-album';

export interface SyncNativeSleepTimerOptions {
  mode: NativeSleepTimerMode;
  endAt?: number | null;
}

export interface NativeSleepTimerEndedEvent {
  mode: Exclude<NativeSleepTimerMode, 'off'>;
  endAt?: number;
}

export interface VinylAudioNativeState {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  trackId?: string;
  queueIndex?: number;
  playMode?: string;
  activeTrack?: NativeQueueTrackPayload;
  queue?: NativeQueueTrackPayload[];
  sleepTimerMode?: NativeSleepTimerMode;
  sleepTimerEndAt?: number;
}

export interface VinylAudioNativePlugin {
  readSpectrum?(options: { animate: boolean }): Promise<{ bands?: number[]; sampleRate?: number }>;
  play(opts: VinylAudioPlayOptions): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(opts: { positionSec: number }): Promise<void>;
  setOrientationLock(opts: { locked: boolean }): Promise<void>;
  setKeepScreenOn?(opts: { enabled: boolean }): Promise<{ active: boolean }>;
  hapticTick?(opts?: { intensity?: number }): Promise<void>;
  playStartupHaptics?(options: { accent: 'first' | 'second' }): Promise<void>;
  cancelStartupHaptics?(): Promise<void>;
  saveImageToGallery?(opts: {
    dataUrl: string;
    fileName?: string;
  }): Promise<{ uri: string; fileName: string }>;
  openKuGouVerification?(opts: { eventId: string }): Promise<{ retry: boolean; sms?: boolean }>;
  openWebLogin?(opts: { platform: 'netease' | 'qq' | 'kugou' }): Promise<{ cookie: string }>;
  clearWebLoginSession?(opts: { platform: 'netease' | 'qq' | 'kugou' }): Promise<void>;
  setGravitySensor?(opts: { enabled: boolean }): Promise<{ active: boolean }>;
  syncPlaybackContext?(opts: SyncPlaybackContextOptions): Promise<void>;
  setSleepTimer?(opts: SyncNativeSleepTimerOptions): Promise<void>;
  updateAudioEffects?(opts: {
    eqBands: number[];
    spatialAudio: boolean;
    concertHall: boolean;
    stereoReverb: boolean;
    compressor: boolean;
    volumeNormalize: boolean;
    crossfadeSec: number;
  }): Promise<void>;
  setVolume?(opts: { volume: number }): Promise<void>;
  getAudioCacheStats?(): Promise<{ usedBytes: number; limitBytes: number; fileCount: number }>;
  setAudioCacheLimit?(opts: { limitMb: number }): Promise<{ limitBytes: number }>;
  clearAudioCache?(): Promise<{ cleared: boolean }>;
  getState?(): Promise<VinylAudioNativeState>;
  addListener(
    eventName: 'gravityTilt',
    listenerFunc: (data: { tiltDeg: number; resetBaseline?: boolean }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'trackChanged',
    listenerFunc: (data: { trackId: string; queueIndex: number }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'stateChange',
    listenerFunc: (data: { isPlaying: boolean }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'timeUpdate',
    listenerFunc: (data: { currentTime: number; duration: number }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'ended',
    listenerFunc: (data?: { stalledMessage?: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'sleepTimerEnded',
    listenerFunc: (data: NativeSleepTimerEndedEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'error',
    listenerFunc: (data: { message: string }) => void,
  ): Promise<PluginListenerHandle>;
}

export interface LocalAudioNativePlugin {
  scanMediaStore(): Promise<{ tracks: Track[]; granted: boolean }>;
}

export interface UpdateDownloadProgressEvent {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  stage: 'downloading' | 'verifying' | 'permission-required' | 'installing' | 'error' | 'cancelled';
  message?: string;
}

export interface AppUpdaterNativePlugin {
  getAppVersion(): Promise<{ versionName: string; versionCode: number }>;
  downloadAndInstall(opts: {
    url: string;
    fallbackUrls?: string[];
    fileName?: string;
  }): Promise<{ started: boolean; stage?: string; path?: string }>;
  cancelDownload(): Promise<{ cancelled: boolean }>;
  resumePendingInstall(): Promise<{ launched: boolean; needsPermission?: boolean }>;
  saveStateBackup(opts: { json: string }): Promise<{ saved: boolean }>;
  loadStateBackup(): Promise<{ json: string }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (data: UpdateDownloadProgressEvent) => void,
  ): Promise<PluginListenerHandle>;
}

export const VinylAudio = registerPlugin<VinylAudioNativePlugin>('VinylAudio');
export const LocalAudio = registerPlugin<LocalAudioNativePlugin>('LocalAudio');
export const AppUpdater = registerPlugin<AppUpdaterNativePlugin>('AppUpdater');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function syncNativeSleepTimer(opts: SyncNativeSleepTimerOptions): void {
  if (!isNativeAndroid()) return;
  if (typeof VinylAudio.setSleepTimer !== 'function') return;
  const mode: NativeSleepTimerMode =
    opts.mode === 'duration' || opts.mode === 'end-of-album' ? opts.mode : 'off';
  const rawEndAt = opts.endAt;
  const endAt =
    mode === 'duration' &&
    typeof rawEndAt === 'number' &&
    Number.isFinite(rawEndAt) &&
    rawEndAt > 0
      ? Math.round(rawEndAt)
      : null;
  void VinylAudio.setSleepTimer({ mode, endAt }).catch(() => {});
}

export function subscribeNativeSleepTimerEnded(
  listener: (event: NativeSleepTimerEndedEvent) => void,
): () => void {
  if (!isNativeAndroid()) return () => {};
  let cancelled = false;
  let handle: PluginListenerHandle | null = null;
  void VinylAudio.addListener('sleepTimerEnded', (data) => {
    if (cancelled) return;
    const mode = data?.mode === 'duration' || data?.mode === 'end-of-album' ? data.mode : null;
    if (!mode) return;
    const rawEndAt = data?.endAt;
    const endAt =
      typeof rawEndAt === 'number' && Number.isFinite(rawEndAt) && rawEndAt > 0
        ? rawEndAt
        : undefined;
    listener({ mode, endAt });
  })
    .then((registered) => {
      if (cancelled) {
        void registered.remove().catch(() => {});
        return;
      }
      handle = registered;
    })
    .catch(() => {});
  return () => {
    cancelled = true;
    if (handle) {
      const current = handle;
      handle = null;
      void current.remove().catch(() => {});
    }
  };
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Builds a same-origin /api/media-proxy URL for desktop browser preview,
 * encoding sanitized custom media headers into a base64url JSON query param.
 */
export function buildMediaProxyUrl(
  url: string,
  headers?: Record<string, string>,
): string {
  const sanitized = sanitizeHeaders(headers, {
    allowedNames: MEDIA_ALLOWED_HEADER_NAMES,
  });
  const encodedUrl = encodeURIComponent(url);
  if (Object.keys(sanitized).length === 0) {
    return `/api/media-proxy?url=${encodedUrl}`;
  }
  const encodedHeaders = encodeBase64UrlUtf8(JSON.stringify(sanitized));
  return `/api/media-proxy?url=${encodedUrl}&headers=${encodedHeaders}`;
}
