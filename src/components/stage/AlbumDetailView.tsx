import {
  ChevronLeft,
  Disc3,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { formatTime } from '../../lib/platformMeta';
import { usePlayerStore } from '../../store/usePlayerStore';
import type { AlbumCard, PlayMode, Track } from '../../types/music';
import { FluidRippleBackdrop } from './FluidRippleBackdrop';

interface AlbumDetailViewProps {
  album: AlbumCard;
  tracks: Track[];
  publishYear?: string;
  loadingFullAlbum?: boolean;
  obscuredByStage?: boolean;
  dominantColor: string;
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime?: number;
  duration?: number;
  playMode: PlayMode;
  likedTrackIds: Set<string>;
  onBack: () => void;
  onPlayTrackAndOpenStage: (track: Track, queue: Track[]) => void;
  onShufflePlayAndOpenStage: (queue: Track[]) => void;
  onAddAllToQueue: (tracks: Track[]) => void;
  onBookmarkTrack: (track: Track) => void;
  onOpenStage: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onCyclePlayMode: () => void;
  onOpenQueue: () => void;
}

export function AlbumDetailView({
  album,
  tracks,
  publishYear,
  loadingFullAlbum = false,
  obscuredByStage = false,
  dominantColor,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  playMode,
  likedTrackIds,
  onBack,
  onPlayTrackAndOpenStage,
  onShufflePlayAndOpenStage,
  onAddAllToQueue,
  onBookmarkTrack,
  onOpenStage,
  onTogglePlay,
  onPrev,
  onNext,
  onCyclePlayMode,
  onOpenQueue,
}: AlbumDetailViewProps) {
  const liveTime = usePlayerStore((s) => (obscuredByStage ? 0 : s.currentTime));
  const liveDuration = usePlayerStore((s) => (obscuredByStage ? 0 : s.duration));
  const resolvedTime = typeof currentTime === 'number' ? currentTime : liveTime;
  const resolvedDuration = typeof duration === 'number' ? duration : liveDuration;

  const coverSrc = getOptimizedArtworkUrl(album.artwork || tracks[0]?.artwork, 500);
  const artist = tracks[0]?.artist || album.subtitle;
  const firstTrack = tracks[0] ?? null;
  const firstLiked = Boolean(firstTrack && likedTrackIds.has(firstTrack.id));

  const dockTitle = currentTrack?.title || album.title;
  const dockArtist = currentTrack?.artist || artist;
  const dockArt = getOptimizedArtworkUrl(currentTrack?.artwork || coverSrc, 140);
  const safeDuration = Number.isFinite(resolvedDuration) && resolvedDuration > 0 ? resolvedDuration : 0;
  const safeTime = Number.isFinite(resolvedTime) && resolvedTime >= 0 ? resolvedTime : 0;
  const progressPct =
    safeDuration > 0 ? Math.min(100, Math.max(0, (safeTime / safeDuration) * 100)) : 0;

  return (
    <section
      role="dialog"
      aria-modal="true"
      data-testid="album-detail-view"
      aria-label={`专辑详情 ${album.title}`}
      className="stage-reveal-up fixed inset-0 z-[55] flex flex-col overflow-hidden bg-[#07090c] text-[#f5f5f7]"
    >
      {!obscuredByStage && <FluidRippleBackdrop dominantColor={dominantColor} artwork={coverSrc} />}

      {/* Top-left circular back button (Vinyl Album Detail style) */}
      <header className="hud-top-pad relative z-20 flex shrink-0 items-center justify-between">
        <button
          type="button"
          aria-label="返回上一页"
          onClick={onBack}
          className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/86 hover:text-white"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={2} />
        </button>

        <div className="apple-glass-chip flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] text-white/70 tabular-nums">
          {loadingFullAlbum && <Loader2 className="h-3 w-3 animate-spin text-white/75" />}
          <span>{tracks.length} 首曲目</span>
        </div>
      </header>

      {/* Main Centered Two-Column Album Detail Stage */}
      <div className="relative z-10 mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col items-center justify-center gap-4 overflow-hidden px-5 pb-2 min-[560px]:flex-row min-[560px]:gap-8 sm:px-10">
        {/* Left: Crisp square album sleeve */}
        <div className="relative shrink-0">
          <div
            className="relative aspect-square overflow-hidden rounded-[8px] border border-white/16 bg-[#101218] shadow-[0_26px_64px_-12px_rgba(0,0,0,0.78)]"
            style={{ width: 'clamp(146px, 44vh, 256px)' }}
          >
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={album.title}
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-white/35">
                <Disc3 className="h-14 w-14" strokeWidth={1.2} />
              </div>
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]"
            />
          </div>
        </div>

        {/* Right: Metadata, pill action row, and numbered tracklist */}
        <div className="flex min-h-0 w-full max-w-md flex-1 flex-col gap-3 overflow-hidden">
          <div className="text-center min-[560px]:text-left">
            <h2 className="truncate text-[clamp(17px,3.2vh,24px)] font-bold tracking-tight text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.45)]">
              {album.title}
            </h2>
            <p className="mt-0.5 truncate text-[12px] text-white/72">{artist}</p>
            <p className="mt-0.5 text-[10.5px] text-white/50 tabular-nums">
              {[publishYear, `${tracks.length} 首曲目`].filter(Boolean).join(' · ')}
            </p>
          </div>

          {/* Vinyl-style frosted glass action pills */}
          <div className="flex flex-wrap items-center justify-center gap-1.5 min-[560px]:justify-start">
            <button
              type="button"
              data-testid="album-detail-play-btn"
              disabled={tracks.length === 0}
              onClick={() => firstTrack && onPlayTrackAndOpenStage(firstTrack, tracks)}
              className="apple-glass-pill inline-flex h-8 items-center gap-1.5 rounded-full bg-white/16 px-4 text-[11.5px] font-semibold text-white hover:bg-white/24 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              播放
            </button>

            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => onShufflePlayAndOpenStage(tracks)}
              className="apple-glass-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[11px] font-medium text-white/85 hover:text-white disabled:opacity-40"
            >
              <Shuffle className="h-3 w-3" />
              随机播放
            </button>

            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => onAddAllToQueue(tracks)}
              className="apple-glass-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-white/82 hover:text-white disabled:opacity-40"
            >
              <ListPlus className="h-3.5 w-3.5" />
              加入队列
            </button>

            {firstTrack && (
              <button
                type="button"
                aria-label="收藏专辑曲目"
                onClick={() => onBookmarkTrack(firstTrack)}
                className={`apple-glass-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium ${
                  firstLiked ? 'text-rose-300' : 'text-white/82 hover:text-white'
                }`}
              >
                <Heart className={`h-3 w-3 ${firstLiked ? 'fill-current' : ''}`} />
                收藏
              </button>
            )}
          </div>

          {/* Scrollable numbered tracklist */}
          <div className="glass-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1">
            {tracks.length === 0 ? (
              <p className="py-6 text-center text-[12px] text-white/55">该专辑暂无可播放曲目</p>
            ) : (
              tracks.map((track, idx) => {
                const active = currentTrack?.id === track.id;
                const liked = likedTrackIds.has(track.id);
                return (
                  <div
                    key={track.id}
                    className={[
                      'group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 transition-colors',
                      active ? 'bg-white/14' : 'hover:bg-white/[0.08]',
                    ].join(' ')}
                  >
                    <span className="w-5 shrink-0 text-center text-[10.5px] font-medium text-white/48 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onPlayTrackAndOpenStage(track, tracks)}
                      className="flex min-w-0 flex-1 flex-col text-left"
                    >
                      <span
                        className={[
                          'truncate text-[12px] font-medium',
                          active ? 'text-white' : 'text-white/90',
                        ].join(' ')}
                      >
                        {track.title}
                      </span>
                      {track.artist !== artist && (
                        <span className="truncate text-[10px] text-white/52">{track.artist}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={`收藏 ${track.title}`}
                      onClick={() => onBookmarkTrack(track)}
                      className={`apple-dock-btn h-6 w-6 ${
                        liked ? 'text-rose-400' : 'text-white/40 opacity-80 group-hover:opacity-100'
                      }`}
                    >
                      <Heart className={`h-3 w-3 ${liked ? 'fill-current' : ''}`} />
                    </button>
                    <span className="w-10 shrink-0 text-right text-[10.5px] text-white/52 tabular-nums">
                      {formatTime(track.duration)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Bottom-center Liquid Glass mini playback dock (matches Fig 2) */}
      <footer className="hud-bottom-pad relative z-20 flex shrink-0 justify-center pt-1">
        <div
          onClick={onOpenStage}
          className="apple-liquid-dock flex h-[44px] w-[clamp(290px,42vw,420px)] cursor-pointer items-center justify-between gap-2 px-3"
        >
          <button
            type="button"
            aria-label="切换播放模式"
            onClick={(e) => {
              e.stopPropagation();
              onCyclePlayMode();
            }}
            className="apple-dock-btn relative z-10 h-7 w-7 text-white/68"
          >
            {playMode === 'loop-one' ? (
              <Repeat1 className="h-3.5 w-3.5" />
            ) : playMode === 'shuffle' ? (
              <Shuffle className="h-3.5 w-3.5" />
            ) : (
              <Repeat className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            aria-label="进入黑胶播放页"
            onClick={(e) => {
              e.stopPropagation();
              onOpenStage();
            }}
            className="relative z-10 flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="h-7 w-7 shrink-0 overflow-hidden rounded-[6px] border border-white/18 bg-[#121318]">
              {dockArt ? (
                <img src={dockArt} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-white/45">
                  <Disc3 className="h-3.5 w-3.5" />
                </span>
              )}
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[11.5px] font-medium text-white/94">
                {dockTitle}
              </span>
              <span className="block truncate text-[9.5px] text-white/55">{dockArtist}</span>
            </span>
          </button>

          <div className="relative z-10 flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              aria-label="上一首"
              onClick={(e) => {
                e.stopPropagation();
                onPrev();
              }}
              className="apple-dock-btn h-7 w-7"
            >
              <SkipBack className="h-3 w-3 fill-current" />
            </button>
            <button
              type="button"
              aria-label={isPlaying ? '暂停' : '播放'}
              onClick={(e) => {
                e.stopPropagation();
                onTogglePlay();
              }}
              className="apple-dock-btn h-7 w-7 bg-white/12 text-white"
            >
              {isPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Play className="h-3.5 w-3.5 translate-x-[0.5px] fill-current" />
              )}
            </button>
            <button
              type="button"
              aria-label="下一首"
              onClick={(e) => {
                e.stopPropagation();
                onNext();
              }}
              className="apple-dock-btn h-7 w-7"
            >
              <SkipForward className="h-3 w-3 fill-current" />
            </button>
            <button
              type="button"
              aria-label="打开播放队列"
              onClick={(e) => {
                e.stopPropagation();
                onOpenQueue();
              }}
              className="apple-dock-btn h-7 w-7 text-white/68"
            >
              <ListMusic className="h-3.5 w-3.5" />
            </button>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 bottom-[2px] z-10 h-[2px] overflow-hidden rounded-full bg-white/10"
          >
            <div
              className="h-full rounded-full bg-white/80 transition-[width] duration-250 ease-linear"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </footer>
    </section>
  );
}
