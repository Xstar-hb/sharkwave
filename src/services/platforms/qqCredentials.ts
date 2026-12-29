import { parseCookiePairs } from '../../plugins/httpBridge';
import type { AccountAuthStatus } from './types';

export interface QQCredentialInspection {
  uin: string;
  playbackKey: string;
  musicKey: string;
  gtkKey: string;
  gtk: number;
  cookieNickname: string;
  cookieAvatar: string;
  normalizedCookie: string;
  asciiCookieHeader: string;
  authStatus: AccountAuthStatus;
  playbackKeyReady: boolean;
  canReadPlaylists: boolean;
  canPlayFormalTracks: boolean;
  statusReason?: string;
}

export function normalizeQQUin(raw: unknown): string {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  const strippedPrefix = str.replace(/^o0*/i, '');
  const digits = strippedPrefix.replace(/\D/g, '').replace(/^0+/, '');
  return digits;
}

export function computeQQGtk(skey: string): number {
  if (!skey) return 5381;
  let hash = 5381;
  for (let i = 0; i < skey.length; i += 1) {
    hash += (hash << 5) + skey.charCodeAt(i);
  }
  return hash & 2147483647;
}

function decodeCookieText(raw?: string): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw.replace(/\+/g, '%20')).trim();
  } catch {
    return raw.trim();
  }
}

export function toAsciiSafeCookieHeader(pairs: Record<string, string>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(pairs)) {
    if (!k || v === undefined || v === '') continue;
    const safeVal = /^[\x20-\x7E]*$/.test(v) ? v : encodeURIComponent(v);
    parts.push(`${k}=${safeVal}`);
  }
  return parts.join('; ');
}

export function extractQQCookieNickname(
  pairs: Record<string, string>,
  uin: string,
): string {
  const padded = uin ? `0${uin}` : '';
  const candidates = [
    uin ? `ptnick_${uin}` : '',
    padded ? `ptnick_${padded}` : '',
    'ptnick',
    'nick',
    'nickname',
    'qq_nickname',
  ].filter(Boolean);

  for (const key of candidates) {
    const val = decodeCookieText(pairs[key]);
    if (val) return val;
  }
  const dynKey = Object.keys(pairs).find((k) => /^ptnick_/i.test(k) && pairs[k]);
  return dynKey ? decodeCookieText(pairs[dynKey]) : '';
}

export function extractQQCookieAvatar(
  pairs: Record<string, string>,
  uin: string,
): string {
  const direct = decodeCookieText(
    pairs.qqmusic_avatar || pairs.avatar || pairs.avatarUrl || pairs.headpic,
  );
  if (direct && /^https?:\/\//i.test(direct)) {
    return direct.replace(/^http:\/\//i, 'https://');
  }
  return uin ? `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(uin)}&s=140` : '';
}

/**
 * Inspects QQ Music cookies following Mineradio's credential hierarchy:
 * - Full playback auth requires `qm_keyst | qqmusic_key | music_key | wxskey`
 * - Web-only `p_skey | skey | psrf_qqaccess_token` is classified as `partial`
 */
export function inspectQQCookieCredentials(rawCookie?: string): QQCredentialInspection {
  const trimmed = (rawCookie || '').trim();
  const pairs = parseCookiePairs(trimmed);
  const isWechat = Number(pairs.login_type) === 2;
  const rawUin = isWechat
    ? pairs.wxuin || pairs.uin || pairs.qqmusic_uin || pairs.p_uin
    : pairs.uin || pairs.qqmusic_uin || pairs.wxuin || pairs.p_uin;
  const uin = normalizeQQUin(rawUin);

  if (uin && !pairs.uin) {
    pairs.uin = uin;
  }

  const playbackKey =
    pairs.qm_keyst || pairs.qqmusic_key || pairs.music_key || pairs.wxskey || '';
  const musicKey =
    playbackKey ||
    pairs.p_skey ||
    pairs.skey ||
    pairs.psrf_qqaccess_token ||
    pairs.psrf_qqrefresh_token ||
    pairs.wxrefresh_token ||
    '';
  const gtkKey =
    pairs.p_skey ||
    pairs.skey ||
    pairs.qm_keyst ||
    pairs.qqmusic_key ||
    pairs.music_key ||
    pairs.wxskey ||
    '';
  const gtk = computeQQGtk(gtkKey);

  const cookieNickname = extractQQCookieNickname(pairs, uin);
  const cookieAvatar = extractQQCookieAvatar(pairs, uin);
  const asciiCookieHeader = toAsciiSafeCookieHeader(pairs);
  const normalizedCookie = Object.entries(pairs)
    .filter(([k, v]) => Boolean(k && v))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');

  if (uin && playbackKey) {
    return {
      uin,
      playbackKey,
      musicKey,
      gtkKey,
      gtk,
      cookieNickname,
      cookieAvatar,
      normalizedCookie,
      asciiCookieHeader,
      authStatus: 'authenticated',
      playbackKeyReady: true,
      canReadPlaylists: true,
      canPlayFormalTracks: true,
    };
  }

  if (uin && musicKey) {
    return {
      uin,
      playbackKey: '',
      musicKey,
      gtkKey,
      gtk,
      cookieNickname,
      cookieAvatar,
      normalizedCookie,
      asciiCookieHeader,
      authStatus: 'partial',
      playbackKeyReady: false,
      canReadPlaylists: true,
      canPlayFormalTracks: false,
      statusReason: '已获取 QQ 网页授权（缺少 qm_keyst 播放票据，部分正式歌曲可能受限）',
    };
  }

  return {
    uin,
    playbackKey: '',
    musicKey: '',
    gtkKey: '',
    gtk: 5381,
    cookieNickname,
    cookieAvatar,
    normalizedCookie,
    asciiCookieHeader,
    authStatus: 'unauthenticated',
    playbackKeyReady: false,
    canReadPlaylists: Boolean(uin),
    canPlayFormalTracks: false,
    statusReason: uin ? '仅凭 QQ 号码同步公开歌单' : '未检测到有效 QQ 音乐登录凭据',
  };
}

export function isQzoneBackgroundPlaylistName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return n === 'qzone背景音乐' || n === '空间背景音乐';
}

export function isQQFavoritePlaylistName(name: string): boolean {
  const n = name.trim();
  return n === '我喜欢' || n.includes('我喜欢');
}
