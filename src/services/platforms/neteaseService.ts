import { isFullStream } from '../../plugins/streamAvailability';
import type { PlaybackIssue } from './playbackNotice';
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

function readCookieValue(cookie: string | undefined, name: string): string {
  if (!cookie) return '';
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(cookie);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

function withBaseNeteaseCookie(cookie?: string): string {
  const trimmed = cookie?.trim() || '';
  if (!trimmed) return NETEASE_BASE_COOKIE;
  // Force os=pc; appver=2.9.7 even if mobile WebView login captured os=h5 / os=android
  return mergeCookieHeader(trimmed, { os: 'pc', appver: '2.9.7' });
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
  // Write endpoints (like / playlist manipulate) are rejected without the csrf_token matching __csrf
  const csrf = readCookieValue(cookie, '__csrf');
  const body = csrf ? { ...payload, csrf_token: csrf } : payload;
  const sep = path.includes('?') ? '&' : '?';
  const url = csrf
    ? `https://music.163.com${path}${sep}csrf_token=${encodeURIComponent(csrf)}`
    : `https://music.163.com${path}`;
  const res = await requester<T>({
    url,
    method: 'POST',
    headers,
    data: encryptWeapi(body),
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
      header: JSON.stringify({
        os: 'pc',
        appver: '2.9.7',
        ...(readCookieValue(cookie, 'MUSIC_U') ? { MUSIC_U: readCookieValue(cookie, 'MUSIC_U') } : {}),
      }),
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
      account: {
        ...account, loginMethod: 'qr', authStatus: 'authenticated',
        canReadPlaylists: true, canPlayFormalTracks: true, playbackKeyReady: true,
      },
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
  if (Array.isArray(pl.trackIds) && pl.trackIds.length > rawSongs.length) {
    const existingIds = new Set(rawSongs.map((s) => Number(s.id)));
    const missingIds = pl.trackIds
      .slice(0, 400)
      .map((item) => item.id)
      .filter((id) => !existingIds.has(id));
    for (let offset = 0; offset < missingIds.length; offset += 200) {
      const batch = missingIds.slice(offset, offset + 200);
      const detail = await postWeapi<{ songs?: Array<Record<string, unknown>> }>(
        '/weapi/v3/song/detail',
        { c: JSON.stringify(batch.map((id) => ({ id }))) },
        cookie,
        requester,
      ).catch(() => null);
      if (detail?.data?.songs?.length) {
        rawSongs = [...rawSongs, ...detail.data.songs];
      }
    }
  }

  return makePlaylist(playlistId, pl.name, pl.creator?.nickname, artwork, rawSongs);
}

// A single anonymous metadata request. Do not resolve playback links or sync a personal account.
export async function fetchPublicChart(requester: HttpRequester = httpRequest): Promise<AlbumCard> {
  const id = '3778678';
  const res = await requester<{
    playlist?: { name?: string; coverImgUrl?: string; tracks?: Record<string, unknown>[] };
  }>({
    url: 'https://music.163.com/api/v6/playlist/detail?id=3778678&n=60&s=0',
    method: 'GET',
    headers: { Referer: 'https://music.163.com/' },
    responseType: 'json',
    timeout: 6500,
  });
  const list = res.data?.playlist;
  const tracks = list?.tracks?.filter(track => track?.id && track.name).slice(0, 60);
  if (!tracks?.length) throw new Error('未能加载热歌榜');
  return {
    ...makePlaylist(id, list?.name || '热歌榜', '网易云音乐', toHttpsUrl(list?.coverImgUrl), tracks),
    id: 'explore:netease:hot',
  };
}

function makePlaylist(
  playlistId: string, name: string | undefined, creator: string | undefined,
  artwork: string, rawSongs: Record<string, unknown>[],
): AlbumCard {
  const tracks = rawSongs.map((s) => mapNeteaseSong(s, artwork));
  const title = name || `网易云歌单 #${playlistId}`;
  const dominantColor = pickColorForSeed(title);
  return {
    id: `synced:netease:${playlistId}`,
    title,
    subtitle: `${creator || '网易云音乐'} · ${tracks.length} 首`,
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

// Ask for metadata only when a failed player response did not explain the restriction.
// A public listing cannot prove a user's membership or why a particular release is unavailable.
export async function neteaseCatalogIssue(
  trackId: string,
  requester: HttpRequester = httpRequest,
): Promise<PlaybackIssue | undefined> {
  const id = trackId.replace(/^netease:/, '');
  if (!/^\d+$/.test(id)) return;
  const response = await requester<{
    privileges?: { id: number; st?: number; fee?: number }[];
  }>({
    url: 'https://music.163.com/api/v3/song/detail',
    params: { c: JSON.stringify([{ id: Number(id) }]) },
    method: 'GET',
    responseType: 'json',
    timeout: 1500,
  }).catch(() => null);
  if (response?.status !== 200 || !Array.isArray(response.data?.privileges)) return;
  const privilege = response.data.privileges.find(item => String(item?.id) === id);
  if (privilege?.st === -200) return 'unavailable';
  if (privilege?.fee === 1) return 'vip';
}

interface SongResponse {
  code?: number;
  msg?: string;
  message?: string;
  data?: Array<{
    url?: string;
    code?: number;
    fee?: number;
    freeTrialInfo?: unknown;
    message?: string;
  }>;
}

export interface PlaybackLookup {
  signal?: AbortSignal;
  onIssue?: (issue: PlaybackIssue) => void;
}

export async function fetchNeteaseSongUrl(
  songId: string,
  cookie?: string,
  quality: AudioQuality = 'high',
  requester: HttpRequester = httpRequest,
  options: PlaybackLookup & { webOnly?: boolean } = {},
): Promise<{ url: string; headers?: Record<string, string>; isTrial?: boolean } | null> {
  const cleanId = songId.replace(/^netease:/, '');
  if (!/^\d+$/.test(cleanId)) return null;

  const preferred = NETEASE_QUALITY_MAP[quality];
  const levels = preferred === 'standard' ? [preferred] : [preferred, 'standard'];
  const headers = { Referer: 'https://music.163.com', 'User-Agent': NETEASE_UA };
  const ids = JSON.stringify([Number(cleanId)]);
  let preview: { url: string; headers: typeof headers; isTrial: true } | null = null;
  let issue: PlaybackIssue | undefined;
  let received = false;
  // A slow first request must leave time for the signed-in fallback within the direct budget.
  const request: HttpRequester = config => requester({ ...config, timeout: 2400 });
  for (const web of options.webOnly ? [true] : [false, true]) {
    for (const level of levels) {
      if (options.signal?.aborted) return null;
      const response = await (web
        ? postWeapi<SongResponse>('/weapi/song/enhance/player/url/v1',
            { ids, level, encodeType: 'aac' }, cookie, request)
        : postEapi<SongResponse>('/eapi/song/enhance/player/url/v1', '/api/song/enhance/player/url/v1',
            { ids, level, encodeType: level === 'lossless' ? 'flac' : 'mp3' }, cookie, request)
      ).catch(() => null);
      if (options.signal?.aborted) return null;
      if (!response) continue;
      received = true;
      const body = response.data;
      const entry = body?.data?.[0];
      const message = entry?.message || body?.message || body?.msg || '';
      if (response.status === 401 || body?.code === 301 || body?.code === 401 || entry?.code === 301 ||
          /请先登录|登录已失效/.test(message)) {
        options.onIssue?.('login');
        return null;
      }
      if (response.status >= 400) continue;
      const url = toHttpsUrl(entry?.url);
      if (url && isFullStream({ url })) {
        if (!entry?.freeTrialInfo) return { url, headers, isTrial: false };
        // Keep a preview for callers that distinguish it, never stop looking for authorized full audio.
        preview ??= { url, headers, isTrial: true };
      }
      if (/暂无版权|没有版权|无版权/.test(message)) issue = 'copyright';
      else if (/需单独购买|请先购买|需购买专辑/.test(message)) issue = 'purchase';
      else if (entry?.fee === 1 || /仅限VIP|会员专享/i.test(message)) issue ??= 'vip';
      if (issue || preview) options.onIssue?.(issue ?? 'preview');
    }
  }
  if (!received) options.onIssue?.('network');
  return preview;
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

export interface NeteaseLikeResult {
  ok: boolean;
  code?: number;
  message?: string;
}

const likedPlaylistIdCache = new Map<string, string>();

async function resolveNeteaseLikedPlaylistId(
  uid: string,
  cookie: string,
  requester: HttpRequester,
): Promise<string | null> {
  const cached = likedPlaylistIdCache.get(uid);
  if (cached) return cached;
  const res = await postWeapi<{
    playlist?: Array<{ id?: number; specialType?: number; creator?: { userId?: number } }>;
  }>('/weapi/user/playlist', { uid, limit: 5, offset: 0, includeVideo: true }, cookie, requester).catch(
    () => null,
  );
  const list = res?.data?.playlist ?? [];
  const liked =
    list.find((p) => p.specialType === 5) ??
    list.find((p) => String(p.creator?.userId ?? '') === uid) ??
    null;
  if (!liked?.id) return null;
  const id = String(liked.id);
  likedPlaylistIdCache.set(uid, id);
  return id;
}

/**
 * Syncs a track into / out of the NetEase "我喜欢的音乐" playlist.
 * Tries, in order: weapi radio/like (with csrf_token) -> eapi radio/like (no csrf needed)
 * -> direct manipulation of the user's liked playlist (weapi then eapi).
 */
export async function toggleNeteaseTrackLike(
  songId: string,
  like: boolean,
  cookie?: string,
  requester: HttpRequester = httpRequest,
  uid?: string,
): Promise<NeteaseLikeResult> {
  const cleanId = songId.replace(/^netease:/, '').trim();
  if (!/^\d+$/.test(cleanId)) {
    return { ok: false, message: '无效的网易云歌曲 ID' };
  }
  if (!cookie?.trim() || !readCookieValue(cookie, 'MUSIC_U')) {
    return { ok: false, code: 301, message: '需要扫码或免扫码登录网易云后才能同步云端' };
  }

  const numId = Number(cleanId);
  const likePayload = { alg: 'itembased', trackId: numId, like, time: '3' };
  let lastCode: number | undefined;
  let lastMsg: string | undefined;
  const record = (data: { code?: number; message?: string; msg?: string } | undefined) => {
    if (typeof data?.code === 'number') lastCode = data.code;
    lastMsg = data?.message || data?.msg || lastMsg;
  };

  // 1. Web weapi radio/like (carries csrf_token & forced os=pc)
  const weapiRes = await postWeapi<{ code?: number; message?: string; msg?: string }>(
    '/weapi/radio/like',
    likePayload,
    cookie,
    requester,
  ).catch(() => null);
  if (weapiRes?.data?.code === 200) return { ok: true, code: 200 };
  record(weapiRes?.data);

  // 2. Client eapi radio/like (works with MUSIC_U even when __csrf is absent)
  const eapiRes = await postEapi<{ code?: number; message?: string; msg?: string }>(
    '/eapi/radio/like',
    '/api/radio/like',
    likePayload,
    cookie,
    requester,
  ).catch(() => null);
  if (eapiRes?.data?.code === 200) return { ok: true, code: 200 };
  record(eapiRes?.data);

  // 3. Fallback: resolve uid (if missing) & directly add/remove in user's "我喜欢的音乐" playlist
  let effectiveUid = uid?.trim() || '';
  if (!effectiveUid) {
    const acctRes = await postWeapi<{
      account?: { id?: number };
      profile?: { userId?: number };
    }>('/weapi/nuser/account/get', {}, cookie, requester).catch(() => null);
    effectiveUid = String(acctRes?.data?.profile?.userId ?? acctRes?.data?.account?.id ?? '');
  }

  if (effectiveUid) {
    const pid = await resolveNeteaseLikedPlaylistId(effectiveUid, cookie, requester);
    if (pid) {
      const manipulatePayload = {
        op: like ? 'add' : 'del',
        pid,
        trackIds: JSON.stringify([numId]),
        imme: 'true',
      };
      const isOk = (code?: number) => code === 200 || code === 502;
      const wRes = await postWeapi<{ code?: number; message?: string; msg?: string }>(
        '/weapi/playlist/manipulate/tracks',
        manipulatePayload,
        cookie,
        requester,
      ).catch(() => null);
      if (isOk(wRes?.data?.code)) return { ok: true, code: 200 };
      record(wRes?.data);

      const eRes = await postEapi<{ code?: number; message?: string; msg?: string }>(
        '/eapi/playlist/manipulate/tracks',
        '/api/playlist/manipulate/tracks',
        manipulatePayload,
        cookie,
        requester,
      ).catch(() => null);
      if (isOk(eRes?.data?.code)) return { ok: true, code: 200 };
      record(eRes?.data);
    }
  }

  if (lastCode === 301) {
    return { ok: false, code: 301, message: '网易云登录已失效，请重新登录' };
  }
  return {
    ok: false,
    code: lastCode,
    message: lastMsg || (lastCode ? `网易云返回 ${lastCode}` : '网络请求失败'),
  };
}

export async function searchNeteaseTracks(
  keyword: string,
  cookie?: string,
  limit = 15,
  requester: HttpRequester = httpRequest,
): Promise<Track[]> {
  const q = keyword.trim();
  if (!q) return [];
  type SearchResponse = {
    result?: { songs?: Array<{
      id?: number;
      name?: string;
      dt?: number;
      alia?: string[];
      ar?: Array<{ name?: string }>;
      al?: { id?: number; name?: string; picUrl?: string };
    }> };
  };
  const params = { s: q, type: 1, limit, offset: 0, total: true };
  const res = cookie
    ? await postWeapi<SearchResponse>('/weapi/cloudsearch/get/web', params, cookie, requester).catch(() => null)
    : null;
  let songs = res?.data?.result?.songs ?? [];
  if (!songs.length) {
    const query = new URLSearchParams({ s: q, type: '1', limit: String(limit), offset: '0' });
    const response = await requester<SearchResponse>({
      url: 'https://music.163.com/api/cloudsearch/pc?' + query.toString(),
      method: 'GET',
      headers: { Referer: 'https://music.163.com/' },
      responseType: 'json',
      timeout: 5500,
    }).catch(() => null);
    songs = response?.data?.result?.songs ?? [];
  }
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
      rawPluginItem: { id: s.id, albumId: s.al?.id, alia: s.alia },
    }));
}
