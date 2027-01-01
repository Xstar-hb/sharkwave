import { classifyColorBucket } from '../lib/colorPalette';
import {
  fetchKuGouPlaylistCard,
  fetchNeteasePlaylistCard,
  fetchQQPlaylistCard,
} from '../services/platforms';
import { useAccountStore } from '../store/useAccountStore';
import type { AlbumCard, Track } from '../types/music';
import { httpRequest, type HttpRequester } from './httpBridge';
import type { PluginManager } from './pluginManager';

export type SupportedPlatform = 'netease' | 'qq' | 'kugou' | 'unknown';

export interface ParsedPlaylistRef {
  platform: SupportedPlatform;
  id: string;
  originalUrl?: string;
}

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>()"'[\]（）()【】《》「」『』，。；：！？、]+/i;
const TRAILING_PUNCT_RE = /[.,;:!?，。；：！？、）)（(」』】》)\]]+$/;
const GCID_RE = /\b(gcid_[a-zA-Z0-9]+|collection_\d+_\d+_\d+_\d+)\b/i;
const PREFIXED_ID_RE = /^\s*(netease|qq|kugou)\s*[:：]\s*([a-zA-Z0-9_]+)\s*$/i;
const RAW_NUMERIC_RE = /^\s*(\d{4,})\s*$/;

const PLATFORM_DEFAULT_COLOR: Record<SupportedPlatform, string> = {
  netease: '#C8324B',
  qq: '#16A36E',
  kugou: '#0E78A8',
  unknown: '#3A3E47',
};

function cleanExtractedUrl(raw: string): string {
  return raw.replace(TRAILING_PUNCT_RE, '');
}

function parseUrlParams(url: URL): URLSearchParams {
  const merged = new URLSearchParams(url.search);
  const hashQueryIdx = url.hash.indexOf('?');
  if (hashQueryIdx >= 0) {
    const hashParams = new URLSearchParams(url.hash.slice(hashQueryIdx + 1));
    hashParams.forEach((value, key) => {
      if (!merged.has(key)) {
        merged.set(key, value);
      }
    });
  }
  return merged;
}

function isHostOrSubdomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function parsePlaylistUrl(rawUrl: string): ParsedPlaylistRef | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const params = parseUrlParams(url);
  const pathAndHash = `${url.pathname}${url.hash}`;

  if (isHostOrSubdomain(host, '163.com') || isHostOrSubdomain(host, '163cn.tv')) {
    const idParam = params.get('id');
    if (idParam && /^\d+$/.test(idParam)) {
      return { platform: 'netease', id: idParam, originalUrl: rawUrl };
    }
    const pathMatch = /\/playlist\/(\d+)/i.exec(pathAndHash);
    if (pathMatch) {
      return { platform: 'netease', id: pathMatch[1], originalUrl: rawUrl };
    }
    const shortMatch = isHostOrSubdomain(host, '163cn.tv')
      ? /^\/([a-zA-Z0-9_-]+)/.exec(url.pathname)
      : null;
    if (shortMatch) {
      return { platform: 'netease', id: shortMatch[1], originalUrl: rawUrl };
    }
    return null;
  }

  if (isHostOrSubdomain(host, 'y.qq.com')) {
    const idParam = params.get('disstid') ?? params.get('tid') ?? params.get('id');
    if (idParam && /^\d+$/.test(idParam)) {
      return { platform: 'qq', id: idParam, originalUrl: rawUrl };
    }
    const pathMatch = /\/(?:playlist|details)\/(\d+)(?:\.html)?/i.exec(pathAndHash);
    if (pathMatch) {
      return { platform: 'qq', id: pathMatch[1], originalUrl: rawUrl };
    }
    const shortToken = params.get('__');
    if (shortToken) {
      return { platform: 'qq', id: shortToken, originalUrl: rawUrl };
    }
    return null;
  }

  if (isHostOrSubdomain(host, 'kugou.com')) {
    const gcidParam = params.get('global_collection_id') || params.get('globalCollectionId');
    if (gcidParam) {
      return { platform: 'kugou', id: gcidParam, originalUrl: rawUrl };
    }
    const listParam = params.get('listid') ?? params.get('specialid') ?? params.get('id');
    if (listParam && /^\d+$/.test(listParam)) {
      return { platform: 'kugou', id: listParam, originalUrl: rawUrl };
    }
    const specialMatch = /\/special\/single\/(\d+)(?:\.html)?/i.exec(pathAndHash);
    if (specialMatch) {
      return { platform: 'kugou', id: specialMatch[1], originalUrl: rawUrl };
    }
    const gcidMatch = GCID_RE.exec(rawUrl);
    if (gcidMatch) {
      return { platform: 'kugou', id: gcidMatch[1], originalUrl: rawUrl };
    }
    const shortMatch = host === 't1.kugou.com'
      ? /^\/([a-zA-Z0-9_-]+)/.exec(url.pathname)
      : null;
    if (shortMatch) {
      return { platform: 'kugou', id: shortMatch[1], originalUrl: rawUrl };
    }
    return null;
  }

  return null;
}

