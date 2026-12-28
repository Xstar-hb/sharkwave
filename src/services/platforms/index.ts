import type { HttpRequester } from '../../plugins/httpBridge';
import type { AudioQuality, Track } from '../../types/music';
import {
  createKuGouQr,
  fetchKuGouLyric,
  fetchKuGouSongUrl,
  loginKuGouWithCookie,
  loginKuGouWithSmsCode,
  pollKuGouQr,
  sendKuGouSmsCode,
  syncKuGouAccount,
  toggleKuGouTrackLike,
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
  toggleNeteaseTrackLike,
} from './neteaseService';
import {
  createQQQr,
  fetchQQLyric,
  fetchQQPlaylistCard,
  fetchQQSongUrl,
  loginQQWithCookie,
  lookupQQByUin,
  pollQQQr,
  syncQQAccount,
  toggleQQTrackLike,
} from './qqService';
import type {
  CloudPlatformId,
  FavoriteSyncResult,
  PlatformAccount,
  PlatformSyncResult,
  QrPollResult,
  QrSession,
} from './types';

export * from './types';
export { fetchFullAlbumDetails, type HydratedAlbumInfo } from './albumDetailService';
export { fetchNeteasePlaylistCard, fetchQQPlaylistCard };
export { sendKuGouSmsCode, loginKuGouWithSmsCode };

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
): Promise<{ url: string; headers?: Record<string, string>; isTrial?: boolean } | null> {
  if (track.platform === 'netease') {
    return fetchNeteaseSongUrl(track.id, accounts.netease?.cookie, quality, requester);
  }
  if (track.platform === 'qq') {
    const rawItem = track.rawPluginItem as { songmid?: string; mid?: string } | undefined;
    const mid = rawItem?.songmid || rawItem?.mid || track.id;
    return fetchQQSongUrl(mid, accounts.qq?.cookie, requester, quality);
  }
  if (track.platform === 'kugou') {
    const rawItem = track.rawPluginItem as { hash?: string } | undefined;
    const hash = rawItem?.hash || track.id;
    return fetchKuGouSongUrl(hash, accounts.kugou?.cookie, requester);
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
  if (track.platform === 'qq') {
    const rawItem = track.rawPluginItem as { songmid?: string; mid?: string } | undefined;
    const mid = rawItem?.songmid || rawItem?.mid || track.id;
    return fetchQQLyric(mid, accounts.qq?.cookie, requester);
  }
  if (track.platform === 'kugou') {
    const rawItem = track.rawPluginItem as { hash?: string } | undefined;
    const hash = rawItem?.hash || track.id;
    return fetchKuGouLyric(hash, accounts.kugou?.cookie, requester);
  }
  return null;
}

export async function syncPlatformTrackFavorite(
  track: Track,
  like: boolean,
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  requester?: HttpRequester,
): Promise<FavoriteSyncResult> {
  if (track.platform === 'netease') {
    const acc = accounts.netease;
    if (!acc?.cookie) {
      return {
        synced: false,
        liked: like,
        platformLabel: '网易云',
        playlistName: '我喜欢的音乐',
        reason: 'auth-required',
      };
    }
    const ok = await toggleNeteaseTrackLike(track.id, like, acc.cookie, requester);
    return {
      synced: ok,
      liked: like,
      platformLabel: '网易云',
      playlistName: '我喜欢的音乐',
      reason: ok ? 'ok' : 'failed',
    };
  }

  if (track.platform === 'qq') {
    const acc = accounts.qq;
    if (!acc?.cookie) {
      return {
        synced: false,
        liked: like,
        platformLabel: 'QQ音乐',
        playlistName: '我喜欢',
        reason: 'auth-required',
      };
    }
    const ok = await toggleQQTrackLike(track, like, acc, requester);
    return {
      synced: ok,
      liked: like,
      platformLabel: 'QQ音乐',
      playlistName: '我喜欢',
      reason: ok ? 'ok' : 'failed',
    };
  }

  if (track.platform === 'kugou') {
    const acc = accounts.kugou;
    if (!acc?.token && !acc?.cookie) {
      return {
        synced: false,
        liked: like,
        platformLabel: '酷狗',
        playlistName: '我喜欢',
        reason: 'auth-required',
      };
    }
    const ok = await toggleKuGouTrackLike(track, like, acc, requester);
    return {
      synced: ok,
      liked: like,
      platformLabel: '酷狗',
      playlistName: '我喜欢',
      reason: ok ? 'ok' : 'failed',
    };
  }

  return {
    synced: false,
    liked: like,
    reason: track.platform === 'local' || track.platform === 'demo' ? 'local-only' : 'unsupported',
  };
}
