import { describe, expect, it } from 'vitest';
import type { Track } from '../types/music';
import {
  RecoverableRetryGuard,
  isReResolvableTrack,
  isRecoverablePlaybackError,
} from '../plugins/recoverablePlayback';

function track(overrides: Partial<Track> = {}): Track {
  return {
    id: 't1',
    title: 'T',
    artist: 'A',
    album: 'B',
    artwork: '',
    duration: 180,
    platform: 'custom',
    ...overrides,
  };
}

describe('isReResolvableTrack', () => {
  it('allows plugin/cloud tracks without a direct url', () => {
    expect(isReResolvableTrack(track({ platform: 'custom' }))).toBe(true);
    expect(isReResolvableTrack(track({ platform: 'netease' }))).toBe(true);
    expect(isReResolvableTrack(track({ platform: 'qq', rawPluginItem: { songmid: 'm' } }))).toBe(true);
  });

  it('excludes local/demo tracks and tracks that already carry a direct url', () => {
    expect(isReResolvableTrack(track({ platform: 'local' }))).toBe(false);
    expect(isReResolvableTrack(track({ platform: 'demo' }))).toBe(false);
    expect(isReResolvableTrack(track({ url: 'https://cdn.example.com/x.mp3' }))).toBe(false);
    expect(isReResolvableTrack(track({ localUri: 'content://x' }))).toBe(false);
  });
});

describe('isRecoverablePlaybackError', () => {
  it('classifies network/HTTP/expired/timeout errors as recoverable', () => {
    expect(isRecoverablePlaybackError('网络错误，音频流读取失败')).toBe(true);
    expect(isRecoverablePlaybackError('Source error (ERROR_CODE_IO_BAD_HTTP_STATUS)')).toBe(true);
    expect(isRecoverablePlaybackError('stream expired')).toBe(true);
    expect(isRecoverablePlaybackError('request timed out')).toBe(true);
  });

  it('rejects decode/format errors and non-error messages as non-recoverable', () => {
    expect(isRecoverablePlaybackError('音频解码失败')).toBe(false);
    expect(isRecoverablePlaybackError('不支持的音频格式或音源无法访问')).toBe(false);
    expect(isRecoverablePlaybackError('parsing container malformed')).toBe(false);
    expect(isRecoverablePlaybackError('')).toBe(false);
  });
});

describe('RecoverableRetryGuard', () => {
  it('allows exactly one retry per track per episode (no infinite retry)', () => {
    const guard = new RecoverableRetryGuard();
    expect(guard.canRetry('a')).toBe(true);
    guard.markRetried('a');
    expect(guard.canRetry('a')).toBe(false);
    expect(guard.canRetry('b')).toBe(true);
  });

  it('clears a single track once it progresses, re-arming a fresh episode', () => {
    const guard = new RecoverableRetryGuard();
    guard.markRetried('a');
    guard.clear('a');
    expect(guard.canRetry('a')).toBe(true);
  });

  it('clears all markers on a new user operation', () => {
    const guard = new RecoverableRetryGuard();
    guard.markRetried('a');
    guard.markRetried('b');
    guard.clear();
    expect(guard.canRetry('a')).toBe(true);
    expect(guard.canRetry('b')).toBe(true);
  });
});
