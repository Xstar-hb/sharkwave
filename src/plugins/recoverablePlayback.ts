import type { Track } from '../types/music';

/**
 * A track can be "re-resolved" only when it actually needs resolution: no direct
 * url/localUri and not a local/demo source. Re-resolving a local file or demo
 * clip can never recover an expired URL, so it is excluded.
 */
export function isReResolvableTrack(track: Track): boolean {
  return (
    !track.url &&
    !track.localUri &&
    track.platform !== 'local' &&
    track.platform !== 'demo'
  );
}

const NON_RECOVERABLE_MARKERS = [
  'decode',
  'decoding',
  '解码',
  'unsupported',
  '不支持的音频格式',
  'malformed',
  'format',
  'parsing',
];

const RECOVERABLE_MARKERS = [
  '网络错误',
  'network',
  'http',
  'status',
  '过期',
  'expired',
  'stall',
  '超时',
  'timeout',
  'time out',
  'timed out',
  '无法访问',
  '读取失败',
  'source error',
  '音源',
];

/**
 * A recoverable error is one caused by the stream/network/source (expired URL,
 * HTTP status, timeout, stall) where re-resolving the same track can succeed.
 * Decode/format/unsupported errors are permanent for a given stream and must
 * never be retried.
 */
export function isRecoverablePlaybackError(message: string): boolean {
  const lower = message.toLowerCase();
  if (NON_RECOVERABLE_MARKERS.some((m) => lower.includes(m))) {
    return false;
  }
  return RECOVERABLE_MARKERS.some((m) => lower.includes(m));
}

export function isNativeRecoveryMessage(message: string): boolean {
  return message.startsWith('当前曲目播放失败');
}

const NATIVE_STALL_MARKERS = [
  '后台未能获取到可播放音频流',
  '后台解析超时',
  '后台播放连续异常',
];

/**
 * True when the message is a terminal native stall (the background queue gave up),
 * as opposed to a per-track ExoPlayer error that the native service is still
 * recovering from. Only terminal stalls should be surfaced to the user.
 */
export function isNativeStallMessage(message: string): boolean {
  return isNativeRecoveryMessage(message) || NATIVE_STALL_MARKERS.some((m) => message.includes(m));
}

/**
 * Bounds the "recoverable expired error" retry to at most one attempt per track
 * per failure episode, preventing infinite retry loops. Markers are cleared when
 * the track actually progresses or when the user starts a fresh operation.
 */
export class RecoverableRetryGuard {
  private readonly retried = new Set<string>();

  canRetry(trackId: string): boolean {
    return !this.retried.has(trackId);
  }

  markRetried(trackId: string): void {
    this.retried.add(trackId);
  }

  clear(trackId?: string): void {
    if (trackId === undefined) {
      this.retried.clear();
    } else {
      this.retried.delete(trackId);
    }
  }
}
