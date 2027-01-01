import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Clock,
  Disc3,
  FileText,
  Heart,
  Home,
  LayoutGrid,
  ListMusic,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
} from 'lucide-react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { findActiveLyricIndex, parseLrc } from '../../lib/lrcParser';
import { formatTime, getQualityBadge } from '../../lib/platformMeta';
import { useDecodedArtwork } from '../../lib/useDecodedArtwork';
import { usePlayerStore, type SleepTimerMode } from '../../store/usePlayerStore';
import type {
  AudioQuality,
  PlayMode,
  StageBackdropStyle,
  StagePlayerTheme,
  Track,
} from '../../types/music';
import { FluidRippleBackdrop } from '../stage/FluidRippleBackdrop';
import { SpatialLyricsList } from './SpatialLyricsList';
import { VinylTurntableCenter } from './VinylTurntableCenter';

interface FullScreenStageProps {
  stageRef?: React.Ref<HTMLElement>;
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
  playerTheme?: StagePlayerTheme;
  audioFxActive?: boolean;
  showLyricTranslation?: boolean;
  lyricOffsetSec?: number;
  sleepTimerMode?: SleepTimerMode;
  sleepTimerRemainLabel?: string | null;
  onToggleLyricTranslation?: () => void;
  onAdjustLyricOffset?: (deltaSec: number) => void;
  onResetLyricOffset?: () => void;
  onOpenStandby?: () => void;
  onChangeBackdropStyle?: (style: StageBackdropStyle) => void;
  onChangePlayerTheme?: (theme: StagePlayerTheme) => void;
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
  onBookmarkTrack: (track: Track) => void;
  onOpenQueue: () => void;
}

