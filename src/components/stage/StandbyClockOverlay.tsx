import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Disc3, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import {
  DEFAULT_ATMOSPHERE,
  deriveAtmosphereFromHex,
  extractAlbumAtmosphere,
  getCachedAlbumAtmosphere,
  hexWithAlpha,
  type AlbumAtmosphere,
} from '../../lib/albumAtmosphere';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { formatTime } from '../../lib/platformMeta';
import { usePlayerStore } from '../../store/usePlayerStore';
import type { Track } from '../../types/music';
import { AmbientVinylDisc } from './AmbientVinylDisc';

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
  onSeek?: (timeSec: number) => void;
}

const WEEKDAYS_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function SharkWaveWordmark() {
  return (
    <div
      aria-label="SharkWave"
      className="flex items-center gap-2.5 text-white/62 select-none"
    >
      <svg
        width="18"
        height="16"
        viewBox="0 0 18 16"
        fill="none"
        aria-hidden="true"
        className="shrink-0 opacity-85"
      >
        <rect x="1" y="6" width="1.8" height="4" rx="0.9" fill="currentColor" />
        <rect x="5" y="2.5" width="1.8" height="11" rx="0.9" fill="currentColor" />
        <rect x="9" y="1" width="1.8" height="14" rx="0.9" fill="currentColor" />
        <rect x="13" y="4.5" width="1.8" height="7" rx="0.9" fill="currentColor" />
      </svg>
      <span className="text-[10px] font-medium tracking-[0.34em] uppercase">
        SharkWave
      </span>
    </div>
  );
}

