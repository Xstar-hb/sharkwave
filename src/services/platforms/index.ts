import type { HttpRequester } from '../../plugins/httpBridge';
import type { AudioQuality, Track } from '../../types/music';
import {
  createKuGouQr,
  loginKuGouWithCookie,
  pollKuGouQr,
  syncKuGouAccount,
} from './kugouService';
import {
  createNeteaseQr,
  fetchNeteaseLyric,
  fetchNeteasePlaylistCard,
  fetchNeteaseSongUrl,
  loginNeteaseWithCookie,
  lookupNeteaseByUid,
  pollNeteaseQr,
  syncNeteaseAccount,
} from './neteaseService';
import {
  createQQQr,
  fetchQQPlaylistCard,
  loginQQWithCookie,
  lookupQQByUin,
  pollQQQr,
  syncQQAccount,
} from './qqService';
import type {
  CloudPlatformId,
  PlatformAccount,
  PlatformSyncResult,
  QrPollResult,
  QrSession,
} from './types';

export * from './types';
export { fetchNeteasePlaylistCard, fetchQQPlaylistCard };

export async function createPlatformQr(
  platform: CloudPlatformId,
  requester?: HttpRequester,
): Promise<QrSession> {
  if (platform === 'netease') return createNeteaseQr(requester);
  if (platform === 'qq') return createQQQr(requester);
  return createKuGouQr(requester);
}

export async function pollPlatformQr(
  platform: CloudPlatformId,
  token: string,
  requester?: HttpRequester,
): Promise<QrPollResult> {
  if (platform === 'netease') return pollNeteaseQr(token, requester);
  if (platform === 'qq') return pollQQQr(token, requester);
  return pollKuGouQr(token, requester);
}

export async function loginPlatformWithCookie(
  platform: CloudPlatformId,
  cookie: string,
  requester?: HttpRequester,
): Promise<PlatformAccount> {
  if (platform === 'netease') return loginNeteaseWithCookie(cookie, requester);
  if (platform === 'qq') return loginQQWithCookie(cookie, requester);
  return loginKuGouWithCookie(cookie);
}

export async function lookupPlatformByUid(
  platform: CloudPlatformId,
  uid: string,
  requester?: HttpRequester,
): Promise<PlatformAccount> {
  if (platform === 'netease') return lookupNeteaseByUid(uid, requester);
  if (platform === 'qq') return lookupQQByUin(uid);
  throw new Error('酷狗音乐不支持仅凭 UID 同步，请使用扫码或 Cookie 登录');
}

export async function syncPlatformAccount(
  account: PlatformAccount,
  requester?: HttpRequester,
): Promise<PlatformSyncResult> {
  if (account.platform === 'netease') return syncNeteaseAccount(account, requester);
  if (account.platform === 'qq') return syncQQAccount(account, requester);
  return syncKuGouAccount(account, requester);
}

export async function resolveDirectPlatformTrack(
  track: Track,
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  quality: AudioQuality = 'high',
  requester?: HttpRequester,
): Promise<{ url: string; headers?: Record<string, string> } | null> {
  if (track.platform === 'netease') {
    return fetchNeteaseSongUrl(track.id, accounts.netease?.cookie, quality, requester);
  }
  return null;
}

export async function fetchDirectPlatformLyric(
  track: Track,
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  requester?: HttpRequester,
): Promise<string | null> {
  if (track.platform === 'netease') {
    return fetchNeteaseLyric(track.id, accounts.netease?.cookie, requester);
  }
  return null;
}
