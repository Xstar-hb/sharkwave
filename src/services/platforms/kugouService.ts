import { httpRequest, type HttpRequester, type HttpRequestConfig } from '../../plugins/httpBridge';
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
import { issuedKuGouDeviceId, loginKuGouWithSmsCode, sendKuGouSmsCode } from './kugouSmsAuth';
import { KUGOU_VERIFICATION_REQUIRED } from './types';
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
    data?: { qrcode?: string; qrcode_img?: string; dfid?: string; kg_dfid?: string };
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
    kuGouDeviceId: issuedKuGouDeviceId(res, res.data?.data),
    qrImageDataUrl: img.startsWith('data:') ? img : `data:image/png;base64,${img}`,
    qrRawUrl: `https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=${encodeURIComponent(qrcode)}`,
  };
}

export async function pollKuGouQr(
  qrcode: string,
  requester: HttpRequester = httpRequest,
  issuedDeviceId?: string,
): Promise<QrPollResult> {
  const params: Record<string, string> = {
    appid: String(KUGOU_STD_APPID),
    clienttime: String(Math.floor(Date.now() / 1000)),
    clientver: '20489',
    dfid: issuedDeviceId ?? '-',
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
      user_id?: number | string;
      userId?: number | string;
      vip_type?: number;
      vipType?: number;
      vip_token?: string;
      dfid?: string;
      kg_dfid?: string;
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
    const uid = String(d.userid ?? d.user_id ?? d.userId ?? '').trim();
    if (!/^[1-9]\d*$/.test(uid)) {
      return { status: 'expired', message: '酷狗未返回有效账号 ID，请刷新二维码重试' };
    }
    const nick = (d.nickname || d.nick || '').trim() || (uid ? `酷狗用户 · ${uid}` : '酷狗音乐用户');
    const avatar = toHttps(d.pic || d.avatar) || undefined;
    const vipType = Number(d.vip_type ?? d.vipType ?? 0) || 0;
    const cookieParts = [
      `token=${d.token}`,
      `userid=${uid}`,
      `KUGOU_API_MID=${KUGOU_DEFAULT_MID}`,
      `appid=${KUGOU_STD_APPID}`,
    ];
    const deviceId = issuedKuGouDeviceId(res, d) ?? issuedDeviceId;
    if (deviceId) cookieParts.push(`kg_dfid=${deviceId}`);
    if (vipType > 0) cookieParts.push(`vip_type=${vipType}`);
    if (d.vip_token) cookieParts.push(`vip_token=${d.vip_token}`);

    return {
      status: 'confirmed',
      message: `已连接 ${nick}`,
      account: {
        platform: 'kugou',
        uid,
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
  is_def?: number;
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
  is_private?: number | string | boolean;
  is_privacy?: number | string | boolean;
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
  for (const key of ['data', 'info', 'lists', 'list', 'files', 'songs', 'songlist', 'song_list', 'file_list', 'items']) {
    const rows = songRows(object[key]);
    if (rows.length) return rows;
  }
  return [];
}

export const KUGOU_SYNC_REAUTH = '酷狗歌单目录请求失败（20017）';
export const KUGOU_CATALOG_UNAVAILABLE = '酷狗歌单目录请求失败（30227）';
export { KUGOU_VERIFICATION_REQUIRED };
const DETAIL_REJECTED = '酷狗歌单详情请求失败（20017）';

// A directory without a diagnostic may be unavailable even when the same account's
// default favourites are readable. Explicit denials and verification never use this path.
class MissingKuGouDirectory extends Error {}

interface CloudListResponse {
  eventid?: string;
  ssaCode?: string;
  status?: number;
  error_code?: number | string;
  errcode?: number | string;
  error_msg?: string;
  errmsg?: string;
  msg?: string;
  message?: string;
  error?: string;
  data?: {
    eventid?: string;
    name?: string;
    listname?: string;
    pic?: string;
    cover?: string;
    count?: number;
    total?: number;
  };
}

function cloudErrorCode(response: CloudListResponse | null) {
  return Number(response?.error_code ?? response?.errcode ?? 0);
}

// This is a short-lived handle for the provider's own verification page.
// Never place it on PlatformAccount, which is serialized and may be exported.
let pendingVerification: { uid: string; connectedAt: number; event: string; expires: number } | undefined;

export function clearKuGouVerification() {
  pendingVerification = undefined;
}

export function pendingKuGouVerification(account: PlatformAccount) {
  if (pendingVerification && pendingVerification.expires <= Date.now()) clearKuGouVerification();
  return pendingVerification && account.platform === 'kugou' &&
    pendingVerification.uid === account.uid && pendingVerification.connectedAt === account.connectedAt
    ? pendingVerification.event : undefined;
}

// Keep the challenge tied to the request that received it. Its handle is
// short-lived and must never reach UI text, persistent state or logs.
class KuGouListChallenge extends Error {
  #event: string;

  constructor(readonly stage: string, event: unknown) {
    super(KUGOU_VERIFICATION_REQUIRED);
    this.#event = typeof event === 'string' && /^[a-z0-9_-]{4,180}$/i.test(event) ? event : '';
  }

  async describe(account: PlatformAccount, requester: HttpRequester) {
    if (!this.#event) return this.stage + '，未提供验证入口';
    if (/^[a-z0-9]{1,16}_[a-z0-9]{1,16}_event_[a-z0-9_-]{8,128}$/i.test(this.#event)) {
      pendingVerification = {
        uid: account.uid, connectedAt: account.connectedAt, event: this.#event, expires: Date.now() + 300_000,
      };
    }
    const creds = inspectKuGouCredentials(account);
    const reply = await kugouGatewayRequest<{
      status?: number; data?: { v_type?: number; url?: unknown; txappid?: unknown };
    }>({
      path: '/verifyservice/v3/get_verify_info', method: 'POST', creds, requester,
      data: { eventid: this.#event, userid: Number(creds.uid), platid: 2, rtype: 1, wasm: 1, i: '', sid: '', edt: '' },
    }).catch(() => null);
    if (Number(reply?.status) !== 1 || !reply?.data) return this.stage + '，验证方式暂不可用';
    const info = reply.data;
    const kind = Number(info.v_type);
    const label = new Map([
      [16, 'QQ 验证'], [17, '绑定手机验证'], [18, '微信验证'], [23, '人机验证'],
      [32, '短信验证'], [34, '实名验证'], [36, '绑定手机'], [38, '登录验证'], [51, '账号安全验证'],
    ]).get(kind) || (info.txappid || /^KGCode[A-Z0-9]+\|/i.test(String(info.url)) ? '人机验证' : '安全验证');
    return this.stage + ' · ' + label;
  }
}

async function readCloudList(options: Parameters<typeof kugouGatewayRequest>[0] & { requester: HttpRequester }) {
  let headerEvent: string | undefined;
  const result = await kugouGatewayRequest<CloudListResponse>({
    ...options,
    requester: async <T>(cfg: HttpRequestConfig) => {
      const response = await options.requester<T>(cfg);
      headerEvent = Object.entries(response.headers ?? {}).find(([key]) => key.toLowerCase() === 'ssa-code')?.[1];
      return response;
    },
  });
  if (cloudErrorCode(result) === 20028 || (headerEvent && headerEvent !== '0' && Number(result?.status) !== 1)) {
    const stage = options.path.includes('get_all_list') ? '歌单目录' :
      options.path.includes('pubsongs') ? '合集曲目' : '个人歌单';
    throw new KuGouListChallenge(stage,
      result?.eventid || result?.data?.eventid || result?.ssaCode || headerEvent);
  }
  return result;
}

// Classify only known response terms. Never surface raw server text: it
// may echo account identifiers, request URLs, or other sensitive values.
function bareMissingDirectory(result: CloudListResponse | null) {
  return cloudErrorCode(result) === 30227 &&
    ![result?.error_msg, result?.errmsg, result?.msg, result?.message, result?.error]
      .some(value => typeof value === 'string' && value.trim());
}

function catalogDiagnostic(result: CloudListResponse | null) {
  const message = [result?.error_msg, result?.errmsg, result?.msg, result?.message, result?.error].join(' ');
  if (/参数|param|格式|json/i.test(message)) return '参数格式';
  if (/设备|device|dfid/i.test(message)) return '设备验证';
  if (/过期|登录|token|login/i.test(message)) return '登录状态';
  if (/签名|signature/i.test(message)) return '请求签名';
  if (/权限|授权|permission/i.test(message)) return '访问权限';
  if (/验证|风险|安全|verify/i.test(message)) return '平台验证';
  if (/频繁|限流|too many/i.test(message)) return '请求频率';
  return '';
}

export async function getKuGouUserPlaylists(
  account: PlatformAccount,
  requester: HttpRequester = httpRequest,
): Promise<PlatformPlaylistSummary[]> {
  const creds = inspectKuGouCredentials(account);
  if (!creds.token || !creds.uid) {
    throw new Error('同步酷狗个人歌单需要有效 token 与 userid，请先登录');
  }

  // Keep IDs above INT32_MAX intact without coercing them to signed 32-bit values.
  const numericId = Number(creds.uid);
  const userId = Number.isSafeInteger(numericId) ? numericId : creds.uid;
  const readDirectory = (version: number) => readCloudList({
    path: '/v7/get_all_list',
    method: 'POST',
    router: 'cloudlist.service.kugou.com',
    params: { plat: 1, userid: creds.uid },
    data: {
      userid: userId, token: creds.token, total_ver: version,
      type: 2, page: 1, pagesize: 100,
    },
    creds,
    requester,
  });
  let result = await readDirectory(979);
  if (bareMissingDirectory(result)) {
    // We don't have a per-account revision. Try the same catalogue once
    // without assuming the default revision. Never retry an explicit denial.
    const fresh = await readDirectory(0);
    if (cloudErrorCode(fresh) || fresh?.status === 0 || sheetRows(fresh?.data).length) result = fresh;
  }
  const code = cloudErrorCode(result);
  if (code || result?.status === 0) {
    const reason = catalogDiagnostic(result);
    const msg = '酷狗歌单目录请求失败' + (code ? '（' + code + '）' : '');
    const detail = reason ? '，平台提示' + reason : '';
    const device = creds.dfid === '-' ? '，未收到设备标识' : '';
    const next = code === 30227
      ? '。本地歌单已保留，未更新同步时间。'
      : '。已保留原歌单，可重新授权。';
    const message = msg + detail + device + next;
    if (bareMissingDirectory(result)) throw new MissingKuGouDirectory(message);
    throw new Error(message);
  }
  if (result?.data == null) throw new Error('酷狗歌单目录未返回，请检查网络后重试');
  const rawEntries = sheetRows(result.data);
  const seen = new Set<string>();
  const summaries: PlatformPlaylistSummary[] = [];
  for (const pl of rawEntries) {
    const collected = Number(pl.is_collect) === 1 || Number(pl.collect) === 1 || Number(pl.type) === 1;
    const privateList = Number(pl.is_private) === 1 || Number(pl.is_privacy) === 1;
    const origin = String(pl.list_create_gid || '').trim();
    const globalId = collected && origin && origin !== '0'
      ? origin : String(pl.global_collection_id || '').trim();
    const gcid = privateList || globalId === '0' ? '' : globalId;
    const listid = String(pl.listid ?? pl.list_id ?? pl.id ?? pl.list_create_listid ?? '').trim();
    const primaryId = listid && listid !== '0' ? listid : gcid;
    const name = String(pl.name || pl.listname || pl.list_name || pl.title || '').trim();
    if (!primaryId || !name || seen.has(primaryId)) continue;
    seen.add(primaryId);

    const rawCover = String(pl.pic || pl.img || pl.cover || pl.list_pic || '').trim();
    const coverUrl = rawCover ? toHttps(rawCover.replace('{size}', '400')) : '';
    const count = pl.count ?? pl.total ?? pl.file_count ?? pl.song_count;
    // A zero-length default folder is still listed by the cloud directory.
    // Missing counts are not evidence of an empty folder.
    const emptyDefault = Number(pl.is_def) === 1 || (listid === '1' && name === '默认收藏');
    if (emptyDefault && (count === 0 || String(count) === '0') &&
        ![pl.total, pl.file_count, pl.song_count].some(n => Number(n) > 0)) continue;
    const trackCount = Number(count ?? 0) || 0;
    const isFav = Number(pl.is_def) === 2 || listid === '2' || name === '我喜欢' || name.includes('我喜欢');

    summaries.push({
      id: primaryId,
      platform: 'kugou',
      name,
      coverUrl,
      trackCount,
      subscribed: collected,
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
  metaHint?: {
    name?: string; coverUrl?: string; globalCollectionId?: string; trackCount?: number;
    onRows?: (count: number, personal: boolean) => void;
  },
): Promise<AlbumCard> {
  const originalId = String(playlistId || '').trim();
  if (!originalId) throw new Error('缺少酷狗歌单 ID');

  const creds = inspectKuGouCredentials(account);
  const listid = normalizeKuGouPlaylistListId(originalId);
  // Some personal list IDs arrive as collection_<kind>_<owner>_<local>_<suffix>.
  // Only the signed-in owner's compound ID belongs in the personal list namespace.
  const owner = /^collection_\d+_(\d+)_\d+_/i.exec(originalId)?.[1];
  const personal = Boolean(creds.uid && owner === creds.uid);
  const gcid = metaHint?.globalCollectionId ||
    (!personal && /^(collection_|gcid_)/i.test(originalId) ? originalId : '');

  let rawSongs: Array<Record<string, unknown>> = [];
  let readPersonal = false;
  let resolvedName = metaHint?.name || '';
  let resolvedCover = metaHint?.coverUrl || '';

  // The catalogue may identify both a local saved copy and the canonical
  // collection. Use the issued collection ID for the latter, never a guessed ID.
  if (gcid) {
    const pageSize = 100;
    for (let page = 0; page < 100; page++) {
      const result = await readCloudList({
        path: '/pubsongs/v2/get_other_list_file_nofilt',
        method: 'GET',
        params: {
          area_code: 1, begin_idx: page * pageSize, plat: 1, type: 1, mode: 1,
          personal_switch: 1, extend_fields: 'abtags,hot_cmt,popularization',
          pagesize: pageSize, global_collection_id: gcid,
        },
        creds, requester,
      });
      const code = cloudErrorCode(result);
      if (code === 20017) throw new Error(DETAIL_REJECTED);
      if (!result || code || Number(result.status) === 0) {
        throw new Error('酷狗歌单详情请求失败（' + (code || '无错误码') + '）');
      }
      const rows = songRows(result);
      const expected = Number(result.data?.total || result.data?.count || metaHint?.trackCount || 0);
      if (!rows.length) {
        if (page && expected > rawSongs.length) throw new Error('酷狗歌单分页未返回');
        break;
      }
      resolvedName ||= result.data?.name || result.data?.listname || '';
      resolvedCover ||= toHttps(String(result.data?.pic || result.data?.cover || '').replace('{size}', '400'));
      rawSongs.push(...rows);
      if (expected ? rawSongs.length >= expected : rows.length < pageSize) break;
      if (rows.length < pageSize || page === 99) throw new Error('酷狗歌单分页不完整');
    }
  }

  // Private lists and the account's default favourites use their own local IDs.
  // Only a successful empty collection can fall back to its same-account saved copy.
  if (!rawSongs.length && creds.uid && creds.token && gcid !== originalId && (personal || /^\d+$/.test(originalId))) {
    readPersonal = true;
    const pageSize = 300;
    const accountId = Number(creds.uid);
    const localId = Number(listid);
    const readPage = (path: string, page: number) => readCloudList({
      path, method: 'POST', router: 'cloudlist.service.kugou.com',
      data: {
        listid: Number.isSafeInteger(localId) ? localId : listid,
        userid: Number.isSafeInteger(accountId) ? accountId : creds.uid,
        type: 0, page, pagesize: pageSize,
        area_code: 1, allplatform: 1, show_cover: 1, token: creds.token,
      },
      creds, requester,
    });

    let path = '/v4/get_list_all_file_v3';
    for (let page = 1; page <= 25; page++) {
      let response = await readPage(path, page);
      const emptyPage = Number(response?.status) !== 0 && !cloudErrorCode(response) && !songRows(response).length;
      // When the directory itself was unavailable, the default list has no
      // trustworthy count. An empty v3 result can still have a legacy copy.
      const tryLegacy = !gcid && (metaHint?.trackCount || (metaHint && listid === '2'));
      if (page === 1 && (!response || (emptyPage && tryLegacy))) {
        path = '/v4/get_list_all_file';
        response = await readPage(path, page);
      }
      const code = cloudErrorCode(response);
      if (code === 20017) throw new Error(DETAIL_REJECTED);
      if (!response) throw new Error('酷狗歌单详情请求超时或响应无效');
      if (code || Number(response.status) === 0) {
        throw new Error('酷狗歌单详情请求失败（' + (code || '无错误码') + '）');
      }
      const data = response?.data;
      const rows = songRows(response);
      if (!rows.length) {
        if (page > 1) throw new Error('酷狗歌单分页未返回');
        break;
      }
      resolvedName ||= data?.name || data?.listname || '';
      resolvedCover ||= toHttps(String(data?.pic || data?.cover || '').replace('{size}', '400'));
      rawSongs.push(...rows);
      const total = Number(data?.count ?? data?.total ?? 0);
      if (!total || rawSongs.length >= total) break;
      if (page === 25) throw new Error('酷狗歌单分页不完整');
    }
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

  metaHint?.onRows?.(rawSongs.length, readPersonal);
  const title = resolvedName || `酷狗歌单 #${originalId}`;
  const tracks = rawSongs
    .map((item, idx) => mapRawKuGouSongToTrack(item, idx, title, resolvedCover))
    .filter((t): t is Track => Boolean(t));

  if (tracks.length === 0) {
    if (rawSongs.length) throw new Error('酷狗歌单详情缺少可识别的歌曲编号');
    throw new Error('未能拉取酷狗歌单的曲目列表');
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
  clearKuGouVerification();
  let warning = '';
  const summaries = await getKuGouUserPlaylists(account, requester).catch(async (err: unknown) => {
    if (err instanceof KuGouListChallenge) {
      throw new Error(KUGOU_VERIFICATION_REQUIRED + '。' + await err.describe(account, requester) + '。已保留本地歌单。');
    }
    if (err instanceof MissingKuGouDirectory && (!account.syncedTrackCount || account.syncWarning?.startsWith('已同步「我喜欢」'))) {
      warning = KUGOU_CATALOG_UNAVAILABLE;
    } else if (err instanceof Error && err.message.startsWith('酷狗歌单目录未返回')) {
      warning = err.message;
    } else {
      throw err;
    }
    return [] as PlatformPlaylistSummary[];
  });
  const favouritesOnly = !summaries.length;
  // Personal list 2 is also used by toggleKuGouTrackLike. Never use a public special ID.
  if (!summaries.length) {
    warning ||= '酷狗未返回自建和收藏歌单目录';
    summaries.push({ id: '2', name: '我喜欢', platform: 'kugou', coverUrl: '', trackCount: 0, isFavorite: true });
  }

  const playlists: AlbumCard[] = [];
  const issues = new Set<string>();
  const pending: string[] = [];
  let challenge: KuGouListChallenge | undefined;
  let challengeDetail = '';
  const shortfalls: string[] = [];
  for (let i = 0; i < summaries.length; i += 4) {
    const batch = await Promise.allSettled(summaries.slice(i, i + 4).map(async sheet => {
      const meta = { name: sheet.name, coverUrl: sheet.coverUrl, trackCount: sheet.trackCount };
      let rows = 0;
      let readPersonal = false;
      const card = await fetchKuGouPlaylistCard(sheet.id, account, requester, {
        ...meta, globalCollectionId: sheet.globalCollectionId,
        onRows: (count, personal) => { rows = count; readPersonal = personal; },
      });
      // A successful collection response can be a shorter view than the
      // account's saved list. Compare complete lists, never append by position.
      // Explicit errors and challenges above must never trigger a second route.
      if (sheet.globalCollectionId && !readPersonal && /^\d+$/.test(sheet.id) && card.tracks.length < sheet.trackCount) {
        try {
          let savedRows = 0;
          const saved = await fetchKuGouPlaylistCard(sheet.id, account, requester, {
            ...meta, onRows: count => { savedRows = count; },
          });
          if (saved.tracks.length > card.tracks.length) return { card: saved, rows: savedRows };
        } catch (error) {
          if (error instanceof KuGouListChallenge) return { card, rows, challenge: error };
          // Keep the usable collection. Report its actual size below.
        }
      }
      return { card, rows };
    }));
    for (const [index, item] of batch.entries()) {
      if (item.status === 'rejected' && item.reason instanceof Error) {
        if (item.reason instanceof KuGouListChallenge) {
          challenge ??= item.reason;
          pending.push(summaries[i + index].name.slice(0, 32));
        }
        if (item.reason.message.startsWith('酷狗歌单详情')) issues.add(item.reason.message);
        if (item.reason.message === DETAIL_REJECTED) warning = DETAIL_REJECTED + '，未覆盖无法读取的歌单';
      }
      const sheet = summaries[i + index];
      if (item.status === 'fulfilled') {
        const { card, rows, challenge: blocked } = item.value;
        if (blocked) {
          challenge ??= blocked;
          pending.push(sheet.name.slice(0, 32));
        }
        playlists.push(card);
        if (card.tracks.length < sheet.trackCount || rows > card.tracks.length) {
          const name = sheet.name.length > 12 ? sheet.name.slice(0, 12) + '…' : sheet.name;
          const details = [];
          if (rows < sheet.trackCount) details.push('标注 ' + sheet.trackCount + ' 首，酷狗只返回 ' + rows + ' 首');
          if (rows > card.tracks.length) details.push((rows - card.tracks.length) + ' 首缺少歌曲编号');
          shortfalls.push('「' + name + '」' + details.join('，'));
        }
      } else if (!(item.reason instanceof KuGouListChallenge)) {
        const code = item.reason instanceof Error && /^酷狗歌单详情请求失败（\d+）$/.test(item.reason.message)
          ? item.reason.message.slice('酷狗歌单详情请求失败'.length) : '';
        shortfalls.push('「' + sheet.name.slice(0, 16) + '」未读取到曲目' + code);
      }
    }
    if (challenge) {
      challengeDetail = await challenge.describe(account, requester);
      const expected = summaries.reduce((n, sheet) => n + sheet.trackCount, 0);
      warning = favouritesOnly ? KUGOU_VERIFICATION_REQUIRED + '。未能读取「我喜欢」，已保留本地歌单' :
        KUGOU_VERIFICATION_REQUIRED + '。目录有 ' + summaries.length + ' 个歌单，标注 ' +
        expected + ' 首，曲目未完整同步。已保留本地歌单';
      break;
    }
  }

  if (playlists.length === 0) {
    const expected = summaries.reduce((n, sheet) => n + sheet.trackCount, 0);
    const summary = '已获取酷狗歌单目录（' + summaries.length + ' 个，标注 ' + expected + ' 首）';
    if (warning === KUGOU_CATALOG_UNAVAILABLE) {
      const detail = [...issues][0];
      if (detail) throw new Error(warning + '。「我喜欢」' + detail.replace('酷狗歌单详情', '') + '，本地歌单已保留。');
      throw new Error(warning + '。「我喜欢」未读到歌曲。点「更换登录方式」扫码核对，或导入歌单链接。');
    }
    if (challengeDetail) throw new Error(warning + '。' + challengeDetail + '。');
    throw new Error(warning || summary + '，' + ([...issues].join('，') || '曲目详情为空'));
  }

  if (!warning && shortfalls.length) warning = '部分歌曲未同步。' + shortfalls.slice(0, 3).join('，');
  // A verification challenge ends this sync. Do not issue even a profile refresh.
  const profileAcc = pending.length ? account : await getKuGouUserProfile(account, requester).catch(() => account);
  const albums = buildAlbumsFromPlaylists(playlists, 'kugou', 80);
  const uniqueIds = new Set<string>();
  playlists.forEach((p) => p.tracks.forEach((t) => uniqueIds.add(t.id)));

  return {
    account: {
      ...profileAcc,
      syncWarning: pending.length
        ? KUGOU_VERIFICATION_REQUIRED + '。「' + pending.join('」「') + '」待验证（' + challengeDetail + '）。完成后点「同步数据」。'
        : favouritesOnly
        ? '已同步「我喜欢」' + uniqueIds.size + ' 首，其他歌单目录未返回。'
        : shortfalls.length && warning.startsWith('部分歌曲未同步') ? warning + '。'
        : warning ? warning + '。已读取 ' + playlists.length + ' 个歌单，可点“同步数据”重试。' : undefined,
      authStatus: 'authenticated',
      playbackKeyReady: true,
      canReadPlaylists: true,
      canPlayFormalTracks: true,
      lastSyncedAt: Date.now(),
      syncedPlaylistCount: playlists.length,
      syncedPlaylistEntryCount: playlists.reduce((count, p) => count + p.tracks.length, 0),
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