export function parsePlaylistInput(input: string): ParsedPlaylistRef | null {
  if (typeof input !== 'string') {
    return null;
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  const urlMatch = URL_IN_TEXT_RE.exec(trimmed);
  if (urlMatch) {
    const cleanedUrl = cleanExtractedUrl(urlMatch[0]);
    return parsePlaylistUrl(cleanedUrl);
  }

  const prefixedMatch = PREFIXED_ID_RE.exec(trimmed);
  if (prefixedMatch) {
    return {
      platform: prefixedMatch[1].toLowerCase() as SupportedPlatform,
      id: prefixedMatch[2],
    };
  }

  const gcidMatch = GCID_RE.exec(trimmed);
  if (gcidMatch) {
    return { platform: 'kugou', id: gcidMatch[1] };
  }

  const numericMatch = RAW_NUMERIC_RE.exec(trimmed);
  if (numericMatch) {
    return { platform: 'unknown', id: numericMatch[1] };
  }

  const fallbackIdMatch = /(\d{5,})/.exec(trimmed);
  if (fallbackIdMatch) {
    const lower = trimmed.toLowerCase();
    if (lower.includes('网易') || lower.includes('163') || lower.includes('netease')) {
      return { platform: 'netease', id: fallbackIdMatch[1] };
    }
    if (lower.includes('qq')) {
      return { platform: 'qq', id: fallbackIdMatch[1] };
    }
    if (lower.includes('酷狗') || lower.includes('kugou')) {
      return { platform: 'kugou', id: fallbackIdMatch[1] };
    }
  }

  return null;
}

function buildPlaylistCard(params: {
  ref: ParsedPlaylistRef;
  sourceUrl: string;
  title: string;
  subtitle?: string;
  artwork?: string;
  tracks: Track[];
}): AlbumCard {
  const dominantColor = PLATFORM_DEFAULT_COLOR[params.ref.platform];
  return {
    id: `playlist-${params.ref.platform}-${params.ref.id}`,
    title: params.title,
    subtitle: params.subtitle?.trim() || `${params.tracks.length} 首`,
    artwork: params.artwork || params.tracks[0]?.artwork || '',
    dominantColor,
    colorBucket: classifyColorBucket(dominantColor),
    platform: params.ref.platform,
    kind: 'playlist',
    tracks: params.tracks,
    sourceUrl: params.sourceUrl,
    syncedAt: Date.now(),
  };
}

function extractShareTitle(rawInput: string): string | null {
  const match = /《([^》]{1,60})》/.exec(rawInput);
  return match ? match[1].trim() : null;
}

async function resolveNeteasePlaylistNumericId(
  ref: ParsedPlaylistRef,
  requester: HttpRequester,
): Promise<string> {
  if (/^\d+$/.test(ref.id)) return ref.id;
  if (!ref.originalUrl) return ref.id;

  // Follow 163cn.tv mobile share short-links via Location header or HTML canonical URL
  const noRedirect = await requester<string>({
    url: ref.originalUrl,
    method: 'GET',
    followRedirects: false,
    responseType: 'text',
    timeout: 8000,
  }).catch(() => null);

  const loc = noRedirect?.headers?.location || '';
  if (loc) {
    const parsed = parsePlaylistUrl(loc);
    if (parsed && /^\d+$/.test(parsed.id)) return parsed.id;
    const m = /[?&]id=(\d+)|\/playlist\/(\d+)/i.exec(loc);
    if (m) return m[1] || m[2];
  }

  const followed = await requester<string>({
    url: ref.originalUrl,
    method: 'GET',
    responseType: 'text',
    timeout: 8000,
  }).catch(() => null);
  const html = typeof followed?.data === 'string' ? followed.data : '';
  const htmlMatch = /playlist(?:\?id=|\/)(\d{5,})/i.exec(html);
  return htmlMatch ? htmlMatch[1] : ref.id;
}

async function fetchNetEaseFallback(
  ref: ParsedPlaylistRef,
  sourceUrl: string,
  requester: HttpRequester,
): Promise<AlbumCard | null> {
  const resolvedId = await resolveNeteasePlaylistNumericId(ref, requester);
  const effectiveRef: ParsedPlaylistRef = { ...ref, id: resolvedId };
  const neteaseCookie = useAccountStore.getState().accounts.netease?.cookie;

  if (/^\d+$/.test(resolvedId)) {
    try {
      const weapiCard = await fetchNeteasePlaylistCard(resolvedId, neteaseCookie, requester);
      if (weapiCard.tracks.length > 0) {
        return { ...weapiCard, sourceUrl };
      }
    } catch {
      // Fall through to legacy GET endpoint (also used by mock tests)
    }
  }

  const res = await requester<{
    playlist?: {
      name?: string;
      description?: string;
      coverImgUrl?: string;
      tracks?: Array<{
        id?: number | string;
        name?: string;
        dt?: number;
        ar?: Array<{ name?: string }>;
        al?: { name?: string; picUrl?: string };
      }>;
    };
  }>({
    url: `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(resolvedId)}`,
    method: 'GET',
    headers: {
      Referer: 'https://music.163.com/',
      ...(neteaseCookie ? { Cookie: neteaseCookie } : {}),
    },
  });

  const playlist = res.data?.playlist;
  const rawTracks = Array.isArray(playlist?.tracks) ? playlist.tracks : [];
  if (!playlist || rawTracks.length === 0) {
    return null;
  }

  const tracks: Track[] = rawTracks.map((item) => ({
    id: `netease:${String(item.id ?? '')}`,
    title: item.name ?? '未知曲目',
    artist: (item.ar ?? []).map((a) => a.name).filter(Boolean).join(' / ') || '未知艺术家',
    album: item.al?.name ?? '',
    artwork: item.al?.picUrl ?? playlist.coverImgUrl ?? '',
    duration: typeof item.dt === 'number' && item.dt > 0 ? Math.round(item.dt / 1000) : 0,
    platform: 'netease',
    rawPluginItem: item as Record<string, unknown>,
  }));

  return buildPlaylistCard({
    ref: effectiveRef,
    sourceUrl,
    title: playlist.name || `网易云歌单 ${resolvedId}`,
    subtitle: playlist.description || `${tracks.length} 首`,
    artwork: playlist.coverImgUrl,
    tracks,
  });
}

async function fetchQQFallback(
  ref: ParsedPlaylistRef,
  sourceUrl: string,
  requester: HttpRequester,
): Promise<AlbumCard | null> {
  const qqCookie = useAccountStore.getState().accounts.qq?.cookie;
  if (/^\d+$/.test(ref.id)) {
    try {
      const musicuCard = await fetchQQPlaylistCard(ref.id, qqCookie, requester);
      if (musicuCard.tracks.length > 0) {
        return { ...musicuCard, sourceUrl };
      }
    } catch {
      // Fall through to legacy endpoint
    }
  }

  const res = await requester<{
    cdlist?: Array<{
      dissname?: string;
      desc?: string;
      logo?: string;
      songlist?: Array<{
        songmid?: string;
        songid?: number | string;
        songname?: string;
        albumname?: string;
        albummid?: string;
        interval?: number;
        singer?: Array<{ name?: string }>;
      }>;
    }>;
  }>({
    url: `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${encodeURIComponent(ref.id)}&format=json`,
    method: 'GET',
    headers: { Referer: 'https://y.qq.com/' },
  });

  const cd = res.data?.cdlist?.[0];
  const rawSongs = Array.isArray(cd?.songlist) ? cd.songlist : [];
  if (!cd || rawSongs.length === 0) {
    return null;
  }

  const tracks: Track[] = rawSongs.map((item) => {
    const artwork = item.albummid
      ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${item.albummid}.jpg`
      : cd.logo ?? '';
    return {
      id: `qq:${String(item.songmid ?? item.songid ?? '')}`,
      title: item.songname ?? '未知曲目',
      artist: (item.singer ?? []).map((s) => s.name).filter(Boolean).join(' / ') || '未知艺术家',
      album: item.albumname ?? '',
      artwork,
      duration: typeof item.interval === 'number' && item.interval > 0 ? Math.round(item.interval) : 0,
      platform: 'qq',
      rawPluginItem: item as Record<string, unknown>,
    };
  });

  return buildPlaylistCard({
    ref,
    sourceUrl,
    title: cd.dissname || `QQ音乐歌单 ${ref.id}`,
    subtitle: cd.desc || `${tracks.length} 首`,
    artwork: cd.logo,
    tracks,
  });
}

async function fetchKuGouFallback(
  ref: ParsedPlaylistRef,
  sourceUrl: string,
  requester: HttpRequester,
): Promise<AlbumCard | null> {
  let id = ref.id;
  let source = ref.originalUrl && new URL(ref.originalUrl);
  if (source && source.hostname === 't1.kugou.com') {
    const short = source;
    // A short code isn't a list ID. Resolve only the official host without
    // sending account credentials or following an arbitrary redirect.
    const invalid = '无法识别酷狗分享链接，请复制歌单页面的完整链接。';
    if (short.port || short.username || short.password) throw new Error(invalid);
    short.protocol = 'https:';
    const response = await requester({
      url: short.href, method: 'GET', responseType: 'text', followRedirects: false, timeout: 8000,
    });
    const location = response.headers.location || response.headers.Location;
    if (!location || response.status < 300 || response.status >= 400) throw new Error(invalid);
    const target = new URL(location, short);
    const resolved = parsePlaylistUrl(target.href);
    if (resolved?.platform !== 'kugou' || target.hostname === short.hostname ||
        !/^https?:$/.test(target.protocol) || !/^(?:\d+|(?:gcid|collection)_[a-zA-Z0-9_]+)$/i.test(resolved.id)) {
      throw new Error(invalid);
    }
    id = resolved.id;
    source = target;
  }

  // Public specials and users' own playlists can have the same numeric ID.
  const special = source && /^\d+$/.test(id) && (
    source.searchParams.get('specialid') === id ||
    /\/special\/single\/(\d+)/i.exec(source.pathname + source.hash)?.[1] === id
  );
  const account = special ? undefined : useAccountStore.getState().accounts.kugou;
  const card = await fetchKuGouPlaylistCard(id, account, requester);
  return { ...card, title: extractShareTitle(sourceUrl) || card.title, sourceUrl };
}

export async function syncExternalPlaylist(
  input: string,
  manager: PluginManager,
  requester: HttpRequester = httpRequest,
): Promise<AlbumCard> {
  const ref = parsePlaylistInput(input);
  if (!ref) {
    throw new Error('无法识别歌单链接或 ID，请粘贴网易云、QQ音乐或酷狗歌单分享文本');
  }

  const pluginSheet = await manager.importMusicSheet(
    ref.platform,
    ref.originalUrl ?? ref.id,
  );
  if (pluginSheet && pluginSheet.tracks.length > 0) {
    const shareTitle = extractShareTitle(input);
    return buildPlaylistCard({
      ref,
      sourceUrl: input,
      title: shareTitle || `${ref.platform.toUpperCase()} 歌单 ${ref.id}`,
      tracks: pluginSheet.tracks,
    });
  }

  let fallbackCard: AlbumCard | null = null;
  if (ref.platform === 'netease') {
    fallbackCard = await fetchNetEaseFallback(ref, input, requester);
  } else if (ref.platform === 'qq') {
    fallbackCard = await fetchQQFallback(ref, input, requester);
  } else if (ref.platform === 'kugou') {
    fallbackCard = await fetchKuGouFallback(ref, input, requester);
  }

  if (fallbackCard) {
    return fallbackCard;
  }

  throw new Error(`未能从 ${ref.platform} 同步歌单 (${ref.id})，请检查链接或启用对应音源插件`);
}

export async function resyncPlaylist(
  existingCard: AlbumCard,
  manager: PluginManager,
  requester: HttpRequester = httpRequest,
): Promise<AlbumCard> {
  if (!existingCard.sourceUrl || !existingCard.sourceUrl.trim()) {
    throw new Error(`歌单「${existingCard.title}」缺少来源链接，无法重新同步`);
  }

  const fresh = await syncExternalPlaylist(existingCard.sourceUrl, manager, requester);
  return {
    ...fresh,
    id: existingCard.id,
    artwork: fresh.artwork || existingCard.artwork,
  };
}
