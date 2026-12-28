import {
  extractCookiesFromResponse,
  httpRequest,
  mergeCookieHeader,
  parseCookiePairs,
  type HttpRequester,
} from '../../plugins/httpBridge';
import { classifyColorBucket } from '../../lib/colorPalette';
import { buildAlbumsFromPlaylists, pickColorForSeed } from '../../lib/neteaseWeapi';
import type { AlbumCard, AudioQuality, Track } from '../../types/music';
import type {
  PlatformAccount,
  PlatformSyncResult,
  QrPollResult,
  QrSession,
} from './types';

const QQ_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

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
  const match = /ptuiCB\('(\d+)','[^']*','([^']*)','[^']*','([^']*)','([^']*)'\)/.exec(text);
  const code = match?.[1] ?? '';
  const redirectUrl = match?.[2] ?? '';
  const msg = match?.[3] ?? '等待扫码...';
  const nickname = match?.[4] ?? '';

  if (code === '65') return { status: 'expired', message: '二维码已过期，请点击刷新' };
  if (code === '66') return { status: 'waiting', message: '请使用手机 QQ 扫码登录 QQ 音乐' };
  if (code === '67') return { status: 'scanned', message: '已扫码，请在手机 QQ 上确认授权' };
  if (code === '0') {
    let cookieJar = mergeCookieHeader('', extractCookiesFromResponse(res));
    if (redirectUrl) {
      const follow = await requester<string>({
        url: redirectUrl,
        method: 'GET',
        headers: { Cookie: cookieJar, 'User-Agent': QQ_UA },
        followRedirects: false,
        responseType: 'text',
        timeout: 15_000,
      }).catch(() => null);
      if (follow) {
        cookieJar = mergeCookieHeader(cookieJar, extractCookiesFromResponse(follow));
      }
    }
    const pairs = parseCookiePairs(cookieJar);
    const uin = (pairs.uin || pairs.p_uin || pairs.wxuin || '').replace(/^o0*/i, '');
    return {
      status: 'confirmed',
      message: `已连接 ${nickname || `QQ用户 ${uin}`}`,
      account: {
        platform: 'qq',
        uid: uin || String(Date.now()),
        nickname: nickname || `QQ用户 ${uin}`,
        avatarUrl: uin ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=140` : undefined,
        cookie: cookieJar,
        loginMethod: 'qr',
        connectedAt: Date.now(),
        visible: true,
      },
    };
  }
  return { status: 'waiting', message: msg || '等待扫码...' };
}

export async function loginQQWithCookie(
  rawCookie: string,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  const cookie = rawCookie.trim();
  const pairs = parseCookiePairs(cookie);
  const uin = (pairs.uin || pairs.p_uin || pairs.wxuin || '').replace(/^o0*/i, '');
  const hasAuthCookie = Boolean(
    pairs.qqmusic_key || pairs.qm_keyst || pairs.p_skey || pairs.skey,
  );
  if (!uin && !hasAuthCookie) {
    throw new Error('未在 QQ 音乐 Cookie 中识别到 uin 或有效登录凭据');
  }
  const nickname = uin ? `QQ音乐 · ${uin}` : 'QQ音乐用户';
  const profileRes = uin
    ? await requester<Record<string, unknown>>({
        url: `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&outCharset=utf-8&cid=205360838&userid=${uin}&reqfrom=1&reqtype=0`,
        method: 'GET',
        headers: { Cookie: cookie, Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA },
        responseType: 'json',
        timeout: 12_000,
      }).catch(() => null)
    : null;
  const creator = (profileRes?.data as { data?: { creator?: { nick?: string; headpic?: string } } } | undefined)
    ?.data?.creator;
  return {
    platform: 'qq',
    uid: uin || 'cookie',
    nickname: creator?.nick || nickname,
    avatarUrl:
      creator?.headpic?.replace(/^http:\/\//i, 'https://') ||
      (uin ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=140` : undefined),
    cookie,
    loginMethod: 'cookie',
    connectedAt: Date.now(),
    visible: true,
  };
}

export async function lookupQQByUin(rawUin: string): Promise<PlatformAccount> {
  const uin = rawUin.replace(/\D/g, '').trim();
  if (!uin || uin.length < 5) throw new Error('请输入有效的 QQ 号码');
  return {
    platform: 'qq',
    uid: uin,
    nickname: `QQ音乐 · ${uin}`,
    avatarUrl: `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=140`,
    loginMethod: 'uid',
    connectedAt: Date.now(),
    visible: true,
  };
}

export async function fetchQQPlaylistCard(
  disstid: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<AlbumCard> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Referer: 'https://y.qq.com/',
    'User-Agent': QQ_UA,
  };
  if (cookie) headers.Cookie = cookie;
  const res = await requester<{
    req_0?: {
      data?: {
        dirinfo?: { title?: string; picurl?: string; creator?: { nick?: string } };
        songlist?: Array<{
          id?: number;
          mid?: string;
          name?: string;
          title?: string;
          interval?: number;
          singer?: Array<{ name?: string }>;
          album?: { name?: string; mid?: string };
        }>;
      };
    };
  }>({
    url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
    method: 'POST',
    headers,
    data: {
      comm: { ct: 24, cv: 0 },
      req_0: {
        module: 'music.srfDissInfo.aiDissInfo',
        method: 'uniform_get_Dissinfo',
        param: { disstid: Number(disstid), tag: 1, song_begin: 0, song_num: 100 },
      },
    },
    responseType: 'json',
    timeout: 15_000,
  });

  const info = res.data?.req_0?.data;
  const songs = info?.songlist ?? [];
  if (songs.length === 0) throw new Error(`未能拉取 QQ 音乐歌单 #${disstid}`);

  const cover = info?.dirinfo?.picurl?.replace(/^http:\/\//i, 'https://') || '';
  const tracks: Track[] = songs.map((s, idx) => {
    const mid = s.mid || String(s.id ?? idx);
    const albMid = s.album?.mid;
    const artwork = albMid
      ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albMid}.jpg`
      : cover;
    const artist = (s.singer ?? []).map((x) => x.name).filter(Boolean).join(' / ') || '未知歌手';
    const title = s.title || s.name || `曲目 ${idx + 1}`;
    return {
      id: `qq:${mid}`,
      title,
      artist,
      album: s.album?.name || title,
      artwork,
      duration: Math.max(0, Number(s.interval ?? 0)),
      platform: 'qq',
      dominantColor: pickColorForSeed(s.album?.name || title),
      rawPluginItem: { id: s.id, songmid: mid, mid, albumMid: albMid, title, artist },
    };
  });

  const title = info?.dirinfo?.title || `QQ 歌单 #${disstid}`;
  const dominantColor = pickColorForSeed(title);
  return {
    id: `synced:qq:${disstid}`,
    title,
    subtitle: `${info?.dirinfo?.creator?.nick || 'QQ音乐'} · ${tracks.length} 首`,
    artwork: cover || tracks[0]?.artwork || '',
    dominantColor,
    colorBucket: classifyColorBucket(dominantColor),
    platform: 'qq',
    kind: 'playlist',
    tracks,
    sourceUrl: `https://y.qq.com/n/ryqq/playlist/${disstid}`,
    syncedAt: Date.now(),
  };
}

export async function syncQQAccount(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformSyncResult> {
  const headers: Record<string, string> = { Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA };
  if (account.cookie) headers.Cookie = account.cookie;
  const profile = await requester<{
    data?: {
      creator?: { nick?: string; headpic?: string };
      mymusic?: Array<{ id?: number | string }>;
      mydiss?: { list?: Array<{ dissid?: string | number }> };
    };
  }>({
    url: `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&outCharset=utf-8&cid=205360838&userid=${account.uid}&reqfrom=1&reqtype=0`,
    method: 'GET',
    headers,
    responseType: 'json',
    timeout: 15_000,
  });

  const ids = new Set<string>();
  for (const m of profile.data?.data?.mymusic ?? []) {
    if (m.id && /^\d+$/.test(String(m.id))) ids.add(String(m.id));
  }
  for (const d of profile.data?.data?.mydiss?.list ?? []) {
    if (d.dissid && /^\d+$/.test(String(d.dissid))) ids.add(String(d.dissid));
  }
  const targetIds = Array.from(ids).slice(0, 10);
  if (targetIds.length === 0) {
    throw new Error('未获取到 QQ 音乐公开歌单，请先扫码或粘贴完整 QQ 音乐 Cookie 后重试');
  }

  const settled = await Promise.allSettled(
    targetIds.map((id) => fetchQQPlaylistCard(id, account.cookie, requester)),
  );
  const playlists = settled
    .filter((r): r is PromiseFulfilledResult<AlbumCard> => r.status === 'fulfilled')
    .map((r) => r.value);
  if (playlists.length === 0) {
    throw new Error('QQ 音乐歌单详情拉取失败，请检查 Cookie 有效性');
  }

  const albums = buildAlbumsFromPlaylists(playlists, 'qq', 80);
  const uniqueIds = new Set<string>();
  playlists.forEach((p) => p.tracks.forEach((t) => uniqueIds.add(t.id)));
  const creator = profile.data?.data?.creator;
  return {
    account: {
      ...account,
      nickname: creator?.nick || account.nickname,
      avatarUrl: creator?.headpic?.replace(/^http:\/\//i, 'https://') || account.avatarUrl,
      lastSyncedAt: Date.now(),
      syncedPlaylistCount: playlists.length,
      syncedTrackCount: uniqueIds.size,
    },
    playlists,
    albums,
    trackCount: uniqueIds.size,
  };
}

function buildQQCandidateFilenames(mid: string, quality: AudioQuality): string[] {
  switch (quality) {
    case 'super':
      return [`F000${mid}.flac`, `M800${mid}.mp3`, `M500${mid}.mp3`, `C400${mid}.m4a`];
    case 'high':
      return [`M800${mid}.mp3`, `M500${mid}.mp3`, `C400${mid}.m4a`];
    case 'standard':
      return [`M500${mid}.mp3`, `C400${mid}.m4a`];
    case 'low':
    default:
      return [`C400${mid}.m4a`];
  }
}

export async function fetchQQSongUrl(
  songMid: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
  quality: AudioQuality = 'high',
): Promise<{ url: string; headers?: Record<string, string> } | null> {
  const mid = songMid.replace(/^qq:/, '').trim();
  if (!mid) return null;
  const pairs = parseCookiePairs(cookie || '');
  const uin = (pairs.uin || pairs.p_uin || pairs.wxuin || '0').replace(/^o0*/i, '') || '0';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Referer: 'https://y.qq.com/',
    'User-Agent': QQ_UA,
  };
  if (cookie) headers.Cookie = cookie;

  const filenames = buildQQCandidateFilenames(mid, quality);
  for (const filename of filenames) {
    const res = await requester<{
      req_0?: {
        data?: {
          sip?: string[];
          midurlinfo?: Array<{ purl?: string }>;
        };
      };
    }>({
      url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
      method: 'POST',
      headers,
      data: {
        comm: { ct: 24, cv: 0, uin, format: 'json' },
        req_0: {
          module: 'vkey.GetVkeyServer',
          method: 'CgiGetVkey',
          param: {
            guid: '10000',
            songmid: [mid],
            songtype: [0],
            filename: [filename],
            uin,
            loginflag: 1,
            platform: '20',
          },
        },
      },
      responseType: 'json',
      timeout: 12_000,
    }).catch(() => null);

    const data = res?.data?.req_0?.data;
    const purl = data?.midurlinfo?.[0]?.purl?.trim();
    if (purl) {
      const host = (data?.sip?.find((s) => s.startsWith('http')) || 'https://ws.stream.qqmusic.qq.com/')
        .replace(/^http:\/\//i, 'https://');
      return {
        url: `${host}${purl}`,
        headers: { Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA },
      };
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
  const headers: Record<string, string> = {
    Referer: 'https://y.qq.com/',
    'User-Agent': QQ_UA,
  };
  if (cookie) headers.Cookie = cookie;
  const res = await requester<{ lyric?: string; trans?: string }>({
    url: `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(mid)}&format=json&nobase64=1`,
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

export function computeQQGtk(skey: string): number {
  let hash = 5381;
  for (let i = 0; i < skey.length; i += 1) {
    hash += (hash << 5) + skey.charCodeAt(i);
  }
  return hash & 2147483647;
}

export async function toggleQQTrackLike(
  track: Track,
  like: boolean,
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<boolean> {
  const cookie = account.cookie?.trim() || '';
  if (!cookie) return false;
  const pairs = parseCookiePairs(cookie);
  const skey = pairs.p_skey || pairs.skey || pairs.qqmusic_key || pairs.qm_keyst || '';
  if (!skey) return false;

  const rawItem = track.rawPluginItem as { id?: number | string; songmid?: string; mid?: string } | undefined;
  const mid = String(rawItem?.songmid || rawItem?.mid || track.id.replace(/^qq:/, '')).trim();
  const numericId = rawItem?.id ? String(rawItem.id).trim() : '';
  const uin = (pairs.uin || pairs.p_uin || pairs.wxuin || account.uid || '').replace(/^o0*/i, '');
  if (!mid && !numericId) return false;

  const gtk = computeQQGtk(skey);
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Referer: 'https://y.qq.com/',
    'User-Agent': QQ_UA,
    Cookie: cookie,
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
  const payload = {
    comm: { ct: 24, cv: 0 },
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
  if (cookie?.trim()) {
    headers.Cookie = cookie.trim();
  }
  const res = await requester<{
    req_0?: {
      data?: {
        body?: {
          song?: {
            list?: Array<{
              id?: number;
              mid?: string;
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
        rawPluginItem: { songmid: s.mid, mid: s.mid, id: s.id, albummid },
      };
    });
}
