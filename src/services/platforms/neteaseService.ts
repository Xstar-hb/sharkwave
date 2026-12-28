import QRCode from 'qrcode';
import {
  extractCookiesFromResponse,
  httpRequest,
  mergeCookieHeader,
  type HttpRequester,
} from '../../plugins/httpBridge';
import { classifyColorBucket } from '../../lib/colorPalette';
import {
  buildAlbumsFromPlaylists,
  encryptEapi,
  encryptWeapi,
  pickColorForSeed,
} from '../../lib/neteaseWeapi';
import type { AlbumCard, AudioQuality, Track } from '../../types/music';
import type {
  PlatformAccount,
  PlatformSyncResult,
  QrPollResult,
  QrSession,
} from './types';

function safeParseJson<T>(raw: unknown): T {
  if (typeof raw !== 'string') {
    return raw as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return {} as T;
  }
}

const NETEASE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const NETEASE_REAL_IP = '118.88.88.88';
const NETEASE_BASE_COOKIE = 'os=pc; appver=2.9.7';

function toHttpsUrl(url?: unknown): string {
  if (typeof url !== 'string' || !url.trim()) return '';
  return url.trim().replace(/^http:\/\//i, 'https://');
}

function withBaseNeteaseCookie(cookie?: string): string {
  const trimmed = cookie?.trim() || '';
  if (!trimmed) return NETEASE_BASE_COOKIE;
  if (/\bos=/.test(trimmed)) return trimmed;
  return `${trimmed}; ${NETEASE_BASE_COOKIE}`;
}

async function postWeapi<T = Record<string, unknown>>(
  path: string,
  payload: Record<string, unknown>,
  cookie?: string,
  requester: HttpRequester = httpRequest,
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Referer: 'https://music.163.com',
    'User-Agent': NETEASE_UA,
    'X-Real-IP': NETEASE_REAL_IP,
    Cookie: withBaseNeteaseCookie(cookie),
  };
  const res = await requester<T>({
    url: `https://music.163.com${path}`,
    method: 'POST',
    headers,
    data: encryptWeapi(payload),
    responseType: 'json',
    timeout: 15_000,
  });
  const data = safeParseJson<T>(res.data);
  return { ...res, data };
}

async function postEapi<T = Record<string, unknown>>(
  apiPath: string,
  urlPath: string,
  payload: Record<string, unknown>,
  cookie?: string,
  requester: HttpRequester = httpRequest,
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Referer: 'https://music.163.com',
    'User-Agent': NETEASE_UA,
    'X-Real-IP': NETEASE_REAL_IP,
    Cookie: withBaseNeteaseCookie(cookie),
  };
  const res = await requester<T>({
    url: `https://interface.music.163.com${apiPath}`,
    method: 'POST',
    headers,
    data: encryptEapi(urlPath, {
      ...payload,
      header: JSON.stringify({ os: 'pc', appver: '2.9.7' }),
    }),
    responseType: 'json',
    timeout: 15_000,
  });
  const data = safeParseJson<T>(res.data);
  return { ...res, data };
}

export async function createNeteaseQr(
  requester: HttpRequester = httpRequest,
): Promise<QrSession> {
  const res = await postWeapi<{ code?: number; unikey?: string }>(
    '/weapi/login/qrcode/unikey',
    { type: 1 },
    undefined,
    requester,
  );
  const unikey = res.data?.unikey;
  if (!unikey) {
    throw new Error('未能获取网易云登录二维码，请稍后重试');
  }
  const qrRawUrl = `https://music.163.com/login?codekey=${unikey}`;
  const qrImageDataUrl = await QRCode.toDataURL(qrRawUrl, {
    width: 240,
    margin: 2,
    color: { dark: '#111115', light: '#FFFFFF' },
  });
  return { platform: 'netease', token: unikey, qrImageDataUrl, qrRawUrl };
}

