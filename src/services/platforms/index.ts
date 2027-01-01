import { sourceEnabled } from '../../plugins/sourceRoutes';
import type { HttpRequester } from '../../plugins/httpBridge';
import type { AudioQuality, Track } from '../../types/music';
import {
  createKuGouQr,
  fetchKuGouLyric,
  fetchKuGouPlaylistCard,
  fetchKuGouSongUrl,
  getKuGouLoginStatus,
  getKuGouPlaylistTracks,
  getKuGouUserPlaylists,
  getKuGouUserProfile,
  inspectKuGouCredentials,
  loginKuGouWithCookie,
  loginKuGouWithSmsCode,
  pollKuGouQr,
  restoreKuGouSession,
  searchKuGouTracks,
  sendKuGouSmsCode,
  syncKuGouAccount,
  toggleKuGouTrackLike,
} from './kugouService';
import {
  createNeteaseQr,
  fetchNeteaseLyric,
  fetchNeteasePlaylistCard,
  fetchNeteaseSongUrl,
  type PlaybackLookup,
  loginNeteaseWithCookie,
  lookupNeteaseByUid,
  pollNeteaseQr,
  searchNeteaseTracks,
  syncNeteaseAccount,
  toggleNeteaseTrackLike,
} from './neteaseService';
import {
  createQQQr,
  fetchQQPlaylistCard,
  fetchQQLyric,
  fetchQQSongUrl,
  getQQLoginStatus,
  getQQPlaylistTracks,
  getQQUserPlaylists,
  getQQUserProfile,
  inspectQQCookieCredentials,
  loginQQWithCookie,
  lookupQQByUin,
  pollQQQr,
  restoreQQSession,
  searchQQTracks,
  syncQQAccount,
  toggleQQTrackLike,
} from './qqService';
import {
  getPlatformProvider,
  restoreAllPlatformSessions,
} from './providerRegistry';
import type {
  CloudPlatformId,
  FavoriteSyncResult,
  PlatformAccount,
  PlatformSyncResult,
  QrPollResult,
  QrSession,
} from './types';

export * from './types';
export { getPlatformProvider, restoreAllPlatformSessions };
export { fetchFullAlbumDetails, type HydratedAlbumInfo } from './albumDetailService';
export {
  fetchNeteasePlaylistCard,
  fetchQQPlaylistCard,
  fetchKuGouPlaylistCard,
  inspectQQCookieCredentials,
  inspectKuGouCredentials,
  getQQLoginStatus,
  getQQUserProfile,
  getQQUserPlaylists,
  getQQPlaylistTracks,
  restoreQQSession,
  getKuGouLoginStatus,
  getKuGouUserProfile,
  getKuGouUserPlaylists,
  getKuGouPlaylistTracks,
  restoreKuGouSession,
};
export { sendKuGouSmsCode, loginKuGouWithSmsCode };
export { searchNeteaseTracks, searchQQTracks, searchKuGouTracks };
export {
  rescueTrackAcrossPlatforms,
  scoreTrackMatch,
  type RescueResult,
} from './crossPlatformRescue';

export async function searchDirectPlatforms(
  keyword: string,
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  platformFilter?: CloudPlatformId | 'all',
  requester?: HttpRequester,
  onResult?: (tracks: Track[]) => void,
): Promise<Track[]> {
  const q = keyword.trim();
  if (!q) return [];
  const targets: CloudPlatformId[] =
    platformFilter && platformFilter !== 'all'
      ? [platformFilter]
      : ['netease', 'qq', 'kugou'];

  const settled = await Promise.allSettled(
    targets.filter(sourceEnabled).map((p) => {
      if (p === 'netease') return searchNeteaseTracks(q, accounts.netease?.cookie, 12, requester);
      if (p === 'qq') return searchQQTracks(q, accounts.qq?.cookie, 12, requester);
      return searchKuGouTracks(q, accounts.kugou?.cookie, 12, requester);
    }).map(request => request.then(tracks => {
      if (tracks.length) onResult?.(tracks);
      return tracks;
    })),
  );

  const buckets = settled.map((s) => (s.status === 'fulfilled' ? s.value : []));
  const maxLen = Math.max(0, ...buckets.map((b) => b.length));
  const interleaved: Track[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < maxLen; i += 1) {
    for (const bucket of buckets) {
      const item = bucket[i];
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        interleaved.push(item);
      }
    }
  }
  return interleaved;
}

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
  kuGouDeviceId?: string,
): Promise<QrPollResult> {
  if (platform === 'netease') return pollNeteaseQr(token, requester);
  if (platform === 'qq') return pollQQQr(token, requester);
  return pollKuGouQr(token, requester, kuGouDeviceId);
}

export async function loginPlatformWithCookie(
  platform: CloudPlatformId,
  cookie: string,
  requester?: HttpRequester,
): Promise<PlatformAccount> {
  if (platform === 'netease') {
    const acc = await loginNeteaseWithCookie(cookie, requester);
    return {
      ...acc,
      authStatus: 'authenticated',
      playbackKeyReady: true,
      canReadPlaylists: true,
      canPlayFormalTracks: true,
    };
  }
  if (platform === 'qq') return loginQQWithCookie(cookie, requester);
  return loginKuGouWithCookie(cookie, requester);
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
  lookup?: PlaybackLookup,
): Promise<{ url: string; headers?: Record<string, string>; isTrial?: boolean } | null> {
  if (track.platform === 'netease') {
    return fetchNeteaseSongUrl(track.id, accounts.netease?.cookie, quality, requester, lookup);
  }
  if (track.platform === 'qq') {
    const rawItem = track.rawPluginItem as { songmid?: string; mid?: string; mediaMid?: string } | undefined;
    const mid = rawItem?.songmid || rawItem?.mid || track.id;
    return fetchQQSongUrl(mid, accounts.qq?.cookie, requester, quality, rawItem?.mediaMid);
  }
  if (track.platform === 'kugou') {
    const rawItem = track.rawPluginItem as {
      hash?: string;
      albumId?: string;
      audioId?: string | number;
      mixsongid?: string | number;
    } | undefined;
    const hash = rawItem?.hash || track.id;
    return fetchKuGouSongUrl(hash, accounts.kugou?.cookie, requester, {
      albumId: rawItem?.albumId,
      audioId: rawItem?.audioId ?? rawItem?.mixsongid,
    });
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
    const res = await toggleNeteaseTrackLike(track.id, like, acc.cookie, requester, acc.uid);
    return {
      synced: res.ok,
      liked: like,
      platformLabel: '网易云',
      playlistName: '我喜欢的音乐',
      reason: res.ok ? 'ok' : res.code === 301 ? 'auth-required' : 'failed',
      error: res.ok ? undefined : res.message,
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
