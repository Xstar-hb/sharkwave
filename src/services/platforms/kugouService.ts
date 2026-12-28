import CryptoJS from 'crypto-js';
import { httpRequest, parseCookiePairs, type HttpRequester } from '../../plugins/httpBridge';
import { classifyColorBucket } from '../../lib/colorPalette';
import { buildAlbumsFromPlaylists, pickColorForSeed } from '../../lib/neteaseWeapi';
import type { AlbumCard, Track } from '../../types/music';
import type {
  PlatformAccount,
  PlatformSyncResult,
  QrPollResult,
  QrSession,
} from './types';

import {
  KUGOU_LITE_APPID,
  KUGOU_LITE_CLIENTVER,
  KUGOU_LITE_USER_AGENT,
  loginKuGouWithSmsCode,
  sendKuGouSmsCode,
  signatureKuGouLiteAndroid,
} from './kugouSmsAuth';

export { loginKuGouWithSmsCode, sendKuGouSmsCode };

const KUGOU_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const KUGOU_SIGN_SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';
const KUGOU_MID = '12345678901234567890123456789012';
const KUGOU_GATEWAY_UA = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi';

function signKuGouParams(params: Record<string, string>): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('');
  return CryptoJS.MD5(`${KUGOU_SIGN_SALT}${sorted}${KUGOU_SIGN_SALT}`).toString();
}

export async function createKuGouQr(
  requester: HttpRequester = httpRequest,
): Promise<QrSession> {
  const params: Record<string, string> = {
    appid: '1001',
    clienttime: String(Date.now()),
    clientver: '1000',
    mid: KUGOU_MID,
    plat: '4',
    qrcode_txt: 'https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=1001&',
    srcappid: '2919',
    type: '1',
    uuid: KUGOU_MID,
  };
  params.signature = signKuGouParams(params);
  const url = `https://login-user.kugou.com/v2/qrcode?${new URLSearchParams(params).toString()}`;
  const res = await requester<{
    status?: number;
    data?: { qrcode?: string; qrcode_img?: string };
  }>({
    url,
    method: 'GET',
    headers: { 'User-Agent': KUGOU_UA },
    responseType: 'json',
    timeout: 15_000,
  });

  const qrcode = res.data?.data?.qrcode;
  const img = res.data?.data?.qrcode_img;
  if (!qrcode || !img) {
    throw new Error('未能获取酷狗登录二维码，请稍后重试');
  }
  return {
    platform: 'kugou',
    token: qrcode,
    qrImageDataUrl: img.startsWith('data:') ? img : `data:image/png;base64,${img}`,
  };
}

