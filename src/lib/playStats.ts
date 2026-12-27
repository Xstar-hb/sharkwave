import { loadJson, saveJson } from './storage';
import type { Track } from '../types/music';

const PLAY_STATS_KEY = 'sharkwave:play-stats';
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export interface PlayStatEntry {
  track: Track;
  count: number;
  lastPlayedAt: number;
}

type PlayStatsMap = Record<string, PlayStatEntry>;

export function recordTrackPlay(track: Track): PlayStatEntry[] {
  const now = Date.now();
  const map = loadJson<PlayStatsMap>(PLAY_STATS_KEY, {});
  const prev = map[track.id];
  const stripEphemeralUrl = (raw?: string) =>
    raw && (raw.startsWith('data:') || raw.startsWith('blob:')) ? undefined : raw;

  map[track.id] = {
    track: {
      ...track,
      url: stripEphemeralUrl(track.url),
      localUri: stripEphemeralUrl(track.localUri),
      artwork: stripEphemeralUrl(track.artwork) ?? '',
      rawLrc: undefined,
    },
    count: (prev?.count ?? 0) + 1,
    lastPlayedAt: now,
  };

  // Prune entries older than 30 days & keep top 60
  const pruned: PlayStatsMap = {};
  const sorted = Object.values(map)
    .filter((entry) => now - entry.lastPlayedAt <= THIRTY_DAYS_MS)
    .sort((a, b) => b.count - a.count || b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, 60);

  for (const item of sorted) {
    pruned[item.track.id] = item;
  }
  saveJson(PLAY_STATS_KEY, pruned);
  return sorted;
}

export function loadTopPlayedTracks(limit = 10): PlayStatEntry[] {
  const now = Date.now();
  const map = loadJson<PlayStatsMap>(PLAY_STATS_KEY, {});
  return Object.values(map)
    .filter((entry) => now - entry.lastPlayedAt <= THIRTY_DAYS_MS)
    .sort((a, b) => b.count - a.count || b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, limit);
}
