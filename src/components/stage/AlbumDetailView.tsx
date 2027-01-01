import { useListEntrance } from '../../lib/useListEntrance';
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
import { FluidRippleBackdrop, stageBaseColor } from './FluidRippleBackdrop';

interface AlbumDetailViewProps {
  detailRef?: React.Ref<HTMLElement>;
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
  detailRef,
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
  const albumEntrance = useListEntrance('AlbumDetailView-album');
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
      ref={detailRef}
      role="dialog"
      aria-modal="true"
      data-album-detail=""
      style={{ backgroundColor: stageBaseColor(dominantColor) }}
      data-testid="album-detail-view"
      aria-label={`专辑详情 ${album.title}`}
      className="fixed inset-0 z-[55] flex flex-col overflow-hidden text-[#f5f5f7]"
    >
      <FluidRippleBackdrop
        dominantColor={dominantColor}
        artwork={coverSrc}
        isPlaying={isPlaying && !obscuredByStage}
        backdropStyle="ripple"
      />

      {/* Minimal top-left translucent circular back button (Fig 4 style) */}
      <header className="hud-top-pad will-change-[opacity] relative z-20 flex shrink-0 items-center justify-between">
        <button
          type="button"
          aria-label="返回上一页"
          onClick={onBack}
          className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-white/82 transition-colors hover:bg-white/[0.14] hover:text-white active:scale-95"
        >
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
        </button>

        {loadingFullAlbum && (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-white/65" aria-label="加载专辑曲目中" />
        )}
      </header>

      {/* Main Centered Two-Column Album Detail Stage (Fig 4 proportions & open translucent layout) */}
      <div className="relative z-10 mx-auto flex min-h-0 w-full max-w-[820px] flex-1 flex-col items-center justify-center gap-6 px-6 pb-2 min-[560px]:flex-row min-[560px]:gap-10 sm:px-10">
        {/* Left: Crisp square album sleeve */}
        <div className="relative shrink-0">
          <div
            data-album-sleeve=""
            className="relative aspect-square will-change-transform overflow-hidden rounded-[6px] border border-white/14 bg-[#101218] shadow-[0_24px_60px_-10px_rgba(0,0,0,0.68)]"
            style={{ width: 'clamp(132px, 42vh, 212px)' }}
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
                <Disc3 className="h-12 w-12" strokeWidth={1.2} />
              </div>
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
            />
          </div>
        </div>

        {/* Right: Compact centered metadata, slim outline glass pills, airy tracklist directly over flowing backdrop */}
        <div data-album-tracks="" className="will-change-[opacity] flex min-h-0 min-w-0 min-[560px]:max-h-full w-full max-w-[390px] sm:max-w-[420px] flex-1 flex-col gap-2.5 overflow-hidden">
          <div className="text-center">
            <h2 className="truncate text-[clamp(14px,2.5vh,18px)] font-semibold tracking-wide text-white/95 drop-shadow-[0_1px_10px_rgba(0,0,0,0.4)]">
              {album.title}
            </h2>
            <p className="mt-0.5 truncate text-[11px] text-white/70">{artist}</p>
            <p className="mt-0.5 text-[9.5px] text-white/48 tabular-nums">
              {[publishYear, `${tracks.length} 首曲目`].filter(Boolean).join(' · ')}
            </p>
          </div>