export function FullScreenStage({
  stageRef,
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
  playerTheme = 'classic',
  audioFxActive = false,
  showLyricTranslation = true,
  lyricOffsetSec = 0,
  sleepTimerMode = 'off',
  sleepTimerRemainLabel = null,
  onToggleLyricTranslation,
  onAdjustLyricOffset,
  onResetLyricOffset,
  onOpenStandby,
  onChangeBackdropStyle,
  onChangePlayerTheme,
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
  onBookmarkTrack,
  onOpenQueue,
}: FullScreenStageProps) {
  const [sleeveTracksOpen, setSleeveTracksOpen] = useState(false);
  const [fullLyricsMode, setFullLyricsMode] = useState(false);
  const [dockExpanded, setDockExpanded] = useState(false);
  const [appearanceMenuOpen, setAppearanceMenuOpen] = useState(false);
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
      setAppearanceMenuOpen(false);
      if (dockAutoCollapseRef.current !== null) {
        window.clearTimeout(dockAutoCollapseRef.current);
        dockAutoCollapseRef.current = null;
      }
    } else if (initialTracklistOpen) {
      setSleeveTracksOpen(true);
      setFullLyricsMode(false);
    }
  }, [initialTracklistOpen, open]);

  // Dismiss appearance submenu on Escape before stage-level Escape closes the player
  useEffect(() => {
    if (!open || !appearanceMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setAppearanceMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [appearanceMenuOpen, open]);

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
    () => findActiveLyricIndex(lyricLines, Math.max(0, clampedTime + lyricOffsetSec)),
    [clampedTime, lyricLines, lyricOffsetSec],
  );
  const activeLyricLine =
    activeLyricIdx >= 0 ? lyricLines[activeLyricIdx] : lyricLines[0] ?? null;

  const decodedCoverSrc = useDecodedArtwork(track?.artwork, false);
  if (!open) {
    return null;
  }

  const effectiveAlbumTracks =
    albumTracks.length > 0 ? albumTracks : track ? [track] : [];
  const progressPct =
    safeDuration > 0 ? Math.min(100, Math.max(0, (clampedTime / safeDuration) * 100)) : 0;
  const coverSrc = decodedCoverSrc || getOptimizedArtworkUrl(track?.artwork, 300);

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
    if (appearanceMenuOpen) {
      setAppearanceMenuOpen(false);
      return;
    }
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

  const isWalnut = playerTheme === 'walnut';

  return (
    <section
      ref={stageRef}
      role="dialog"
      aria-modal="true"
      aria-label="黑胶沉浸播放器"
      data-testid="vinyl-fullscreen-stage"
      data-stage-theme={playerTheme}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onClick={handleBlankSpaceClick}
      style={{ isolation: 'isolate' }}
      className={[
        'fixed inset-0 z-[60] flex flex-col overflow-hidden bg-[#06080b] text-[#f5f5f7]',
        isWalnut ? 'stage-theme-walnut' : '',
      ].join(' ')}
    >
      <FluidRippleBackdrop
        dominantColor={dominantColor}
        artwork={coverSrc}
        isPlaying={isPlaying}
        backdropStyle={backdropStyle}
      />

      {/* Top-left 3 Vinyl circular shortcuts: Back, Album Wall, Home */}
      <header
        onClick={(e) => {
          e.stopPropagation();
          setAppearanceMenuOpen(false);
        }}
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

        <div className="flex items-center gap-1.5">
          {fullLyricsMode && (
            <div
              data-testid="lyric-micro-toolbar"
              className="apple-glass-pill flex h-8 items-center gap-0.5 rounded-full px-1.5 text-[10px]"
            >
              <button
                type="button"
                aria-label="切换歌词翻译"
                aria-pressed={showLyricTranslation}
                onClick={() => onToggleLyricTranslation?.()}
                className={[
                  'rounded-full px-2 py-0.5 font-semibold transition-colors',
                  showLyricTranslation ? 'bg-white/22 text-white' : 'text-white/50 hover:text-white',
                ].join(' ')}
              >
                译
              </button>
              <span aria-hidden="true" className="mx-0.5 h-3 w-px bg-white/14" />
              <button
                type="button"
                aria-label="歌词提前 0.5 秒"
                onClick={() => onAdjustLyricOffset?.(-0.5)}
                className="rounded-full px-1.5 py-0.5 text-white/70 hover:bg-white/10 hover:text-white"
              >
                -0.5s
              </button>
              <button
                type="button"
                aria-label="重置歌词时间偏移"
                onClick={() => onResetLyricOffset?.()}
                className="min-w-[34px] rounded-full px-1 py-0.5 text-center font-medium text-white/85 tabular-nums hover:bg-white/10"
              >
                {lyricOffsetSec > 0 ? `+${lyricOffsetSec.toFixed(1)}` : lyricOffsetSec.toFixed(1)}s
              </button>
              <button
                type="button"
                aria-label="歌词延后 0.5 秒"
                onClick={() => onAdjustLyricOffset?.(0.5)}
                className="rounded-full px-1.5 py-0.5 text-white/70 hover:bg-white/10 hover:text-white"
              >
                +0.5s
              </button>
            </div>
          )}

          {onOpenStandby && (
            <button
              type="button"
              data-testid="stage-standby-btn"
              aria-label="进入桌面摆件模式"
              title="桌面摆件模式"
              onClick={onOpenStandby}
              className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/78 hover:text-white"
            >
              <Clock className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
          )}
        </div>
      </header>

      {/* Center Stage: Turntable View OR Multi-Line Spatial Lyrics View */}
      {fullLyricsMode ? (
        <div
          className="relative z-10 flex min-h-0 flex-1 flex-col items-center gap-2 overflow-hidden px-4 landscape:flex-row landscape:gap-5 sm:flex-row sm:gap-6 sm:px-8"
          style={{ transform: 'translate3d(0, 0, 0)' }}
        >
          <div className="flex shrink-0 items-center justify-center landscape:h-full landscape:w-[46%] sm:h-full sm:w-[46%]">
            <VinylTurntableCenter
              track={track}
              albumTitle={albumTitle || track?.album || ''}
              albumTracks={effectiveAlbumTracks}
              publishYear={publishYear}
              loadingTracks={albumLoading}
              dominantColor={dominantColor}
              isPlaying={isPlaying}
              vinylMode={vinylMode}
              playerTheme={playerTheme}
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
              showTranslation={showLyricTranslation}
              lyricOffsetSec={lyricOffsetSec}
              onSeek={onSeek}
            />
          </div>
        </div>
      ) : (
        <div
          className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-3.5 px-4"
          style={{ transform: 'translate3d(0, 0, 0)' }}
        >
          <VinylTurntableCenter
            track={track}
            albumTitle={albumTitle || track?.album || ''}
            albumTracks={effectiveAlbumTracks}
            publishYear={publishYear}
            loadingTracks={albumLoading}
            dominantColor={dominantColor}
            isPlaying={isPlaying}
            vinylMode={vinylMode}
            playerTheme={playerTheme}
            showTracklist={sleeveTracksOpen}
            onToggleTracklist={() => setSleeveTracksOpen((v) => !v)}
            onTogglePlay={onTogglePlay}
            onSelectTrack={(item, list) => onSelectTrack?.(item, list)}
          />

          {/* Centered single-line live lyric beneath turntable */}
          <button
            type="button"
            data-stage-caption=""
            aria-label="展开多行歌词"
            onClick={(e) => {
              e.stopPropagation();
              setAppearanceMenuOpen(false);
              setFullLyricsMode(true);
            }}
            className="flex min-h-[26px] max-w-[80vw] cursor-pointer flex-col items-center rounded-lg px-2 py-0.5 text-center transition-opacity hover:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/50"
          >
            {activeLyricLine ? (
              <>
                <span className="max-w-full truncate text-[13px] font-medium tracking-wide text-white/84 drop-shadow-[0_1px_8px_rgba(0,0,0,0.55)]">
                  {activeLyricLine.text}
                </span>
                {showLyricTranslation && activeLyricLine.translation && (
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

      {/* Bottom Corner Controls + Morphing Center Timeline / Expanded Transport Capsule */}
      <footer
        onClick={(e) => e.stopPropagation()}
        style={{ transform: 'translate3d(0, 0, 0)', willChange: 'transform' }}
        className="hud-bottom-pad relative z-20 grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 pt-1 sm:gap-3"
      >
        {/* Bottom-left: Unified Audio Quality / EQ / DSP / Crossfade button + Bookmark */}
        <div
          className={[
            'min-w-0 items-center gap-1.5 justify-self-start',
            dockExpanded ? 'hidden sm:flex' : 'flex',
          ].join(' ')}
        >
          <button
            type="button"
            data-testid="stage-audio-settings-btn"
            aria-label="音质与音效设置"
            title="音质、音效与淡入淡出"
            onClick={() => {
              setAppearanceMenuOpen(false);
              onOpenAudioSettings?.();
            }}
            className="apple-glass-pill relative flex h-8 items-center justify-center gap-1.5 rounded-full px-3 text-[10px] font-semibold tracking-wide text-white/82 hover:text-white"
          >
            <span>{getQualityBadge(quality)}</span>
            {audioFxActive && (
              <span
                aria-hidden="true"
                data-testid="stage-audio-fx-dot"
                className={[
                  'h-1.5 w-1.5 rounded-full shadow-[0_0_6px_rgba(251,191,36,0.75)]',
                  isWalnut ? 'bg-amber-300' : 'bg-sky-300',
                ].join(' ')}
              />
            )}
          </button>
          <button
            type="button"
            data-testid="stage-favorite-btn"
            aria-label={isBookmarked ? '取消收藏' : '收藏到我喜欢的音乐'}
            aria-pressed={isBookmarked}
            title={isBookmarked ? '取消收藏' : '收藏到我喜欢的音乐'}
            disabled={!track}
            onClick={() => {
              setAppearanceMenuOpen(false);
              if (track) onBookmarkTrack(track);
            }}
            className={`apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-35 ${
              isBookmarked ? 'text-rose-400' : 'text-white/75 hover:text-white'
            }`}
          >
            <Heart
              className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`}
              strokeWidth={1.8}
            />
          </button>
          {sleepTimerMode !== 'off' && (
            <button
              type="button"
              data-testid="stage-sleep-timer-badge"
              aria-label="查看睡眠定时"
              onClick={() => {
                setAppearanceMenuOpen(false);
                onOpenAudioSettings?.();
              }}
              className="apple-glass-pill flex h-8 items-center gap-1 rounded-full px-2.5 text-[10px] font-medium text-amber-200 tabular-nums"
            >
              <Moon className="h-3 w-3" strokeWidth={1.8} />
              <span>{sleepTimerMode === 'end-of-album' ? '本专' : sleepTimerRemainLabel || '定时'}</span>
            </button>
          )}
        </div>

        {/* Bottom-center: Slim Timeline Pill OR Tap-Blank Expanded Transport Capsule */}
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
              className="apple-liquid-dock stage-dock-expanded flex items-center justify-between gap-1.5 px-2.5"
            >
              <button
                type="button"
                aria-label="切换播放模式"
                onClick={onCyclePlayMode}
                className={[
                  'apple-dock-btn relative z-10 h-6 w-6',
                  playMode !== 'sequence' ? 'text-white' : 'text-white/64',
                ].join(' ')}
              >
                {playMode === 'loop-one' ? (
                  <Repeat1 className="h-3 w-3" strokeWidth={1.8} />
                ) : playMode === 'shuffle' ? (
                  <Shuffle className="h-3 w-3" strokeWidth={1.8} />
                ) : (
                  <Repeat className="h-3 w-3" strokeWidth={1.8} />
                )}
              </button>

              <div className="relative z-10 flex min-w-0 flex-1 items-center gap-1.5">
                <span className="h-6 w-6 shrink-0 overflow-hidden rounded-[5px] border border-white/18 bg-[#121318]">
                  {coverSrc ? (
                    <img src={coverSrc} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-white/45">
                      <Disc3 className="h-3.5 w-3.5" />
                    </span>
                  )}
                </span>
                <span className="min-w-0 max-w-[84px] sm:max-w-[102px] flex-1 leading-tight">
                  <span className="block truncate text-[10.5px] font-medium text-white/94">
                    {track?.title || 'SharkWave'}
                  </span>
                  <span className="block truncate text-[8.5px] text-white/52">
                    {track?.artist || ''}
                  </span>
                </span>
              </div>

              <div className="relative z-10 flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  aria-label="上一首"
                  onClick={onPrev}
                  className="apple-dock-btn h-6.5 w-6.5"
                >
                  <SkipBack className="h-3 w-3 fill-current" strokeWidth={1.8} />
                </button>

                <button
                  type="button"
                  aria-label={isPlaying ? '暂停' : '播放'}
                  onClick={onTogglePlay}
                  className="apple-dock-btn h-7 w-7 bg-white/14 text-white hover:bg-white/24"
                >
                  {isPlaying ? (
                    <Pause className="h-3 w-3 fill-current" strokeWidth={1.6} />
                  ) : (
                    <Play
                      className="h-3 w-3 translate-x-[0.5px] fill-current"
                      strokeWidth={1.6}
                    />
                  )}
                </button>

                <button
                  type="button"
                  aria-label="下一首"
                  onClick={onNext}
                  className="apple-dock-btn h-6.5 w-6.5"
                >
                  <SkipForward className="h-3 w-3 fill-current" strokeWidth={1.8} />
                </button>

                <span aria-hidden="true" className="mx-0.5 h-3 w-px bg-white/16" />

                <button
                  type="button"
                  aria-label="打开播放队列"
                  onClick={onOpenQueue}
                  className="apple-dock-btn h-6 w-6 text-white/72 hover:text-white"
                >
                  <ListMusic className="h-3 w-3" strokeWidth={1.8} />
                </button>
              </div>

              {/* GPU scaleX hairline timeline along bottom of expanded capsule */}
              <div className="absolute inset-x-5 bottom-[1.5px] z-10 flex items-center">
                <div className="pointer-events-none h-[1.5px] w-full overflow-hidden rounded-full bg-white/12">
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
              className="apple-liquid-dock apple-liquid-dock--island stage-dock-timeline flex items-center gap-1.5 px-2.5"
            >
              <span className="relative z-10 shrink-0 text-right text-[8.5px] font-medium text-white/72 tabular-nums">
                {formatTime(clampedTime)}
              </span>

              <div className="relative z-10 flex min-w-[44px] flex-1 items-center">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 h-[2px] overflow-hidden rounded-full bg-white/20"
                >
                  <div
                    className="h-full w-full rounded-full bg-white/92 shadow-[0_0_5px_rgba(255,255,255,0.42)]"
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
                  className="apple-scrub-range apple-scrub-range--slim relative z-10 w-full disabled:opacity-40"
                />
              </div>

              <span className="relative z-10 shrink-0 text-left text-[8.5px] font-medium text-white/56 tabular-nums">
                {formatTime(safeDuration)}
              </span>
            </div>
          )}
        </div>

        {/* Bottom-right: Appearance submenu (Backdrop + Player Theme + Disc Mode), Lyrics & Queue */}
        <div
          className={[
            'relative min-w-0 items-center gap-1.5 justify-self-end',
            dockExpanded ? 'hidden sm:flex' : 'flex',
          ].join(' ')}
        >
          <div
            role="menu"
            aria-label="外观与场景设置"
            aria-hidden={!appearanceMenuOpen}
            data-testid="stage-appearance-menu"
            data-state={appearanceMenuOpen ? 'open' : 'closed'}
            onClick={(e) => e.stopPropagation()}
            className="apple-glass-panel apple-popover-origin-br absolute right-0 bottom-full z-40 mb-2.5 flex w-[196px] flex-col gap-1.5 rounded-[15px] p-2 text-left"
          >
            {/* 播放背景 */}
            <div className="flex flex-col gap-1.5">
              <span className="px-0.5 text-[10px] font-medium tracking-wider text-white/55">
                播放背景
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-[11px] bg-white/[0.06] p-0.5">
                <button
                  type="button"
                  tabIndex={appearanceMenuOpen ? 0 : -1}
                  aria-pressed={backdropStyle === 'ambient'}
                  onClick={() => onChangeBackdropStyle?.('ambient')}
                  className={[
                    'rounded-[9px] py-1.5 text-[11px] font-medium transition-all duration-200 active:scale-95',
                    backdropStyle === 'ambient'
                      ? 'apple-glass-segment-active text-white'
                      : 'text-white/58 hover:text-white/90',
                  ].join(' ')}
                >
                  流光氛围
                </button>
                <button
                  type="button"
                  tabIndex={appearanceMenuOpen ? 0 : -1}
                  aria-pressed={backdropStyle === 'ripple'}
                  onClick={() => onChangeBackdropStyle?.('ripple')}
                  className={[
                    'rounded-[9px] py-1.5 text-[11px] font-medium transition-all duration-200 active:scale-95',
                    backdropStyle === 'ripple'
                      ? 'apple-glass-segment-active text-white'
                      : 'text-white/58 hover:text-white/90',
                  ].join(' ')}
                >
                  专辑水波纹
                </button>
              </div>
            </div>

            {/* 唱机质感 */}
            <div className="flex flex-col gap-1.5">
              <span className="px-0.5 text-[10px] font-medium tracking-wider text-white/55">
                唱机质感
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-[11px] bg-white/[0.06] p-0.5">
                <button
                  type="button"
                  tabIndex={appearanceMenuOpen ? 0 : -1}
                  aria-pressed={playerTheme === 'classic'}
                  onClick={() => onChangePlayerTheme?.('classic')}
                  className={[
                    'rounded-[9px] py-1.5 text-[11px] font-medium transition-all duration-200 active:scale-95',
                    playerTheme === 'classic'
                      ? 'apple-glass-segment-active text-white'
                      : 'text-white/58 hover:text-white/90',
                  ].join(' ')}
                >
                  经典黑胶
                </button>
                <button
                  type="button"
                  tabIndex={appearanceMenuOpen ? 0 : -1}
                  aria-pressed={playerTheme === 'walnut'}
                  onClick={() => onChangePlayerTheme?.('walnut')}
                  className={[
                    'rounded-[9px] py-1.5 text-[11px] font-medium transition-all duration-200 active:scale-95',
                    playerTheme === 'walnut'
                      ? 'border border-amber-200/35 bg-gradient-to-b from-[#7a4526]/90 to-[#4a2613]/95 text-amber-50 shadow-sm'
                      : 'text-white/58 hover:text-white/90',
                  ].join(' ')}
                >
                  胡桃木唱机
                </button>
              </div>
            </div>

            {/* 唱片模式 */}
            <div className="flex flex-col gap-1.5">
              <span className="px-0.5 text-[10px] font-medium tracking-wider text-white/55">
                唱片模式
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-[11px] bg-white/[0.06] p-0.5">
                <button
                  type="button"
                  tabIndex={appearanceMenuOpen ? 0 : -1}
                  aria-pressed={vinylMode}
                  onClick={() => onSetVinylMode(true)}
                  className={[
                    'rounded-[9px] py-1.5 text-[11px] font-medium transition-all duration-200 active:scale-95',
                    vinylMode
                      ? 'apple-glass-segment-active text-white'
                      : 'text-white/58 hover:text-white/90',
                  ].join(' ')}
                >
                  黑胶唱片
                </button>
                <button
                  type="button"
                  tabIndex={appearanceMenuOpen ? 0 : -1}
                  aria-pressed={!vinylMode}
                  onClick={() => onSetVinylMode(false)}
                  className={[
                    'rounded-[9px] py-1.5 text-[11px] font-medium transition-all duration-200 active:scale-95',
                    !vinylMode
                      ? 'apple-glass-segment-active text-white'
                      : 'text-white/58 hover:text-white/90',
                  ].join(' ')}
                >
                  纯专辑封面
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            data-testid="stage-appearance-menu-btn"
            aria-label="背景与播放器外观设置"
            title="背景、唱机质感与显示模式"
            aria-expanded={appearanceMenuOpen}
            aria-haspopup="menu"
            onClick={() => setAppearanceMenuOpen((v) => !v)}
            className={[
              'apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full',
              appearanceMenuOpen
                ? isWalnut
                  ? 'border-amber-200/50 bg-amber-500/22 text-amber-100'
                  : 'border-white/40 bg-white/22 text-white'
                : 'text-white/78 hover:text-white',
            ].join(' ')}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>

          <button
            type="button"
            aria-label="切换多行歌词"
            aria-pressed={fullLyricsMode}
            onClick={() => {
              setAppearanceMenuOpen(false);
              setFullLyricsMode((v) => !v);
            }}
            className={[
              'apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full',
              fullLyricsMode ? 'border-white/40 bg-white/22 text-white' : 'text-white/78 hover:text-white',
            ].join(' ')}
          >
            <FileText className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>

          <button
            type="button"
            data-testid="stage-queue-trigger"
            aria-label="打开播放队列"
            onClick={() => {
              setAppearanceMenuOpen(false);
              onOpenQueue();
            }}
            className="apple-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white/78 hover:text-white"
          >
            <ListMusic className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>
      </footer>
    </section>
  );
}
