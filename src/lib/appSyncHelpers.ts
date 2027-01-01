import { KUGOU_VERIFICATION_REQUIRED, type CloudPlatformId, type PlatformAccount } from '../services/platforms/types';
import type { Track } from '../types/music';
import { loadJson, saveJson } from './storage';

export const AUTO_SYNC_COOLDOWN_MS = 15 * 60_000;
export const AUTO_SYNC_SUCCESS_KEY = 'sharkwave:lastAutoSyncSuccessByAccount';

const AUTO_CHECK_UPDATE_KEY = 'sharkwave:autoCheckUpdate';
const AUDIO_CACHE_LIMIT_KEY = 'sharkwave:audioCacheLimitMb';
const LYRIC_PREFS_KEY = 'sharkwave:lyricPrefs';

type AccountIdentityLike = Pick<
  PlatformAccount,
  'platform' | 'uid' | 'connectedAt' | 'loginMethod'
>;

function normalizeSessionUid(platform: CloudPlatformId, uid: string): string {
  const trimmed = typeof uid === 'string' ? uid.trim() : '';
  if (platform === 'qq') {
    const stripped = trimmed.replace(/^o0*/i, '');
    const digits = stripped.replace(/\D/g, '').replace(/^0+/, '');
    return digits || trimmed.toLowerCase();
  }
  return trimmed;
}

function accountUidKey(account: AccountIdentityLike): string {
  return `${account.platform}|${normalizeSessionUid(account.platform, account.uid)}`;
}

export function isSamePlatformAccount(
  a: AccountIdentityLike | null | undefined,
  b: AccountIdentityLike | null | undefined,
): boolean {
  if (!a || !b) return false;
  return accountUidKey(a) === accountUidKey(b);
}

export function accountSessionKey(account: AccountIdentityLike | null | undefined): string {
  if (!account) return '';
  return [accountUidKey(account), account.connectedAt, account.loginMethod].join('|');
}

export function isSameAccountSession(
  a: AccountIdentityLike | null | undefined,
  b: AccountIdentityLike | null | undefined,
): boolean {
  if (!a || !b) return false;
  return accountSessionKey(a) === accountSessionKey(b);
}

export interface AccountSessionMarker {
  sessionKey: string;
  epoch: number;
}

export interface AccountSyncRequestToken {
  platform: CloudPlatformId;
  seq: number;
  sessionEpoch: number;
  sessionKey: string;
}

/**
 * Tracks session epochs and request sequence numbers so async responses from a
 * logged-out account, a replaced account, or an older duplicate sync request
 * cannot overwrite newer state.
 */
export class AccountSyncGuard {
  private readonly epochs: Record<CloudPlatformId, number> = {
    netease: 0,
    qq: 0,
    kugou: 0,
  };
  private readonly requestSeq: Record<CloudPlatformId, number> = {
    netease: 0,
    qq: 0,
    kugou: 0,
  };
  private readonly sessionKeys: Partial<Record<CloudPlatformId, string>> = {};

  noteConnection(account: AccountIdentityLike): void {
    const platform = account.platform;
    this.epochs[platform] += 1;
    this.requestSeq[platform] += 1;
    this.sessionKeys[platform] = accountSessionKey(account);
  }

  noteLogout(platform: CloudPlatformId): void {
    this.epochs[platform] += 1;
    this.requestSeq[platform] += 1;
    delete this.sessionKeys[platform];
  }

  noteExternalSyncApplied(account: AccountIdentityLike): void {
    const platform = account.platform;
    this.requestSeq[platform] += 1;
    this.sessionKeys[platform] = accountSessionKey(account);
  }

  beginRequest(
    platform: CloudPlatformId,
    account: AccountIdentityLike,
  ): AccountSyncRequestToken {
    const seq = this.requestSeq[platform] + 1;
    this.requestSeq[platform] = seq;
    const token: AccountSyncRequestToken = {
      platform,
      seq,
      sessionEpoch: this.epochs[platform],
      sessionKey: accountSessionKey(account),
    };
    this.sessionKeys[platform] = token.sessionKey;
    return token;
  }

  isRequestCurrent(token: AccountSyncRequestToken): boolean {
    if (this.requestSeq[token.platform] !== token.seq) return false;
    if (this.epochs[token.platform] !== token.sessionEpoch) return false;
    const currentKey = this.sessionKeys[token.platform];
    return currentKey === undefined || currentKey === token.sessionKey;
  }

  captureSessionMarkers(
    accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  ): Partial<Record<CloudPlatformId, AccountSessionMarker>> {
    const markers: Partial<Record<CloudPlatformId, AccountSessionMarker>> = {};
    for (const platform of ['netease', 'qq', 'kugou'] as const) {
      const account = accounts[platform];
      if (!account) continue;
      markers[platform] = {
        sessionKey: accountSessionKey(account),
        epoch: this.epochs[platform],
      };
    }
    return markers;
  }

  isRestoredSessionCurrent(
    platform: CloudPlatformId,
    marker: AccountSessionMarker | undefined,
    liveAccounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  ): boolean {
    if (!marker) return false;
    const live = liveAccounts[platform];
    if (!live) return false;
    if (this.epochs[platform] !== marker.epoch) return false;
    return accountSessionKey(live) === marker.sessionKey;
  }
}

