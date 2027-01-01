import CryptoJS from 'crypto-js';
import { extractCookiesFromResponse, httpRequest, type HttpRequester, type HttpResponse } from '../../plugins/httpBridge';
import { loadJson, saveJson } from '../../lib/storage';
import type { PlatformAccount } from './types';

export const KUGOU_LITE_APPID = 3116;
export const KUGOU_LITE_CLIENTVER = 11440;
export const KUGOU_LITE_ANDROID_SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
export const KUGOU_LITE_USER_AGENT = 'Android16-1070-11440-130-0-LOGIN-wifi';

const LOGIN_T1_KEY = '5e4ef500e9597fe004bd09a46d8add98';
const LOGIN_T1_IV = '04bd09a46d8add98';
const LOGIN_T2_KEY = 'fd14b35e3f81af3817a20ae7adae7020';
const LOGIN_T2_IV = '17a20ae7adae7020';
const KUGOU_LITE_RSA_MODULUS_HEX =
  'c40a2d0da76511f3bb1cc2bbd3afbd8bea83b4d6b05b6c13eb8920c53f1af7679' +
  'b32ba0d0edb843240ef1b836efed3ee240734c14c1399fd6594d16af22f52525d1' +
  '4d72e0155c6dcc8638d4f7bb94f3a0b1f4c29f991972f2a160a25eb0a9e724336b' +
  'e7f69bbd319ffab1c6dd8470b021dc434f3faba89f4a2a01b33bdbdd08b';
const KUGOU_LITE_RSA_EXP = 0x10001n;
const DEVICE_STORAGE_KEY = 'sharkwave:kugou-lite-device';

export interface KuGouLiteDevice {
  guid: string;
  mid: string;
  dev: string;
  mac: string;
  dfid: string;
}

function md5Hex(input: string): string {
  return CryptoJS.MD5(input).toString(CryptoJS.enc.Hex);
}