export async function loginNeteaseWithCookie(
  rawCookie: string,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  const cookie = rawCookie.includes('=') ? rawCookie.trim() : `MUSIC_U=${rawCookie.trim()}`;
  const res = await postWeapi<{
    code?: number;
    account?: { id?: number; vipType?: number };
    profile?: { userId?: number; nickname?: string; avatarUrl?: string; vipType?: number };
  }>('/weapi/nuser/account/get', {}, cookie, requester);

  const profile = res.data?.profile;
  const uid = String(profile?.userId ?? res.data?.account?.id ?? '');
  if (!uid || !profile?.nickname) {
    throw new Error('网易云 Cookie 无效或已过期，请重新扫码或检查 MUSIC_U');
  }
  return {
    platform: 'netease',
    uid,
    nickname: profile.nickname,
    avatarUrl: toHttpsUrl(profile.avatarUrl),
    cookie,
    vip: (profile.vipType ?? res.data?.account?.vipType ?? 0) > 0,
    loginMethod: 'cookie',
    connectedAt: Date.now(),
    visible: true,
  };
}

export async function pollNeteaseQr(
  unikey: string,
  requester: HttpRequester = httpRequest,
): Promise<QrPollResult> {
  const res = await postWeapi<{ code?: number; message?: string; nickname?: string }>(
    '/weapi/login/qrcode/client/login',
    { key: unikey, type: 1 },
    undefined,
    requester,
  );
  const code = res.data?.code;
  if (code === 800) {
    return { status: 'expired', message: '二维码已过期，请点击刷新' };
  }
  if (code === 801) {
    return { status: 'waiting', message: '请使用网易云音乐 App 扫码登录' };
  }
  if (code === 802) {
    return {
      status: 'scanned',
      message: `已扫码${res.data?.nickname ? `（${res.data.nickname}）` : ''}，请在手机上确认`,
    };
  }
  if (code === 803) {
    const cookies = extractCookiesFromResponse(res);
    const cookieHeader = mergeCookieHeader('', cookies);
    if (!cookieHeader) {
      return { status: 'expired', message: '登录成功但未拿到凭据，请改用 Cookie 登录' };
    }
    const account = await loginNeteaseWithCookie(cookieHeader, requester);
    return {
      status: 'confirmed',
      message: `已连接 ${account.nickname}`,
      account: { ...account, loginMethod: 'qr' },
    };
  }
  return { status: 'waiting', message: res.data?.message || '等待扫码...' };
}

export async function lookupNeteaseByUid(
  rawUid: string,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  const uid = rawUid.replace(/\D/g, '').trim();
  if (!uid) throw new Error('请输入有效的网易云数字 UID');
  const res = await postWeapi<{
    code?: number;
    playlist?: Array<{
      creator?: { userId?: number; nickname?: string; avatarUrl?: string; vipType?: number };
    }>;
  }>('/weapi/user/playlist', { uid, limit: 5, offset: 0, includeVideo: true }, undefined, requester);
  const list = res.data?.playlist ?? [];
  if (list.length === 0) {
    throw new Error(`未找到网易云 UID ${uid} 的公开歌单，请核对 UID`);
  }
  const own = list.find((p) => String(p.creator?.userId) === uid) ?? list[0];
  return {
    platform: 'netease',
    uid,
    nickname: own?.creator?.nickname || `网易云用户 ${uid}`,
    avatarUrl: toHttpsUrl(own?.creator?.avatarUrl),
    vip: (own?.creator?.vipType ?? 0) > 0,
    loginMethod: 'uid',
    connectedAt: Date.now(),
    visible: true,
  };
}

function mapNeteaseSong(song: Record<string, unknown>, fallbackArtwork: string): Track {
  const id = String(song.id ?? '');
  const ar = Array.isArray(song.ar)
    ? (song.ar as Array<{ name?: string }>).map((a) => a.name).filter(Boolean).join(' / ')
    : '未知歌手';
  const al = (song.al as { id?: number | string; name?: string; picUrl?: string } | undefined) ?? {};
  const artwork = toHttpsUrl(al.picUrl) || fallbackArtwork;
  const title = String(song.name ?? '未知曲目');
  const duration = Math.max(0, Math.round(Number(song.dt ?? 0) / 1000));
  return {
    id: `netease:${id}`,
    title,
    artist: ar || '未知歌手',
    album: al.name || title,
    artwork,
    duration,
    platform: 'netease',
    dominantColor: pickColorForSeed(al.name || title),
    rawPluginItem: {
      id,
      songId: id,
      albumId: al.id ? String(al.id) : undefined,
      name: title,
      artist: ar,
      album: al.name,
    },
  };
}