export function autoSyncAccountKey(
  account: Pick<PlatformAccount, 'platform' | 'uid'>,
): string {
  return `${account.platform}:${normalizeSessionUid(account.platform, account.uid)}`;
}

export function isAutoSyncEligibleAccount(
  account: PlatformAccount | null | undefined,
): account is PlatformAccount {
  return Boolean(
    account &&
      account.authStatus !== 'expired' &&
      !(account.platform === 'kugou' && account.syncWarning?.startsWith(KUGOU_VERIFICATION_REQUIRED)) &&
      (account.cookie || account.token || account.uid),
  );
}

function readAutoSyncSuccessMap(): Record<string, number> {
  const raw = loadJson<unknown>(AUTO_SYNC_SUCCESS_KEY, {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      clean[key] = value;
    }
  }
  return clean;
}

export function selectAutoSyncTargets(
  accounts: Array<PlatformAccount | undefined>,
  now: number,
  cooldownMs: number = AUTO_SYNC_COOLDOWN_MS,
  successMap: Record<string, number> = readAutoSyncSuccessMap(),
): PlatformAccount[] {
  const seen = new Set<string>();
  const targets: PlatformAccount[] = [];
  for (const account of accounts) {
    if (!isAutoSyncEligibleAccount(account)) continue;
    const key = autoSyncAccountKey(account);
    if (seen.has(key)) continue;
    seen.add(key);
    const lastSuccess = successMap[key] ?? 0;
    if (lastSuccess > 0 && now - lastSuccess < cooldownMs) continue;
    targets.push(account);
  }
  return targets;
}

export function recordAutoSyncSuccess(
  account: Pick<PlatformAccount, 'platform' | 'uid'>,
  timestamp: number = Date.now(),
): void {
  const successMap = readAutoSyncSuccessMap();
  successMap[autoSyncAccountKey(account)] = timestamp;
  saveJson(AUTO_SYNC_SUCCESS_KEY, successMap);
}

export interface PlaylistPlaybackSnapshot {
  currentCardId: string | null;
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
}

/**
 * Reconciles the active playback queue after a playlist is re-synced.
 * When the currently playing track is still present its new index is used;
 * when the re-sync removed it, the track stays anchored at its previous queue
 * position instead of jumping to index 0 and mismatching currentTrack.
 */
export function reconcilePlaylistResyncPlayback(
  cardId: string,
  nextTracks: Track[],
  player: PlaylistPlaybackSnapshot,
): { queue: Track[]; queueIndex: number } | null {
  if (player.currentCardId !== cardId) return null;
  const tracks = Array.isArray(nextTracks) ? nextTracks : [];
  const current = player.currentTrack;
  if (!current) {
    return { queue: [...tracks], queueIndex: tracks.length > 0 ? 0 : -1 };
  }

  const matchedIndex = tracks.findIndex((item) => item.id === current.id);
  if (matchedIndex >= 0) {
    return { queue: [...tracks], queueIndex: matchedIndex };
  }

  const previousQueue = Array.isArray(player.queue) ? player.queue : [];
  const previousAtCurrent =
    player.queueIndex >= 0 && previousQueue[player.queueIndex]?.id === current.id;
  let anchor = previousAtCurrent
    ? player.queueIndex
    : previousQueue.findIndex((item) => item.id === current.id);
  if (!Number.isFinite(anchor) || anchor < 0) anchor = 0;

  const insertAt = Math.min(Math.max(0, anchor), tracks.length);
  const queue = [...tracks];
  queue.splice(insertAt, 0, current);
  return { queue, queueIndex: insertAt };
}

export interface RestoredAppSettings {
  autoCheckUpdate: boolean;
  cacheLimitMb: number;
  showLyricTranslation: boolean;
  lyricOffsetSec: number;
}

export function normalizeCacheLimitMb(value: unknown, fallback: number = 1024): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(128, Math.min(4096, Math.round(parsed)));
}

export function normalizeLyricOffsetSec(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(-5, Math.min(5, Math.round(parsed * 2) / 2));
}

/**
 * Reads the App-owned settings that live outside mirrored zustand stores
 * (auto-update, audio cache limit, lyric preferences) after a mirror restore.
 */
export function readRestoredAppSettings(): RestoredAppSettings {
  const rawAutoCheck = loadJson<unknown>(AUTO_CHECK_UPDATE_KEY, true);
  const rawCacheLimit = loadJson<unknown>(AUDIO_CACHE_LIMIT_KEY, 1024);
  const rawLyricPrefs = loadJson<unknown>(LYRIC_PREFS_KEY, null);
  const lyricPrefs =
    rawLyricPrefs && typeof rawLyricPrefs === 'object' && !Array.isArray(rawLyricPrefs)
      ? (rawLyricPrefs as { showLyricTranslation?: unknown; lyricOffsetSec?: unknown })
      : null;

  return {
    autoCheckUpdate: rawAutoCheck !== false,
    cacheLimitMb: normalizeCacheLimitMb(rawCacheLimit),
    showLyricTranslation: lyricPrefs?.showLyricTranslation !== false,
    lyricOffsetSec: normalizeLyricOffsetSec(lyricPrefs?.lyricOffsetSec),
  };
}
