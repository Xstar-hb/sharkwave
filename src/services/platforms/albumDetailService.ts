import { httpRequest, type HttpRequester } from '../../plugins/httpBridge';
import { encryptWeapi, pickColorForSeed } from '../../lib/neteaseWeapi';
import type { AlbumCard, Track } from '../../types/music';
import type { CloudPlatformId, PlatformAccount } from './types';

const NETEASE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const QQ_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export interface HydratedAlbumInfo {
  tracks: Track[];
  publishYear?: string;
  description?: string;
  artwork?: string;
  /** True only when online full-album hydration genuinely succeeded */
  hydrated: boolean;
}

const albumTrackCache = new Map<string, Omit<HydratedAlbumInfo, 'hydrated'>>();

function safeJsonParse<T>(raw: unknown): T | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function mergeUniqueTracks(existing: Track[], fetched: Track[]): Track[] {
  const existingById = new Map<string, Track>();
  for (const e of existing) {
    existingById.set(e.id, e);
  }
  const fetchedIds = new Set<string>();
  const merged = fetched.map((t) => {
    fetchedIds.add(t.id);
    const prev = existingById.get(t.id);
    return prev
      ? {
          ...t,
          rawLrc: prev.rawLrc || t.rawLrc,
          url: prev.url || t.url,
          localUri: prev.localUri || t.localUri,
          headers: prev.headers || t.headers,
        }
      : t;
  });
  for (const e of existing) {
    if (!fetchedIds.has(e.id)) {
      merged.unshift(e);
    }
  }
  return merged;
}

function getCanonicalAlbumCacheKey(card: AlbumCard): string {
  const seed = card.tracks[0];
  const raw = seed?.rawPluginItem as
    | { albumId?: string | number; albumMid?: string }
    | undefined;
  if (card.platform === 'netease' && raw?.albumId) {
    const clean = String(raw.albumId).replace(/\D/g, '');
    if (clean) return `netease:album:${clean}`;
  }
  if (card.platform === 'qq') {
    const mid =
      (raw?.albumMid ? String(raw.albumMid).trim() : '') ||
      /T002R\d+x\d+M000([A-Za-z0-9]+)\./.exec(seed?.artwork || card.artwork || '')?.[1] ||
      '';
    if (mid) return `qq:album:${mid}`;
  }
  return `${card.platform}:title:${(seed?.album || card.title || card.id).trim().toLowerCase()}`;
}

