import { httpRequest, type HttpRequester } from '../../plugins/httpBridge';
import { classifyColorBucket } from '../../lib/colorPalette';
import { buildAlbumsFromPlaylists, pickColorForSeed } from '../../lib/neteaseWeapi';
import type { AlbumCard, Track } from '../../types/music';
import {
  KUGOU_DEFAULT_MID,
  KUGOU_SRC_APPID,
  KUGOU_STD_APPID,
  KUGOU_WEB_UA,
  inspectKuGouCredentials,
  kugouGatewayRequest,
  mapRawKuGouSongToTrack,
  md5Hex,
  normalizeKuGouPlaylistListId,
  signKuGouParams,
  stripKuGouTaggedJson,
  type KuGouEditionFlavor,
} from './kugouGateway';
import { loginKuGouWithSmsCode, sendKuGouSmsCode } from './kugouSmsAuth';
import type {
  PlatformAccount,
  PlatformLoginStatusInfo,
  PlatformPlaylistSummary,
  PlatformSyncResult,
  QrPollResult,
  QrSession,
} from './types';

export { inspectKuGouCredentials, loginKuGouWithSmsCode, sendKuGouSmsCode };

function toHttps(url?: string): string {
  if (!url || typeof url !== 'string') return '';
  return url.trim().replace(/^http:\/\//i, 'https://');
}

function decodeBase64Utf8(b64: string): string {
  try {
    const clean = b64.replace(/\s+/g, '');
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '').trim();
    }
  } catch {
    // ignore
  }
  return '';
}