export async function fetchNeteasePlaylistCard(
  playlistId: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<AlbumCard> {
  const res = await postWeapi<{
    code?: number;
    playlist?: {
      id?: number;
      name?: string;
      coverImgUrl?: string;
      creator?: { nickname?: string };
      tracks?: Array<Record<string, unknown>>;
      trackIds?: Array<{ id: number }>;
    };
  }>('/weapi/v6/playlist/detail', { id: playlistId, n: 100, s: 0 }, cookie, requester);

  const pl = res.data?.playlist;
  if (!pl) throw new Error(`未能拉取网易云歌单 #${playlistId}`);

  const artwork = toHttpsUrl(pl.coverImgUrl);
  let rawSongs = Array.isArray(pl.tracks) ? pl.tracks : [];
  if (rawSongs.length < 25 && Array.isArray(pl.trackIds) && pl.trackIds.length > rawSongs.length) {
    const missingIds = pl.trackIds
      .slice(0, 120)
      .map((item) => item.id)
      .filter((id) => !rawSongs.some((s) => Number(s.id) === id));
    if (missingIds.length > 0) {
      const detail = await postWeapi<{ songs?: Array<Record<string, unknown>> }>(
        '/weapi/v3/song/detail',
        { c: JSON.stringify(missingIds.map((id) => ({ id }))) },
        cookie,
        requester,
      ).catch(() => null);
      if (detail?.data?.songs) {
        rawSongs = [...rawSongs, ...detail.data.songs];
      }
    }
  }

  const tracks = rawSongs.map((s) => mapNeteaseSong(s, artwork));
  const title = pl.name || `网易云歌单 #${playlistId}`;
  const dominantColor = pickColorForSeed(title);
  return {
    id: `synced:netease:${playlistId}`,
    title,
    subtitle: `${pl.creator?.nickname || '网易云音乐'} · ${tracks.length} 首`,
    artwork,
    dominantColor,
    colorBucket: classifyColorBucket(dominantColor),
    platform: 'netease',
    kind: 'playlist',
    tracks,
    sourceUrl: `https://music.163.com/playlist?id=${playlistId}`,
    syncedAt: Date.now(),
  };
}

export async function syncNeteaseAccount(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformSyncResult> {
  const listRes = await postWeapi<{
    playlist?: Array<{ id?: number; name?: string; trackCount?: number }>;
  }>(
    '/weapi/user/playlist',
    { uid: account.uid, limit: 16, offset: 0, includeVideo: true },
    account.cookie,
    requester,
  );
  const rawList = (listRes.data?.playlist ?? []).filter((p) => (p.trackCount ?? 0) > 0).slice(0, 12);
  if (rawList.length === 0) {
    throw new Error('该网易云账号暂无可同步的歌单');
  }

  const settled = await Promise.allSettled(
    rawList.map((p) => fetchNeteasePlaylistCard(String(p.id), account.cookie, requester)),
  );
  const playlists = settled
    .filter((r): r is PromiseFulfilledResult<AlbumCard> => r.status === 'fulfilled' && r.value.tracks.length > 0)
    .map((r) => r.value);

  const albums = buildAlbumsFromPlaylists(playlists, 'netease', 80);
  const uniqueIds = new Set<string>();
  playlists.forEach((pl) => pl.tracks.forEach((t) => uniqueIds.add(t.id)));
  const now = Date.now();
  return {
    account: {
      ...account,
      lastSyncedAt: now,
      syncedPlaylistCount: playlists.length,
      syncedTrackCount: uniqueIds.size,
    },
    playlists,
    albums,
    trackCount: uniqueIds.size,
  };
}

const NETEASE_QUALITY_MAP: Record<AudioQuality, string> = {
  super: 'lossless',
  high: 'exhigh',
  standard: 'higher',
  low: 'standard',
};

export async function fetchNeteaseSongUrl(
  songId: string,
  cookie?: string,
  quality: AudioQuality = 'high',
  requester: HttpRequester = httpRequest,
): Promise<{ url: string; headers?: Record<string, string>; isTrial?: boolean } | null> {
  const cleanId = songId.replace(/^netease:/, '');
  if (!/^\d+$/.test(cleanId)) return null;

  const preferredLevel = NETEASE_QUALITY_MAP[quality];
  const levelsToTry =
    preferredLevel === 'standard' ? ['standard'] : [preferredLevel, 'standard'];

  const mediaHeaders: Record<string, string> = {
    Referer: 'https://music.163.com',
    'User-Agent': NETEASE_UA,
  };

  // 1. Primary: EAPI player/url/v1 with X-Real-IP + os=pc (proven reliable even without MUSIC_U)
  for (const level of levelsToTry) {
    const eapiRes = await postEapi<{
      data?: Array<{ url?: string; freeTrialInfo?: unknown }>;
    }>(
      '/eapi/song/enhance/player/url/v1',
      '/api/song/enhance/player/url/v1',
      {
        ids: JSON.stringify([Number(cleanId)]),
        level,
        encodeType: level === 'lossless' ? 'flac' : 'mp3',
      },
      cookie,
      requester,
    ).catch(() => null);
    const entry = eapiRes?.data?.data?.[0];
    if (entry?.url) {
      return {
        url: toHttpsUrl(entry.url),
        headers: mediaHeaders,
        isTrial: Boolean(entry.freeTrialInfo),
      };
    }
  }

  // 2. Fallback: WEAPI player/url/v1
  for (const level of levelsToTry) {
    const weapiRes = await postWeapi<{
      data?: Array<{ url?: string; freeTrialInfo?: unknown }>;
    }>(
      '/weapi/song/enhance/player/url/v1',
      {
        ids: JSON.stringify([Number(cleanId)]),
        level,
        encodeType: 'aac',
      },
      cookie,
      requester,
    ).catch(() => null);
    const entry = weapiRes?.data?.data?.[0];
    if (entry?.url) {
      return {
        url: toHttpsUrl(entry.url),
        headers: mediaHeaders,
        isTrial: Boolean(entry.freeTrialInfo),
      };
    }
  }

  return null;
}

export async function fetchNeteaseLyric(
  songId: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<string | null> {
  const cleanId = songId.replace(/^netease:/, '');
  if (!/^\d+$/.test(cleanId)) return null;
  const res = await postWeapi<{ lrc?: { lyric?: string }; tlyric?: { lyric?: string } }>(
    '/weapi/song/lyric',
    { id: Number(cleanId), lv: -1, tv: -1, kv: -1 },
    cookie,
    requester,
  ).catch(() => null);
  const main = res?.data?.lrc?.lyric?.trim() || '';
  const trans = res?.data?.tlyric?.lyric?.trim() || '';
  if (!main) return null;
  return trans ? `${main}\n${trans}` : main;
}

export async function toggleNeteaseTrackLike(
  songId: string,
  like: boolean,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<boolean> {
  const cleanId = songId.replace(/^netease:/, '').trim();
  if (!/^\d+$/.test(cleanId) || !cookie?.trim()) {
    return false;
  }
  const res = await postWeapi<{ code?: number }>(
    '/weapi/radio/like',
    { alg: 'itembased', trackId: Number(cleanId), like, time: '3' },
    cookie,
    requester,
  ).catch(() => null);
  return res?.data?.code === 200;
}

export async function searchNeteaseTracks(
  keyword: string,
  cookie?: string,
  limit = 15,
  requester: HttpRequester = httpRequest,
): Promise<Track[]> {
  const q = keyword.trim();
  if (!q) return [];
  const res = await postWeapi<{
    code?: number;
    result?: {
      songs?: Array<{
        id?: number;
        name?: string;
        dt?: number;
        ar?: Array<{ name?: string }>;
        al?: { id?: number; name?: string; picUrl?: string };
      }>;
    };
  }>(
    '/weapi/cloudsearch/get/web',
    { s: q, type: 1, limit, offset: 0, total: true },
    cookie,
    requester,
  ).catch(() => null);

  const songs = res?.data?.result?.songs ?? [];
  return songs
    .filter((s) => s.id && s.name)
    .map((s) => ({
      id: `netease:${s.id}`,
      title: String(s.name),
      artist: (s.ar ?? []).map((a) => a.name).filter(Boolean).join(' / ') || '未知歌手',
      album: s.al?.name || '单曲',
      artwork: toHttpsUrl(s.al?.picUrl),
      duration: typeof s.dt === 'number' && s.dt > 0 ? Math.round(s.dt / 1000) : 0,
      platform: 'netease' as const,
      dominantColor: pickColorForSeed(`netease:${s.al?.id || s.id}`),
      rawPluginItem: { id: s.id, albumId: s.al?.id },
    }));
}
