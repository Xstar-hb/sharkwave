import { withResolveBudget, type ResolveOptions } from '../../plugins/pluginManager';
import { isFullStream } from '../../plugins/streamAvailability';
import { isSameRecording } from '../../lib/trackMatch';
import { createLxProtocol, lxQualities, onlineLxRoute, sourceEnabled } from '../../plugins/sourceRoutes';
import { httpRequest, type HttpRequestConfig, type HttpRequester } from '../../plugins/httpBridge';
import type { AudioQuality, Track } from '../../types/music';
import { searchKuGouTracks, fetchKuGouSongUrl } from './kugouService';
import { searchNeteaseTracks, fetchNeteaseSongUrl } from './neteaseService';
import { searchQQTracks, fetchQQSongUrl } from './qqService';
import type { CloudPlatformId, PlatformAccount } from './types';

export interface RescueResult {
  url: string;
  headers?: Record<string, string>;
  matchedPlatform: CloudPlatformId;
  matchedPlatformLabel: string;
  matchedTitle: string;
  source: string;
  expiresAt?: number;
}

const PLATFORM_LABELS: Record<CloudPlatformId, string> = {
  netease: '网易云',
  qq: 'QQ音乐',
  kugou: '酷狗',
};

const VARIANT_MARKERS = ['live', 'dj', 'remix', '伴奏', '纯音乐', '翻唱', 'cover', 'inst', '0.8x', '倍速'];

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitArtists(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[/,&、]|feat\.?/i)
    .map((s) => s.replace(/[^\p{L}\p{N}]+/gu, '').trim())
    .filter(Boolean);
}

/**
 * Scores candidate track match against target in [0..1].
 * Penalizes mismatched Live/DJ/Remix/伴奏/翻唱 variants heavily so rescue never plays the wrong version.
 */
export function scoreTrackMatch(target: Track, candidate: Track): number {
  const tTitleRaw = target.title.toLowerCase();
  const cTitleRaw = candidate.title.toLowerCase();
  const tTitle = normalizeText(target.title);
  const cTitle = normalizeText(candidate.title);
  if (!tTitle || !cTitle) return 0;

  let titleScore = 0;
  if (tTitle === cTitle) {
    titleScore = 1;
  } else if (cTitle.includes(tTitle) || tTitle.includes(cTitle)) {
    const ratio = Math.min(tTitle.length, cTitle.length) / Math.max(tTitle.length, cTitle.length);
    titleScore = 0.55 + ratio * 0.35;
  } else {
    return 0;
  }

  let variantPenalty = 0;
  for (const marker of VARIANT_MARKERS) {
    const inTarget = tTitleRaw.includes(marker);
    const inCand = cTitleRaw.includes(marker);
    if (inTarget !== inCand) {
      variantPenalty += 0.5;
    }
  }

  const tArtists = splitArtists(target.artist);
  const cArtists = splitArtists(candidate.artist);
  let artistScore = 0.2;
  if (tArtists.length > 0 && cArtists.length > 0) {
    const overlap = tArtists.filter((ta) =>
      cArtists.some((ca) => ca === ta || ca.includes(ta) || ta.includes(ca)),
    ).length;
    artistScore = overlap / tArtists.length;
  }

  let durationBonus = 0;
  if (target.duration > 30 && candidate.duration > 30) {
    const diff = Math.abs(target.duration - candidate.duration);
    if (diff <= 5) durationBonus = 0.08;
    else if (diff > 30) durationBonus = -0.2;
  }

  return Math.max(
    0,
    Math.min(1, titleScore * 0.62 + artistScore * 0.38 + durationBonus - variantPenalty),
  );
}

function matchesCatalogCredit(track: Track, candidate: Track): boolean {
  if (isSameRecording(track, candidate)) return true;
  if (candidate.platform !== 'netease' || !(track.duration > 0 && candidate.duration > 0)) return false;

  // Only try the exact subtitle supplied by the catalog. Never strip arbitrary version
  // markers (e.g. Live or instrumental) or relax the duration and artist checks.
  const raw = candidate.rawPluginItem as { alia?: unknown } | undefined;
  const titles = [candidate.title];
  if (Array.isArray(raw?.alia)) {
    for (const alias of raw.alia) {
      if (typeof alias === 'string' && alias.trim()) titles.push(`${candidate.title} (${alias})`);
    }
  }
  const artists = [candidate.artist];
  const credit = candidate.artist.match(/^[^/,&、;；()（）]+[（(]([^/,&、;；()（）]+)[）)]$/u);
  if (credit) artists.push(credit[1]);
  return titles.some(title => artists.some(artist => isSameRecording(track, { ...candidate, title, artist })));
}

async function resolveCandidateUrl(
  candidate: Track,
  cookie: string,
  quality: AudioQuality,
  requester?: HttpRequester,
): Promise<{ url: string; headers?: Record<string, string>; isTrial?: boolean; expiresAt?: number } | null> {
  if (candidate.platform === 'netease') {
    return fetchNeteaseSongUrl(candidate.id, cookie, quality, requester, { webOnly: true });
  }
  if (candidate.platform === 'qq') {
    const raw = candidate.rawPluginItem as { songmid?: string; mid?: string; mediaMid?: string } | undefined;
    const mid = raw?.songmid || raw?.mid || candidate.id.replace(/^qq:/, '');
    return fetchQQSongUrl(mid, cookie, requester, quality, raw?.mediaMid);
  }
  if (candidate.platform === 'kugou') {
    const raw = candidate.rawPluginItem as { hash?: string } | undefined;
    const hash = raw?.hash || candidate.id.replace(/^kugou:/, '');
    return fetchKuGouSongUrl(hash, cookie, requester, undefined, { mobileOnly: true });
  }
  return null;
}