          {/* 4 slim translucent outline glass pills matching Fig 4 */}
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              data-testid="album-detail-play-btn"
              disabled={tracks.length === 0}
              onClick={() => firstTrack && onPlayTrackAndOpenStage(firstTrack, tracks)}
              className="inline-flex h-[27px] items-center justify-center gap-1 rounded-full border border-white/18 bg-white/[0.07] px-2.5 text-[10px] font-medium text-white/88 transition-colors hover:bg-white/[0.15] active:scale-95 disabled:opacity-40"
            >
              <Play className="h-2.5 w-2.5 shrink-0 fill-current" />
              <span className="truncate">播放</span>
            </button>

            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => onShufflePlayAndOpenStage(tracks)}
              className="inline-flex h-[27px] items-center justify-center gap-1 rounded-full border border-white/18 bg-white/[0.07] px-2.5 text-[10px] font-medium text-white/88 transition-colors hover:bg-white/[0.15] active:scale-95 disabled:opacity-40"
            >
              <Shuffle className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">随机播放</span>
            </button>

            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => onAddAllToQueue(tracks)}
              className="inline-flex h-[27px] items-center justify-center gap-1 rounded-full border border-white/18 bg-white/[0.07] px-2.5 text-[10px] font-medium text-white/88 transition-colors hover:bg-white/[0.15] active:scale-95 disabled:opacity-40"
            >
              <ListPlus className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">加入队列</span>
            </button>

            <button
              type="button"
              aria-label="收藏专辑曲目"
              disabled={!firstTrack}
              onClick={() => firstTrack && onBookmarkTrack(firstTrack)}
              className={[
                'inline-flex h-[27px] items-center justify-center gap-1 rounded-full border px-2.5 text-[10px] font-medium transition-colors active:scale-95 disabled:opacity-40',
                firstLiked
                  ? 'border-rose-300/35 bg-rose-400/14 text-rose-300'
                  : 'border-white/18 bg-white/[0.07] text-white/88 hover:bg-white/[0.15]',
              ].join(' ')}
            >
              <Heart className={`h-2.5 w-2.5 shrink-0 ${firstLiked ? 'fill-current' : ''}`} />
              <span className="truncate">收藏</span>
            </button>
          </div>

          {/* Airy numbered tracklist directly over the visible flowing backdrop */}
          <div ref={tracks.length ? albumEntrance : undefined} data-testid="album-track-scroll" className="glass-scroll mt-1 min-h-0 flex-1 touch-pan-y space-y-0.5 overflow-y-auto overscroll-y-contain pr-1">
            {tracks.length === 0 ? (
              <p className="py-6 text-center text-[11px] text-white/55">该专辑暂无可播放曲目</p>
            ) : (
              tracks.map((track, idx) => {
                const active = currentTrack?.id === track.id;
                const liked = likedTrackIds.has(track.id);
                return (
                  <div
                    key={track.id}
                    className={[
                      'group flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors',
                      active ? 'bg-white/[0.09]' : 'hover:bg-white/[0.06]',
                    ].join(' ')}
                  >
                    <span className="w-4 shrink-0 text-center text-[9.5px] font-medium text-white/44 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      onClick={() => onPlayTrackAndOpenStage(track, tracks)}
                      className="flex min-w-0 flex-1 flex-col text-left"
                    >
                      <span
                        className={[
                          'truncate text-[11px] font-medium',
                          active ? 'text-white' : 'text-white/88',
                        ].join(' ')}
                      >
                        {track.title}
                      </span>
                      {track.artist !== artist && (
                        <span className="truncate text-[9.5px] text-white/48">{track.artist}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={`收藏 ${track.title}`}
                      onClick={() => onBookmarkTrack(track)}
                      className={`apple-dock-btn h-5 w-5 ${
                        liked ? 'text-rose-400' : 'text-white/38 opacity-75 group-hover:opacity-100'
                      }`}
                    >
                      <Heart className={`h-2.5 w-2.5 ${liked ? 'fill-current' : ''}`} />
                    </button>
                    <span className="w-9 shrink-0 text-right text-[9.5px] text-white/48 tabular-nums">
                      {formatTime(track.duration)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Compact bottom-center Liquid Glass mini playback dock matching Fig 4 */}
      <footer className="hud-bottom-pad will-change-[opacity] relative z-20 flex shrink-0 justify-center pt-1">
        <div
          data-player-dock=""
          onClick={onOpenStage}
          className="apple-liquid-dock flex h-[38px] w-[clamp(240px,36vw,340px)] cursor-pointer items-center justify-between gap-1.5 px-2.5"
        >
          <button
            type="button"
            aria-label="切换播放模式"
            onClick={(e) => {
              e.stopPropagation();
              onCyclePlayMode();
            }}
            className="apple-dock-btn relative z-10 h-6 w-6 text-white/64"
          >
            {playMode === 'loop-one' ? (
              <Repeat1 className="h-3 w-3" />
            ) : playMode === 'shuffle' ? (
              <Shuffle className="h-3 w-3" />
            ) : (
              <Repeat className="h-3 w-3" />
            )}
          </button>

          <button
            type="button"
            aria-label="进入黑胶播放页"
            onClick={(e) => {
              e.stopPropagation();
              onOpenStage();
            }}
            className="relative z-10 flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <span className="h-6 w-6 shrink-0 overflow-hidden rounded-[5px] border border-white/18 bg-[#121318]">
              {dockArt ? (
                <img src={dockArt} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-white/45">
                  <Disc3 className="h-3 w-3" />
                </span>
              )}
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[10.5px] font-medium text-white/94">
                {dockTitle}
              </span>
              <span className="block truncate text-[8.5px] text-white/52">{dockArtist}</span>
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
              className="apple-dock-btn h-6 w-6"
            >
              <SkipBack className="h-2.5 w-2.5 fill-current" />
            </button>
            <button
              type="button"
              aria-label={isPlaying ? '暂停' : '播放'}
              onClick={(e) => {
                e.stopPropagation();
                onTogglePlay();
              }}
              className="apple-dock-btn h-6 w-6 bg-white/12 text-white"
            >
              {isPlaying ? (
                <Pause className="h-3 w-3 fill-current" />
              ) : (
                <Play className="h-3 w-3 translate-x-[0.5px] fill-current" />
              )}
            </button>
            <button
              type="button"
              aria-label="下一首"
              onClick={(e) => {
                e.stopPropagation();
                onNext();
              }}
              className="apple-dock-btn h-6 w-6"
            >
              <SkipForward className="h-2.5 w-2.5 fill-current" />
            </button>
            <button
              type="button"
              aria-label="打开播放队列"
              onClick={(e) => {
                e.stopPropagation();
                onOpenQueue();
              }}
              className="apple-dock-btn h-6 w-6 text-white/64"
            >
              <ListMusic className="h-3 w-3" />
            </button>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-5 bottom-[1.5px] z-10 h-[1.5px] overflow-hidden rounded-full bg-white/10"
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
