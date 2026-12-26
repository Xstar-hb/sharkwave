import { useRef } from 'react';
import {
  Bookmark,
  ChevronDown,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import {
  formatTime,
  getPlatformMeta,
  getQualityBadge,
  QUALITY_OPTIONS,
} from '../../lib/platformMeta';
import type { AudioQuality, PlayMode, Track } from '../../types/music';
import { AcrylicVinylDisc } from './AcrylicVinylDisc';
import { SpatialLyricsList } from './SpatialLyricsList';

interface FullScreenStageProps {
  open: boolean;
  track: Track | null;
  dominantColor: string;
  rawLrc?: string;
  lyricsLoading?: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playMode: PlayMode;
  quality: AudioQuality;
  vinylMode: boolean;
  isBookmarked: boolean;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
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
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onCyclePlayMode,
  onSeek,
  onSetVinylMode,
  onChangeQuality,
  onBookmarkTrack,
  onOpenQueue,
}: FullScreenStageProps) {
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  if (!open) {
    return null;
  }

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
  const clampedTime = safeDuration > 0 ? Math.min(safeTime, safeDuration) : safeTime;
  const progressPct =
    safeDuration > 0 ? Math.min(100, Math.max(0, (clampedTime / safeDuration) * 100)) : 0;

  const platformMeta = getPlatformMeta(track?.platform);

  const cycleQuality = () => {
    const idx = QUALITY_OPTIONS.findIndex((item) => item.id === quality);
    const next = QUALITY_OPTIONS[(idx + 1) % QUALITY_OPTIONS.length];
    onChangeQuality(next.id);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    const touch = e.touches[0];
    if (!touch) {
      return;
    }
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = e.changedTouches[0];
    if (!start || !touch) {
      return;
    }
    const deltaY = touch.clientY - start.y;
    const deltaX = touch.clientX - start.x;
    if (deltaY > 68 && deltaY > Math.abs(deltaX) * 1.4) {
      onClose();
    }
  };

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label="全屏歌词播放器"
      className="stage-reveal-up fixed inset-0 z-[60] flex flex-col overflow-hidden bg-[#060609] text-[#f5f5f7]"
    >
      {/* Calm cover-tinted liquid aurora fluid backdrop */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="acrylic-aurora-blob absolute -left-[16%] -top-[22%] h-[78vh] w-[78vw] rounded-full opacity-45 blur-[92px]"
          style={{
            background: `radial-gradient(circle, ${dominantColor || '#4a3d34'} 0%, rgba(16,18,28,0) 70%)`,
          }}
        />
        <div
          className="acrylic-aurora-blob absolute -bottom-[26%] -right-[12%] h-[72vh] w-[72vw] rounded-full opacity-32 blur-[96px]"
          style={{
            animationDelay: '-8s',
            background: `radial-gradient(circle, ${dominantColor || '#334155'} 0%, rgba(5,5,8,0) 72%)`,
          }}
        />
        <div className="absolute inset-0 bg-[#050508]/58" />
      </div>

      {/* Top collapse & controls bar (supports swipe-down gesture) */}
      <header
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="hud-top-pad relative z-20 flex shrink-0 items-center justify-between gap-3 pb-2"
      >
        <button
          type="button"
          aria-label="收起全屏歌词"
          onClick={onClose}
          className="apple-glass-pill flex h-9 items-center gap-1 rounded-full px-3 text-[12px] text-white/82 hover:text-white"
        >
          <ChevronDown className="h-4 w-4" strokeWidth={1.8} />
          <span className="hidden sm:inline">收起</span>
        </button>

        {/* Center minimal track / album label */}
        <div className="flex min-w-0 flex-1 flex-col items-center px-2 text-center leading-tight">
          <span className="max-w-full truncate text-[13px] font-semibold tracking-tight text-white/94">
            {track?.title || 'VinylStage'}
          </span>
          <span className="max-w-full truncate text-[11px] text-white/54">
            {track ? `${track.artist}${track.album ? ` · ${track.album}` : ''}` : '暂未选择曲目'}
          </span>
        </div>

        {/* Right mode toggle, quality selector & platform badge */}
        <div className="flex shrink-0 items-center gap-1.5">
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
                'rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-all',
                vinylMode
                  ? 'apple-glass-segment-active text-white'
                  : 'text-white/58 hover:text-white/90',
              ].join(' ')}
            >
              黑胶
            </button>
            <button
              type="button"
              aria-pressed={!vinylMode}
              onClick={() => onSetVinylMode(false)}
              className={[
                'rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-all',
                !vinylMode
                  ? 'apple-glass-segment-active text-white'
                  : 'text-white/58 hover:text-white/90',
              ].join(' ')}
            >
              封面
            </button>
          </div>

          <button
            type="button"
            aria-label="切换音质"
            title="点击切换播放音质"
            onClick={cycleQuality}
            className="apple-glass-chip hidden h-8 items-center rounded-full px-2.5 text-[10.5px] font-semibold tracking-wide text-white/82 sm:inline-flex"
          >
            {getQualityBadge(quality)}
          </button>

          {track && (
            <span
              className={[
                'hidden rounded-full border px-2.5 py-1 text-[10.5px] font-medium whitespace-nowrap md:inline-flex',
                platformMeta.className,
              ].join(' ')}
            >
              {platformMeta.shortLabel}
            </span>
          )}
        </div>
      </header>

      {/* Main split layout: side-by-side in landscape, clean vertical stack in portrait */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center gap-2 overflow-hidden px-4 landscape:flex-row landscape:gap-4 sm:flex-row sm:gap-6 sm:px-8">
        <div className="flex shrink-0 items-center justify-center py-2 landscape:h-full landscape:w-[44%] sm:h-full sm:w-[45%]">
          <AcrylicVinylDisc
            artwork={track?.artwork ?? ''}
            title={track?.title ?? ''}
            artist={track?.artist ?? ''}
            dominantColor={dominantColor}
            isPlaying={isPlaying}
            vinylMode={vinylMode}
            onTogglePlay={onTogglePlay}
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

      {/* Bottom Apple Liquid Glass playback control dock */}
      <footer className="hud-bottom-pad relative z-20 flex shrink-0 justify-center pt-1.5">
        <div className="apple-liquid-dock fullscreen-liquid-dock flex h-auto w-[min(94vw,680px)] flex-col gap-1.5 px-4 py-2 sm:flex-row sm:items-center sm:gap-4 sm:py-2">
          {/* Interactive scrub timeline */}
          <div className="relative z-10 flex min-w-0 flex-1 items-center gap-2.5">
            <span className="w-9 shrink-0 text-right text-[10.5px] text-white/62 tabular-nums">
              {formatTime(clampedTime)}
            </span>

            <div className="relative flex flex-1 items-center">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 h-[3px] overflow-hidden rounded-full bg-white/18"
              >
                <div
                  className="h-full rounded-full bg-white/90 shadow-[0_0_8px_rgba(255,255,255,0.45)]"
                  style={{ width: `${progressPct}%` }}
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

            <span className="w-9 shrink-0 text-[10.5px] text-white/62 tabular-nums">
              {formatTime(safeDuration)}
            </span>
          </div>

          {/* Transport, bookmark & queue cluster */}
          <div className="relative z-10 flex shrink-0 items-center justify-center gap-1">
            <button
              type="button"
              aria-label="切换播放模式"
              onClick={onCyclePlayMode}
              className={[
                'apple-dock-btn h-8 w-8',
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
              className="apple-dock-btn h-9 w-9 bg-white/14 text-white hover:bg-white/24"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-current" strokeWidth={1.6} />
              ) : (
                <Play className="h-4 w-4 translate-x-[1px] fill-current" strokeWidth={1.6} />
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

            <span aria-hidden="true" className="mx-1 h-4 w-px bg-white/14" />

            <button
              type="button"
              aria-label="收藏到书架"
              disabled={!track}
              onClick={() => track && onBookmarkTrack(track)}
              className={[
                'apple-dock-btn h-8 w-8 disabled:opacity-35',
                isBookmarked ? 'text-rose-300' : 'text-white/70',
              ].join(' ')}
            >
              <Bookmark
                className={['h-3.5 w-3.5', isBookmarked ? 'fill-current' : ''].join(' ')}
                strokeWidth={1.8}
              />
            </button>

            <button
              type="button"
              aria-label="打开播放队列"
              onClick={onOpenQueue}
              className="apple-dock-btn h-8 w-8 text-white/70 hover:text-white"
            >
              <ListMusic className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </footer>
    </section>
  );
}
