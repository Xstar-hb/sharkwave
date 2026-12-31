import {
  extractCookiesFromResponse,
  httpRequest,
  mergeCookieHeader,
  type HttpRequester,
} from '../../plugins/httpBridge';
import { isFullStream } from '../../plugins/streamAvailability';
import { classifyColorBucket } from '../../lib/colorPalette';
import { buildAlbumsFromPlaylists, pickColorForSeed } from '../../lib/neteaseWeapi';
import type { AlbumCard, AudioQuality, Track } from '../../types/music';
import {
  computeQQGtk,
  inspectQQCookieCredentials,
  isQQFavoritePlaylistName,
  isQzoneBackgroundPlaylistName,
  normalizeQQUin,
} from './qqCredentials';
import type {
  PlatformAccount,
  PlatformLoginStatusInfo,
  PlatformPlaylistSummary,
  PlatformSyncResult,
  QrPollResult,
  QrSession,
} from './types';

export { computeQQGtk, inspectQQCookieCredentials, normalizeQQUin };

const QQ_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function toHttps(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().replace(/^http:\/\//i, 'https://');
}

export function computePtQrToken(qrsig: string): number {
  let hash = 0;
  for (let i = 0; i < qrsig.length; i += 1) {
    hash += (hash << 5) + qrsig.charCodeAt(i);
  }
  return hash & 2147483647;
}

export async function createQQQr(
  requester: HttpRequester = httpRequest,
): Promise<QrSession> {
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrshow?appid=716027609&e=2&l=M&s=3&d=72&v=4&t=${Math.random()}&daid=383&pt_3rd_aid=100497308`;
  const res = await requester<string>({
    url,
    method: 'GET',
    headers: { Referer: 'https://xui.ptlogin2.qq.com/', 'User-Agent': QQ_UA },
    responseType: 'base64',
    timeout: 15_000,
  });
  const cookies = extractCookiesFromResponse(res);
  const qrsig = cookies.qrsig;
  if (!qrsig || typeof res.data !== 'string' || !res.data) {
    throw new Error('未能获取 QQ 音乐登录二维码，请稍后重试');
  }
  const cleanB64 = res.data.replace(/^data:image\/[^;]+;base64,/, '');
  return {
    platform: 'qq',
    token: qrsig,
    qrImageDataUrl: `data:image/png;base64,${cleanB64}`,
    extraCookie: `qrsig=${qrsig}`,
  };
}

export async function pollQQQr(
  qrsig: string,
  requester: HttpRequester = httpRequest,
): Promise<QrPollResult> {
  const ptqrtoken = computePtQrToken(qrsig);
  const url =
    `https://ssl.ptlogin2.qq.com/ptqrlogin?u1=https%3A%2F%2Fgraph.qq.com%2Foauth2.0%2Flogin_jump&ptqrtoken=${ptqrtoken}&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-${Date.now()}&js_ver=20102616&js_type=1&login_sig=&pt_uistyle=40&aid=716027609&daid=383&pt_3rd_aid=100497308`;
  const res = await requester<string>({
    url,
    method: 'GET',
    headers: {
      Cookie: `qrsig=${qrsig}`,
      Referer: 'https://xui.ptlogin2.qq.com/',
      'User-Agent': QQ_UA,
    },
    responseType: 'text',
    timeout: 15_000,
  });

  const text = typeof res.data === 'string' ? res.data : String(res.data ?? '');
  // QQ can return whitespace, optional trailing fields and escaped callback URLs.
  const payload = /ptuiCB\s*\(([\s\S]*?)\)\s*;?\s*$/.exec(text)?.[1] ?? '';
  const fields = Array.from(payload.matchAll(/'((?:\\.|[^'\\])*)'/g), m =>
    m[1].replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\(['\\/])/g, '$1'));
  const [code, , redirectUrl, , msg, nickname] = fields;
  if (!code) throw new Error('QQ 授权响应异常，请刷新二维码或改用直接登录');
  if (code === '68') return { status: 'expired', message: '已取消 QQ 授权，请刷新二维码' };
  if (code === '65') return { status: 'expired', message: '二维码已过期，请点击刷新' };
  if (code === '66') return { status: 'waiting', message: '请使用手机 QQ 扫码登录 QQ 音乐' };
  if (code === '67') return { status: 'scanned', message: '已扫码，请在手机 QQ 上确认授权' };
  if (code === '0') {
    let cookieJar = mergeCookieHeader('', extractCookiesFromResponse(res));
    let nextUrl = redirectUrl;
    for (let hop = 0; hop < 3 && nextUrl; hop += 1) {
      const target = new URL(nextUrl, 'https://graph.qq.com/');
      if (target.protocol !== 'https:' || !/(^|\.)qq\.com$/i.test(target.hostname)) break;
      const follow = await requester<string>({
        url: target.href,
        method: 'GET',
        headers: { Cookie: cookieJar, Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA },
        followRedirects: false,
        responseType: 'text',
        timeout: 12_000,
      }).catch(() => null);
      if (!follow) break;
      cookieJar = mergeCookieHeader(cookieJar, extractCookiesFromResponse(follow));
      const loc = follow.headers?.location || '';
      nextUrl = loc ? new URL(loc, target).href : '';
    }
    const creds = inspectQQCookieCredentials(cookieJar);
    const uin = creds.uin;
    if (!uin || !creds.musicKey) {
      return { status: 'expired', message: 'QQ 未返回完整登录信息，请切换「直接登录」完成授权' };
    }
    const resolvedNick = nickname || creds.cookieNickname || (uin ? `QQ用户 ${uin}` : 'QQ音乐用户');
    const baseAcc: PlatformAccount = {
      platform: 'qq',
      uid: uin,
      nickname: resolvedNick,
      avatarUrl: creds.cookieAvatar || (uin ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=140` : undefined),
      cookie: creds.normalizedCookie || cookieJar,
      loginMethod: 'qr',
      authStatus: creds.authStatus === 'unauthenticated' ? 'partial' : creds.authStatus,
      playbackKeyReady: creds.playbackKeyReady,
      canReadPlaylists: true,
      canPlayFormalTracks: creds.canPlayFormalTracks,
      statusReason: creds.statusReason,
      connectedAt: Date.now(),
      visible: true,
    };
    const enriched = uin ? await getQQUserProfile(baseAcc, requester).catch(() => baseAcc) : baseAcc;
    return {
      status: 'confirmed',
      message: `已连接 ${enriched.nickname}`,
      account: enriched,
    };
  }
  return { status: 'expired', message: msg || 'QQ 授权失败，请刷新二维码后重试' };
}

interface QQHomepageResponse {
  code?: number;
  result?: number;
  data?: {
    creator?: {
      nick?: string;
      nickname?: string;
      headpic?: string;
      vipType?: number;
      isVip?: number | boolean;
      vipInfo?: { vipType?: number; isVip?: number | boolean };
    };
    vipInfo?: { vipType?: number; isVip?: number | boolean };
    mymusic?: Array<{ id?: number | string; title?: string; picurl?: string; num0?: number }>;
    mydiss?: {
      list?: Array<{
        dissid?: string | number;
        title?: string;
        picurl?: string;
        subtitle?: string;
      }>;
    };
  };
}

export async function getQQUserProfile(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  const creds = inspectQQCookieCredentials(account.cookie);
  const uin = creds.uin || normalizeQQUin(account.uid);
  if (!uin) {
    return { ...account, authStatus: 'unauthenticated' };
  }

  const headers: Record<string, string> = {
    Referer: 'https://y.qq.com/portal/profile.html',
    'User-Agent': QQ_UA,
  };
  if (creds.asciiCookieHeader) {
    headers.Cookie = creds.asciiCookieHeader;
  }

  const qs = new URLSearchParams({
    cid: '205360838',
    userid: uin,
    reqfrom: '1',
    reqtype: '0',
    g_tk: String(creds.gtk),
    loginUin: uin,
    hostUin: '0',
    format: 'json',
    inCharset: 'utf8',
    outCharset: 'utf-8',
    notice: '0',
    platform: 'yqq.json',
    needNewCode: '0',
  }).toString();

  const [profileRes, createdRes] = await Promise.all([
    requester<QQHomepageResponse>({
      url: `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?${qs}`,
      method: 'GET',
      headers,
      responseType: 'json',
      timeout: 12_000,
    }).catch(() => null),
    requester<{
      code?: number;
      data?: { hostname?: string; nick?: string; headpic?: string };
    }>({
      url: `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostUin=0&hostuin=${uin}&sin=0&size=5&g_tk=${creds.gtk}&loginUin=${uin}&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`,
      method: 'GET',
      headers,
      responseType: 'json',
      timeout: 10_000,
    }).catch(() => null),
  ]);

  const body = profileRes?.data;
  const creator = body?.data?.creator;
  const createdHost = createdRes?.data?.data?.hostname || createdRes?.data?.data?.nick || '';
  const apiNick = (creator?.nick || creator?.nickname || createdHost || '').trim();
  const apiAvatar = toHttps(creator?.headpic || createdRes?.data?.data?.headpic);
  const vipRaw =
    creator?.vipType ??
    creator?.vipInfo?.vipType ??
    body?.data?.vipInfo?.vipType ??
    (creator?.isVip || body?.data?.vipInfo?.isVip ? 1 : 0);

  // Detect explicit auth rejection (301/200003); note Mineradio rule: code===1000 on homepage alone is NOT logout!
  const explicitlyExpired =
    Boolean(account.cookie) &&
    (body?.result === 301 ||
      (body?.code === 1000 && createdRes?.data?.code === 1000 && !creds.playbackKeyReady));

  const nextStatus =
    account.loginMethod === 'uid'
      ? 'partial'
      : explicitlyExpired
        ? 'expired'
        : creds.authStatus;

  const genericNick = !account.nickname || /^QQ(音乐|用户|\s)/.test(account.nickname);
  const resolvedNickname =
    apiNick ||
    creds.cookieNickname ||
    (!genericNick ? account.nickname : '') ||
    `QQ音乐 · ${uin}`;

  const resolvedAvatar =
    apiAvatar ||
    creds.cookieAvatar ||
    toHttps(account.avatarUrl) ||
    `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=140`;

  return {
    ...account,
    uid: uin,
    nickname: resolvedNickname,
    avatarUrl: resolvedAvatar,
    cookie: creds.normalizedCookie || account.cookie,
    vip: Number(vipRaw) > 0 ? true : account.vip,
    authStatus: nextStatus,
    playbackKeyReady: creds.playbackKeyReady,
    canReadPlaylists: nextStatus !== 'unauthenticated' && nextStatus !== 'expired',
    canPlayFormalTracks: nextStatus === 'authenticated',
    statusReason:
      nextStatus === 'expired'
        ? 'QQ 音乐登录授权已失效，请重新登录'
        : account.loginMethod === 'uid'
          ? '公开 QQ 号模式：可读取公开歌单，VIP/受限曲目需登录授权'
          : creds.statusReason,
  };
}

export async function getQQLoginStatus(
  account: PlatformAccount | undefined,
  requester: HttpRequester = httpRequest,
): Promise<PlatformLoginStatusInfo> {
  if (!account) {
    return {
      platform: 'qq',
      status: 'unauthenticated',
      loggedIn: false,
      canReadPlaylists: false,
      canPlayFormalTracks: false,
      playbackKeyReady: false,
      message: '未登录 QQ 音乐',
    };
  }
  const refreshed = await getQQUserProfile(account, requester);
  const status = refreshed.authStatus ?? 'unauthenticated';
  return {
    platform: 'qq',
    status,
    loggedIn: status === 'authenticated' || status === 'partial',
    canReadPlaylists: Boolean(refreshed.canReadPlaylists),
    canPlayFormalTracks: Boolean(refreshed.canPlayFormalTracks),
    playbackKeyReady: Boolean(refreshed.playbackKeyReady),
    uid: refreshed.uid,
    nickname: refreshed.nickname,
    avatarUrl: refreshed.avatarUrl,
    vip: refreshed.vip,
    message: refreshed.statusReason,
  };
}

export async function restoreQQSession(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  return getQQUserProfile(account, requester);
}

export async function loginQQWithCookie(
  rawCookie: string,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  const creds = inspectQQCookieCredentials(rawCookie);
  if (!creds.uin && !creds.musicKey) {
    throw new Error('未在 QQ 音乐 Cookie 中识别到 uin 或有效登录凭据');
  }
  const base: PlatformAccount = {
    platform: 'qq',
    uid: creds.uin || 'cookie',
    nickname: creds.cookieNickname || (creds.uin ? `QQ音乐 · ${creds.uin}` : 'QQ音乐用户'),
    avatarUrl: creds.cookieAvatar || undefined,
    cookie: creds.normalizedCookie || rawCookie.trim(),
    loginMethod: 'cookie',
    authStatus: creds.authStatus === 'unauthenticated' ? 'partial' : creds.authStatus,
    playbackKeyReady: creds.playbackKeyReady,
    canReadPlaylists: true,
    canPlayFormalTracks: creds.canPlayFormalTracks,
    statusReason: creds.statusReason,
    connectedAt: Date.now(),
    visible: true,
  };
  return creds.uin ? getQQUserProfile(base, requester) : base;
}

export async function lookupQQByUin(rawUin: string): Promise<PlatformAccount> {
  const uin = normalizeQQUin(rawUin);
  if (!uin || uin.length < 5) throw new Error('请输入有效的 QQ 号码');
  return {
    platform: 'qq',
    uid: uin,
    nickname: `QQ音乐 · ${uin}`,
    avatarUrl: `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=140`,
    loginMethod: 'uid',
    authStatus: 'partial',
    playbackKeyReady: false,
    canReadPlaylists: true,
    canPlayFormalTracks: false,
    statusReason: '公开 QQ 号模式：可读取公开歌单，VIP/受限曲目需登录授权',
    connectedAt: Date.now(),
    visible: true,
  };
}

interface RawQQSongRecord {
  id?: number | string;
  songid?: number | string;
  mid?: string;
  songmid?: string;
  strMediaMid?: string;
  media_mid?: string;
  file?: { media_mid?: string };
  name?: string;
  title?: string;
  songname?: string;
  interval?: number;
  singer?: Array<{ name?: string; title?: string }>;
  singers?: Array<{ name?: string; title?: string }>;
  album?: { name?: string; title?: string; mid?: string; pmid?: string };
  albumname?: string;
  albummid?: string;
  track_info?: RawQQSongRecord;
  songInfo?: RawQQSongRecord;
}

function mapRawQQSongToTrack(raw: RawQQSongRecord, idx: number, fallbackCover: string): Track | null {
  const s = raw.songid || raw.songmid || raw.mid || raw.name ? raw : raw.track_info || raw.songInfo || raw;
  const mid = String(s.mid || s.songmid || raw.mid || raw.songmid || '').trim();
  const numericId = s.id ?? s.songid ?? raw.id ?? raw.songid;
  const trackKey = mid || (numericId !== undefined ? String(numericId) : '');
  const title = String(s.title || s.name || s.songname || '').trim();
  if (!trackKey || !title) return null;

  const albMid = String(s.album?.mid || s.album?.pmid || s.albummid || raw.albummid || '').trim();
  const mediaMid = String(s.file?.media_mid || s.strMediaMid || s.media_mid || '').trim();
  const artwork = albMid
    ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albMid}.jpg`
    : fallbackCover;
  const singers = s.singer ?? s.singers ?? [];
  const artist = singers.map((x) => x.name || x.title).filter(Boolean).join(' / ') || '未知歌手';
  const albumName = String(s.album?.name || s.album?.title || s.albumname || title).trim();

  return {
    id: `qq:${trackKey}`,
    title: title || `曲目 ${idx + 1}`,
    artist,
    album: albumName,
    artwork,
    duration: Math.max(0, Math.round(Number(s.interval ?? 0))),
    platform: 'qq',
    dominantColor: pickColorForSeed(albumName || title),
    rawPluginItem: {
      id: numericId,
      songmid: mid || trackKey,
      mid: mid || trackKey,
      mediaMid: mediaMid || undefined,
      albumMid: albMid || undefined,
      title,
      artist,
    },
  };
}

export async function fetchQQPlaylistCard(
  disstid: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<AlbumCard> {
  const pid = String(disstid || '').trim();
  if (!pid) throw new Error('缺少 QQ 音乐歌单 ID');
  const creds = inspectQQCookieCredentials(cookie);
  const uin = creds.uin || '0';
  const baseHeaders: Record<string, string> = {
    Referer: 'https://y.qq.com/n/yqq/playlist',
    'User-Agent': QQ_UA,
  };
  if (creds.asciiCookieHeader) {
    baseHeaders.Cookie = creds.asciiCookieHeader;
  }

  // 1. Primary: musicu.fcg uniform_get_Dissinfo WITH authenticated comm.authst & uin
  const comm: Record<string, unknown> = {
    ct: creds.musicKey ? 19 : 24,
    cv: 0,
    uin,
    format: 'json',
  };
  if (creds.musicKey) {
    comm.authst = creds.musicKey;
  }

  const musicuRes = await requester<{
    req_0?: {
      data?: {
        dirinfo?: { title?: string; picurl?: string; creator?: { nick?: string } };
        songlist?: RawQQSongRecord[];
      };
    };
  }>({
    url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
    method: 'POST',
    headers: { ...baseHeaders, 'Content-Type': 'application/json', Referer: 'https://y.qq.com/' },
    data: {
      comm,
      req_0: {
        module: 'music.srfDissInfo.aiDissInfo',
        method: 'uniform_get_Dissinfo',
        param: { disstid: Number(pid), tag: 1, song_begin: 0, song_num: 300 },
      },
    },
    responseType: 'json',
    timeout: 15_000,
  }).catch(() => null);

  let title = musicuRes?.data?.req_0?.data?.dirinfo?.title || '';
  let cover = toHttps(musicuRes?.data?.req_0?.data?.dirinfo?.picurl);
  let creatorNick = musicuRes?.data?.req_0?.data?.dirinfo?.creator?.nick || '';
  let rawSongs: RawQQSongRecord[] = musicuRes?.data?.req_0?.data?.songlist ?? [];

  // 2. Mineradio personal playlist detail endpoint fallback (fcg_ucc_getcdinfo_byids_cp.fcg)
  if (rawSongs.length === 0) {
    const cdQs = new URLSearchParams({
      type: '1',
      json: '1',
      utf8: '1',
      onlysong: '0',
      disstid: pid,
      g_tk: String(creds.gtk),
      loginUin: uin,
      hostUin: '0',
      format: 'json',
      inCharset: 'utf8',
      outCharset: 'utf-8',
      notice: '0',
      platform: 'yqq.json',
      needNewCode: '0',
    }).toString();

    const cdRes = await requester<{
      cdlist?: Array<{
        dissname?: string;
        diss_name?: string;
        name?: string;
        logo?: string;
        diss_cover?: string;
        nickname?: string;
        nick?: string;
        songlist?: RawQQSongRecord[];
      }>;
    }>({
      url: `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?${cdQs}`,
      method: 'GET',
      headers: baseHeaders,
      responseType: 'json',
      timeout: 15_000,
    }).catch(() => null);

    const cd = cdRes?.data?.cdlist?.[0];
    if (cd) {
      title = title || cd.dissname || cd.diss_name || cd.name || '';
      cover = cover || toHttps(cd.logo || cd.diss_cover);
      creatorNick = creatorNick || cd.nickname || cd.nick || '';
      rawSongs = Array.isArray(cd.songlist) ? cd.songlist : [];
    }
  }

  const tracks = rawSongs
    .map((s, idx) => mapRawQQSongToTrack(s, idx, cover))
    .filter((t): t is Track => Boolean(t));

  if (tracks.length === 0) {
    throw new Error(`未能拉取 QQ 音乐歌单 #${pid}`);
  }

  const finalTitle = title || `QQ 歌单 #${pid}`;
  const dominantColor = pickColorForSeed(finalTitle);
  return {
    id: `synced:qq:${pid}`,
    title: finalTitle,
    subtitle: `${creatorNick || 'QQ音乐'} · ${tracks.length} 首`,
    artwork: cover || tracks[0]?.artwork || '',
    dominantColor,
    colorBucket: classifyColorBucket(dominantColor),
    platform: 'qq',
    kind: 'playlist',
    tracks,
    sourceUrl: `https://y.qq.com/n/ryqq/playlist/${pid}`,
    syncedAt: Date.now(),
  };
}

export async function getQQPlaylistTracks(
  disstid: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<Track[]> {
  const card = await fetchQQPlaylistCard(disstid, cookie, requester);
  return card.tracks;
}

export async function getQQUserPlaylists(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<{
  playlists: PlatformPlaylistSummary[];
  discoveredNickname?: string;
  discoveredAvatar?: string;
  authExpired?: boolean;
}> {
  const creds = inspectQQCookieCredentials(account.cookie);
  const uin = creds.uin || normalizeQQUin(account.uid);
  if (!uin) {
    throw new Error('缺少有效的 QQ 号码 (uin)，请重新登录 QQ 音乐');
  }

  const headers: Record<string, string> = {
    Referer: 'https://y.qq.com/portal/profile.html',
    'User-Agent': QQ_UA,
  };
  if (creds.asciiCookieHeader) {
    headers.Cookie = creds.asciiCookieHeader;
  }

  type RawDissEntry = {
    tid?: number | string;
    dissid?: number | string;
    id?: number | string;
    dirid?: number;
    diss_name?: string;
    name?: string;
    title?: string;
    diss_cover?: string;
    logo?: string;
    picurl?: string;
    song_cnt?: number;
    songnum?: number;
    total_song_num?: number;
    num0?: number;
    hostname?: string;
    nick?: string;
  };

  const createdUrl =
    `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostUin=0&hostuin=${uin}&sin=0&size=100&g_tk=${creds.gtk}&loginUin=${uin}&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`;
  const collectUrl =
    `https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg?ct=20&cid=205360956&userid=${uin}&reqtype=3&sin=0&ein=60&g_tk=${creds.gtk}&loginUin=${uin}&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`;
  const homepageUrl =
    `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&outCharset=utf-8&cid=205360838&userid=${uin}&reqfrom=1&reqtype=0&g_tk=${creds.gtk}&loginUin=${uin}&hostUin=0&platform=yqq.json&needNewCode=0`;

  const [createdRes, collectRes, homeRes] = await Promise.allSettled([
    requester<{ code?: number; data?: { hostname?: string; disslist?: RawDissEntry[] } }>({
      url: createdUrl,
      method: 'GET',
      headers,
      responseType: 'json',
      timeout: 14_000,
    }),
    requester<{ code?: number; data?: { cdlist?: RawDissEntry[] } }>({
      url: collectUrl,
      method: 'GET',
      headers,
      responseType: 'json',
      timeout: 14_000,
    }),
    requester<QQHomepageResponse>({
      url: homepageUrl,
      method: 'GET',
      headers: { ...headers, Referer: 'https://y.qq.com/' },
      responseType: 'json',
      timeout: 14_000,
    }),
  ]);

  const summaries: PlatformPlaylistSummary[] = [];
  const seen = new Set<string>();
  let discoveredNickname = '';
  let discoveredAvatar = '';

  const pushEntry = (raw: RawDissEntry, subscribed: boolean) => {
    const rawId = raw.dissid ?? raw.tid ?? raw.id ?? '';
    const id = String(rawId).trim();
    if (!id || id === '0' || !/^\d+$/.test(id) || seen.has(id)) return;
    const name = String(raw.diss_name || raw.name || raw.title || `QQ歌单 #${id}`).trim();
    if (isQzoneBackgroundPlaylistName(name)) return;
    const trackCount = Number(raw.song_cnt ?? raw.songnum ?? raw.total_song_num ?? raw.num0 ?? 0) || 0;
    seen.add(id);
    summaries.push({
      id,
      platform: 'qq',
      name,
      coverUrl: toHttps(raw.diss_cover || raw.logo || raw.picurl),
      trackCount,
      creator: raw.hostname || raw.nick || undefined,
      subscribed,
      isFavorite: raw.dirid === 201 || isQQFavoritePlaylistName(name),
    });
  };

  if (createdRes.status === 'fulfilled') {
    discoveredNickname = createdRes.value.data?.data?.hostname?.trim() || discoveredNickname;
    for (const item of createdRes.value.data?.data?.disslist ?? []) {
      pushEntry(item, false);
    }
  }

  if (homeRes.status === 'fulfilled') {
    const hData = homeRes.value.data?.data;
    discoveredNickname = hData?.creator?.nick?.trim() || discoveredNickname;
    discoveredAvatar = toHttps(hData?.creator?.headpic) || discoveredAvatar;
    for (const m of hData?.mymusic ?? []) {
      pushEntry({ id: m.id, title: m.title || '我喜欢', picurl: m.picurl, num0: m.num0, dirid: 201 }, false);
    }
    for (const d of hData?.mydiss?.list ?? []) {
      pushEntry({ dissid: d.dissid, title: d.title, picurl: d.picurl }, false);
    }
  }

  if (collectRes.status === 'fulfilled') {
    for (const item of collectRes.value.data?.data?.cdlist ?? []) {
      pushEntry(item, true);
    }
  }

  summaries.sort((a, b) => Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)));

  const createdCode = createdRes.status === 'fulfilled' ? createdRes.value.data?.code : undefined;
  const homeCode = homeRes.status === 'fulfilled' ? homeRes.value.data?.code : undefined;
  const authExpired =
    summaries.length === 0 &&
    Boolean(account.cookie) &&
    (createdCode === 1000 || createdCode === 301) &&
    (homeCode === 1000 || homeCode === 301);

  return {
    playlists: summaries,
    discoveredNickname: discoveredNickname || undefined,
    discoveredAvatar: discoveredAvatar || undefined,
    authExpired,
  };
}

export async function syncQQAccount(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformSyncResult> {
  const creds = inspectQQCookieCredentials(account.cookie);
  const discovery = await getQQUserPlaylists(account, requester);

  if (discovery.playlists.length === 0) {
    if (discovery.authExpired) {
      throw new Error('QQ 音乐登录授权已过期，请点击重新登录完成授权');
    }
    throw new Error('未获取到 QQ 音乐个人歌单，请使用「直接登录」完成 QQ 音乐网页授权后重试');
  }

  const targetSummaries = discovery.playlists
    .filter((p) => p.isFavorite || p.trackCount > 0 || discovery.playlists.length <= 6)
    .slice(0, 14);

  const settled = await Promise.allSettled(
    targetSummaries.map((p) => fetchQQPlaylistCard(p.id, account.cookie, requester)),
  );
  const playlists = settled
    .filter((r): r is PromiseFulfilledResult<AlbumCard> => r.status === 'fulfilled' && r.value.tracks.length > 0)
    .map((r) => r.value);

  if (playlists.length === 0) {
    throw new Error('QQ 音乐歌单曲目拉取失败，当前凭据可能已失效或歌单非公开，请重新登录授权');
  }

  const albums = buildAlbumsFromPlaylists(playlists, 'qq', 80);
  const uniqueIds = new Set<string>();
  playlists.forEach((p) => p.tracks.forEach((t) => uniqueIds.add(t.id)));

  const resolvedStatus =
    account.loginMethod === 'uid'
      ? 'partial'
      : creds.authStatus === 'unauthenticated'
        ? 'partial'
        : creds.authStatus;

  return {
    account: {
      ...account,
      uid: creds.uin || normalizeQQUin(account.uid) || account.uid,
      nickname: discovery.discoveredNickname || creds.cookieNickname || account.nickname,
      avatarUrl: discovery.discoveredAvatar || creds.cookieAvatar || account.avatarUrl,
      cookie: creds.normalizedCookie || account.cookie,
      authStatus: resolvedStatus,
      playbackKeyReady: creds.playbackKeyReady,
      canReadPlaylists: true,
      canPlayFormalTracks: creds.canPlayFormalTracks,
      statusReason:
        account.loginMethod === 'uid'
          ? '公开 QQ 号模式：可读取公开歌单，VIP/受限曲目需登录授权'
          : creds.statusReason,
      lastSyncedAt: Date.now(),
      syncedPlaylistCount: playlists.length,
      syncedTrackCount: uniqueIds.size,
    },
    playlists,
    albums,
    trackCount: uniqueIds.size,
  };
}

function buildQQCandidateFilenames(mediaIds: string[], quality: AudioQuality): string[] {
  const templates: string[] = (() => {
    switch (quality) {
      case 'super':
        return ['F000.flac', 'RS01.flac', 'M800.mp3', 'M500.mp3', 'C400.m4a'];
      case 'high':
        return ['M800.mp3', 'M500.mp3', 'C400.m4a'];
      case 'standard':
        return ['M500.mp3', 'C400.m4a'];
      case 'low':
      default:
        return ['C400.m4a'];
    }
  })();

  const out: string[] = [];
  for (const tpl of templates) {
    const dot = tpl.indexOf('.');
    const prefix = tpl.slice(0, dot);
    const ext = tpl.slice(dot);
    for (const id of mediaIds) {
      const fn = `${prefix}${id}${ext}`;
      if (!out.includes(fn)) out.push(fn);
    }
  }
  return out;
}

export async function fetchQQSongUrl(
  songMid: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
  quality: AudioQuality = 'high',
  mediaMid?: string,
): Promise<{ url: string; headers?: Record<string, string> } | null> {
  const mid = songMid.replace(/^qq:/, '').trim();
  if (!mid) return null;
  const creds = inspectQQCookieCredentials(cookie);
  const uin = creds.uin || '0';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Referer: 'https://y.qq.com/',
    'User-Agent': QQ_UA,
  };
  if (creds.asciiCookieHeader) {
    headers.Cookie = creds.asciiCookieHeader;
  }

  const cleanMediaMid = (mediaMid || '').trim();
  const mediaIds = [mid];
  if (cleanMediaMid && cleanMediaMid !== mid) {
    mediaIds.push(cleanMediaMid);
  }
  const filenames = buildQQCandidateFilenames(mediaIds, quality);
  const guid = String(10_000_000 + Math.floor(Math.random() * 89_999_999));

  const comm: Record<string, unknown> = {
    ct: creds.musicKey ? 19 : 24,
    cv: 0,
    uin,
    format: 'json',
  };
  if (creds.musicKey) {
    comm.authst = creds.musicKey;
  }

  // Batched CgiGetVkey request (Mineradio optimization: tests all quality tiers in 1 roundtrip)
  const batchedRes = await requester<{
    req_0?: {
      data?: {
        sip?: string[];
        midurlinfo?: Array<{ purl?: string; isTrial?: boolean; isPreview?: boolean; freeTrialInfo?: unknown }>;
      };
    };
  }>({
    url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
    method: 'POST',
    headers,
    data: {
      comm,
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: {
          guid,
          songmid: filenames.map(() => mid),
          songtype: filenames.map(() => 0),
          filename: filenames,
          uin,
          loginflag: 1,
          platform: '20',
        },
      },
    },
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);

  const data = batchedRes?.data?.req_0?.data;
  const host = toHttps(
    data?.sip?.find((s) => s.startsWith('http')) || 'https://ws.stream.qqmusic.qq.com/',
  );
  for (const item of data?.midurlinfo ?? []) {
    const purl = item?.purl?.trim();
    if (!purl || item.freeTrialInfo) continue;
    const stream = { url: `${host}${purl}`, isTrial: item.isTrial, isPreview: item.isPreview };
    if (isFullStream(stream)) {
      return { url: stream.url, headers: { Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA } };
    }
  }

  return null;
}

export async function fetchQQLyric(
  songMid: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<string | null> {
  const mid = songMid.replace(/^qq:/, '').trim();
  if (!mid) return null;
  const creds = inspectQQCookieCredentials(cookie);
  const headers: Record<string, string> = {
    Referer: 'https://y.qq.com/portal/player.html',
    'User-Agent': QQ_UA,
  };
  if (creds.asciiCookieHeader) headers.Cookie = creds.asciiCookieHeader;
  const res = await requester<{ lyric?: string; trans?: string }>({
    url: `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(mid)}&format=json&nobase64=1&g_tk=${creds.gtk}&loginUin=${creds.uin || '0'}&hostUin=0&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`,
    method: 'GET',
    headers,
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);
  const main = res?.data?.lyric?.trim() || '';
  const trans = res?.data?.trans?.trim() || '';
  if (!main) return null;
  return trans ? `${main}\n${trans}` : main;
}

export async function toggleQQTrackLike(
  track: Track,
  like: boolean,
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<boolean> {
  const creds = inspectQQCookieCredentials(account.cookie);
  if (!creds.asciiCookieHeader || !creds.gtkKey) return false;

  const rawItem = track.rawPluginItem as { id?: number | string; songmid?: string; mid?: string } | undefined;
  const mid = String(rawItem?.songmid || rawItem?.mid || track.id.replace(/^qq:/, '')).trim();
  const numericId = rawItem?.id ? String(rawItem.id).trim() : '';
  const uin = creds.uin || normalizeQQUin(account.uid);
  if (!mid && !numericId) return false;

  const gtk = creds.gtk;
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Referer: 'https://y.qq.com/',
    'User-Agent': QQ_UA,
    Cookie: creds.asciiCookieHeader,
  };

  if (like) {
    const body = new URLSearchParams({
      loginUin: uin || '0',
      hostUin: '0',
      format: 'json',
      inCharset: 'utf8',
      outCharset: 'utf-8',
      notice: '0',
      platform: 'yqq.post',
      needNewCode: '0',
      uin: uin || '0',
      midlist: mid,
      typelist: '13',
      dirid: '201',
      addtype: '',
      formsender: '4',
      source: '153',
      r2: '0',
      r3: '1',
      utf8: '1',
      g_tk: String(gtk),
    }).toString();
    const res = await requester<{ code?: number }>({
      url: `https://c.y.qq.com/splcloud/fcgi-bin/fcg_music_add2songdir.fcg?g_tk=${gtk}`,
      method: 'POST',
      headers,
      data: body,
      responseType: 'json',
      timeout: 12_000,
    }).catch(() => null);
    return res?.data?.code === 0;
  }

  const body = new URLSearchParams({
    loginUin: uin || '0',
    hostUin: '0',
    format: 'json',
    inCharset: 'utf8',
    outCharset: 'utf-8',
    notice: '0',
    platform: 'yqq.post',
    needNewCode: '0',
    dirid: '201',
    ids: numericId || mid,
    source: '103',
    types: '3',
    formsender: '4',
    flag: '2',
    utf8: '1',
    from: '3',
    g_tk: String(gtk),
  }).toString();
  const res = await requester<{ code?: number }>({
    url: `https://c.y.qq.com/qzone/fcg-bin/fcg_music_delbatchsong.fcg?g_tk=${gtk}`,
    method: 'POST',
    headers,
    data: body,
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);
  return res?.data?.code === 0;
}

export async function searchQQTracks(
  keyword: string,
  cookie?: string,
  limit = 15,
  requester: HttpRequester = httpRequest,
): Promise<Track[]> {
  const q = keyword.trim();
  if (!q) return [];
  const creds = inspectQQCookieCredentials(cookie);
  const payload = {
    comm: {
      ct: creds.musicKey ? 19 : 24,
      cv: 0,
      ...(creds.uin ? { uin: creds.uin } : {}),
      ...(creds.musicKey ? { authst: creds.musicKey } : {}),
    },
    req_0: {
      module: 'music.search.SearchCgiService',
      method: 'DoSearchForQQMusicDesktop',
      param: {
        search_type: 0,
        query: q,
        page_num: 1,
        num_per_page: limit,
      },
    },
  };
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Referer: 'https://y.qq.com/',
    'User-Agent': QQ_UA,
  };
  if (creds.asciiCookieHeader) {
    headers.Cookie = creds.asciiCookieHeader;
  }
  const res = await requester<{
    req_0?: {
      data?: {
        body?: {
          song?: {
            list?: Array<{
              id?: number;
              mid?: string;
              file?: { media_mid?: string };
              name?: string;
              interval?: number;
              singer?: Array<{ name?: string }>;
              album?: { mid?: string; name?: string };
            }>;
          };
        };
      };
    };
  }>({
    url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
    method: 'POST',
    headers,
    data: JSON.stringify(payload),
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);

  const list = res?.data?.req_0?.data?.body?.song?.list ?? [];
  if (list.length > 0) {
    return list
      .filter((s) => s.mid && s.name)
      .map((s) => {
        const albummid = s.album?.mid || '';
        return {
          id: `qq:${s.mid}`,
          title: String(s.name),
          artist: (s.singer ?? []).map((a) => a.name).filter(Boolean).join(' / ') || '未知歌手',
          album: s.album?.name || '单曲',
          artwork: albummid
            ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albummid}.jpg`
            : '',
          duration: typeof s.interval === 'number' && s.interval > 0 ? s.interval : 0,
          platform: 'qq' as const,
          dominantColor: pickColorForSeed(`qq:${albummid || s.mid}`),
          rawPluginItem: {
            songmid: s.mid,
            mid: s.mid,
            mediaMid: s.file?.media_mid,
            id: s.id,
            albummid,
          },
        };
      });
  }

  // Mineradio live search fallback (smartbox_new.fcg + get_song_detail_yqq) when musicu desktop search returns 500001
  const smartQs = new URLSearchParams({
    format: 'json',
    key: q,
    g_tk: String(creds.gtk),
    loginUin: creds.uin || '0',
    hostUin: '0',
    inCharset: 'utf8',
    outCharset: 'utf-8',
    notice: '0',
    platform: 'yqq.json',
    needNewCode: '0',
  }).toString();
  const smartRes = await requester<{
    data?: {
      song?: {
        itemlist?: Array<{ id?: string; mid?: string; name?: string; singer?: string }>;
      };
    };
  }>({
    url: `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?${smartQs}`,
    method: 'GET',
    headers: {
      Referer: 'https://y.qq.com/',
      'User-Agent': QQ_UA,
      ...(creds.asciiCookieHeader ? { Cookie: creds.asciiCookieHeader } : {}),
    },
    responseType: 'json',
    timeout: 10_000,
  }).catch(() => null);

  const smartItems = (smartRes?.data?.data?.song?.itemlist ?? [])
    .filter((item) => item.mid && item.name)
    .slice(0, Math.min(limit, 8));
  if (smartItems.length === 0) return [];

  const detailed = await Promise.all(
    smartItems.map(async (item): Promise<Track> => {
      const mid = String(item.mid);
      const detailRes = await requester<{
        songinfo?: { data?: { track_info?: RawQQSongRecord } };
      }>({
        url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
        method: 'POST',
        headers,
        data: {
          comm: { ct: 24, cv: 0 },
          songinfo: {
            module: 'music.pf_song_detail_svr',
            method: 'get_song_detail_yqq',
            param: { song_mid: mid },
          },
        },
        responseType: 'json',
        timeout: 8_000,
      }).catch(() => null);
      const trackInfo = detailRes?.data?.songinfo?.data?.track_info;
      if (trackInfo) {
        const mapped = mapRawQQSongToTrack(trackInfo, 0, '');
        if (mapped) return mapped;
      }
      return {
        id: `qq:${mid}`,
        title: String(item.name),
        artist: item.singer || '未知歌手',
        album: '单曲',
        artwork: '',
        duration: 0,
        platform: 'qq',
        dominantColor: pickColorForSeed(`qq:${mid}`),
        rawPluginItem: { songmid: mid, mid, id: item.id },
      };
    }),
  );
  return detailed;
}
