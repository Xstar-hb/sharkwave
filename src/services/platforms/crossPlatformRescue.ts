import type { HttpRequester } from '../../plugins/httpBridge';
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

async function resolveCandidateUrl(
  candidate: Track,
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  quality: AudioQuality,
  requester?: HttpRequester,
): Promise<{ url: string; headers?: Record<string, string>; isTrial?: boolean } | null> {
  if (candidate.platform === 'netease') {
    return fetchNeteaseSongUrl(candidate.id, accounts.netease?.cookie, quality, requester);
  }
  if (candidate.platform === 'qq') {
    const raw = candidate.rawPluginItem as { songmid?: string; mid?: string } | undefined;
    const mid = raw?.songmid || raw?.mid || candidate.id.replace(/^qq:/, '');
    return fetchQQSongUrl(mid, accounts.qq?.cookie, requester, quality);
  }
  if (candidate.platform === 'kugou') {
    const raw = candidate.rawPluginItem as { hash?: string } | undefined;
    const hash = raw?.hash || candidate.id.replace(/^kugou:/, '');
    return fetchKuGouSongUrl(hash, accounts.kugou?.cookie, requester);
  }
  return null;
}

export async function rescueTrackAcrossPlatforms(
  track: Track,
  accounts: Partial<Record<CloudPlatformId, PlatformAccount>>,
  quality: AudioQuality = 'high',
  requester?: HttpRequester,
): Promise<RescueResult | null> {
  const otherPlatforms = (['netease', 'qq', 'kugou'] as CloudPlatformId[]).filter(
    (p) => p !== track.platform,
  );
  const query = `${track.title} ${track.artist.split('/')[0]?.trim() || ''}`.trim();
  if (!query) return null;

  const searchSettled = await Promise.allSettled(
    otherPlatforms.map((platform) => {
      if (platform === 'netease') {
        return searchNeteaseTracks(query, accounts.netease?.cookie, 6, requester);
      }
      if (platform === 'qq') {
        return searchQQTracks(query, accounts.qq?.cookie, 6, requester);
      }
      return searchKuGouTracks(query, accounts.kugou?.cookie, 6, requester);
    }),
  );

  const scored: Array<{ track: Track; score: number }> = [];
  for (const res of searchSettled) {
    if (res.status !== 'fulfilled') continue;
    for (const candidate of res.value) {
      const score = scoreTrackMatch(track, candidate);
      if (score >= 0.72) {
        scored.push({ track: candidate, score });
      }
    }
  }
  scored.sort((a, b) => b.score - a.score);

  for (const item of scored.slice(0, 4)) {
    const resolved = await resolveCandidateUrl(item.track, accounts, quality, requester).catch(
      () => null,
    );
    if (resolved?.url && !resolved.isTrial) {
      const p = item.track.platform as CloudPlatformId;
      return {
        url: resolved.url,
        headers: resolved.headers,
        matchedPlatform: p,
        matchedPlatformLabel: PLATFORM_LABELS[p] || p,
        matchedTitle: item.track.title,
      };
    }
  }
  return null;
}
