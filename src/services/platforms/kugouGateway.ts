import CryptoJS from 'crypto-js';
import { httpRequest, parseCookiePairs, type HttpRequester } from '../../plugins/httpBridge';
import { pickColorForSeed } from '../../lib/neteaseWeapi';
import type { Track } from '../../types/music';
import {
  KUGOU_LITE_ANDROID_SALT,
  KUGOU_LITE_APPID,
  KUGOU_LITE_CLIENTVER,
  KUGOU_LITE_USER_AGENT,
} from './kugouSmsAuth';
import { toAsciiSafeCookieHeader } from './qqCredentials';
import type { AccountAuthStatus, PlatformAccount } from './types';

export const KUGOU_STD_APPID = 1005;
export const KUGOU_STD_CLIENTVER = 20489;
export const KUGOU_STD_ANDROID_SALT = 'OIlwieks28dk2k092lksi2UIkp';
export const KUGOU_WEB_SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';
export const KUGOU_SRC_APPID = 2919;
export const KUGOU_DEFAULT_MID = '12345678901234567890123456789012';
export const KUGOU_STD_ANDROID_UA = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi';
export const KUGOU_WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export type KuGouEditionFlavor = 'standard' | 'lite';

export interface KuGouCredentialInspection {
  uid: string;
  token: string;
  mid: string;
  dfid: string;
  vipType: number;
  cookieNickname: string;
  cookieAvatar: string;
  primaryFlavor: KuGouEditionFlavor;
  normalizedCookie: string;
  asciiCookieHeader: string;
  authStatus: AccountAuthStatus;
}

export function md5Hex(input: string): string {
  return CryptoJS.MD5(input).toString(CryptoJS.enc.Hex);
}

