import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  ChevronLeft,
  Disc3,
  FileText,
  Home,
  LayoutGrid,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Waves,
} from 'lucide-react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { findActiveLyricIndex, parseLrc } from '../../lib/lrcParser';
import {
  formatTime,
  getQualityBadge,
  QUALITY_OPTIONS,
} from '../../lib/platformMeta';
import { usePlayerStore } from '../../store/usePlayerStore';
import type { AudioQuality, PlayMode, StageBackdropStyle, Track } from '../../types/music';
import { FluidRippleBackdrop } from '../stage/FluidRippleBackdrop';
import { SpatialLyricsList } from './SpatialLyricsList';
import { VinylTurntableCenter } from './VinylTurntableCenter';

interface FullScreenStageProps {
  open: boolean;
  track: Track | null;
  albumTitle?: string;
  albumTracks?: Track[];
  publishYear?: string;
  albumLoading?: boolean;
  dominantColor: string;
  rawLrc?: string;
  lyricsLoading?: boolean;
  isPlaying: boolean;
  currentTime?: number;
  duration?: number;
  playMode: PlayMode;
  quality: AudioQuality;
  vinylMode: boolean;
  isBookmarked: boolean;
  initialTracklistOpen?: boolean;
  backdropStyle?: StageBackdropStyle;
  onToggleBackdropStyle?: () => void;
  onOpenAudioSettings?: () => void;
  onClose: () => void;
  onGoAlbumWall?: () => void;
  onGoHome?: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSelectTrack?: (track: Track, list: Track[]) => void;
  onCyclePlayMode: () => void;
  onSeek: (timeSec: number) => void;
  onSetVinylMode: (vinyl: boolean) => void;
  onChangeQuality: (q: AudioQuality) => void;
  onBookmarkTrack: (track: Track) => void;
  onOpenQueue: () => void;
}

