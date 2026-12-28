import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { MEDIA_ALLOWED_HEADER_NAMES, sanitizeHeaders } from '../lib/proxyUtils';
import type { Track } from '../types/music';

export interface VinylAudioPlayOptions {
  url: string;
  title: string;
  artist: string;
  album: string;
  artwork?: string;
  headers?: Record<string, string>;
}

export interface VinylAudioNativeState {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
}

export interface VinylAudioNativePlugin {
  play(opts: VinylAudioPlayOptions): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(opts: { positionSec: number }): Promise<void>;
  setOrientationLock(opts: { locked: boolean }): Promise<void>;
  setKeepScreenOn?(opts: { enabled: boolean }): Promise<{ active: boolean }>;
  hapticTick?(): Promise<void>;
  saveImageToGallery?(opts: {
    dataUrl: string;
    fileName?: string;
  }): Promise<{ uri: string; fileName: string }>;
  openWebLogin?(opts: { platform: 'netease' | 'qq' | 'kugou' }): Promise<{ cookie: string }>;
  setGravitySensor?(opts: { enabled: boolean }): Promise<{ active: boolean }>;
  getState?(): Promise<VinylAudioNativeState>;
  addListener(
    eventName: 'gravityTilt',
    listenerFunc: (data: { tiltDeg: number }) => void,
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
    listenerFunc: () => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'error',
    listenerFunc: (data: { message: string }) => void,
  ): Promise<PluginListenerHandle>;
}

export interface LocalAudioNativePlugin {
  scanMediaStore(): Promise<{ tracks: Track[]; granted: boolean }>;
}

export const VinylAudio = registerPlugin<VinylAudioNativePlugin>('VinylAudio');
export const LocalAudio = registerPlugin<LocalAudioNativePlugin>('LocalAudio');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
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