export function signKuGouParams(
  params: Record<string, string | number>,
  bodyText = '',
  mode: 'web' | KuGouEditionFlavor = 'web',
): string {
  const salt =
    mode === 'web'
      ? KUGOU_WEB_SALT
      : mode === 'lite'
        ? KUGOU_LITE_ANDROID_SALT
        : KUGOU_STD_ANDROID_SALT;
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${typeof params[k] === 'object' ? JSON.stringify(params[k]) : params[k]}`)
    .join('');
  return md5Hex(`${salt}${sorted}${bodyText}${salt}`);
}

function decodeCookieVal(raw?: string): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw.replace(/\+/g, '%20')).trim();
  } catch {
    return raw.trim();
  }
}

export function inspectKuGouCredentials(
  accountOrCookie?: PlatformAccount | string,
): KuGouCredentialInspection {
  const rawCookie =
    typeof accountOrCookie === 'string'
      ? accountOrCookie
      : accountOrCookie?.cookie || '';
  const pairs = parseCookiePairs(rawCookie);

  const rawUid =
    (typeof accountOrCookie === 'object' && accountOrCookie?.uid !== 'kugou'
      ? accountOrCookie?.uid
      : '') ||
    pairs.userid ||
    pairs.UserID ||
    pairs.user_id ||
    pairs.KG_USERID ||
    pairs.KugooID ||
    pairs.uid ||
    '';
  const uid = String(rawUid).replace(/\D/g, '');

  const rawToken =
    (typeof accountOrCookie === 'object' ? accountOrCookie?.token : '') ||
    pairs.token ||
    pairs.KG_TOKEN ||
    pairs.Token ||
    pairs.vip_token ||
    pairs.t ||
    (!rawCookie.includes('=') ? rawCookie.trim() : '');
  const token = String(rawToken || '').trim();

  const mid = pairs.kg_mid || pairs.KUGOU_API_MID || KUGOU_DEFAULT_MID;
  const dfid = pairs.kg_dfid || pairs.dfid || '-';
  const vipType =
    Number(pairs.vip_type || pairs.vipType || pairs.vip || pairs.is_vip || 0) ||
    (typeof accountOrCookie === 'object' && accountOrCookie?.vip ? 1 : 0);

  const isLite =
    pairs.appid === String(KUGOU_LITE_APPID) ||
    (typeof accountOrCookie === 'object' && accountOrCookie?.loginMethod === 'sms');
  const primaryFlavor: KuGouEditionFlavor = isLite ? 'lite' : 'standard';

  if (uid) pairs.userid = uid;
  if (token) pairs.token = token;
  if (!pairs.KUGOU_API_MID) pairs.KUGOU_API_MID = mid;

  const cookieNickname = decodeCookieVal(
    pairs.nickname || pairs.nick || pairs.username || pairs.NickName,
  );
  const rawAvatar = decodeCookieVal(pairs.avatar || pairs.user_pic || pairs.pic);
  const cookieAvatar = rawAvatar ? rawAvatar.replace(/^http:\/\//i, 'https://') : '';

  const normalizedCookie = Object.entries(pairs)
    .filter(([k, v]) => Boolean(k && v))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  const asciiCookieHeader = toAsciiSafeCookieHeader(pairs);

  return {
    uid,
    token,
    mid,
    dfid,
    vipType,
    cookieNickname,
    cookieAvatar,
    primaryFlavor,
    normalizedCookie,
    asciiCookieHeader,
    authStatus: uid && token ? 'authenticated' : 'unauthenticated',
  };
}

export async function kugouGatewayRequest<T = Record<string, unknown>>(options: {
  path: string;
  baseUrl?: string;
  method?: 'GET' | 'POST';
  params?: Record<string, string | number>;
  data?: unknown;
  router?: string;
  creds: KuGouCredentialInspection;
  flavor?: KuGouEditionFlavor;
  requester?: HttpRequester;
}): Promise<T | null> {
  const {
    path,
    baseUrl = 'https://gateway.kugou.com',
    method = 'GET',
    params: extraParams = {},
    data,
    router,
    creds,
    flavor = creds.primaryFlavor,
    requester = httpRequest,
  } = options;

  const appid = flavor === 'lite' ? KUGOU_LITE_APPID : KUGOU_STD_APPID;
  const clientver = flavor === 'lite' ? KUGOU_LITE_CLIENTVER : KUGOU_STD_CLIENTVER;
  const ua = flavor === 'lite' ? KUGOU_LITE_USER_AGENT : KUGOU_STD_ANDROID_UA;
  const clienttime = Math.floor(Date.now() / 1000);

  const queryParams: Record<string, string | number> = {
    dfid: creds.dfid || '-',
    mid: creds.mid || KUGOU_DEFAULT_MID,
    uuid: '-',
    appid,
    clientver,
    clienttime,
    ...(creds.token ? { token: creds.token } : {}),
    ...(creds.uid ? { userid: Number(creds.uid) || creds.uid } : {}),
    ...extraParams,
  };

  const bodyText =
    data === undefined || data === null
      ? ''
      : typeof data === 'string'
        ? data
        : JSON.stringify(data);

  queryParams.signature = signKuGouParams(queryParams, bodyText, flavor);
  const qs = new URLSearchParams(
    Object.entries(queryParams).map(([k, v]) => [k, String(v)]),
  ).toString();

  const headers: Record<string, string> = {
    'User-Agent': ua,
    dfid: creds.dfid || '-',
    mid: creds.mid || KUGOU_DEFAULT_MID,
    clienttime: String(clienttime),
    'kg-rc': '1',
    'kg-thash': '5d816a0',
    'kg-rec': '1',
    'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
  };
  if (router) headers['x-router'] = router;
  if (bodyText) headers['Content-Type'] = 'application/json';
  if (creds.asciiCookieHeader) headers.Cookie = creds.asciiCookieHeader;

  const res = await requester<T>({
    url: `${baseUrl}${path}?${qs}`,
    method,
    headers,
    ...(bodyText ? { data: bodyText } : {}),
    responseType: 'json',
    timeout: 15_000,
  }).catch(() => null);

  const result = res?.data;
  // Some gateway responses are JSON strings (text/plain) on Android.
  if (typeof result === 'string') {
    try { return JSON.parse(stripKuGouTaggedJson(result.trim())) as T; }
    catch { return null; }
  }
  return result ?? null;
}

export function normalizeKuGouPlaylistListId(rawId: string): string {
  const value = String(rawId || '').trim();
  const match = /^collection_\d+_\d+_(\d+)_/.exec(value);
  return match ? match[1] : value;
}

export function stripKuGouTaggedJson(text: string): string {
  return String(text || '')
    .replace(/^<!--KG_TAG_RES_START-->/, '')
    .replace(/<!--KG_TAG_RES_END-->$/, '')
    .trim();
}

export function mapRawKuGouSongToTrack(
  raw: Record<string, unknown>,
  idx: number,
  fallbackAlbum: string,
  fallbackCover: string,
): Track | null {
  const audio = raw.audio_info && typeof raw.audio_info === 'object' ? raw.audio_info as Record<string, unknown> : {};
  const hash = String(
    raw.FileHash || raw.hash || raw.file_hash || raw.filehash || raw.HQFileHash || raw.SQFileHash ||
      raw.hash_128 || raw.fileHash || audio.hash_128 || audio.hash || audio.file_hash || '',
  ).trim();
  const audioId = String(
    raw.ID || raw.audio_id || raw.album_audio_id || raw.mixsongid || raw.mixsong_id || raw.audioid || raw.Audioid ||
      raw.audioId || raw.albumAudioId || raw.mixSongId || audio.audio_id || audio.album_audio_id ||
      audio.mixsongid || audio.mixsong_id || '',
  ).trim();
  const albumId = String(raw.AlbumID || raw.album_id || raw.albumid || '').trim();

  const singerInfo = Array.isArray(raw.singerinfo)
    ? (raw.singerinfo as Array<{ name?: string; singername?: string; author_name?: string }>)
    : [];
  let artist = String(
    raw.SingerName ||
      raw.singername || raw.singer_name ||
      raw.author_name ||
      raw.singer || audio.author_name || audio.singername ||
      singerInfo
        .map((s) => s?.name || s?.singername || s?.author_name)
        .filter(Boolean)
        .join(' / ') ||
      '',
  ).trim();

  const rawName = String(
    raw.SongName || raw.songname || raw.song_name || raw.songName || raw.name || raw.file_name || raw.filename || raw.fileName ||
      raw.audio_name || raw.ori_audio_name || audio.songname || audio.filename || audio.name || '',
  )
    .replace(/\.(mp3|flac|m4a|ape|wav)$/i, '')
    .trim();

  let title = rawName;
  if (rawName.includes(' - ')) {
    const sep = rawName.indexOf(' - ');
    const left = rawName.slice(0, sep).trim();
    const right = rawName.slice(sep + 3).trim();
    if (!artist) artist = left;
    if (right && (!raw.SongName && !raw.songname || rawName.startsWith(`${artist} - `))) {
      title = right;
    }
  }

  if (!hash && !audioId) return null;
  if (!title) title = `曲目 ${idx + 1}`;
  if (!artist) artist = '未知歌手';

  const albumInfo =
    raw.albuminfo && typeof raw.albuminfo === 'object'
      ? (raw.albuminfo as Record<string, unknown>)
      : {};
  const album = String(
    raw.AlbumName || raw.album_name || raw.album || albumInfo.name || fallbackAlbum || title,
  ).trim();

  const rawCover = String(
    raw.Image ||
      raw.Pic ||
      raw.cover ||
      raw.album_img ||
      raw.imgUrl || audio.img ||
      albumInfo.sizable_cover ||
      albumInfo.imgurl ||
      albumInfo.cover ||
      '',
  ).trim();
  const artwork = rawCover
    ? rawCover.replace('{size}', '300').replace(/^http:\/\//i, 'https://')
    : fallbackCover;

  const rawDur = Number(
    raw.Duration ?? raw.duration ?? raw.TimeLength ?? raw.timelen ?? raw.timelength ?? audio.timelength ?? audio.duration ?? 0,
  ) || 0;
  const duration = rawDur > 10_000 ? Math.round(rawDur / 1000) : Math.max(0, Math.round(rawDur));

  return {
    id: `kugou:${hash || audioId}`,
    title,
    artist,
    album,
    artwork,
    duration,
    platform: 'kugou',
    dominantColor: pickColorForSeed(`kugou:${albumId || album || title}`),
    rawPluginItem: {
      hash,
      albumId: albumId || undefined,
      audioId: audioId || undefined,
      mixsongid: raw.mixsongid ?? (audioId ? Number(audioId) || undefined : undefined),
      title,
      artist,
    },
  };
}