export function FullScreenStage({
  open,
  track,
  albumTitle,
  albumTracks = [],
  publishYear,
  albumLoading = false,
  dominantColor,
  rawLrc,
  lyricsLoading = false,
  isPlaying,
  currentTime,
  duration,
  playMode,
  quality,
  vinylMode,
  isBookmarked,
  initialTracklistOpen = false,
  backdropStyle = 'ambient',
  onToggleBackdropStyle,
  onOpenAudioSettings,
  onClose,
  onGoAlbumWall,
  onGoHome,
  onTogglePlay,
  onPrev,
  onNext,
  onSelectTrack,
  onCyclePlayMode,
  onSeek,
  onSetVinylMode,
  onChangeQuality,
  onBookmarkTrack,
  onOpenQueue,
}: FullScreenStageProps) {
  const [sleeveTracksOpen, setSleeveTracksOpen] = useState(false);
  const [fullLyricsMode, setFullLyricsMode] = useState(false);
  const [dockExpanded, setDockExpanded] = useState(false);
  const dockAutoCollapseRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const liveTime = usePlayerStore((s) => (open ? s.currentTime : 0));
  const liveDuration = usePlayerStore((s) => (open ? s.duration : 0));
  const resolvedTime = typeof currentTime === 'number' ? currentTime : liveTime;
  const resolvedDuration = typeof duration === 'number' ? duration : liveDuration;

  // Reset transient overlays cleanly whenever stage opens/closes
  useEffect(() => {
    if (!open) {
      setSleeveTracksOpen(false);
      setFullLyricsMode(false);
      setDockExpanded(false);
      if (dockAutoCollapseRef.current !== null) {
        window.clearTimeout(dockAutoCollapseRef.current);
        dockAutoCollapseRef.current = null;
      }
    } else if (initialTracklistOpen) {
      setSleeveTracksOpen(true);
      setFullLyricsMode(false);
    }
  }, [initialTracklistOpen, open]);

  // Auto-collapse expanded Fig-2 bottom transport dock back to minimal Fig-3 timeline after 4.5s
  useEffect(() => {
    if (!dockExpanded) {
      if (dockAutoCollapseRef.current !== null) {
        window.clearTimeout(dockAutoCollapseRef.current);
        dockAutoCollapseRef.current = null;
      }
      return;
    }
    dockAutoCollapseRef.current = window.setTimeout(() => {
      dockAutoCollapseRef.current = null;
      setDockExpanded(false);
    }, 4500);
    return () => {
      if (dockAutoCollapseRef.current !== null) {
        window.clearTimeout(dockAutoCollapseRef.current);
        dockAutoCollapseRef.current = null;
      }
    };
  }, [dockExpanded]);

  const lyricLines = useMemo(() => (rawLrc ? parseLrc(rawLrc) : []), [rawLrc]);
  const safeDuration = Number.isFinite(resolvedDuration) && resolvedDuration > 0 ? resolvedDuration : 0;
  const safeTime = Number.isFinite(resolvedTime) && resolvedTime >= 0 ? resolvedTime : 0;
  const clampedTime = safeDuration > 0 ? Math.min(safeTime, safeDuration) : safeTime;
  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(lyricLines, clampedTime),
    [clampedTime, lyricLines],
  );
  const activeLyricLine =
    activeLyricIdx >= 0 ? lyricLines[activeLyricIdx] : lyricLines[0] ?? null;

  if (!open) {
    return null;
  }

  const effectiveAlbumTracks =
    albumTracks.length > 0 ? albumTracks : track ? [track] : [];
  const progressPct =
    safeDuration > 0 ? Math.min(100, Math.max(0, (clampedTime / safeDuration) * 100)) : 0;
  const coverSrc = getOptimizedArtworkUrl(track?.artwork, 480);

  const cycleQuality = () => {
    const idx = QUALITY_OPTIONS.findIndex((item) => item.id === quality);
    const next = QUALITY_OPTIONS[(idx + 1) % QUALITY_OPTIONS.length];
    onChangeQuality(next.id);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('.glass-scroll, input[type="range"]')) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = e.changedTouches[0];
    if (!start || !touch) return;
    const deltaY = touch.clientY - start.y;
    const deltaX = touch.clientX - start.x;
    if (deltaY > 68 && deltaY > Math.abs(deltaX) * 1.4) {
      onClose();
    }
  };

  const handleBlankSpaceClick = () => {
    setDockExpanded((prev) => !prev);
  };

  const keepDockAlive = () => {
    if (dockAutoCollapseRef.current !== null) {
      window.clearTimeout(dockAutoCollapseRef.current);
      dockAutoCollapseRef.current = window.setTimeout(() => {
        dockAutoCollapseRef.current = null;
        setDockExpanded(false);
      }, 4500);
    }
  };

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label="黑胶沉浸播放器"
      data-testid="vinyl-fullscreen-stage"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onClick={handleBlankSpaceClick}
      className="stage-reveal-up fixed inset-0 z-[60] flex flex-col overflow-hidden bg-[#06080b] text-[#f5f5f7]"
    >
      <FluidRippleBackdrop
        dominantColor={dominantColor}
        artwork={coverSrc}
        isPlaying={isPlaying}
        backdropStyle={backdropStyle}
      />

      {/* Top-left 3 Vinyl circular shortcuts: Back, Album Wall, Home (Fig 3 / Fig 4) */}
      <header
        onClick={(e) => e.stopPropagation()}
        className="hud-top-pad relative z-20 flex shrink-0 items-center justify-between gap-3 pb-1"
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="收起全屏歌词"
            onClick={onClose}
            className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/85 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={2} />
          </button>

          {onGoAlbumWall && (
            <button
              type="button"
              aria-label="快捷前往专辑墙"
              title="专辑墙"
              onClick={onGoAlbumWall}
              className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/82 hover:text-white"
            >
              <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
          )}

          {onGoHome && (
            <button
              type="button"
              aria-label="快捷返回主页"
              title="返回主页"
              onClick={onGoHome}
              className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/82 hover:text-white"
            >
              <Home className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
          )}
        </div>

        {/* Right subtle mode controls when in multi-line lyrics view */}
        {fullLyricsMode && (
          <div className="flex items-center gap-1.5">
            <div
              role="group"
              aria-label="显示模式切换"
              className="apple-glass-pill flex items-center rounded-full p-0.5"
            >
              <button
                type="button"
                aria-pressed={vinylMode}
                onClick={() => onSetVinylMode(true)}
                className={[
                  'rounded-full px-2.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap transition-all',
                  vinylMode ? 'apple-glass-segment-active text-white' : 'text-white/58 hover:text-white/90',
                ].join(' ')}
              >
                黑胶
              </button>
              <button
                type="button"
                aria-pressed={!vinylMode}
                onClick={() => onSetVinylMode(false)}
                className={[
                  'rounded-full px-2.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap transition-all',
                  !vinylMode ? 'apple-glass-segment-active text-white' : 'text-white/58 hover:text-white/90',
                ].join(' ')}
              >
                封面
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Center Stage: Fig 3/Fig 4 Turntable View OR Multi-Line Spatial Lyrics View */}
      {fullLyricsMode ? (
        <div
          className="relative z-10 flex min-h-0 flex-1 flex-col items-center gap-2 overflow-hidden px-4 landscape:flex-row landscape:gap-5 sm:flex-row sm:gap-6 sm:px-8"
        >
          <div className="flex shrink-0 items-center justify-center landscape:h-full landscape:w-[44%] sm:h-full sm:w-[44%]">
            <VinylTurntableCenter
              track={track}
              albumTitle={albumTitle || track?.album || ''}
              albumTracks={effectiveAlbumTracks}
              publishYear={publishYear}
              loadingTracks={albumLoading}
              dominantColor={dominantColor}
              isPlaying={isPlaying}
              vinylMode={vinylMode}
              showTracklist={sleeveTracksOpen}
              onToggleTracklist={() => setSleeveTracksOpen((v) => !v)}
              onTogglePlay={onTogglePlay}
              onSelectTrack={(item, list) => onSelectTrack?.(item, list)}
            />
          </div>
          <div className="flex min-h-0 w-full flex-1 items-stretch overflow-hidden landscape:h-full sm:h-full">
            <SpatialLyricsList
              rawLrc={rawLrc}
              currentTime={clampedTime}
              loading={lyricsLoading}
              onSeek={onSeek}
            />
          </div>
        </div>
      ) : (
        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-4">
          <VinylTurntableCenter
            track={track}
            albumTitle={albumTitle || track?.album || ''}
            albumTracks={effectiveAlbumTracks}
            publishYear={publishYear}
            loadingTracks={albumLoading}
            dominantColor={dominantColor}
            isPlaying={isPlaying}
            vinylMode={vinylMode}
            showTracklist={sleeveTracksOpen}
            onToggleTracklist={() => setSleeveTracksOpen((v) => !v)}
            onTogglePlay={onTogglePlay}
            onSelectTrack={(item, list) => onSelectTrack?.(item, list)}
          />

          {/* Centered single-line live lyric beneath turntable (matches Fig 3) */}
          <button
            type="button"
            aria-label="展开多行歌词"
            onClick={(e) => {
              e.stopPropagation();
              setFullLyricsMode(true);
            }}
            className="flex min-h-[26px] max-w-[80vw] cursor-pointer flex-col items-center rounded-lg px-2 py-0.5 text-center transition-opacity hover:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/50"
          >
            {activeLyricLine ? (
              <>
                <span className="max-w-full truncate text-[13px] font-medium tracking-wide text-white/84 drop-shadow-[0_1px_8px_rgba(0,0,0,0.55)]">
                  {activeLyricLine.text}
                </span>
                {activeLyricLine.translation && (
                  <span className="max-w-full truncate text-[10.5px] text-white/56">
                    {activeLyricLine.translation}
                  </span>
                )}
              </>
            ) : (
              <span className="text-[11.5px] tracking-wide text-white/48">
                {track ? `${track.title} · ${track.artist}` : 'SharkWave'}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Bottom Corner Icons + Morphing Center Timeline / Fig-2 Expanded Transport Capsule */}
      <footer
        onClick={(e) => e.stopPropagation()}
        className="hud-bottom-pad relative z-20 grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 pt-1 sm:gap-3"
      >
        {/* Bottom-left subtle quality / bookmark icon (auto-collapses on narrow portrait when dock expands) */}
        <div
          className={[
            'min-w-0 items-center gap-1.5 justify-self-start',
            dockExpanded ? 'hidden sm:flex' : 'flex',
          ].join(' ')}
        >
          <button
            type="button"
            aria-label="切换音质"
            title="点击切换播放音质"
            onClick={cycleQuality}
            className="apple-glass-pill flex h-8 items-center justify-center rounded-full px-2.5 text-[10px] font-semibold tracking-wide text-white/78 hover:text-white"
          >
            {getQualityBadge(quality)}
          </button>
          <button
            type="button"
            aria-label="收藏到书架"
            disabled={!track}
            onClick={() => track && onBookmarkTrack(track)}
            className={`apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-35 ${
              isBookmarked ? 'text-rose-300' : 'text-white/75 hover:text-white'
            }`}
          >
            <Bookmark
              className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`}
              strokeWidth={1.8}
            />
          </button>
        </div>

        {/* Bottom-center: Slim Fig-3 Timeline Pill OR Tap-Blank Expanded Fig-2 Transport Capsule */}
        <div
          className={[
            'flex justify-center justify-self-center',
            dockExpanded ? 'col-span-3 sm:col-span-1' : '',
          ].join(' ')}
        >
          {dockExpanded ? (
            <div
              data-testid="stage-expanded-dock"
              onPointerDown={keepDockAlive}
              onFocus={keepDockAlive}
              onKeyDown={keepDockAlive}
              className="apple-liquid-dock flex h-[48px] w-[min(92vw,460px)] sm:w-[clamp(312px,52vw,500px)] items-center justify-between gap-2 px-3.5"
            >
              <button
                type="button"
                aria-label="切换播放模式"
                onClick={onCyclePlayMode}
                className={[
                  'apple-dock-btn relative z-10 h-7 w-7',
                  playMode !== 'sequence' ? 'text-white' : 'text-white/64',
                ].join(' ')}
              >
                {playMode === 'loop-one' ? (
                  <Repeat1 className="h-3.5 w-3.5" strokeWidth={1.8} />
                ) : playMode === 'shuffle' ? (
                  <Shuffle className="h-3.5 w-3.5" strokeWidth={1.8} />
                ) : (
                  <Repeat className="h-3.5 w-3.5" strokeWidth={1.8} />
                )}
              </button>

              <div className="relative z-10 flex min-w-0 flex-1 items-center gap-2">
                <span className="h-8 w-8 shrink-0 overflow-hidden rounded-[6px] border border-white/18 bg-[#121318]">
                  {coverSrc ? (
                    <img src={coverSrc} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-white/45">
                      <Disc3 className="h-4 w-4" />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[11.5px] font-medium text-white/94">
                    {track?.title || 'SharkWave'}
                  </span>
                  <span className="block truncate text-[9.5px] text-white/55">
                    {track?.artist || ''}
                  </span>
                </span>
              </div>

              <div className="relative z-10 flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  aria-label="上一首"
                  onClick={onPrev}
                  className="apple-dock-btn h-8 w-8"
                >
                  <SkipBack className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
                </button>

                <button
                  type="button"
                  aria-label={isPlaying ? '暂停' : '播放'}
                  onClick={onTogglePlay}
                  className="apple-dock-btn h-8 w-8 bg-white/14 text-white hover:bg-white/24"
                >
                  {isPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
                  ) : (
                    <Play
                      className="h-3.5 w-3.5 translate-x-[0.5px] fill-current"
                      strokeWidth={1.6}
                    />
                  )}
                </button>

                <button
                  type="button"
                  aria-label="下一首"
                  onClick={onNext}
                  className="apple-dock-btn h-8 w-8"
                >
                  <SkipForward className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
                </button>

                <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-white/16" />

                <button
                  type="button"
                  aria-label="打开播放队列"
                  onClick={onOpenQueue}
                  className="apple-dock-btn h-7 w-7 text-white/72 hover:text-white"
                >
                  <ListMusic className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
              </div>

              {/* Interactive hairline timeline along bottom of expanded Fig-2 capsule */}
              <div className="absolute inset-x-6 bottom-[2px] z-10 flex items-center">
                <div className="pointer-events-none h-[2px] w-full overflow-hidden rounded-full bg-white/12">
                  <div
                    className="h-full w-full rounded-full bg-white/85"
                    style={{
                      transform: `scaleX(${(progressPct / 100).toFixed(4)})`,
                      transformOrigin: 'left center',
                      willChange: 'transform',
                    }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div
              data-testid="stage-minimal-timeline"
              className="apple-liquid-dock flex h-[32px] w-[clamp(204px,30vw,300px)] items-center gap-2 px-3"
            >
              <span className="relative z-10 w-8 shrink-0 text-right text-[9.5px] text-white/68 tabular-nums">
                {formatTime(clampedTime)}
              </span>

              <div className="relative z-10 flex flex-1 items-center">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 h-[2.5px] overflow-hidden rounded-full bg-white/20"
                >
                  <div
                    className="h-full w-full rounded-full bg-white/92 shadow-[0_0_6px_rgba(255,255,255,0.45)]"
                    style={{
                      transform: `scaleX(${(progressPct / 100).toFixed(4)})`,
                      transformOrigin: 'left center',
                      willChange: 'transform',
                    }}
                  />
                </div>
                <input
                  type="range"
                  aria-label="播放进度"
                  min={0}
                  max={safeDuration > 0 ? safeDuration : 1}
                  step={0.1}
                  value={safeDuration > 0 ? clampedTime : 0}
                  disabled={safeDuration <= 0}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  className="apple-scrub-range relative z-10 w-full disabled:opacity-40"
                />
              </div>

              <span className="relative z-10 w-8 shrink-0 text-left text-[9.5px] text-white/68 tabular-nums">
                {formatTime(safeDuration)}
              </span>
            </div>
          )}
        </div>

        {/* Bottom-right: Backdrop switcher, Audio Quality/DSP/Crossfade, Lyrics & Queue */}
        <div
          className={[
            'min-w-0 items-center gap-1.5 justify-self-end',
            dockExpanded ? 'hidden sm:flex' : 'flex',
          ].join(' ')}
        >
          {onToggleBackdropStyle && (
            <button
              type="button"
              data-testid="stage-backdrop-toggle"
              aria-label={backdropStyle === 'ripple' ? '切换流光背景' : '切换水波纹背景'}
              title={backdropStyle === 'ripple' ? '当前：水波纹背景（点击切回流光）' : '当前：流光背景（点击切换水波纹）'}
              aria-pressed={backdropStyle === 'ripple'}
              onClick={onToggleBackdropStyle}
              className={[
                'apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full',
                backdropStyle === 'ripple'
                  ? 'border-sky-300/45 bg-sky-500/22 text-sky-100'
                  : 'text-white/78 hover:text-white',
              ].join(' ')}
            >
              {backdropStyle === 'ripple' ? (
                <Waves className="h-3.5 w-3.5" strokeWidth={1.8} />
              ) : (
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} />
              )}
            </button>
          )}

          {onOpenAudioSettings && (
            <button
              type="button"
              data-testid="stage-audio-settings-btn"
              aria-label="音质与音效设置"
              title="音质、音效与淡入淡出"
              onClick={onOpenAudioSettings}
              className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/78 hover:text-white"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
          )}

          <button
            type="button"
            aria-label="切换多行歌词"
            aria-pressed={fullLyricsMode}
            onClick={() => setFullLyricsMode((v) => !v)}
            className={[
              'apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full',
              fullLyricsMode ? 'border-white/40 bg-white/22 text-white' : 'text-white/78 hover:text-white',
            ].join(' ')}
          >
            <FileText className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>

          <button
            type="button"
            aria-label="打开播放队列"
            onClick={onOpenQueue}
            className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/78 hover:text-white"
          >
            <ListMusic className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>
      </footer>
    </section>
  );
}