export async function createKuGouQr(
  requester: HttpRequester = httpRequest,
): Promise<QrSession> {
  const params: Record<string, string> = {
    appid: '1001',
    clienttime: String(Math.floor(Date.now() / 1000)),
    clientver: String(KUGOU_STD_APPID === 1005 ? 20489 : 1000),
    dfid: '-',
    mid: KUGOU_DEFAULT_MID,
    plat: '4',
    qrcode_txt: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${KUGOU_STD_APPID}&`,
    srcappid: String(KUGOU_SRC_APPID),
    type: '1',
    uuid: '-',
  };
  params.signature = signKuGouParams(params, '', 'web');
  const url = `https://login-user.kugou.com/v2/qrcode?${new URLSearchParams(params).toString()}`;
  const res = await requester<{
    status?: number;
    data?: { qrcode?: string; qrcode_img?: string };
  }>({
    url,
    method: 'GET',
    headers: { 'User-Agent': KUGOU_WEB_UA },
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
    qrRawUrl: `https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=${encodeURIComponent(qrcode)}`,
  };
}

export async function pollKuGouQr(
  qrcode: string,
  requester: HttpRequester = httpRequest,
): Promise<QrPollResult> {
  const params: Record<string, string> = {
    appid: String(KUGOU_STD_APPID),
    clienttime: String(Math.floor(Date.now() / 1000)),
    clientver: '20489',
    dfid: '-',
    mid: KUGOU_DEFAULT_MID,
    plat: '4',
    qrcode,
    srcappid: String(KUGOU_SRC_APPID),
    uuid: '-',
  };
  params.signature = signKuGouParams(params, '', 'web');
  const url = `https://login-user.kugou.com/v2/get_userinfo_qrcode?${new URLSearchParams(params).toString()}`;
  const res = await requester<{
    status?: number;
    data?: {
      status?: number;
      nickname?: string;
      nick?: string;
      pic?: string;
      avatar?: string;
      token?: string;
      userid?: number | string;
      vip_type?: number;
      vipType?: number;
      vip_token?: string;
    };
  }>({
    url,
    method: 'GET',
    headers: { 'User-Agent': KUGOU_WEB_UA },
    responseType: 'json',
    timeout: 15_000,
  });

  const st = Number(res.data?.data?.status ?? res.data?.status ?? 1);
  if (st === 0) return { status: 'expired', message: '酷狗二维码已过期，请点击刷新' };
  if (st === 1) return { status: 'waiting', message: '请使用酷狗音乐 App 扫码登录' };
  if (st === 2) return { status: 'scanned', message: '已扫码，请在酷狗 App 中确认登录' };
  if (st === 4 && res.data?.data?.token) {
    const d = res.data.data;
    const uid = String(d.userid ?? '').replace(/\D/g, '');
    const nick = (d.nickname || d.nick || '').trim() || (uid ? `酷狗用户 · ${uid}` : '酷狗音乐用户');
    const avatar = toHttps(d.pic || d.avatar) || undefined;
    const vipType = Number(d.vip_type ?? d.vipType ?? 0) || 0;
    const cookieParts = [
      `token=${d.token}`,
      `userid=${uid}`,
      `KUGOU_API_MID=${KUGOU_DEFAULT_MID}`,
      `appid=${KUGOU_STD_APPID}`,
    ];
    if (vipType > 0) cookieParts.push(`vip_type=${vipType}`);
    if (d.vip_token) cookieParts.push(`vip_token=${d.vip_token}`);

    return {
      status: 'confirmed',
      message: `已连接 ${nick}`,
      account: {
        platform: 'kugou',
        uid: uid || 'kugou',
        nickname: nick,
        avatarUrl: avatar,
        token: d.token,
        cookie: cookieParts.join('; '),
        vip: vipType > 0,
        loginMethod: 'qr',
        authStatus: 'authenticated',
        playbackKeyReady: true,
        canReadPlaylists: true,
        canPlayFormalTracks: true,
        connectedAt: Date.now(),
        visible: true,
      },
    };
  }
  return { status: 'waiting', message: '等待酷狗 App 扫码...' };
}

export async function getKuGouUserProfile(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  const creds = inspectKuGouCredentials(account);
  if (!creds.uid || !creds.token) {
    return {
      ...account,
      authStatus: 'unauthenticated',
      playbackKeyReady: false,
      canReadPlaylists: false,
      canPlayFormalTracks: false,
      statusReason: '缺少酷狗 userid 或 token 凭据',
    };
  }

  const flavors: KuGouEditionFlavor[] =
    creds.primaryFlavor === 'lite' ? ['lite', 'standard'] : ['standard', 'lite'];

  let apiNick = '';
  let apiAvatar = '';
  let apiVip = creds.vipType > 0 || Boolean(account.vip);
  let explicitAuthError = false;

  for (const flavor of flavors) {
    const res = await kugouGatewayRequest<{
      status?: number;
      error_code?: number;
      errcode?: number;
      data?: {
        nickname?: string;
        nick?: string;
        username?: string;
        pic?: string;
        avatar?: string;
        fx_pic?: string;
        vip_type?: number;
        m_type?: number;
      };
    }>({
      path: '/v3/get_my_info',
      method: 'POST',
      router: 'usercenter.kugou.com',
      data: { userid: Number(creds.uid) || creds.uid, token: creds.token },
      creds,
      flavor,
      requester,
    });

    const errCode = Number(res?.error_code ?? res?.errcode ?? 0);
    if (res?.status === 1 && res.data) {
      apiNick = String(res.data.nickname || res.data.nick || res.data.username || '').trim();
      apiAvatar = toHttps(res.data.pic || res.data.avatar || res.data.fx_pic);
      if (Number(res.data.vip_type ?? 0) > 0 || Number(res.data.m_type ?? 0) > 0) {
        apiVip = true;
      }
      explicitAuthError = false;
      break;
    }
    if (errCode === 20018 || errCode === 20005 || errCode === 10014) {
      explicitAuthError = true;
    }
  }

  const genericNick = !account.nickname || /^酷狗(用户|音乐|\s)/.test(account.nickname);
  const resolvedNickname =
    apiNick ||
    creds.cookieNickname ||
    (!genericNick ? account.nickname : '') ||
    `酷狗用户 · ${creds.uid}`;
  const resolvedAvatar = apiAvatar || creds.cookieAvatar || toHttps(account.avatarUrl) || undefined;
  const authStatus = explicitAuthError ? 'expired' : 'authenticated';

  return {
    ...account,
    uid: creds.uid,
    token: creds.token,
    cookie: creds.normalizedCookie || account.cookie,
    nickname: resolvedNickname,
    avatarUrl: resolvedAvatar,
    vip: apiVip,
    authStatus,
    playbackKeyReady: authStatus === 'authenticated',
    canReadPlaylists: authStatus === 'authenticated',
    canPlayFormalTracks: authStatus === 'authenticated',
    statusReason: explicitAuthError ? '酷狗登录凭据已过期，请重新登录' : undefined,
  };
}

export async function getKuGouLoginStatus(
  account: PlatformAccount | undefined,
  requester: HttpRequester = httpRequest,
): Promise<PlatformLoginStatusInfo> {
  if (!account) {
    return {
      platform: 'kugou',
      status: 'unauthenticated',
      loggedIn: false,
      canReadPlaylists: false,
      canPlayFormalTracks: false,
      playbackKeyReady: false,
      message: '未登录酷狗音乐',
    };
  }
  const refreshed = await getKuGouUserProfile(account, requester);
  const status = refreshed.authStatus ?? 'unauthenticated';
  return {
    platform: 'kugou',
    status,
    loggedIn: status === 'authenticated',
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

export async function restoreKuGouSession(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  return getKuGouUserProfile(account, requester);
}

export async function loginKuGouWithCookie(
  rawCookie: string,
  requester: HttpRequester = httpRequest,
): Promise<PlatformAccount> {
  const creds = inspectKuGouCredentials(rawCookie);
  if (!creds.token) {
    throw new Error('未在酷狗凭据中识别到 token，请粘贴包含 token= 与 userid= 的 Cookie');
  }
  const base: PlatformAccount = {
    platform: 'kugou',
    uid: creds.uid || 'kugou',
    nickname: creds.cookieNickname || (creds.uid ? `酷狗用户 · ${creds.uid}` : '酷狗音乐用户'),
    avatarUrl: creds.cookieAvatar || undefined,
    token: creds.token,
    cookie: creds.normalizedCookie || `token=${creds.token}`,
    vip: creds.vipType > 0,
    loginMethod: 'cookie',
    authStatus: creds.uid ? 'authenticated' : 'partial',
    playbackKeyReady: Boolean(creds.uid && creds.token),
    canReadPlaylists: Boolean(creds.uid && creds.token),
    canPlayFormalTracks: Boolean(creds.uid && creds.token),
    connectedAt: Date.now(),
    visible: true,
  };
  return creds.uid ? getKuGouUserProfile(base, requester) : base;
}

interface RawKuGouSheetEntry {
  listid?: number | string;
  list_id?: number | string;
  id?: number | string;
  global_collection_id?: string;
  list_create_gid?: string;
  list_create_listid?: number | string;
  name?: string;
  listname?: string;
  list_name?: string;
  title?: string;
  pic?: string;
  img?: string;
  cover?: string;
  list_pic?: string;
  count?: number;
  total?: number;
  file_count?: number;
  song_count?: number;
  is_collect?: number | boolean;
  collect?: number | boolean;
  type?: number;
}

// Some editions wrap the lists by ownership, others return a flat array.
function sheetRows(data: unknown): RawKuGouSheetEntry[] {
  if (Array.isArray(data)) return data.filter(item => item && typeof item === 'object');
  if (!data || typeof data !== 'object') return [];
  const object = data as Record<string, unknown>;
  return ['data', 'info', 'list', 'lists', 'self', 'collect', 'collection', 'create', 'favorite', 'list_info', 'list_create', 'list_collect']
    .flatMap(key => sheetRows(object[key]));
}

function songRows(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter(item => item && typeof item === 'object');
  if (!data || typeof data !== 'object') return [];
  const object = data as Record<string, unknown>;
  for (const key of ['data', 'info', 'lists', 'list', 'files', 'songs', 'file_list']) {
    const rows = songRows(object[key]);
    if (rows.length) return rows;
  }
  return [];
}

export const KUGOU_SYNC_REAUTH = '酷狗未允许读取歌单（20017）。请用原账号重新授权，已同步的歌单会保留。';

export async function getKuGouUserPlaylists(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformPlaylistSummary[]> {
  const creds = inspectKuGouCredentials(account);
  if (!creds.token || !creds.uid) {
    throw new Error('同步酷狗个人歌单需要有效 token 与 userid，请先登录');
  }

  let rawEntries: RawKuGouSheetEntry[] = [];

  // 1. Legacy web GET probe (preserves compatibility with existing mocks & web tokens)
  const webParams: Record<string, string> = {
    appid: '1001',
    clienttime: String(Math.floor(Date.now() / 1000)),
    clientver: '1000',
    mid: creds.mid,
    page: '1',
    pagesize: '50',
    token: creds.token,
    userid: creds.uid,
  };
  webParams.signature = signKuGouParams(webParams, '', 'web');
  const webRes = await requester<{ status?: number; error_code?: number; errcode?: number; data?: { info?: RawKuGouSheetEntry[] } }>({
    url: 'https://gateway.kugou.com/v7/get_all_list?' + new URLSearchParams(webParams).toString(),
    method: 'GET',
    headers: { 'User-Agent': KUGOU_WEB_UA, 'x-router': 'cloudlist.service.kugou.com' },
    responseType: 'json',
    timeout: 6500,
  }).catch(() => null);
  const webCode = Number(webRes?.data?.error_code ?? webRes?.data?.errcode ?? 0);
  const webOk = webRes?.status === 200 && webRes.data?.status !== 0 && !webCode;
  rawEntries = webOk ? sheetRows(webRes?.data?.data) : [];
  let receivedCollection = webOk && Array.isArray(webRes?.data?.data?.info);
  let needsAuthorization = webCode === 20017;
  let rejected = webRes?.status === 401 || webRes?.status === 403;
  let diagnostic = webRes && webRes.status !== 200 ? 'HTTP ' + webRes.status : '';

  // 2. Mineradio-Kugou cloudlist.service.kugou.com POST across BOTH Standard (1005) & Lite (3116)
  if (rawEntries.length === 0) {
    const flavors: KuGouEditionFlavor[] =
      creds.primaryFlavor === 'lite' ? ['lite', 'standard'] : ['standard', 'lite'];
    for (const flavor of flavors) {
      const bodyObj = {
        userid: Number(creds.uid) || creds.uid,
        token: creds.token,
        total_ver: 0,
        type: 2,
        page: 1,
        pagesize: 100,
      };
      const cloudRes = await kugouGatewayRequest<{
        status?: number;
        error_code?: number;
        errcode?: number;
        data?: {
          info?: RawKuGouSheetEntry[];
          list?: RawKuGouSheetEntry[];
          lists?: RawKuGouSheetEntry[];
          self?: RawKuGouSheetEntry[];
          collect?: RawKuGouSheetEntry[];
          collection?: RawKuGouSheetEntry[];
        };
      }>({
        path: '/v7/get_all_list',
        method: 'POST',
        router: 'cloudlist.service.kugou.com',
        params: { plat: 1, userid: Number(creds.uid) || creds.uid, token: creds.token },
        data: bodyObj,
        creds,
        flavor,
        requester,
      });

      const code = Number(cloudRes?.error_code ?? cloudRes?.errcode ?? 0);
      // A declined account grant is not an empty catalog. Do not guess a
      // personal list ID or keep requesting other editions on that grant.
      if (code === 20017 && flavor === creds.primaryFlavor) throw new Error(KUGOU_SYNC_REAUTH);
      if (cloudRes?.status === 0 || code > 0) {
        if (code === 20017) needsAuthorization = true;
        if ([20018, 20005, 10014].includes(code)) rejected = true;
        diagnostic = code > 0 ? '平台错误码 ' + code : '平台未接受请求';
        continue;
      }
      const merged = sheetRows(cloudRes?.data);
      if (cloudRes?.data != null) receivedCollection = true;
      if (merged.length > 0) {
        rawEntries = merged;
        break;
      }
    }
  }

  const seen = new Set<string>();
  if (!rawEntries.length && needsAuthorization && !receivedCollection) throw new Error(KUGOU_SYNC_REAUTH);
  if (!rawEntries.length && !receivedCollection) {
    if (rejected) throw new Error('酷狗未接受当前授权，请重新登录后同步');
    throw new Error('酷狗歌单目录未返回' + (diagnostic ? '（' + diagnostic + '）' : '，请检查网络后重试'));
  }
  const summaries: PlatformPlaylistSummary[] = [];
  for (const pl of rawEntries) {
    const gcid = String(pl.global_collection_id || pl.list_create_gid || '').trim();
    const listid = String(pl.listid ?? pl.list_id ?? pl.id ?? pl.list_create_listid ?? '').trim();
    const primaryId = listid && listid !== '0' ? listid : gcid;
    const name = String(pl.name || pl.listname || pl.list_name || pl.title || '').trim();
    if (!primaryId || !name || seen.has(primaryId)) continue;
    seen.add(primaryId);

    const rawCover = String(pl.pic || pl.img || pl.cover || pl.list_pic || '').trim();
    const coverUrl = rawCover ? toHttps(rawCover.replace('{size}', '400')) : '';
    const trackCount =
      Number(pl.count ?? pl.total ?? pl.file_count ?? pl.song_count ?? 0) || 0;
    const isFav = listid === '2' || name === '我喜欢' || name.includes('我喜欢');

    summaries.push({
      id: primaryId,
      platform: 'kugou',
      name,
      coverUrl,
      trackCount,
      subscribed: Boolean(pl.is_collect || pl.collect || pl.type === 1),
      isFavorite: isFav,
      globalCollectionId: gcid || undefined,
    });
  }

  summaries.sort((a, b) => Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)));
  return summaries;
}

export async function fetchKuGouPlaylistCard(
  playlistId: string,
  account?: PlatformAccount,
  requester: HttpRequester = httpRequest,
  metaHint?: { name?: string; coverUrl?: string; globalCollectionId?: string },
): Promise<AlbumCard> {
  const originalId = String(playlistId || '').trim();
  if (!originalId) throw new Error('缺少酷狗歌单 ID');

  const creds = inspectKuGouCredentials(account);
  const listid = normalizeKuGouPlaylistListId(originalId);
  const gcid =
    metaHint?.globalCollectionId ||
    (/^collection_|^gcid_/i.test(originalId) ? originalId : '');

  let rawSongs: Array<Record<string, unknown>> = [];
  let resolvedName = metaHint?.name || '';
  let resolvedCover = metaHint?.coverUrl || '';

  // 1. Authenticated personal playlist files via Mineradio-Kugou /v4/get_list_all_file
  if (creds.uid && creds.token && gcid !== listid && /^\d+$/.test(listid)) {
    const flavors: KuGouEditionFlavor[] =
      creds.primaryFlavor === 'lite' ? ['lite', 'standard'] : ['standard', 'lite'];
    for (const flavor of flavors) {
      const pageSize = 200;
      const page1 = await kugouGatewayRequest<{
        error_code?: number;
        errcode?: number;
        data?: {
          name?: string;
          listname?: string;
          pic?: string;
          cover?: string;
          count?: number;
          total?: number;
          info?: Array<Record<string, unknown>>;
          lists?: Array<Record<string, unknown>>;
          list?: Array<Record<string, unknown>>;
          files?: Array<Record<string, unknown>>;
          songs?: Array<Record<string, unknown>>;
        };
      }>({
        path: '/v4/get_list_all_file',
        method: 'POST',
        router: 'cloudlist.service.kugou.com',
        data: {
          listid,
          userid: creds.uid,
          area_code: 1,
          show_relate_goods: 0,
          pagesize: pageSize,
          allplatform: 1,
          show_cover: 1,
          type: 0,
          token: creds.token,
          page: 1,
        },
        creds,
        flavor,
        requester,
      });

      if (Number(page1?.error_code ?? page1?.errcode) === 20017) throw new Error(KUGOU_SYNC_REAUTH);
      const d1 = page1?.data;
      const batch1 = songRows(d1);
      if (Array.isArray(batch1) && batch1.length > 0) {
        resolvedName = resolvedName || d1?.name || d1?.listname || '';
        resolvedCover =
          resolvedCover ||
          toHttps(String(d1?.pic || d1?.cover || '').replace('{size}', '400'));
        rawSongs = [...batch1];
        const total = Number(d1?.count ?? d1?.total ?? 0) || 0;
        for (let page = 2; rawSongs.length < total && page <= Math.min(25, Math.ceil(total / pageSize)); page++) {
          const page2 = await kugouGatewayRequest<{
            error_code?: number;
            errcode?: number;
            data?: {
              info?: Array<Record<string, unknown>>;
              lists?: Array<Record<string, unknown>>;
              files?: Array<Record<string, unknown>>;
              songs?: Array<Record<string, unknown>>;
            };
          }>({
            path: '/v4/get_list_all_file',
            method: 'POST',
            router: 'cloudlist.service.kugou.com',
            data: {
              listid,
              userid: creds.uid,
              area_code: 1,
              show_relate_goods: 0,
              pagesize: pageSize,
              allplatform: 1,
              show_cover: 1,
              type: 0,
              token: creds.token,
              page,
            },
            creds,
            flavor,
            requester,
          });
          if (Number(page2?.error_code ?? page2?.errcode) === 20017) throw new Error(KUGOU_SYNC_REAUTH);
          const d2 = page2?.data;
          const batch2 = songRows(d2);
          if (!batch2.length) break;
          rawSongs.push(...batch2);
        }
        break;
      }
    }
  }

  // 2. Collected / global_collection_id playlist files via pubsongs/v2/get_other_list_file_nofilt
  if (rawSongs.length === 0 && gcid) {
    const pubRes = await kugouGatewayRequest<{
      data?: {
        info?: Array<Record<string, unknown>>;
        songs?: Array<Record<string, unknown>>;
      };
    }>({
      path: '/pubsongs/v2/get_other_list_file_nofilt',
      method: 'GET',
      params: {
        area_code: 1,
        begin_idx: 0,
        plat: 1,
        type: 1,
        mode: 1,
        personal_switch: 1,
        extend_fields: 'abtags,hot_cmt,popularization',
        pagesize: 200,
        global_collection_id: gcid,
      },
      creds,
      requester,
    });
    rawSongs = songRows(pubRes?.data);
  }

  // Public special IDs and account-local list IDs are different namespaces.
  // Only use the public endpoint for an explicitly imported public playlist.
  if (rawSongs.length === 0 && !metaHint && !gcid) {
    const specialRes = await requester<{
      data?: { info?: Array<Record<string, unknown>> };
      list?: { list?: { info?: Array<Record<string, unknown>> } };
    }>({
      url: `https://mobilecdn.kugou.com/api/v3/special/song?specialid=${encodeURIComponent(originalId)}&page=1&pagesize=120&plat=0&version=9108`,
      method: 'GET',
      headers: { 'User-Agent': KUGOU_WEB_UA, Referer: 'https://www.kugou.com/' },
      responseType: 'json',
      timeout: 12_000,
    }).catch(() => null);
    rawSongs = specialRes?.data?.list?.list?.info ?? specialRes?.data?.data?.info ?? [];
  }

  const title = resolvedName || `酷狗歌单 #${originalId}`;
  const tracks = rawSongs
    .map((item, idx) => mapRawKuGouSongToTrack(item, idx, title, resolvedCover))
    .filter((t): t is Track => Boolean(t));

  if (tracks.length === 0) {
    throw new Error(`未能拉取酷狗歌单 #${originalId} 的曲目列表`);
  }

  const artwork = resolvedCover || tracks.find((t) => Boolean(t.artwork))?.artwork || '';
  const dominantColor = pickColorForSeed(title);
  return {
    id: `synced:kugou:${originalId}`,
    title,
    subtitle: `酷狗音乐 · ${tracks.length} 首`,
    artwork,
    dominantColor,
    colorBucket: classifyColorBucket(dominantColor),
    platform: 'kugou',
    kind: 'playlist',
    tracks,
    sourceUrl: `https://www.kugou.com/yy/special/single/${originalId}.html`,
    syncedAt: Date.now(),
  };
}

export async function getKuGouPlaylistTracks(
  playlistId: string,
  account?: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<Track[]> {
  const card = await fetchKuGouPlaylistCard(playlistId, account, requester);
  return card.tracks;
}

export async function syncKuGouAccount(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformSyncResult> {
  let warning = '';
  const summaries = await getKuGouUserPlaylists(account, requester).catch((err: unknown) => {
    if (!(err instanceof Error) || !err.message.startsWith('酷狗歌单目录未返回')) throw err;
    warning = err.message;
    return [] as PlatformPlaylistSummary[];
  });
  // Personal list 2 is also used by toggleKuGouTrackLike. Never use a public special ID.
  if (!summaries.length) {
    warning ||= '酷狗未返回自建和收藏歌单目录';
    summaries.push({ id: '2', name: '我喜欢', platform: 'kugou', coverUrl: '', trackCount: 0, isFavorite: true });
  }

  const playlists: AlbumCard[] = [];
  for (let i = 0; i < summaries.length; i += 4) {
    const batch = await Promise.allSettled(summaries.slice(i, i + 4).map(sheet =>
      fetchKuGouPlaylistCard(sheet.id, account, requester, {
        name: sheet.name, coverUrl: sheet.coverUrl, globalCollectionId: sheet.globalCollectionId,
      })));
    for (const item of batch) {
      if (item.status === 'rejected' && item.reason instanceof Error && item.reason.message === KUGOU_SYNC_REAUTH) {
        throw item.reason;
      }
      if (item.status === 'fulfilled' && item.value.tracks.length) playlists.push(item.value);
    }
  }

  if (playlists.length === 0) {
    throw new Error(warning || '已获取酷狗歌单目录，但曲目详情未返回，请重试');
  }

  if (!warning && playlists.length < summaries.length) warning = '部分歌单为空或详情不可用';
  const profileAcc = await getKuGouUserProfile(account, requester).catch(() => account);
  const albums = buildAlbumsFromPlaylists(playlists, 'kugou', 80);
  const uniqueIds = new Set<string>();
  playlists.forEach((p) => p.tracks.forEach((t) => uniqueIds.add(t.id)));

  return {
    account: {
      ...profileAcc,
      syncWarning: warning ? warning + '。已读取 ' + playlists.length + ' 个歌单，可点“同步数据”重试。' : undefined,
      authStatus: 'authenticated',
      playbackKeyReady: true,
      canReadPlaylists: true,
      canPlayFormalTracks: true,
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
  meta?: { albumId?: string; audioId?: string | number },
  options: { mobileOnly?: boolean } = {},
): Promise<{ url: string; headers?: Record<string, string> } | null> {
  const hash = songHash.replace(/^kugou:/, '').trim();
  if (!hash) return null;
  const creds = inspectKuGouCredentials(cookie);
  type Availability = { isTrial?: boolean; isPreview?: boolean; freeTrialInfo?: unknown };
  const isPreview = (result?: Availability) => Boolean(
    result?.isTrial || result?.isPreview || result?.freeTrialInfo,
  );

  // 1. Fast mobile playInfo probe
  const mobileHeaders: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  };
  if (creds.asciiCookieHeader) mobileHeaders.Cookie = creds.asciiCookieHeader;
  const mobileRes = await requester<Availability & { url?: string; play_url?: string; backup_url?: string[] }>({
    url: `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(hash)}`,
    method: 'GET',
    headers: mobileHeaders,
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);
  if (isPreview(mobileRes?.data)) return null;
  let rawUrl =
    mobileRes?.data?.url ||
    mobileRes?.data?.play_url ||
    mobileRes?.data?.backup_url?.[0] ||
    '';

  // 2. Signed H5 songinfo probe
  if (!options.mobileOnly && !rawUrl.trim() && creds.token && creds.uid) {
    const h5Params: Record<string, string> = {
      srcappid: String(KUGOU_SRC_APPID),
      clientver: '20000',
      clienttime: String(Date.now()),
      mid: creds.mid,
      uuid: creds.mid,
      dfid: creds.dfid || '-',
      hash,
      platid: '4',
      userid: creds.uid,
      token: creds.token,
      ...(meta?.albumId ? { album_id: String(meta.albumId) } : {}),
      ...(meta?.audioId ? { album_audio_id: String(meta.audioId) } : {}),
    };
    h5Params.signature = signKuGouParams(h5Params, '', 'web');
    const h5Res = await requester<{
      data?: Availability & { play_url?: string; play_backup_url?: string };
    }>({
      url: `https://wwwapi.kugou.com/play/songinfo?${new URLSearchParams(h5Params).toString()}`,
      method: 'GET',
      headers: {
        Referer: 'https://www.kugou.com/',
        'User-Agent': KUGOU_WEB_UA,
        ...(creds.asciiCookieHeader ? { Cookie: creds.asciiCookieHeader } : {}),
      },
      responseType: 'json',
      timeout: 12_000,
    }).catch(() => null);
    if (isPreview(h5Res?.data?.data)) return null;
    rawUrl = h5Res?.data?.data?.play_url || h5Res?.data?.data?.play_backup_url || '';
  }

  // 3. Mineradio-Kugou tracker.kugou.com cmd=26 Android gateway resolver
  if (!options.mobileOnly && !rawUrl.trim()) {
    const appid = creds.primaryFlavor === 'lite' ? 3116 : KUGOU_STD_APPID;
    const uid = creds.uid || '0';
    const key = md5Hex(`${hash}57ae12eb6890223e355ccfcb74edf70d${appid}${creds.mid}${uid}`);
    const trackerQs = new URLSearchParams({
      pid: '2',
      mid: creds.mid,
      cmd: '26',
      hash,
      area_code: '1',
      behavior: 'play',
      appid: String(appid),
      vipType: String(creds.vipType || 0),
      ptype: '1',
      userid: uid,
      mtype: '1',
      pidversion: '3001',
      key,
      version: '10209',
      with_res_tag: '1',
      ...(creds.dfid && creds.dfid !== '-' ? { dfid: creds.dfid } : {}),
      ...(creds.token ? { token: creds.token } : {}),
      ...(meta?.albumId ? { album_id: String(meta.albumId) } : {}),
      ...(meta?.audioId ? { album_audio_id: String(meta.audioId) } : {}),
    }).toString();

    const trackerRes = await requester<string>({
      url: `https://gateway.kugou.com/i/v2/?${trackerQs}`,
      method: 'GET',
      headers: {
        'x-router': 'tracker.kugou.com',
        'User-Agent': 'Android511-AndroidPhone-10209-14-0-NetMusic-wifi',
        Referer: 'https://www.kugou.com/',
      },
      responseType: 'text',
      timeout: 12_000,
    }).catch(() => null);

    if (typeof trackerRes?.data === 'string' && trackerRes.data.trim()) {
      try {
        const parsed = JSON.parse(stripKuGouTaggedJson(trackerRes.data)) as Availability & {
          url?: string | string[];
          play_url?: string | string[];
          backup_url?: string | string[];
        };
        if (isPreview(parsed)) return null;
        const list = [parsed.url, parsed.play_url, parsed.backup_url].flatMap((v) =>
          Array.isArray(v) ? v : v ? [v] : [],
        );
        rawUrl = list.find((u) => /^https?:\/\//i.test(String(u))) || '';
      } catch {
        // ignore malformed tagged json
      }
    }
  }

  if (!rawUrl.trim()) return null;
  return {
    url: toHttps(rawUrl),
    headers: { 'User-Agent': KUGOU_WEB_UA, Referer: 'https://www.kugou.com/' },
  };
}

export async function fetchKuGouLyric(
  songHash: string,
  cookie?: string,
  requester: HttpRequester = httpRequest,
): Promise<string | null> {
  const hash = songHash.replace(/^kugou:/, '').trim();
  if (!hash) return null;
  const creds = inspectKuGouCredentials(cookie);
  const headers: Record<string, string> = { 'User-Agent': KUGOU_WEB_UA };
  if (creds.asciiCookieHeader) headers.Cookie = creds.asciiCookieHeader;

  // 1. Direct LRC endpoint
  const res = await requester<string>({
    url: `https://m.kugou.com/app/i/krc.php?cmd=100&hash=${encodeURIComponent(hash)}&timelength=300000`,
    method: 'GET',
    headers,
    responseType: 'text',
    timeout: 12_000,
  }).catch(() => null);
  const text = typeof res?.data === 'string' ? res.data.trim() : '';
  if (text && /\[\d{2}:\d{2}/.test(text)) {
    return text;
  }

  // 2. Mineradio-Kugou 2-step lyrics.kugou.com search + base64 LRC download fallback
  const searchRes = await requester<{
    candidates?: Array<{ id?: string | number; accesskey?: string }>;
  }>({
    url: `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=&duration=0&hash=${encodeURIComponent(hash)}`,
    method: 'GET',
    headers: { 'User-Agent': KUGOU_WEB_UA, Referer: 'https://www.kugou.com/' },
    responseType: 'json',
    timeout: 10_000,
  }).catch(() => null);
  const cand = searchRes?.data?.candidates?.[0];
  if (cand?.id && cand?.accesskey) {
    const dlRes = await requester<{ content?: string }>({
      url: `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(String(cand.id))}&accesskey=${encodeURIComponent(cand.accesskey)}&fmt=lrc&charset=utf8`,
      method: 'GET',
      headers: { 'User-Agent': KUGOU_WEB_UA, Referer: 'https://www.kugou.com/' },
      responseType: 'json',
      timeout: 10_000,
    }).catch(() => null);
    if (dlRes?.data?.content) {
      const decoded = decodeBase64Utf8(dlRes.data.content);
      if (decoded && /\[\d{2}:\d{2}/.test(decoded)) {
        return decoded;
      }
    }
  }

  return null;
}

export async function toggleKuGouTrackLike(
  track: Track,
  like: boolean,
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<boolean> {
  const creds = inspectKuGouCredentials(account);
  if (!creds.token || !creds.uid || !/^\d+$/.test(creds.uid)) {
    return false;
  }
  const rawItem = track.rawPluginItem as { hash?: string; mixsongid?: number | string } | undefined;
  const hash = String(rawItem?.hash || track.id.replace(/^kugou:/, '')).trim();
  if (!hash) return false;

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

  const flavors: KuGouEditionFlavor[] =
    creds.primaryFlavor === 'lite' ? ['lite', 'standard'] : ['standard', 'lite'];
  for (const flavor of flavors) {
    const res = await kugouGatewayRequest<{ status?: number }>({
      path: like ? '/v4/add_song' : '/v4/del_song',
      method: 'POST',
      router: 'cloudlist.service.kugou.com',
      params: { plat: 1 },
      data: bodyObj,
      creds,
      flavor,
      requester,
    });
    if (res?.status === 1) return true;
  }
  return false;
}

export async function searchKuGouTracks(
  keyword: string,
  cookie?: string,
  limit = 15,
  requester: HttpRequester = httpRequest,
): Promise<Track[]> {
  const q = keyword.trim();
  if (!q) return [];
  const creds = inspectKuGouCredentials(cookie);
  const qs = new URLSearchParams({
    format: 'json',
    keyword: q,
    page: '1',
    pagesize: String(limit),
    showtype: '1',
  }).toString();
  const headers: Record<string, string> = {
    'User-Agent': KUGOU_WEB_UA,
    Referer: 'https://www.kugou.com/',
  };
  if (creds.asciiCookieHeader) {
    headers.Cookie = creds.asciiCookieHeader;
  }
  const res = await requester<{
    data?: { info?: Array<Record<string, unknown>> };
  }>({
    url: `https://mobilecdn.kugou.com/api/v3/search/song?${qs}`,
    method: 'GET',
    headers,
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);

  let items = res?.data?.data?.info ?? [];
  if (items.length === 0) {
    const v2Qs = new URLSearchParams({
      keyword: q,
      page: '1',
      pagesize: String(limit),
      platform: 'WebFilter',
      filter: '2',
      iscorrection: '1',
      privilege_filter: '0',
    }).toString();
    const v2Res = await requester<{
      data?: { lists?: Array<Record<string, unknown>>; info?: Array<Record<string, unknown>> };
    }>({
      url: `https://songsearch.kugou.com/song_search_v2?${v2Qs}`,
      method: 'GET',
      headers,
      responseType: 'json',
      timeout: 10_000,
    }).catch(() => null);
    items = v2Res?.data?.data?.lists ?? v2Res?.data?.data?.info ?? [];
  }
  return items
    .map((item, idx) => mapRawKuGouSongToTrack(item, idx, '单曲', ''))
    .filter((t): t is Track => Boolean(t));
}