export function StandbyClockOverlay({
  open,
  track,
  dominantColor,
  isPlaying,
  onExit,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
}: StandbyClockOverlayProps) {
  const [now, setNow] = useState(() => new Date());
  const [exitVisible, setExitVisible] = useState(true);
  const [drift, setDrift] = useState({ x: 0, y: 0 });
  const hideTimerRef = useRef<number | null>(null);

  const currentTime = usePlayerStore((s) => (open ? s.currentTime : 0));
  const duration = usePlayerStore((s) => (open ? s.duration : 0));

  const artworkLarge = getOptimizedArtworkUrl(track?.artwork, 800);
  const artworkThumb = getOptimizedArtworkUrl(track?.artwork, 160);

  // Dual-layer artwork crossfade for smooth 950ms album transitions
  const [coverLayers, setCoverLayers] = useState<[string, string]>([artworkLarge, artworkLarge]);
  const [activeCoverIdx, setActiveCoverIdx] = useState<0 | 1>(0);
  const lastCoverRef = useRef<string>(artworkLarge);

  useEffect(() => {
    if (artworkLarge === lastCoverRef.current) return;
    lastCoverRef.current = artworkLarge;
    setActiveCoverIdx((prev) => {
      const next: 0 | 1 = prev === 0 ? 1 : 0;
      setCoverLayers((layers) => {
        const copy: [string, string] = [layers[0], layers[1]];
        copy[next] = artworkLarge;
        return copy;
      });
      return next;
    });
  }, [artworkLarge]);

  // Balanced 3-layer Dynamic Album Atmosphere (cached, non-blocking, graceful fallback)
  const [atmosphere, setAtmosphere] = useState<AlbumAtmosphere>(() => {
    if (!open) return DEFAULT_ATMOSPHERE;
    return getCachedAlbumAtmosphere(artworkLarge) ?? deriveAtmosphereFromHex(dominantColor);
  });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const immediate =
      getCachedAlbumAtmosphere(artworkLarge) ?? deriveAtmosphereFromHex(dominantColor);
    setAtmosphere(immediate);

    void extractAlbumAtmosphere(artworkLarge, dominantColor).then((resolved) => {
      if (!cancelled) setAtmosphere(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [artworkLarge, dominantColor, open]);

  // Clock tick + gentle OLED burn-in drift
  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    setExitVisible(true);
    const tick = window.setInterval(() => {
      const next = new Date();
      setNow(next);
      const mins = next.getMinutes();
      setDrift({
        x: Math.round(Math.sin(mins * 0.65) * 3),
        y: Math.round(Math.cos(mins * 0.5) * 2),
      });
    }, 1000);
    hideTimerRef.current = window.setTimeout(() => setExitVisible(false), 4500);
    return () => {
      window.clearInterval(tick);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [open]);

  if (!open) return null;

  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const dateLabel = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS_FULL[now.getDay()]}`;

  const safeDuration =
    Number.isFinite(duration) && duration > 0
      ? duration
      : Number.isFinite(track?.duration) && (track?.duration ?? 0) > 0
        ? (track?.duration ?? 0)
        : 0;
  const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
  const clampedTime = safeDuration > 0 ? Math.min(safeTime, safeDuration) : safeTime;
  const progressRatio = safeDuration > 0 ? Math.min(1, Math.max(0, clampedTime / safeDuration)) : 0;

  const wakeExitButton = () => {
    setExitVisible(true);
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setExitVisible(false), 4500);
  };

  const lockVars = {
    '--lock-accent': atmosphere.accent,
    '--lock-accent-glow': hexWithAlpha(atmosphere.accent, 0.42),
  } as CSSProperties;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="桌面摆件模式"
      data-testid="standby-clock-overlay"
      data-atmosphere-mono={atmosphere.isMonochrome ? 'true' : 'false'}
      onClick={wakeExitButton}
      onPointerMove={wakeExitButton}
      style={lockVars}
      className="fixed inset-0 z-[92] overflow-hidden bg-[#040406] text-[#f5f5f7] select-none"
    >
      {/* Layer 1: Dynamic Album Atmosphere low-saturation ambient glow on deep black */}
      <div
        aria-hidden="true"
        data-testid="lockscreen-ambient-layer"
        className="lockscreen-ambient-glow pointer-events-none absolute inset-[-6%]"
        style={{
          background: `
            radial-gradient(ellipse 58% 68% at 24% 52%, ${hexWithAlpha(atmosphere.ambient, 0.56)} 0%, rgba(4,4,6,0) 72%),
            radial-gradient(ellipse 54% 62% at 74% 48%, ${hexWithAlpha(atmosphere.sheen, 0.14)} 0%, rgba(4,4,6,0) 68%)
          `,
        }}
      />

      {/* Left (Landscape) / Upper-Middle (Portrait): Full-bleed crossfading Album Artwork */}
      <div
        aria-hidden="true"
        className="lockscreen-art-wrap pointer-events-none z-[2] overflow-hidden"
      >
        {[0, 1].map((idx) => {
          const src = coverLayers[idx];
          const isActive = activeCoverIdx === idx;
          return (
            <div
              key={idx}
              className="absolute inset-0 transition-opacity duration-[950ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ opacity: isActive ? 1 : 0 }}
            >
              {src ? (
                <img
                  src={src}
                  alt=""
                  draggable={false}
                  className="h-full w-full object-cover object-center opacity-[0.86] saturate-[0.88] contrast-[1.06]"
                />
              ) : (
                <div className="h-full w-full bg-[radial-gradient(circle_at_35%_55%,rgba(255,255,255,0.06)_0%,rgba(4,4,6,0)_70%)]" />
              )}
            </div>
          );
        })}
        {/* Soft obsidian edge vignette so artwork merges seamlessly into dark vinyl space & corner text stays legible */}
        <div
          className="absolute inset-0"
          style={{
            background: `
              linear-gradient(180deg, rgba(4,4,6,0.68) 0%, rgba(4,4,6,0.08) 26%, rgba(4,4,6,0.1) 66%, rgba(4,4,6,0.8) 100%),
              radial-gradient(ellipse 52% 28% at 14% 100%, rgba(4,4,6,0.82) 0%, rgba(4,4,6,0) 100%)
            `,
          }}
        />
      </div>

      {/* Layer 2: Giant Procedural Vinyl Disc with Album-Tinted Anisotropic Sheen */}
      <div className="lockscreen-vinyl-wrap pointer-events-none z-[5]">
        <AmbientVinylDisc
          isPlaying={isPlaying}
          sheenColor={atmosphere.sheen}
          isMonochrome={atmosphere.isMonochrome}
          className="h-full w-full"
        />
      </div>

      {/* Editorial UI Foreground Layer */}
      <div className="lockscreen-layout">
        {/* Top Row: subtle brand wordmark + auto-dimming exit pill */}
        <div className="relative z-30 flex items-center justify-between gap-4">
          <SharkWaveWordmark />
          <button
            type="button"
            data-testid="exit-standby-btn"
            aria-label="退出摆件模式"
            onClick={(e) => {
              e.stopPropagation();
              onExit();
            }}
            className={[
              'inline-flex h-7 items-center gap-1 rounded-full border border-white/14 bg-black/40 px-2.5 text-[10.5px] font-medium text-white/78 backdrop-blur-md transition-all duration-300 hover:border-white/28 hover:bg-black/65 hover:text-white',
              exitVisible ? 'opacity-100' : 'opacity-25 hover:opacity-100',
            ].join(' ')}
          >
            <X className="h-3 w-3" />
            <span>退出</span>
          </button>
        </div>

      {/* Asymmetric Editorial Center: Right stack in landscape, split top/bottom in portrait */}
      <div
        className="relative z-20 flex min-h-0 flex-1 flex-col justify-between transition-transform duration-1000 portrait:py-3 landscape:justify-center"
        style={{ transform: `translate3d(${drift.x}px, ${drift.y}px, 0)` }}
      >
          <div className="lockscreen-right-col">
            <div className="flex flex-col items-end portrait:items-center">
              <div
                data-testid="standby-clock-time"
                className="lockscreen-editorial-serif lockscreen-clock-digits text-white/94 tabular-nums drop-shadow-[0_4px_24px_rgba(0,0,0,0.55)]"
              >
                {hh}
                <span className="mx-[0.04em] opacity-72">:</span>
                {mm}
              </div>
              <p
                data-testid="standby-clock-date"
                className="lockscreen-editorial-serif lockscreen-date-line whitespace-nowrap text-white/56"
              >
                {dateLabel}
              </p>
            </div>

            {/* Landscape inline player sits gracefully beneath clock */}
            <div className="lockscreen-meta-wrap hidden landscape:block">
              <LockscreenPlayerBlock
                track={track}
                artworkThumb={artworkThumb}
                isPlaying={isPlaying}
                clampedTime={clampedTime}
                safeDuration={safeDuration}
                progressRatio={progressRatio}
                accentColor={atmosphere.accent}
                onPrev={onPrev}
                onTogglePlay={onTogglePlay}
                onNext={onNext}
                onSeek={onSeek}
              />
            </div>
          </div>

          {/* Portrait bottom player sits inside the dark vinyl recess */}
          <div className="mx-auto block w-full max-w-[340px] landscape:hidden">
            <LockscreenPlayerBlock
              track={track}
              artworkThumb={artworkThumb}
              isPlaying={isPlaying}
              clampedTime={clampedTime}
              safeDuration={safeDuration}
              progressRatio={progressRatio}
              accentColor={atmosphere.accent}
              onPrev={onPrev}
              onTogglePlay={onTogglePlay}
              onNext={onNext}
              onSeek={onSeek}
            />
          </div>
        </div>

        {/* Bottom-left editorial tagline matching reference */}
        <div className="relative z-20 flex items-center gap-3.5 portrait:justify-center">
          <span className="text-[8.5px] font-medium tracking-[0.3em] text-white/44 uppercase">
            Music · Makes Life Better
          </span>
          <span
            aria-hidden="true"
            className="hidden h-px w-24 bg-gradient-to-r from-white/28 to-transparent landscape:block"
          />
        </div>
      </div>
    </div>
  );
}

interface LockscreenPlayerBlockProps {
  track: Track | null;
  artworkThumb: string;
  isPlaying: boolean;
  clampedTime: number;
  safeDuration: number;
  progressRatio: number;
  accentColor: string;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onSeek?: (timeSec: number) => void;
}

function LockscreenPlayerBlock({
  track,
  artworkThumb,
  isPlaying,
  clampedTime,
  safeDuration,
  progressRatio,
  accentColor,
  onPrev,
  onTogglePlay,
  onNext,
  onSeek,
}: LockscreenPlayerBlockProps) {
  return (
    <div
      data-testid="lockscreen-player-block"
      onClick={(e) => e.stopPropagation()}
      className="flex w-full flex-col gap-3"
    >
      {/* Thumbnail | Hairline | Editorial Serif Title & Muted Artist */}
      <div className="flex items-center gap-3">
        <div className="h-[44px] w-[44px] shrink-0 overflow-hidden rounded-[3px] border border-white/14 bg-[#0d0e12]">
          {artworkThumb ? (
            <img
              src={artworkThumb}
              alt={track?.title || 'SharkWave'}
              draggable={false}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-white/32">
              <Disc3 className="h-5 w-5" strokeWidth={1.2} />
            </div>
          )}
        </div>
        <span aria-hidden="true" className="h-9 w-px shrink-0 bg-white/18" />
        <div className="min-w-0 flex-1 text-left">
          <p className="lockscreen-editorial-serif truncate text-[19px] leading-tight font-normal tracking-[0.02em] text-white/94">
            {track?.title || 'SharkWave'}
          </p>
          <p className="mt-0.5 truncate text-[11px] font-normal tracking-[0.04em] text-white/48">
            {track?.artist || '未在播放'}
          </p>
        </div>
      </div>

      {/* Layer 3: Hairline progress bar accented by Balanced album color + time */}
      <div className="flex items-center gap-3">
        <div className="relative flex flex-1 items-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 h-[1.5px] overflow-hidden rounded-full bg-white/18"
          >
            <div
              className="h-full w-full rounded-full transition-colors duration-[950ms]"
              style={{
                backgroundColor: accentColor,
                transform: `scaleX(${progressRatio.toFixed(4)})`,
                transformOrigin: 'left center',
              }}
            />
          </div>
          <input
            type="range"
            aria-label="锁屏播放进度"
            min={0}
            max={safeDuration > 0 ? safeDuration : 1}
            step={0.1}
            value={safeDuration > 0 ? clampedTime : 0}
            disabled={safeDuration <= 0 || !onSeek}
            onChange={(e) => onSeek?.(Number(e.target.value))}
            className="lockscreen-seek-range relative z-10 w-full disabled:cursor-default"
          />
        </div>
        <span className="shrink-0 text-[10px] tracking-[0.06em] text-white/50 tabular-nums">
          {formatTime(clampedTime)} / {formatTime(safeDuration)}
        </span>
      </div>

      {/* Minimal Transport Controls: Prev | Circular Ring Play/Pause | Next */}
      <div className="flex items-center justify-center gap-7 pt-0.5">
        <button
          type="button"
          aria-label="上一首"
          onClick={onPrev}
          className="flex h-8 w-8 items-center justify-center text-white/74 transition-all duration-200 hover:scale-105 hover:text-white active:scale-90"
        >
          <SkipBack className="h-4 w-4 fill-current" strokeWidth={1.6} />
        </button>

        <button
          type="button"
          aria-label={isPlaying ? '暂停' : '播放'}
          onClick={onTogglePlay}
          style={{
            borderColor: isPlaying
              ? hexWithAlpha(accentColor, 0.72)
              : 'rgba(255, 255, 255, 0.42)',
            boxShadow: isPlaying
              ? `0 0 18px ${hexWithAlpha(accentColor, 0.22)}`
              : 'none',
          }}
          className="flex h-[38px] w-[38px] items-center justify-center rounded-full border text-white/94 transition-all duration-300 hover:scale-105 hover:border-white/85 active:scale-92"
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
          className="flex h-8 w-8 items-center justify-center text-white/74 transition-all duration-200 hover:scale-105 hover:text-white active:scale-90"
        >
          <SkipForward className="h-4 w-4 fill-current" strokeWidth={1.6} />
        </button>
      </div>
    </div>
  );
}