export async function pollKuGouQr(
  qrcode: string,
  requester: HttpRequester = httpRequest,
): Promise<QrPollResult> {
  const params: Record<string, string> = {
    appid: '1001',
    clienttime: String(Date.now()),
    clientver: '1000',
    mid: KUGOU_MID,
    plat: '4',
    qrcode,
    srcappid: '2919',
    uuid: KUGOU_MID,
  };
  params.signature = signKuGouParams(params);
  const url = `https://login-user.kugou.com/v2/get_userinfo_qrcode?${new URLSearchParams(params).toString()}`;
  const res = await requester<{
    status?: number;
    data?: {
      status?: number;
      nickname?: string;
      pic?: string;
      token?: string;
      userid?: number | string;
    };
  }>({
    url,
    method: 'GET',
    headers: { 'User-Agent': KUGOU_UA },
    responseType: 'json',
    timeout: 15_000,
  });

  const st = res.data?.data?.status;
  if (st === 0) return { status: 'expired', message: '酷狗二维码已过期，请点击刷新' };
  if (st === 1) return { status: 'waiting', message: '请使用酷狗音乐 App 扫码登录' };
  if (st === 2) return { status: 'scanned', message: '已扫码，请在酷狗 App 中确认登录' };
  if (st === 4 && res.data?.data?.token) {
    const d = res.data.data;
    const uid = String(d.userid ?? '');
    return {
      status: 'confirmed',
      message: `已连接 ${d.nickname || '酷狗音乐用户'}`,
      account: {
        platform: 'kugou',
        uid: uid || 'kugou',
        nickname: d.nickname || '酷狗音乐用户',
        avatarUrl: d.pic?.replace(/^http:\/\//i, 'https://'),
        token: d.token,
        cookie: `token=${d.token}; userid=${uid}`,
        loginMethod: 'qr',
        connectedAt: Date.now(),
        visible: true,
      },
    };
  }
  return { status: 'waiting', message: '等待酷狗 App 扫码...' };
}

export async function loginKuGouWithCookie(rawCookie: string): Promise<PlatformAccount> {
  const trimmed = rawCookie.trim();
  const pairs = parseCookiePairs(trimmed);
  const token = pairs.token || pairs.t || (trimmed.includes('=') ? '' : trimmed);
  const uid = pairs.userid || pairs.KugooID || pairs.uid || '';
  if (!token) {
    throw new Error('未在酷狗凭据中识别到 token，请粘贴包含 token= 与 userid= 的 Cookie');
  }
  return {
    platform: 'kugou',
    uid: uid || 'kugou',
    nickname: uid ? `酷狗用户 · ${uid}` : '酷狗音乐用户',
    token,
    cookie: trimmed.includes('=') ? trimmed : `token=${token}`,
    loginMethod: 'cookie',
    connectedAt: Date.now(),
    visible: true,
  };
}

export async function syncKuGouAccount(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformSyncResult> {
  const cookiePairs = parseCookiePairs(account.cookie || '');
  const token = account.token || cookiePairs.token;
  if (!token || !account.uid || account.uid === 'kugou') {
    throw new Error('同步酷狗个人歌单需要有效 token 与 userid，请先登录');
  }
  const mid = cookiePairs.kg_mid || cookiePairs.KUGOU_API_MID || KUGOU_MID;
  const dfid = cookiePairs.kg_dfid || cookiePairs.dfid || '-';

  type SheetEntry = {
    listid?: number | string;
    global_collection_id?: string;
    name?: string;
    pic?: string;
    count?: number;
  };
  const params: Record<string, string> = {
    appid: '1001',
    clienttime: String(Math.floor(Date.now() / 1000)),
    clientver: '1000',
    mid,
    page: '1',
    pagesize: '20',
    token,
    userid: account.uid,
  };
  params.signature = signKuGouParams(params);
  const res = await requester<{ data?: { info?: SheetEntry[] } }>({
    url: `https://gateway.kugou.com/v7/get_all_list?${new URLSearchParams(params).toString()}`,
    method: 'GET',
    headers: { 'User-Agent': KUGOU_UA },
    responseType: 'json',
    timeout: 15_000,
  }).catch(() => null);

  let rawInfo = res?.data?.data?.info ?? [];
  if (rawInfo.length === 0) {
    // Fallback to KuGou Concept/Lite signed POST on cloudlist.service.kugou.com
    const clienttime = Math.floor(Date.now() / 1000);
    const bodyObj = {
      userid: Number(account.uid),
      token,
      total_ver: 979,
      type: 2,
      page: 1,
      pagesize: 20,
    };
    const bodyText = JSON.stringify(bodyObj);
    const liteParams: Record<string, string | number> = {
      dfid,
      mid,
      uuid: '-',
      appid: KUGOU_LITE_APPID,
      clientver: KUGOU_LITE_CLIENTVER,
      clienttime,
      plat: 1,
      userid: Number(account.uid),
      token,
    };
    const signature = signatureKuGouLiteAndroid(liteParams, bodyText);
    const qs = new URLSearchParams(
      Object.entries({ ...liteParams, signature }).map(([k, v]) => [k, String(v)]),
    ).toString();
    const liteRes = await requester<{
      data?: { info?: SheetEntry[]; collect?: SheetEntry[]; self?: SheetEntry[] };
    }>({
      url: `https://gateway.kugou.com/v7/get_all_list?${qs}`,
      method: 'POST',
      headers: {
        'User-Agent': KUGOU_LITE_USER_AGENT || KUGOU_GATEWAY_UA,
        dfid,
        mid,
        clienttime: String(clienttime),
        'x-router': 'cloudlist.service.kugou.com',
        'Content-Type': 'application/json',
        Cookie: account.cookie || `token=${token}; userid=${account.uid}`,
      },
      data: bodyText,
      responseType: 'json',
      timeout: 15_000,
    }).catch(() => null);
    const liteData = liteRes?.data?.data;
    rawInfo = liteData?.info ?? liteData?.self ?? liteData?.collect ?? [];
  }

  const sheets = rawInfo.filter((s) => (s.count ?? 0) > 0).slice(0, 10);
  if (sheets.length === 0) {
    throw new Error('酷狗云端暂未返回个人歌单，可在底部“插件/单链”粘贴酷狗歌单链接补充同步');
  }

  const playlists: AlbumCard[] = [];
  for (const sheet of sheets) {
    const id = String(sheet.listid ?? sheet.global_collection_id ?? '');
    if (!id) continue;
    const songRes = await requester<{
      list?: { list?: { info?: Array<{ hash?: string; filename?: string; duration?: number }> } };
    }>({
      url: `https://mobilecdn.kugou.com/api/v3/special/song?specialid=${encodeURIComponent(id)}&page=1&pagesize=80&plat=0&version=9108`,
      method: 'GET',
      headers: { 'User-Agent': KUGOU_UA },
      responseType: 'json',
      timeout: 12_000,
    }).catch(() => null);
    const items = songRes?.data?.list?.list?.info ?? [];
    const artwork = (sheet.pic || '').replace('{size}', '400').replace(/^http:\/\//i, 'https://');
    const tracks: Track[] = items.map((item, idx) => {
      const raw = item.filename || `曲目 ${idx + 1}`;
      const sep = raw.indexOf(' - ');
      const artist = sep > 0 ? raw.slice(0, sep).trim() : '未知歌手';
      const title = sep > 0 ? raw.slice(sep + 3).trim() : raw;
      return {
        id: `kugou:${item.hash || `${id}-${idx}`}`,
        title,
        artist,
        album: sheet.name || title,
        artwork,
        duration: Math.max(0, Number(item.duration ?? 0)),
        platform: 'kugou',
        dominantColor: pickColorForSeed(title),
        rawPluginItem: { hash: item.hash, title, artist },
      };
    });
    if (tracks.length > 0) {
      const title = sheet.name || `酷狗歌单 #${id}`;
      const dominantColor = pickColorForSeed(title);
      playlists.push({
        id: `synced:kugou:${id}`,
        title,
        subtitle: `酷狗音乐 · ${tracks.length} 首`,
        artwork,
        dominantColor,
        colorBucket: classifyColorBucket(dominantColor),
        platform: 'kugou',
        kind: 'playlist',
        tracks,
        sourceUrl: `https://www.kugou.com/yy/special/single/${id}.html`,
        syncedAt: Date.now(),
      });
    }
  }

  if (playlists.length === 0) {
    throw new Error('已识别酷狗歌单，但未能拉取曲目详情，建议启用酷狗音源插件协同播放');
  }

  const albums = buildAlbumsFromPlaylists(playlists, 'kugou', 80);
  const uniqueIds = new Set<string>();
  playlists.forEach((p) => p.tracks.forEach((t) => uniqueIds.add(t.id)));
  return {
    account: {
      ...account,
      lastSyncedAt: Date.now(),
      syncedPlaylistCount: playlists.length,
      syncedTrackCount: uniqueIds.size,
    },
    playlists,
    albums,
    trackCount: uniqueIds.size,
  };
}

export async function fetchKuGouSongUrl(
  songHash: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<{ url: string; headers?: Record<string, string> } | null> {
  const hash = songHash.replace(/^kugou:/, '').trim();
  if (!hash) return null;
  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  };
  if (cookie) headers.Cookie = cookie;
  const res = await requester<{ url?: string; backup_url?: string[] }>({
    url: `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(hash)}`,
    method: 'GET',
    headers,
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);
  let rawUrl = res?.data?.url || res?.data?.backup_url?.[0] || '';

  if (!rawUrl.trim() && cookie) {
    const pairs = parseCookiePairs(cookie);
    if (pairs.token && pairs.userid) {
      const mid = pairs.kg_mid || pairs.KUGOU_API_MID || KUGOU_MID;
      const dfid = pairs.kg_dfid || pairs.dfid || '-';
      const h5Params: Record<string, string> = {
        srcappid: '2919',
        clientver: '20000',
        clienttime: String(Date.now()),
        mid,
        uuid: mid,
        dfid,
        hash,
        platid: '4',
        userid: pairs.userid,
        token: pairs.token,
      };
      h5Params.signature = signKuGouParams(h5Params);
      const h5Res = await requester<{
        data?: { play_url?: string; play_backup_url?: string };
      }>({
        url: `https://wwwapi.kugou.com/play/songinfo?${new URLSearchParams(h5Params).toString()}`,
        method: 'GET',
        headers: { Referer: 'https://www.kugou.com/', 'User-Agent': KUGOU_UA, Cookie: cookie },
        responseType: 'json',
        timeout: 12_000,
      }).catch(() => null);
      rawUrl = h5Res?.data?.data?.play_url || h5Res?.data?.data?.play_backup_url || '';
    }
  }

  if (!rawUrl.trim()) return null;
  return {
    url: rawUrl.trim().replace(/^http:\/\//i, 'https://'),
    headers: { 'User-Agent': KUGOU_UA },
  };
}

export async function fetchKuGouLyric(
  songHash: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<string | null> {
  const hash = songHash.replace(/^kugou:/, '').trim();
  if (!hash) return null;
  const headers: Record<string, string> = { 'User-Agent': KUGOU_UA };
  if (cookie) headers.Cookie = cookie;
  const res = await requester<string>({
    url: `https://m.kugou.com/app/i/krc.php?cmd=100&hash=${encodeURIComponent(hash)}&timelength=300000`,
    method: 'GET',
    headers,
    responseType: 'text',
    timeout: 12_000,
  }).catch(() => null);
  const text = typeof res?.data === 'string' ? res.data.trim() : '';
  if (!text || !/\[\d{2}:\d{2}/.test(text)) {
    return null;
  }
  return text;
}

export async function toggleKuGouTrackLike(
  track: Track,
  like: boolean,
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<boolean> {
  const cookiePairs = parseCookiePairs(account.cookie || '');
  const token = account.token || cookiePairs.token;
  const uid = account.uid && account.uid !== 'kugou' ? account.uid : cookiePairs.userid || '';
  if (!token || !uid || !/^\d+$/.test(uid)) {
    return false;
  }
  const rawItem = track.rawPluginItem as { hash?: string; mixsongid?: number | string } | undefined;
  const hash = String(rawItem?.hash || track.id.replace(/^kugou:/, '')).trim();
  if (!hash) return false;

  const mid = cookiePairs.kg_mid || cookiePairs.KUGOU_API_MID || KUGOU_MID;
  const dfid = cookiePairs.kg_dfid || cookiePairs.dfid || '-';
  const clienttime = Math.floor(Date.now() / 1000);
  const bodyObj = like
    ? {
        listid: 2,
        type: 0,
        data: [
          {
            filename: `${track.artist} - ${track.title}`,
            hash,
            timelen: Math.max(0, Math.round((track.duration || 0) * 1000)),
            ...(rawItem?.mixsongid ? { mixsongid: Number(rawItem.mixsongid) } : {}),
          },
        ],
      }
    : {
        listid: 2,
        type: 0,
        data: [{ hash }],
      };
  const bodyText = JSON.stringify(bodyObj);
  const liteParams: Record<string, string | number> = {
    dfid,
    mid,
    uuid: '-',
    appid: KUGOU_LITE_APPID,
    clientver: KUGOU_LITE_CLIENTVER,
    clienttime,
    plat: 1,
    userid: Number(uid),
    token,
  };
  const signature = signatureKuGouLiteAndroid(liteParams, bodyText);
  const qs = new URLSearchParams(
    Object.entries({ ...liteParams, signature }).map(([k, v]) => [k, String(v)]),
  ).toString();
  const endpoint = like ? 'https://gateway.kugou.com/v4/add_song' : 'https://gateway.kugou.com/v4/del_song';
  const res = await requester<{ status?: number }>({
    url: `${endpoint}?${qs}`,
    method: 'POST',
    headers: {
      'User-Agent': KUGOU_LITE_USER_AGENT || KUGOU_GATEWAY_UA,
      dfid,
      mid,
      clienttime: String(clienttime),
      'x-router': 'cloudlist.service.kugou.com',
      'Content-Type': 'application/json',
      Cookie: account.cookie || `token=${token}; userid=${uid}`,
    },
    data: bodyText,
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);
  return res?.data?.status === 1;
}

export async function searchKuGouTracks(
  keyword: string,
  cookie?: string,
  limit = 15,
  requester: HttpRequester = httpRequest,
): Promise<Track[]> {
  const q = keyword.trim();
  if (!q) return [];
  const qs = new URLSearchParams({
    format: 'json',
    keyword: q,
    page: '1',
    pagesize: String(limit),
    showtype: '1',
  }).toString();
  const headers: Record<string, string> = {
    'User-Agent': KUGOU_UA,
    Referer: 'https://www.kugou.com/',
  };
  if (cookie?.trim()) {
    headers.Cookie = cookie.trim();
  }
  const res = await requester<{
    data?: {
      info?: Array<{
        hash?: string;
        songname?: string;
        singername?: string;
        album_name?: string;
        duration?: number;
        album_id?: string;
        mixsongid?: number;
      }>;
    };
  }>({
    url: `https://mobilecdn.kugou.com/api/v3/search/song?${qs}`,
    method: 'GET',
    headers,
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);

  const items = res?.data?.data?.info ?? [];
  return items
    .filter((item) => item.hash && item.songname)
    .map((item) => ({
      id: `kugou:${item.hash}`,
      title: String(item.songname),
      artist: item.singername || '未知歌手',
      album: item.album_name || '单曲',
      artwork: '',
      duration: typeof item.duration === 'number' && item.duration > 0 ? item.duration : 0,
      platform: 'kugou' as const,
      dominantColor: pickColorForSeed(`kugou:${item.album_id || item.hash}`),
      rawPluginItem: { hash: item.hash, albumId: item.album_id, mixsongid: item.mixsongid },
    }));
}
