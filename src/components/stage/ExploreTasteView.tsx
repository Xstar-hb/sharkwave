import { useListEntrance } from '../../lib/useListEntrance';
import { useMemo, useState } from 'react';
import { Disc3, Heart, Play, Plus, Shuffle } from 'lucide-react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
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
      if (card.platform === 'demo' && exploreCards.some(item => item.tracks.length)) continue;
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
  const guessEntrance = useListEntrance('ExploreTasteView-guess');
  const dailyEntrance = useListEntrance('ExploreTasteView-daily');
  const rankedEntrance = useListEntrance('ExploreTasteView-ranked');
  const [guessOffset, setGuessOffset] = useState(0);
  const [dailySeed, setDailySeed] = useState(0);

  const trackPool = useMemo(
    () => collectPool(exploreCards, albums, playlists),
    [albums, exploreCards, playlists],
  );

  const guessTracks = useMemo(() => {
    if (trackPool.length === 0) return [];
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
        track: liveById.get(entry.track.id) ?? entry.track,
      }));
    }
    return trackPool.slice(0, 6).map((track) => ({
      track,
      count: 0,
      lastPlayedAt: 0,
    }));
  }, [topPlayed, trackPool]);

  return (
    <section
      data-testid="explore-taste-view"
      aria-label="探索你的声音品味"
      className="no-scrollbar relative z-10 h-full w-full overflow-y-auto px-4 pt-[64px] pb-[62px] sm:px-7 sm:pt-[76px] sm:pb-[68px]"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-bold tracking-tight text-white sm:text-[17px]">
            探索你的声音品味
          </h2>
          {exploreCards.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {exploreCards.slice(0, 3).map((sheet) => (
                <button
                  key={sheet.id}
                  type="button"
                  onClick={() => onPlayExploreCard(sheet)}
                  className="apple-glass-chip rounded-full px-2.5 py-0.5 text-[10px] text-white/78 hover:text-white"
                >
                  {sheet.title}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Compact Two-Column Taste Bento (fits mobile landscape cleanly) */}
        <div className="grid gap-3 min-[560px]:grid-cols-2">
          {/* Left: Guess You Like */}
          <div className="flex flex-col justify-between gap-2.5 rounded-[16px] border border-white/14 bg-[linear-gradient(155deg,rgba(148,46,56,0.32)_0%,rgba(22,20,24,0.84)_68%)] p-3 shadow-[0_14px_36px_-12px_rgba(0,0,0,0.72)] backdrop-blur-xl">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-white">猜你喜欢</h3>
                <button
                  type="button"
                  disabled={guessTracks.length === 0}
                  onClick={() => guessTracks[0] && onPlayTrack(guessTracks[0], trackPool)}
                  className="explore-play inline-flex h-6 items-center gap-1 rounded-full bg-white px-2.5 text-[10px] font-semibold text-[#111115] transition-transform active:scale-96 disabled:opacity-45"
                >
                  <Play className="h-2.5 w-2.5 fill-current" />
                  持续播放
                </button>
              </div>

              {/* Compact 3 cover thumbnails */}
              <div className="grid max-w-[204px] grid-cols-3 gap-1.5">
                {guessTracks.map((track) => {
                  const thumb = getOptimizedArtworkUrl(track.artwork, 220);
                  return (
                    <button
                      key={`hero-${track.id}`}
                      type="button"
                      onClick={() => onPlayTrack(track, trackPool)}
                      className="group relative aspect-square overflow-hidden rounded-[9px] border border-white/14 bg-black/30"
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={track.title}
                          draggable={false}
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-white/40">
                          <Disc3 className="h-5 w-5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Featured 3 tracks list */}
              <div ref={guessEntrance} className="space-y-1">
                {guessTracks.map((track) => {
                  const active = currentTrackId === track.id;
                  const liked = likedTrackIds.has(track.id);
                  const thumb = getOptimizedArtworkUrl(track.artwork, 120);
                  return (
                    <div
                      key={track.id}
                      className={`flex items-center gap-2 rounded-lg px-1.5 py-1 transition-colors ${
                        active ? 'bg-white/14' : 'hover:bg-white/[0.07]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onPlayTrack(track, trackPool)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span className="h-6 w-6 shrink-0 overflow-hidden rounded-[5px] bg-white/10">
                          {thumb ? (
                            <img src={thumb} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <span className="flex h-full w-full items-center justify-center text-white/40">
                              <Disc3 className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11px] font-medium text-white/94">
                            {track.title}
                          </span>
                          <span className="block truncate text-[9.5px] text-white/52">
                            {track.artist} · {track.album}
                          </span>
                        </span>
                      </button>
                      <span className="text-[9.5px] text-white/45 tabular-nums">
                        {formatTime(track.duration)}
                      </span>
                      <button
                        type="button"
                        aria-label={`收藏 ${track.title}`}
                        onClick={() => onBookmarkTrack(track)}
                        className={`apple-dock-btn h-6 w-6 ${liked ? 'text-rose-400' : 'text-white/45'}`}
                      >
                        <Heart className={`h-3 w-3 ${liked ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={trackPool.length === 0}
              onClick={() => setGuessOffset((v) => v + 3)}
              className="apple-glass-chip flex h-7 w-full items-center justify-center gap-1 rounded-full border border-white/12 bg-white/[0.06] text-[10.5px] font-medium text-white/78 transition-colors hover:bg-white/[0.11] hover:text-white disabled:opacity-40"
            >
              <Plus className="h-3 w-3" />
              换一批推荐（已浏览 {Math.min(trackPool.length, guessOffset + guessTracks.length)} / {trackPool.length} 首）
            </button>
          </div>

          {/* Right: Daily Recommend 30 */}
          <div className="flex flex-col gap-2 rounded-[16px] border border-white/14 bg-[linear-gradient(155deg,rgba(116,74,44,0.3)_0%,rgba(20,19,24,0.86)_65%)] p-3 shadow-[0_14px_36px_-12px_rgba(0,0,0,0.72)] backdrop-blur-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-white">
                每日推荐 {dailyTracks.length} 首
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={dailyTracks.length === 0}
                  onClick={() => dailyTracks[0] && onPlayTrack(dailyTracks[0], dailyTracks)}
                  className="explore-play inline-flex h-6 items-center gap-1 rounded-full bg-white px-2.5 text-[10px] font-semibold text-[#111115] active:scale-96 disabled:opacity-45"
                >
                  <Play className="h-2.5 w-2.5 fill-current" />
                  播放 {dailyTracks.length} 首
                </button>
                <button
                  type="button"
                  aria-label="刷新每日推荐顺序"
                  onClick={() => setDailySeed((s) => s + 1)}
                  className="apple-glass-pill flex h-6 w-6 items-center justify-center rounded-full text-white/72 hover:text-white"
                >
                  <Shuffle className="h-2.5 w-2.5" />
                </button>
              </div>
            </div>

            <div ref={dailyTracks.length ? dailyEntrance : undefined} className="glass-scroll max-h-[188px] space-y-0.5 overflow-y-auto pr-1 sm:max-h-[214px]">
              {dailyTracks.map((track, idx) => {
                const active = currentTrackId === track.id;
                const liked = likedTrackIds.has(track.id);
                const thumb = getOptimizedArtworkUrl(track.artwork, 120);
                return (
                  <div
                    key={`daily-${idx}-${track.id}`}
                    className={`flex items-center gap-2 rounded-lg px-1.5 py-1 transition-colors ${
                      active ? 'bg-white/14' : 'hover:bg-white/[0.07]'
                    }`}
                  >
                    <span className="w-4 shrink-0 text-center text-[9.5px] font-medium text-white/42 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track, dailyTracks)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span className="h-6 w-6 shrink-0 overflow-hidden rounded-[5px] bg-white/10">
                        {thumb ? (
                          <img src={thumb} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-white/40">
                            <Disc3 className="h-3.5 w-3.5" />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] font-medium text-white/92">
                          {track.title}
                        </span>
                        <span className="block truncate text-[9.5px] text-white/48">
                          {track.artist} · {track.album}
                        </span>
                      </span>
                    </button>
                    <span className="text-[9.5px] text-white/45 tabular-nums">
                      {formatTime(track.duration)}
                    </span>
                    <button
                      type="button"
                      aria-label={`喜欢 ${track.title}`}
                      onClick={() => onBookmarkTrack(track)}
                      className={`apple-dock-btn h-5 w-5 ${liked ? 'text-rose-400' : 'text-white/40'}`}
                    >
                      <Heart className={`h-2.5 w-2.5 ${liked ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom: Most Played in Last 30 Days */}
        <div className="rounded-[16px] border border-white/12 bg-white/[0.04] p-3 backdrop-blur-xl">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[12.5px] font-semibold text-white/92">{topPlayed.length ? '近 30 天听得最多的歌曲' : '为你精选'}</h3>
            <button
              type="button"
              disabled={top30List.length === 0}
              onClick={() => {
                const list = top30List.map((e) => e.track);
                if (list[0]) onPlayTrack(list[0], list);
              }}
              className="apple-glass-chip inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[10px] text-white/82 hover:text-white disabled:opacity-40"
            >
              <Play className="h-2.5 w-2.5 fill-current" />
              连播榜单
            </button>
          </div>

          <div ref={top30List.length ? rankedEntrance : undefined} className="grid gap-x-3 gap-y-1 min-[560px]:grid-cols-2">
            {top30List.map((entry, idx) => {
              const liked = likedTrackIds.has(entry.track.id);
              const thumb = getOptimizedArtworkUrl(entry.track.artwork, 120);
              return (
                <div
                  key={`top-${entry.track.id}`}
                  className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-white/[0.06]"
                >
                  <span className="w-4 shrink-0 text-center text-[9.5px] font-semibold text-white/42 tabular-nums">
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
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span className="h-6 w-6 shrink-0 overflow-hidden rounded-[5px] bg-white/10">
                      {thumb ? (
                        <img src={thumb} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-white/40">
                          <Disc3 className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] font-medium text-white/92">
                        {entry.track.title}
                      </span>
                      <span className="block truncate text-[9.5px] text-white/48">
                        {entry.track.artist}
                      </span>
                    </span>
                  </button>
                  {entry.count > 0 && (
                    <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] text-white/65 tabular-nums">
                      {entry.count} 次
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`收藏榜单曲目 ${entry.track.title}`}
                    onClick={() => onBookmarkTrack(entry.track)}
                    className={`apple-dock-btn h-5 w-5 ${liked ? 'text-rose-400' : 'text-white/40'}`}
                  >
                    <Heart className={`h-2.5 w-2.5 ${liked ? 'fill-current' : ''}`} />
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