async function fetchNeteaseAlbumInfo(
  seedTrack: Track,
  cookie: string | undefined,
  requester: HttpRequester,
): Promise<Omit<HydratedAlbumInfo, 'hydrated'> | null> {
  const raw = seedTrack.rawPluginItem as
    | { albumId?: string | number; id?: string | number; songId?: string | number }
    | undefined;
  let albumId = raw?.albumId != null ? String(raw.albumId).replace(/\D/g, '') : '';
  const songIdRaw = raw?.songId ?? raw?.id ?? seedTrack.id.replace(/^netease:/, '');
  const songId = String(songIdRaw ?? '').replace(/\D/g, '');

  const baseCookie = cookie?.trim()
    ? /\bos=/.test(cookie)
      ? cookie
      : `${cookie}; os=pc; appver=2.9.7`
    : 'os=pc; appver=2.9.7';

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Referer: 'https://music.163.com',
    'User-Agent': NETEASE_UA,
    'X-Real-IP': '118.88.88.88',
    Cookie: baseCookie,
  };

  // Look up albumId on demand if track was synced before albumId was captured
  if (!albumId && songId) {
    const detailRes = await requester<unknown>({
      url: 'https://music.163.com/weapi/v3/song/detail',
      method: 'POST',
      headers,
      data: encryptWeapi({ c: JSON.stringify([{ id: Number(songId) }]) }),
      responseType: 'json',
      timeout: 12_000,
    }).catch(() => null);
    const detailData = safeJsonParse<{ songs?: Array<{ al?: { id?: number | string } }> }>(
      detailRes?.data,
    );
    const foundId = detailData?.songs?.[0]?.al?.id;
    if (foundId != null) {
      albumId = String(foundId).replace(/\D/g, '');
    }
  }

  if (!albumId) return null;

  type NeteaseAlbumResp = {
    album?: {
      name?: string;
      picUrl?: string;
      publishTime?: number;
      subType?: string;
      description?: string;
    };
    songs?: Array<{
      id?: number | string;
      name?: string;
      dt?: number;
      ar?: Array<{ name?: string }>;
      al?: { id?: number | string; name?: string; picUrl?: string };
    }>;
  };
  const res = await requester<unknown>({
    url: `https://music.163.com/weapi/v1/album/${albumId}`,
    method: 'POST',
    headers,
    data: encryptWeapi({}),
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);

  const data = safeJsonParse<NeteaseAlbumResp>(res?.data);
  const songs = Array.isArray(data?.songs) ? data.songs : [];
  if (songs.length === 0) return null;

  const albumCover =
    typeof data?.album?.picUrl === 'string'
      ? data.album.picUrl.replace(/^http:\/\//i, 'https://')
      : seedTrack.artwork;
  const albumName = data?.album?.name || seedTrack.album;
  const publishYear =
    typeof data?.album?.publishTime === 'number' && data.album.publishTime > 0
      ? String(new Date(data.album.publishTime).getFullYear())
      : undefined;

  const tracks: Track[] = [];
  for (const s of songs) {
    const id = s.id != null ? String(s.id).trim() : '';
    if (!id) continue;
    const artist =
      Array.isArray(s.ar) && s.ar.length > 0
        ? s.ar.map((a) => a.name).filter(Boolean).join(' / ')
        : seedTrack.artist;
    const title = String(s.name ?? '未知曲目');
    const cover =
      typeof s.al?.picUrl === 'string' && s.al.picUrl
        ? s.al.picUrl.replace(/^http:\/\//i, 'https://')
        : albumCover;
    tracks.push({
      id: `netease:${id}`,
      title,
      artist: artist || '未知歌手',
      album: s.al?.name || albumName,
      artwork: cover,
      duration: Math.max(0, Math.round(Number(s.dt ?? 0) / 1000)),
      platform: 'netease',
      dominantColor: pickColorForSeed(albumName || title),
      rawPluginItem: {
        id,
        songId: id,
        albumId,
        name: title,
        artist,
        album: s.al?.name || albumName,
      },
    });
  }

  if (tracks.length === 0) return null;

  return {
    tracks,
    publishYear,
    description: data?.album?.subType || undefined,
    artwork: albumCover || undefined,
  };
}

async function fetchQQAlbumInfo(
  seedTrack: Track,
  cookie: string | undefined,
  requester: HttpRequester,
): Promise<Omit<HydratedAlbumInfo, 'hydrated'> | null> {
  const raw = seedTrack.rawPluginItem as { albumMid?: string | number } | undefined;
  let albumMid = raw?.albumMid != null ? String(raw.albumMid).trim() : '';
  if (!albumMid && seedTrack.artwork) {
    const m = /T002R\d+x\d+M000([A-Za-z0-9]+)\./.exec(seedTrack.artwork);
    if (m?.[1]) albumMid = m[1];
  }
  if (!albumMid) return null;

  const headers: Record<string, string> = {
    Referer: 'https://y.qq.com/',
    'User-Agent': QQ_UA,
  };
  if (cookie) headers.Cookie = cookie;

  type QQAlbumResp = {
    data?: {
      name?: string;
      aDate?: string;
      list?: Array<{
        songid?: number;
        songmid?: string;
        songname?: string;
        interval?: number;
        singer?: Array<{ name?: string }>;
      }>;
    };
  };
  const res = await requester<unknown>({
    url: `https://c.y.qq.com/v8/fcg-bin/fcg_v8_album_info_cp.fcg?albummid=${encodeURIComponent(albumMid)}&format=json&inCharset=utf8&outCharset=utf-8`,
    method: 'GET',
    headers,
    responseType: 'json',
    timeout: 12_000,
  }).catch(() => null);

  const parsed = safeJsonParse<QQAlbumResp>(res?.data);
  const data = parsed?.data;
  const list = Array.isArray(data?.list) ? data.list : [];
  if (list.length === 0) return null;

  const albumName = data?.name || seedTrack.album;
  const artwork = `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`;
  const publishYear =
    typeof data?.aDate === 'string' && /^\d{4}/.test(data.aDate)
      ? data.aDate.slice(0, 4)
      : undefined;

  const tracks: Track[] = [];
  for (let idx = 0; idx < list.length; idx += 1) {
    const s = list[idx];
    const mid = (s.songmid || (s.songid != null ? String(s.songid) : '')).trim();
    if (!mid) continue;
    const artist =
      Array.isArray(s.singer) && s.singer.length > 0
        ? s.singer.map((x) => x.name).filter(Boolean).join(' / ')
        : seedTrack.artist;
    const title = s.songname || `曲目 ${idx + 1}`;
    tracks.push({
      id: `qq:${mid}`,
      title,
      artist: artist || '未知歌手',
      album: albumName,
      artwork,
      duration: Math.max(0, Number(s.interval ?? 0)),
      platform: 'qq',
      dominantColor: pickColorForSeed(albumName || title),
      rawPluginItem: { id: s.songid, songmid: mid, mid, albumMid, title, artist },
    });
  }

  if (tracks.length === 0) return null;

  return { tracks, publishYear, artwork };
}

/**
 * Automatically hydrates the full online album tracklist for NetEase/QQ albums.
 * Returns `hydrated: false` on transient network errors so callers can retry later
 * without poisoning the session cache.
 */
export async function fetchFullAlbumDetails(
  card: AlbumCard,
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  requester: HttpRequester = httpRequest,
): Promise<HydratedAlbumInfo> {
  const seed = card.tracks[0];
  if (!seed || card.kind === 'playlist' || (card.platform !== 'netease' && card.platform !== 'qq')) {
    return { tracks: card.tracks, hydrated: false };
  }

  const cacheKey = getCanonicalAlbumCacheKey(card);
  const cached = albumTrackCache.get(cacheKey);
  if (cached) {
    return {
      ...cached,
      tracks: mergeUniqueTracks(card.tracks, cached.tracks),
      hydrated: true,
    };
  }

  try {
    const fetched =
      card.platform === 'netease'
        ? await fetchNeteaseAlbumInfo(seed, accounts.netease?.cookie, requester)
        : await fetchQQAlbumInfo(seed, accounts.qq?.cookie, requester);

    if (fetched && fetched.tracks.length > 0) {
      if (albumTrackCache.size > 160) {
        const oldest = albumTrackCache.keys().next().value;
        if (oldest !== undefined) albumTrackCache.delete(oldest);
      }
      albumTrackCache.set(cacheKey, fetched);
      return {
        ...fetched,
        tracks: mergeUniqueTracks(card.tracks, fetched.tracks),
        hydrated: true,
      };
    }
  } catch {
    // Silent fallback to synced tracks without caching failure
  }

  return { tracks: card.tracks, hydrated: false };
}