function randomAlphaNum(length: number): string {
  const chars = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj?.getRandomValues) {
    const limit = 256 - (256 % chars.length);
    const buf = new Uint8Array(Math.max(16, length * 2));
    let out = '';
    while (out.length < length) {
      cryptoObj.getRandomValues(buf);
      for (let i = 0; i < buf.length && out.length < length; i += 1) {
        if (buf[i]! < limit) {
          out += chars[buf[i]! % chars.length];
        }
      }
    }
    return out;
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function createKuGouLiteDevice(seed?: string): KuGouLiteDevice {
  const rawSeed = seed || `${Date.now()}-${Math.random()}-${randomAlphaNum(8)}`;
  const guid = md5Hex(rawSeed);
  const mid = BigInt(`0x${md5Hex(guid)}`).toString(10);
  return {
    guid,
    mid,
    dev: randomAlphaNum(10),
    mac: '02:00:00:00:00:00',
    dfid: '-',
  };
}

// Only persist device identifiers returned by the provider. Older builds
// generated a local placeholder here, which was never a server-issued ID.
export function issuedKuGouDeviceId(
  res: Pick<HttpResponse<unknown>, 'headers' | 'setCookies'>,
  data?: { dfid?: unknown; kg_dfid?: unknown },
): string | undefined {
  const cookies = extractCookiesFromResponse(res);
  return [data?.dfid, data?.kg_dfid, cookies.kg_dfid, cookies.dfid, res.headers?.dfid]
    .find((value): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{2,128}$/.test(value));
}

function getOrCreateDevice(): KuGouLiteDevice {
  const saved = loadJson<(Partial<KuGouLiteDevice> & { issued?: boolean }) | null>(DEVICE_STORAGE_KEY, null);
  if (saved?.guid && saved?.mid && saved?.dev) {
    return {
      guid: String(saved.guid),
      mid: String(saved.mid),
      dev: String(saved.dev).toUpperCase(),
      mac: String(saved.mac || '02:00:00:00:00:00').toUpperCase(),
      dfid: saved.issued ? String(saved.dfid || '-') : '-',
    };
  }
  const fresh = createKuGouLiteDevice();
  saveJson(DEVICE_STORAGE_KEY, fresh);
  return fresh;
}

export function signatureKuGouLiteAndroid(
  params: Record<string, string | number>,
  bodyText = '',
): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${typeof params[k] === 'object' ? JSON.stringify(params[k]) : params[k]}`)
    .join('');
  return md5Hex(`${KUGOU_LITE_ANDROID_SALT}${sorted}${bodyText}${KUGOU_LITE_ANDROID_SALT}`);
}

export function kugouAes256CbcEncrypt(
  value: unknown,
  explicit?: { key: string; iv: string },
): string | { str: string; key: string } {
  const plaintext = typeof value === 'string' ? value : JSON.stringify(value);
  const tempKey = explicit ? '' : randomAlphaNum(16).toLowerCase();
  const keyText = explicit ? explicit.key : md5Hex(tempKey).slice(0, 32);
  const ivText = explicit ? explicit.iv : keyText.slice(-16);

  const encrypted = CryptoJS.AES.encrypt(
    CryptoJS.enc.Utf8.parse(plaintext),
    CryptoJS.enc.Utf8.parse(keyText),
    {
      iv: CryptoJS.enc.Utf8.parse(ivText),
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    },
  );
  const hex = CryptoJS.enc.Hex.stringify(encrypted.ciphertext);
  return explicit ? hex : { str: hex, key: tempKey };
}

export function kugouAes256CbcDecrypt(
  hexCiphertext: string,
  tempKey: string,
): Record<string, unknown> | string {
  const keyText = md5Hex(tempKey).slice(0, 32);
  const ivText = keyText.slice(-16);
  const cipherParams = CryptoJS.lib.CipherParams.create({
    ciphertext: CryptoJS.enc.Hex.parse(hexCiphertext),
  });
  const decrypted = CryptoJS.AES.decrypt(
    cipherParams,
    CryptoJS.enc.Utf8.parse(keyText),
    {
      iv: CryptoJS.enc.Utf8.parse(ivText),
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    },
  );
  try {
    const text = CryptoJS.enc.Utf8.stringify(decrypted);
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return text;
    }
  } catch {
    return '';
  }
}

export function kugouRsaNoPaddingHex(value: unknown): string {
  const plaintext = typeof value === 'string' ? value : JSON.stringify(value);
  const utf8 = new TextEncoder().encode(plaintext);
  if (utf8.length > 128) {
    throw new Error('KuGou RSA payload exceeds 128 bytes');
  }
  const padded = new Uint8Array(128);
  padded.set(utf8, 0);
  let hex = '';
  for (let i = 0; i < padded.length; i += 1) {
    hex += padded[i].toString(16).padStart(2, '0');
  }
  const m = BigInt(`0x${hex}`);
  const mod = BigInt(`0x${KUGOU_LITE_RSA_MODULUS_HEX}`);
  let result = 1n;
  let base = m % mod;
  let exp = KUGOU_LITE_RSA_EXP;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    exp >>= 1n;
    base = (base * base) % mod;
  }
  return result.toString(16).padStart(256, '0').toUpperCase();
}

function buildLiteQuery(
  path: string,
  baseUrl: string,
  device: KuGouLiteDevice,
  bodyText: string,
): { url: string; headers: Record<string, string> } {
  const clienttime = Math.floor(Date.now() / 1000);
  const params: Record<string, string | number> = {
    dfid: device.dfid || '-',
    mid: device.mid,
    uuid: '-',
    appid: KUGOU_LITE_APPID,
    clientver: KUGOU_LITE_CLIENTVER,
    clienttime,
  };
  params.signature = signatureKuGouLiteAndroid(params, bodyText);
  const qs = new URLSearchParams(
    Object.entries(params).map(([k, v]) => [k, String(v)]),
  ).toString();
  return {
    url: `${baseUrl}${path}?${qs}`,
    headers: {
      'User-Agent': KUGOU_LITE_USER_AGENT,
      dfid: device.dfid || '-',
      mid: device.mid,
      clienttime: String(clienttime),
      'Content-Type': 'application/json;charset=UTF-8',
    },
  };
}

// Both endpoints may return JSON with a text content type in Android WebView.
// Classify provider errors without printing raw messages, phone numbers or codes.
class SmsResponseError extends Error {}

export interface KuGouSmsChoice {
  uid: string;
  nickname: string;
}

// 34175 is a continuation of the SMS sign-in. Keep just the display fields in
// memory. Do not include the response, phone number or code in the error.
export class KuGouSmsSelectionRequired extends SmsResponseError {
  constructor(readonly choices: KuGouSmsChoice[]) {
    super('请选择要登录的酷狗账号');
  }
}

function smsAccountChoices(data: unknown): KuGouSmsChoice[] {
  const rows = (data as { info_list?: unknown } | null)?.info_list;
  if (!Array.isArray(rows)) return [];
  const choices = new Map<string, KuGouSmsChoice>();
  for (const row of rows) {
    const uid = String(row?.userid ?? row?.user_id ?? '').trim();
    if (!/^[1-9]\d*$/.test(uid) || !Number.isSafeInteger(Number(uid)) || choices.has(uid)) continue;
    const label = typeof row.nickname === 'string' ? row.nickname.trim() : '';
    const nickname = label.replace(/1\d{10}/g, '***').slice(0, 40) || '酷狗用户';
    choices.set(uid, { uid, nickname });
  }
  return [...choices.values()];
}

function readSmsResponse(res: HttpResponse<unknown>, action: '发送验证码' | '短信登录') {
  let body = res.data;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const payload = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const code = Number(payload.error_code ?? payload.errcode ?? 0);
  const suffix = Number.isSafeInteger(code) && code ? '（' + code + '）' : '';
  const gate = Object.entries(res.headers ?? {}).find(([name]) => name.toLowerCase() === 'ssa-code')?.[1];
  const detail = [payload.error_msg, payload.errmsg, payload.msg, payload.message, payload.error].join(' ');
  if ((gate && gate !== '0') || code === 20028) {
    throw new SmsResponseError('酷狗要求安全验证' + suffix + '，请在酷狗完成验证后再试');
  }
  if (res.status === 429 || /频繁|次数上限|too many/i.test(detail)) {
    throw new SmsResponseError(action === '发送验证码' ? '发送过于频繁，请稍后再试' : '登录过于频繁，请稍后再试');
  }
  if (action === '发送验证码' && res.status >= 500 && !code && !detail.trim()) {
    throw new Error('验证码服务异常');
  }
  if (res.status < 200 || res.status >= 300) {
    throw new SmsResponseError('酷狗' + action + '暂不可用（HTTP ' + res.status + '）');
  }
  if (action === '短信登录' && code === 34175) {
    const choices = smsAccountChoices(payload.data);
    if (choices.length) throw new KuGouSmsSelectionRequired(choices);
    throw new SmsResponseError('此手机号绑定了多个酷狗账号，未收到可选账号，请用酷狗 App 扫码登录');
  }
  if (Number(payload.status) === 0 || code) {
    if (code === 20020 || /验证码.{0,6}(过期|失效)|code expired/i.test(detail)) {
      throw new SmsResponseError('验证码已过期，请重新获取');
    }
    if (code === 20021 || code === 34182 || /验证码.{0,4}(错误|不正确|不匹配)/.test(detail)) {
      throw new SmsResponseError('酷狗未通过验证码校验，请使用最新短信中的验证码' + suffix);
    }
    throw new SmsResponseError('酷狗未完成' + action + suffix + '，请稍后再试或扫码登录');
  }
  if (Number(payload.status) !== 1 && !payload.data) {
    throw new SmsResponseError('酷狗' + action + '响应无效，请稍后再试');
  }
  return payload;
}

export async function sendKuGouSmsCode(
  rawMobile: string,
  requester: HttpRequester = httpRequest,
): Promise<{ message: string }> {
  const phone = rawMobile.replace(/\s+/g, '');
  if (!/^1\d{10}$/.test(phone)) {
    throw new Error('请输入有效的 11 位手机号码');
  }
  const device = getOrCreateDevice();
  const bodyText = JSON.stringify({ businessid: 5, mobile: phone, plat: 3 });

  const hosts = ['https://login-user.kugou.com', 'https://loginserviceretry.kugou.com'];
  let lastError: Error | null = null;
  for (const host of hosts) {
    const reqInfo = buildLiteQuery('/v7/send_mobile_code', host, device, bodyText);
    try {
      const res = await requester<Record<string, unknown>>({
        url: reqInfo.url,
        method: 'POST',
        headers: reqInfo.headers,
        data: bodyText,
        responseType: 'json',
        timeout: 15_000,
      });
      const data = readSmsResponse(res, '发送验证码');
      const issued = issuedKuGouDeviceId(res, (data.data ?? data) as Record<string, unknown>);
      if (issued) saveJson(DEVICE_STORAGE_KEY, { ...device, dfid: issued, issued: true });
      return { message: '验证码已发送' };
    } catch (err) {
      if (err instanceof SmsResponseError) throw err;
      lastError = new Error('验证码服务连接失败，请稍后再试');
    }
  }
  throw lastError ?? new Error('发送验证码失败，请稍后重试');
}

export async function loginKuGouWithSmsCode(
  rawMobile: string,
  rawCode: string,
  requester: HttpRequester = httpRequest,
  selected?: KuGouSmsChoice,
): Promise<PlatformAccount> {
  const phone = rawMobile.replace(/\s+/g, '');
  const verifyCode = rawCode.trim();
  if (!/^1\d{10}$/.test(phone)) {
    throw new Error('请输入有效的 11 位手机号码');
  }
  if (!/^\d{4,8}$/.test(verifyCode)) {
    throw new Error('请输入 4–8 位短信验证码');
  }

  const device = getOrCreateDevice();
  const now = Date.now();
  const encrypted = kugouAes256CbcEncrypt({ mobile: phone, code: verifyCode }) as {
    str: string;
    key: string;
  };
  const t2 = kugouAes256CbcEncrypt(
    `${device.guid}|0f607264fc6318a92b9e13c65db7cd3c|${device.mac}|${device.dev}|${now}`,
    { key: LOGIN_T2_KEY, iv: LOGIN_T2_IV },
  ) as string;
  const t1 = kugouAes256CbcEncrypt(`|${now}`, {
    key: LOGIN_T1_KEY,
    iv: LOGIN_T1_IV,
  }) as string;
  const dfid = device.dfid;
  const key = md5Hex(`${KUGOU_LITE_APPID}${KUGOU_LITE_ANDROID_SALT}${KUGOU_LITE_CLIENTVER}${now}`);

  const loginData = {
    plat: 1,
    support_multi: 1,
    ...(selected ? { userid: Number(selected.uid) } : {}),
    t1,
    t2,
    clienttime_ms: now,
    mobile: `${phone.slice(0, 2)}*****${phone.slice(10, 11)}`,
    key,
    pk: kugouRsaNoPaddingHex({ clienttime_ms: now, key: encrypted.key }),
    params: encrypted.str,
    dfid,
    dev: device.dev,
    gitversion: '5f0b7c4',
  };
  const bodyText = JSON.stringify(loginData);
  const reqInfo = buildLiteQuery(
    '/v7/login_by_verifycode',
    'https://loginserviceretry.kugou.com',
    device,
    bodyText,
  );

  const res = await requester<Record<string, unknown>>({
    url: reqInfo.url,
    method: 'POST',
    headers: { ...reqInfo.headers, 'support-calm': '1' },
    data: bodyText,
    responseType: 'json',
    timeout: 15_000,
  });

  const payload = readSmsResponse(res, '短信登录');

  const body = (payload.data ?? {}) as Record<string, unknown>;
  let secure: Record<string, unknown> = {};
  if (typeof body.secu_params === 'string' && body.secu_params) {
    const decoded = kugouAes256CbcDecrypt(body.secu_params, encrypted.key);
    secure = typeof decoded === 'object' && decoded ? decoded : { token: decoded };
  }
  const merged = { ...body, ...secure };
  const uid = String(merged.userid ?? merged.user_id ?? merged.userId ?? '').trim();
  const token = String(merged.token ?? '').trim();
  if (!/^[1-9]\d*$/.test(uid) || !token) {
    throw new Error('酷狗登录未返回有效用户凭据，请稍后重试');
  }

  if (selected && uid !== selected.uid) {
    throw new SmsResponseError('酷狗返回的账号与选择不符，已停止登录');
  }

  const finalDfid = issuedKuGouDeviceId(res, merged) ?? dfid;
  saveJson(DEVICE_STORAGE_KEY, { ...device, dfid: finalDfid, issued: finalDfid !== '-' });

  const nickname = String(merged.nickname || merged.nick_name || selected?.nickname || `酷狗用户 · ${phone.slice(-4)}`);
  const avatar = typeof (merged.pic || merged.avatar) === 'string'
    ? String(merged.pic || merged.avatar).replace(/^http:\/\//i, 'https://')
    : undefined;
  const vipType = Number(merged.vip_type ?? merged.vipType ?? 0) || 0;
  const cookie = `token=${token}; userid=${uid}; kg_mid=${device.mid}; kg_dfid=${finalDfid}; appid=${KUGOU_LITE_APPID}`;

  return {
    platform: 'kugou',
    uid,
    nickname,
    avatarUrl: avatar || undefined,
    token,
    cookie,
    vip: vipType > 0,
    loginMethod: 'sms',
    authStatus: 'authenticated',
    playbackKeyReady: true,
    canReadPlaylists: true,
    canPlayFormalTracks: true,
    connectedAt: Date.now(),
    visible: true,
  };
}
