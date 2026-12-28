import { useEffect, useMemo, useRef, useState } from 'react';
import { Disc3, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { findActiveLyricIndex, parseLrc } from '../../lib/lrcParser';
import { usePlayerStore } from '../../store/usePlayerStore';
import type { Track } from '../../types/music';

interface StandbyClockOverlayProps {
  open: boolean;
  track: Track | null;
  dominantColor: string;
  rawLrc?: string;
  isPlaying: boolean;
  showTranslation?: boolean;
  lyricOffsetSec?: number;
  onExit: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function StandbyClockOverlay({
  open,
  track,
  dominantColor,
  rawLrc,
  isPlaying,
  showTranslation = true,
  lyricOffsetSec = 0,
  onExit,
  onTogglePlay,
  onPrev,
  onNext,
}: StandbyClockOverlayProps) {
  const [now, setNow] = useState(() => new Date());
  const [controlsVisible, setControlsVisible] = useState(true);
  const [drift, setDrift] = useState({ x: 0, y: 0 });
  const hideTimerRef = useRef<number | null>(null);
  const currentTime = usePlayerStore((s) => (open ? s.currentTime : 0));

  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    setControlsVisible(true);
    const tick = window.setInterval(() => {
      const next = new Date();
      setNow(next);
      // Gentle +/-4px burn-in protection drift every minute
      const mins = next.getMinutes();
      setDrift({
        x: Math.round(Math.sin(mins * 0.7) * 4),
        y: Math.round(Math.cos(mins * 0.5) * 3),
      });
    }, 1000);
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 4000);
    return () => {
      window.clearInterval(tick);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [open]);

  const lyricLines = useMemo(() => (rawLrc ? parseLrc(rawLrc) : []), [rawLrc]);
  const activeIdx = useMemo(
    () => findActiveLyricIndex(lyricLines, Math.max(0, currentTime + lyricOffsetSec)),
    [currentTime, lyricLines, lyricOffsetSec],
  );
  const activeLine = activeIdx >= 0 ? lyricLines[activeIdx] : lyricLines[0] ?? null;

  if (!open) return null;

  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS[now.getDay()]}`;
  const coverSrc = getOptimizedArtworkUrl(track?.artwork, 360);

  const handleToggleControls = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setControlsVisible((prev) => {
      const next = !prev;
      if (next) {
        hideTimerRef.current = window.setTimeout(() => {
          setControlsVisible(false);
        }, 4000);
      }
      return next;
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="桌面摆件模式"
      data-testid="standby-clock-overlay"
      onClick={handleToggleControls}
      className="fixed inset-0 z-[92] flex flex-col justify-between overflow-hidden bg-black text-[#f5f5f7] select-none"
    >
      {/* Ultra-subtle breathing album-color aura on OLED black */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-colors duration-1000"
        style={{
          background: `radial-gradient(circle at 72% 48%, ${dominantColor}2e 0%, rgba(0,0,0,0) 56%)`,
        }}
      />

      {/* Centered StandBy Landscape Split */}
      <div
        className="relative z-10 flex min-h-0 flex-1 items-center justify-center gap-8 px-8 transition-transform duration-1000 sm:gap-14 sm:px-14"
        style={{ transform: `translate3d(${drift.x}px, ${drift.y}px, 0)` }}
      >
        {/* Left: Apple-style large tabular clock */}
        <div className="flex flex-col items-start">
          <div
            data-testid="standby-clock-time"
            className="text-[76px] leading-[0.95] font-extralight tracking-[-0.04em] text-white/94 tabular-nums sm:text-[108px]"
          >
            {hh}
            <span className="mx-0.5 text-white/55">:</span>
            {mm}
          </div>
          <p className="mt-2.5 pl-1 text-[14px] font-medium tracking-[0.12em] text-white/52 sm:text-[16px]">
            {dateLabel}
          </p>
        </div>

        {/* Hairline divider */}
        <div aria-hidden="true" className="h-28 w-px bg-white/12 sm:h-36" />

        {/* Right: Spinning mini vinyl + track meta + single-line live lyric */}
        <div className="flex min-w-0 max-w-[300px] flex-col items-center text-center sm:max-w-[360px]">
          <div className="relative flex h-24 w-24 items-center justify-center rounded-full border border-white/15 bg-[#0e0f14] shadow-[0_14px_38px_rgba(0,0,0,0.85)] sm:h-28 sm:w-28">
            <div
              className="startup-vinyl-spin h-full w-full overflow-hidden rounded-full"
              style={{ animationPlayState: isPlaying ? 'running' : 'paused' }}
            >
              {coverSrc ? (
                <img
                  src={coverSrc}
                  alt={track?.title || 'SharkWave'}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-white/35">
                  <Disc3 className="h-10 w-10" strokeWidth={1.2} />
                </div>
              )}
            </div>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-5 w-5 rounded-full border border-white/25 bg-black/85"
            />
          </div>

          <p className="mt-3 max-w-full truncate text-[15px] font-semibold tracking-tight text-white/92">
            {track?.title || 'SharkWave'}
          </p>
          <p className="mt-0.5 max-w-full truncate text-[11.5px] text-white/52">
            {track?.artist || '未在播放'}
          </p>

          <div className="mt-3 min-h-[34px] max-w-full">
            {activeLine ? (
              <>
                <p className="truncate text-[12.5px] font-medium text-white/82">
                  {activeLine.text}
                </p>
                {showTranslation && activeLine.translation && (
                  <p className="mt-0.5 truncate text-[10.5px] text-white/46">
                    {activeLine.translation}
                  </p>
                )}
              </>
            ) : (
              <p className="text-[11px] text-white/34">轻触屏幕显示控制栏</p>
            )}
          </div>
        </div>
      </div>

      {/* Tap-to-reveal minimal controls */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={[
          'relative z-20 flex items-center justify-center gap-3 pb-5 transition-all duration-300',
          controlsVisible
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-3 opacity-0',
        ].join(' ')}
      >
        <div className="apple-glass-pill flex items-center gap-1 rounded-full px-2.5 py-1.5">
          <button
            type="button"
            aria-label="上一首"
            onClick={onPrev}
            className="apple-dock-btn h-8 w-8 text-white/82 hover:text-white"
          >
            <SkipBack className="h-3.5 w-3.5 fill-current" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? '暂停' : '播放'}
            onClick={onTogglePlay}
            className="apple-dock-btn h-8 w-8 bg-white/15 text-white hover:bg-white/25"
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
            onClick={onNext}
            className="apple-dock-btn h-8 w-8 text-white/82 hover:text-white"
          >
            <SkipForward className="h-3.5 w-3.5 fill-current" />
          </button>
        </div>

        <button
          type="button"
          data-testid="exit-standby-btn"
          onClick={onExit}
          className="apple-glass-pill inline-flex h-[42px] items-center gap-1.5 rounded-full px-4 text-[12px] font-medium text-white/88 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
          <span>退出摆件模式</span>
        </button>
      </div>
    </div>
  );
}