// Route through the platform's own hosts. Never send cookies to imported scripts,
// follow redirects, or use geographic overrides or client-specific alternate gateways.
const ONLINE_PLATFORMS = {
  netease: {
    code: 'wy', search: searchNeteaseTracks,
    endpoints: ['music.163.com/weapi/cloudsearch/get/web', 'music.163.com/weapi/song/enhance/player/url/v1'],
    mediaDomains: ['music.126.net', 'music.163.com'],
  },
  qq: {
    code: 'tx', search: searchQQTracks,
    endpoints: ['u.y.qq.com/cgi-bin/musicu.fcg', 'c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg'],
    mediaDomains: ['qq.com', 'gtimg.cn'],
  },
  kugou: {
    code: 'kg', search: searchKuGouTracks,
    endpoints: ['mobilecdn.kugou.com/api/v3/search/song', 'songsearch.kugou.com/song_search_v2', 'm.kugou.com/app/i/getSongInfo.php'],
    mediaDomains: ['kugou.com', 'kgimg.com'],
  },
} satisfies Record<CloudPlatformId, { code: string; search: typeof searchQQTracks; endpoints: string[]; mediaDomains: string[] }>;

function accountCanResolve(account: PlatformAccount | undefined): account is PlatformAccount & { cookie: string } {
  return Boolean(account?.cookie?.trim() && account.authStatus === 'authenticated' && account.canPlayFormalTracks);
}

export async function rescueTrackAcrossPlatforms(
  track: Track,
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  quality: AudioQuality = 'high',
  requester: HttpRequester = httpRequest,
  options: ResolveOptions = {},
): Promise<RescueResult | null> {
  const platforms = Object.keys(ONLINE_PLATFORMS) as CloudPlatformId[];
  const query = `${track.title} ${track.artist}`.trim();
  if (!query || options.signal?.aborted || !sourceEnabled(onlineLxRoute.id)) return null;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const signal = controller.signal;
  options.signal?.addEventListener('abort', cancel, { once: true });
  const deadline = Date.now() + (options.timeoutMs ?? 8000);

  const attempts = platforms.map(async platform => {
    const source = `${onlineLxRoute.id}:${platform}`;
    let authorizationDenied = false;
    const available = () => !authorizationDenied && !signal.aborted &&
      Date.now() < deadline && sourceEnabled(source);
    const account = accounts[platform];
    if (platform === track.platform || platform === options.excludeSource || source === options.excludeSource ||
        !available() || !accountCanResolve(account)) throw new Error('Online source unavailable');
    const { search, code, endpoints, mediaDomains } = ONLINE_PLATFORMS[platform];
    const request: HttpRequester = async <T,>(config: HttpRequestConfig) => {
      const url = new URL(config.url);
      if (!available() || url.protocol !== 'https:' || url.username || url.password ||
          !endpoints.includes(url.host + url.pathname)) throw new Error('Online request unavailable');
      const headers = Object.fromEntries(Object.entries(config.headers ?? {}).filter(
        ([name]) => !/^(x-real-ip|x-forwarded-for|forwarded)$/i.test(name),
      ));
      const timeout = Math.min(config.timeout ?? 3000, 3000, deadline - Date.now());
      const response = await withResolveBudget(
        () => requester<T>({ ...config, headers, timeout, followRedirects: false }),
        { signal, timeoutMs: Math.max(1, timeout) },
      );
      if (response.status === 401 || response.status === 403) authorizationDenied = true;
      if (!available() || response.status < 200 || response.status >= 300) throw new Error('Online request rejected');
      return response;
    };
    const candidates = await withResolveBudget(
      () => search(query, account.cookie, 6, request),
      { signal, timeoutMs: Math.max(1, Math.min(deadline - Date.now(), 3500)) },
    );
    const protocol = createLxProtocol<Awaited<ReturnType<typeof resolveCandidateUrl>>, Track>();
    const { on, send, EVENT_NAMES } = protocol.lx;
    on(EVENT_NAMES.request, async ({ info }) => {
      const selectedQuality = (Object.keys(lxQualities) as AudioQuality[]).find(key => lxQualities[key] === info.type);
      return selectedQuality ? resolveCandidateUrl(info.musicInfo, account.cookie, selectedQuality, request) : null;
    });
    send(EVENT_NAMES.inited, { sources: { [code]: { actions: ['musicUrl'] } } });
    for (const candidate of candidates.slice(0, 6)) {
      if (!available()) break;
      if (candidate.platform !== platform || !matchesCatalogCredit(track, candidate)) continue;
      const type = lxQualities[quality];
      if (!protocol.supports(code, type)) break;
      const result = await withResolveBudget(async () => protocol.dispatch({
        source: code, action: 'musicUrl', info: { type, musicInfo: candidate },
      }),
        { signal, timeoutMs: Math.max(1, deadline - Date.now()) },
      ).catch(() => null);
      if (available() && isFullStream(result)) {
        const url = new URL(result.url);
        if (url.protocol !== 'https:' || url.username || url.password || !mediaDomains.some(
          domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`),
        )) continue;
        return {
          ...result,
          source,
          matchedPlatform: platform,
          matchedPlatformLabel: PLATFORM_LABELS[platform],
          matchedTitle: candidate.title,
        };
      }
    }
    throw new Error('No playable match');
  });
  try {
    return await Promise.any(attempts).catch(() => null);
  } finally {
    cancel();
    options.signal?.removeEventListener('abort', cancel);
  }
}
