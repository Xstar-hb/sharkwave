import { useMemo, useState } from 'react';
import { Disc3, Heart, Play, Plus, Shuffle } from 'lucide-react';
import { formatTime } from '../../lib/platformMeta';
import type { PlayStatEntry } from '../../lib/playStats';
import type { AlbumCard, Track } from '../../types/music';

interface ExploreTasteViewProps {
  albums: AlbumCard[];
  playlists: AlbumCard[];
  exploreCards: AlbumCard[];
  topPlayed: PlayStatEntry[];
  currentTrackId: string | null;
  likedTrackIds: Set<string>;
  onPlayTrack: (track: Track, queue: Track[]) => void;
  onPlayExploreCard: (card: AlbumCard) => void;
  onBookmarkTrack: (track: Track) => void;
}

function collectPool(
  exploreCards: AlbumCard[],
  albums: AlbumCard[],
  playlists: AlbumCard[],
): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const list of [exploreCards, playlists, albums]) {
    for (const card of list) {
      for (const t of card.tracks) {
        if (!seen.has(t.id)) {
          seen.add(t.id);
          out.push(t);
        }
      }
    }
  }
  return out;
}

export function ExploreTasteView({
  albums,
  playlists,
  exploreCards,
  topPlayed,
  currentTrackId,
  likedTrackIds,
  onPlayTrack,
  onPlayExploreCard,
  onBookmarkTrack,
}: ExploreTasteViewProps) {
  const [guessOffset, setGuessOffset] = useState(0);
  const [dailySeed, setDailySeed] = useState(0);

  const trackPool = useMemo(
    () => collectPool(exploreCards, albums, playlists),
    [albums, exploreCards, playlists],
  );

  const guessTracks = useMemo(() => {
    if (trackPool.length === 0) return [];
    // Prefer distinct albums for the 3 featured hero covers so visual variety shines
    const distinctAlbumTracks: Track[] = [];
    const seenAlbums = new Set<string>();
    for (const t of trackPool) {
      const key = `${t.platform}:${t.album || t.title}`;
      if (!seenAlbums.has(key)) {
        seenAlbums.add(key);
        distinctAlbumTracks.push(t);
      }
    }
    const source = distinctAlbumTracks.length >= 3 ? distinctAlbumTracks : trackPool;
    const out: Track[] = [];
    const count = Math.min(3, source.length);
    for (let i = 0; i < count; i += 1) {
      out.push(source[(guessOffset + i) % source.length]);
    }
    return out;
  }, [guessOffset, trackPool]);

  const dailyTracks = useMemo(() => {
    if (trackPool.length === 0) return [];
    const rotated = trackPool.map((_, i) => trackPool[(i + dailySeed * 5) % trackPool.length]);
    return rotated.slice(0, 30);
  }, [dailySeed, trackPool]);

  const top30List = useMemo(() => {
    const liveById = new Map(trackPool.map((t) => [t.id, t]));
    if (topPlayed.length > 0) {
      return topPlayed.slice(0, 10).map((entry) => ({
        ...entry,
        // Rehydrate live audio/artwork URLs stripped from localStorage persistence
        track: liveById.get(entry.track.id) ?? entry.track,
      }));
    }
    return trackPool.slice(0, 6).map((track, idx) => ({
      track,
      count: Math.max(1, 6 - idx),
      lastPlayedAt: Date.now(),
    }));
  }, [topPlayed, trackPool]);

  return (
    <section
      data-testid="explore-taste-view"
      aria-label="探索你的声音品味"
      className="no-scrollbar relative z-10 h-full w-full overflow-y-auto px-5 pt-24 pb-24 sm:px-10 sm:pt-28"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        <div className="flex items-end justify-between gap-3">
          <h2 className="text-[22px] font-bold tracking-tight text-white sm:text-[26px]">
            探索你的声音品味
          </h2>
          {exploreCards.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {exploreCards.slice(0, 3).map((sheet) => (
                <button
                  key={sheet.id}
                  type="button"
                  onClick={() => onPlayExploreCard(sheet)}
                  className="apple-glass-chip rounded-full px-3 py-1 text-[11px] text-white/78 hover:text-white"
                >
                  {sheet.title}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Two-column Taste Bento */}
        <div className="grid gap-4 md:grid-cols-2">
          {/* Left: Guess You Like */}
          <div className="flex flex-col justify-between gap-4 rounded-[22px] border border-white/14 bg-[linear-gradient(155deg,rgba(148,46,56,0.34)_0%,rgba(22,20,24,0.82)_68%)] p-4 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.72)] backdrop-blur-xl">
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-semibold text-white">猜你喜欢</h3>
                <button
                  type="button"
                  disabled={guessTracks.length === 0}
                  onClick={() => guessTracks[0] && onPlayTrack(guessTracks[0], trackPool)}
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-white px-3 text-[11px] font-semibold text-[#111115] transition-transform active:scale-96 disabled:opacity-45"
                >
                  <Play className="h-3 w-3 fill-current" />
                  持续播放
                </button>
              </div>

              {/* Top 3 square cover thumbnails */}
              <div className="grid grid-cols-3 gap-2.5">
                {guessTracks.map((track) => (
                  <button
                    key={`hero-${track.id}`}
                    type="button"
                    onClick={() => onPlayTrack(track, trackPool)}
                    className="group relative aspect-square overflow-hidden rounded-[12px] border border-white/14 bg-black/30"
                  >
                    {track.artwork ? (
                      <img
                        src={track.artwork}
                        alt={track.title}
                        draggable={false}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-white/40">
                        <Disc3 className="h-7 w-7" />
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Featured 3 tracks list */}
              <div className="space-y-1.5">
                {guessTracks.map((track) => {
                  const active = currentTrackId === track.id;
                  const liked = likedTrackIds.has(track.id);
                  return (
                    <div
                      key={track.id}
                      className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors ${
                        active ? 'bg-white/14' : 'hover:bg-white/[0.07]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onPlayTrack(track, trackPool)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <span className="h-8 w-8 shrink-0 overflow-hidden rounded-[7px] bg-white/10">
                          {track.artwork ? (
                            <img src={track.artwork} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <span className="flex h-full w-full items-center justify-center text-white/40">
                              <Disc3 className="h-4 w-4" />
                            </span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12px] font-medium text-white/94">
                            {track.title}
                          </span>
                          <span className="block truncate text-[10.5px] text-white/52">
                            {track.artist} · {track.album}
                          </span>
                        </span>
                      </button>
                      <span className="text-[10.5px] text-white/45 tabular-nums">
                        {formatTime(track.duration)}
                      </span>
                      <button
                        type="button"
                        aria-label={`收藏 ${track.title}`}
                        onClick={() => onBookmarkTrack(track)}
                        className={`apple-dock-btn h-7 w-7 ${liked ? 'text-rose-400' : 'text-white/45'}`}
                      >
                        <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setGuessOffset((v) => v + 3)}
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] text-[11.5px] font-medium text-white/78 transition-colors hover:bg-white/[0.11] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              继续推荐更多歌曲（已推荐 {guessTracks.length} 首）
            </button>
          </div>

          {/* Right: Daily Recommend 30 */}
          <div className="flex flex-col justify-between gap-3 rounded-[22px] border border-white/14 bg-[linear-gradient(155deg,rgba(116,74,44,0.32)_0%,rgba(20,19,24,0.84)_65%)] p-4 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.72)] backdrop-blur-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-white">
                每日推荐 {dailyTracks.length} 首
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={dailyTracks.length === 0}
                  onClick={() => dailyTracks[0] && onPlayTrack(dailyTracks[0], dailyTracks)}
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-white px-3 text-[11px] font-semibold text-[#111115] active:scale-96 disabled:opacity-45"
                >
                  <Play className="h-3 w-3 fill-current" />
                  播放 {dailyTracks.length} 首
                </button>
                <button
                  type="button"
                  aria-label="刷新每日推荐顺序"
                  onClick={() => setDailySeed((s) => s + 1)}
                  className="apple-glass-pill flex h-7 w-7 items-center justify-center rounded-full text-white/72 hover:text-white"
                >
                  <Shuffle className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="glass-scroll max-h-[268px] space-y-1 overflow-y-auto pr-1">
              {dailyTracks.map((track, idx) => {
                const active = currentTrackId === track.id;
                const liked = likedTrackIds.has(track.id);
                return (
                  <div
                    key={`daily-${idx}-${track.id}`}
                    className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors ${
                      active ? 'bg-white/14' : 'hover:bg-white/[0.07]'
                    }`}
                  >
                    <span className="w-5 shrink-0 text-center text-[10.5px] font-medium text-white/42 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track, dailyTracks)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span className="h-8 w-8 shrink-0 overflow-hidden rounded-[6px] bg-white/10">
                        {track.artwork ? (
                          <img src={track.artwork} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-white/40">
                            <Disc3 className="h-4 w-4" />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-medium text-white/92">
                          {track.title}
                        </span>
                        <span className="block truncate text-[10.5px] text-white/48">
                          {track.artist} · {track.album}
                        </span>
                      </span>
                    </button>
                    <span className="text-[10.5px] text-white/45 tabular-nums">
                      {formatTime(track.duration)}
                    </span>
                    <button
                      type="button"
                      aria-label={`喜欢 ${track.title}`}
                      onClick={() => onBookmarkTrack(track)}
                      className={`apple-dock-btn h-6 w-6 ${liked ? 'text-rose-400' : 'text-white/40'}`}
                    >
                      <Heart className={`h-3 w-3 ${liked ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom: Most Played in Last 30 Days */}
        <div className="rounded-[22px] border border-white/12 bg-white/[0.04] p-4 backdrop-blur-xl">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[14px] font-semibold text-white/92">近 30 天听得最多的歌曲</h3>
            <button
              type="button"
              disabled={top30List.length === 0}
              onClick={() => {
                const list = top30List.map((e) => e.track);
                if (list[0]) onPlayTrack(list[0], list);
              }}
              className="apple-glass-chip inline-flex h-7 items-center gap-1 rounded-full px-3 text-[11px] text-white/82 hover:text-white disabled:opacity-40"
            >
              <Play className="h-3 w-3 fill-current" />
              连播榜单
            </button>
          </div>

          <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
            {top30List.map((entry, idx) => {
              const liked = likedTrackIds.has(entry.track.id);
              return (
                <div
                  key={`top-${entry.track.id}`}
                  className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-white/[0.06]"
                >
                  <span className="w-5 shrink-0 text-center text-[10.5px] font-semibold text-white/42 tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onPlayTrack(
                        entry.track,
                        top30List.map((e) => e.track),
                      )
                    }
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span className="h-8 w-8 shrink-0 overflow-hidden rounded-[6px] bg-white/10">
                      {entry.track.artwork ? (
                        <img src={entry.track.artwork} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-white/40">
                          <Disc3 className="h-4 w-4" />
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium text-white/92">
                        {entry.track.title}
                      </span>
                      <span className="block truncate text-[10.5px] text-white/48">
                        {entry.track.artist}
                      </span>
                    </span>
                  </button>
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/65 tabular-nums">
                    {entry.count} 次
                  </span>
                  <button
                    type="button"
                    aria-label={`收藏榜单曲目 ${entry.track.title}`}
                    onClick={() => onBookmarkTrack(entry.track)}
                    className={`apple-dock-btn h-6 w-6 ${liked ? 'text-rose-400' : 'text-white/40'}`}
                  >
                    <Heart className={`h-3 w-3 ${liked ? 'fill-current' : ''}`} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
