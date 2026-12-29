import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Disc3, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import {
  DEFAULT_ATMOSPHERE,
  deriveAtmosphereFromHex,
  extractAlbumAtmosphere,
  getCachedAlbumAtmosphere,
  hexWithAlpha,
  type AlbumAtmosphere,
} from '../../lib/albumAtmosphere';
import { getCachedArtworkDominantColor } from '../../lib/artworkColor';
import { fetchCorsFreeArtworkDataUrl } from '../../lib/artworkPixels';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { findActiveLyricIndex, parseLrc } from '../../lib/lrcParser';
import { formatTime } from '../../lib/platformMeta';
import { useDecodedArtwork } from '../../lib/useDecodedArtwork';
import { paintAlbumCloudAttachment } from '../../lib/vinylCloudAttachment';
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
const EXIT_AUTO_HIDE_MS = 5000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function SharkWaveWordmark() {
  return (
    <div aria-label="SharkWave" className="flex h-7 items-center select-none">
      <span className="text-[12px] font-semibold tracking-[0.22em] text-white/84">
        SharkWave
      </span>
    </div>
  );
}

/**
 * Isolated leaf live lyrics slot inside the StandBy player block.
 * Subscribes strictly to the integer `activeLyricIndex` so it ONLY re-renders
 * when the lyric line advances (every ~3-6s), preserving zero-flicker GPU stability.
 */
const LockscreenLiveLyrics = memo(function LockscreenLiveLyrics({
  track,
  rawLrc,
  showTranslation = true,
  lyricOffsetSec = 0,
}: {
  track: Track | null;
  rawLrc?: string;
  showTranslation?: boolean;
  lyricOffsetSec?: number;
}) {
  const lyricLines = useMemo(() => (rawLrc ? parseLrc(rawLrc) : []), [rawLrc]);

  const activeIndex = usePlayerStore((s) =>
    lyricLines.length > 0
      ? findActiveLyricIndex(lyricLines, Math.max(0, s.currentTime + lyricOffsetSec))
      : -1,
  );

  if (lyricLines.length === 0) {
    const fallbackLabel = track
      ? `${track.title}${track.artist ? ` · ${track.artist}` : ''}`
      : 'SharkWave';
    return (
      <div
        data-testid="standby-live-lyrics"
        className="flex min-h-[34px] flex-col justify-center py-0.5 text-left"
      >
        <p
          data-testid="standby-lyric-fallback"
          className="truncate text-[11.5px] tracking-[0.03em] text-white/48"
        >
          {fallbackLabel}
        </p>
      </div>
    );
  }

  const effectiveIdx = activeIndex >= 0 ? activeIndex : 0;
  const prevLine = effectiveIdx > 0 ? lyricLines[effectiveIdx - 1] : null;
  const activeLine = lyricLines[effectiveIdx] ?? null;
  const nextLine =
    effectiveIdx + 1 < lyricLines.length ? lyricLines[effectiveIdx + 1] : null;
  const secondaryText =
    showTranslation && activeLine?.translation
      ? activeLine.translation
      : nextLine?.text || '';

  return (
    <div
      data-testid="standby-live-lyrics"
      className="flex min-h-[40px] flex-col justify-center gap-0.5 py-0.5 text-left"
    >
      {prevLine && (
        <p className="truncate text-[10px] leading-snug tracking-[0.02em] text-white/32">
          {prevLine.text}
        </p>
      )}
      {activeLine && (
        <p
          key={activeLine.time}
          data-testid="standby-active-lyric"
          className="truncate text-[12.5px] leading-snug font-medium tracking-[0.02em] text-white/92 transition-opacity duration-300"
        >
          {activeLine.text}
        </p>
      )}
      {secondaryText && (
        <p className="truncate text-[10.5px] leading-snug tracking-[0.02em] text-white/46">
          {secondaryText}
        </p>
      )}
    </div>
  );
});

/**
 * Isolated leaf progress row: subscribes to `currentTime` on its own so the parent
 * Lock Screen, Clock, Artwork, Cloud Bridge, and Vinyl Disc NEVER re-render on audio ticks.
 */
const LockscreenProgressRow = memo(function LockscreenProgressRow({
  fallbackTrackDuration,
  accentColor,
  onSeek,
}: {
  fallbackTrackDuration: number;
  accentColor: string;
  onSeek?: (timeSec: number) => void;
}) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const storeDuration = usePlayerStore((s) => s.duration);

  const safeDuration =
    Number.isFinite(storeDuration) && storeDuration > 0
      ? storeDuration
      : fallbackTrackDuration > 0
        ? fallbackTrackDuration
        : 0;
  const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
  const clampedTime = safeDuration > 0 ? Math.min(safeTime, safeDuration) : safeTime;
  const progressRatio = safeDuration > 0 ? Math.min(1, Math.max(0, clampedTime / safeDuration)) : 0;

  return (
    <div className="flex items-center gap-3">
      <div className="relative flex flex-1 items-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 h-[1.5px] overflow-hidden rounded-full bg-white/20"
        >
          <div
            className="h-full w-full rounded-full transition-colors duration-[950ms]"
            style={{
              backgroundColor: accentColor,
              transform: `scaleX(${progressRatio.toFixed(4)})`,
              transformOrigin: 'left center',
              willChange: 'transform',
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
      <span className="shrink-0 text-[10px] tracking-[0.06em] text-white/54 tabular-nums">
        {formatTime(clampedTime)} / {formatTime(safeDuration)}
      </span>
    </div>
  );
});

/**
 * Cloud-shaped album attachment layered OVER the vinyl's left/upper grooves (`z-[8]`).
 * Loads a CORS-clean image when needed and composites 5-octave FBM cloud wisps onto Canvas.
 */
const LockscreenAlbumCloudBridge = memo(function LockscreenAlbumCloudBridge({
  artworkUrl,
  atmosphere,
}: {
  artworkUrl: string;
  atmosphere: AlbumAtmosphere;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPortrait, setIsPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsPortrait(window.innerHeight > window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;

    const paintWithImg = (img: HTMLImageElement | null) => {
      if (cancelled || !canvasRef.current) return;
      try {
        paintAlbumCloudAttachment(canvasRef.current, img, atmosphere, isPortrait);
      } catch {
        // jsdom canvas stub safe ignore
      }
    };

    if (!artworkUrl || typeof Image === 'undefined') {
      paintWithImg(null);
      return;
    }

    const loadImg = (src: string, useCors: boolean) =>
      new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        if (useCors) img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      });

    void (async () => {
      const sampleUrl = getOptimizedArtworkUrl(artworkUrl, 300);
      if (sampleUrl.startsWith('data:') || sampleUrl.startsWith('blob:')) {
        const img = await loadImg(sampleUrl, false);
        paintWithImg(img);
        return;
      }
      let img = await loadImg(sampleUrl, true);
      if (!img && !cancelled) {
        const dataUrl = await fetchCorsFreeArtworkDataUrl(artworkUrl, 300);
        if (dataUrl && !cancelled) {
          img = await loadImg(dataUrl, false);
        }
      }
      paintWithImg(img);
    })();

    return () => {
      cancelled = true;
    };
  }, [artworkUrl, atmosphere, isPortrait]);

  return (
    <div
      aria-hidden="true"
      data-testid="lockscreen-cloud-bridge"
      className="lockscreen-cloud-wrap pointer-events-none z-[8]"
    >
      <canvas ref={canvasRef} className="lockscreen-cloud-drift h-full w-full" />
    </div>
  );
});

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
  onSeek,
}: StandbyClockOverlayProps) {
  const [now, setNow] = useState(() => new Date());
  const [exitVisible, setExitVisible] = useState(true);
  const [drift, setDrift] = useState({ x: 0, y: 0 });
  const hideTimerRef = useRef<number | null>(null);

  const rawArtwork = track?.artwork?.trim() || '';
  const artworkHero = useDecodedArtwork(rawArtwork, true);
  const artworkThumb = useDecodedArtwork(rawArtwork, false);

  const [coverLayers, setCoverLayers] = useState<[string, string]>([artworkHero, artworkHero]);
  const [activeCoverIdx, setActiveCoverIdx] = useState<0 | 1>(0);
  const lastCoverRef = useRef<string>(artworkHero);

  useEffect(() => {
    if (!artworkHero || artworkHero === lastCoverRef.current) return;
    const prevWasEmpty = !lastCoverRef.current;
    lastCoverRef.current = artworkHero;
    if (prevWasEmpty) {
      setCoverLayers([artworkHero, artworkHero]);
      setActiveCoverIdx(0);
      return;
    }
    setActiveCoverIdx((prev) => {
      const next: 0 | 1 = prev === 0 ? 1 : 0;
      setCoverLayers((layers) => {
        const copy: [string, string] = [layers[0], layers[1]];
        copy[next] = artworkHero;
        return copy;
      });
      return next;
    });
  }, [artworkHero]);

  const resolveInitialAtmosphere = (): AlbumAtmosphere => {
    if (!open) return DEFAULT_ATMOSPHERE;
    if (!rawArtwork) return deriveAtmosphereFromHex(dominantColor);
    const cachedAtm = getCachedAlbumAtmosphere(rawArtwork);
    if (cachedAtm) return cachedAtm;
    const cachedRealHex = getCachedArtworkDominantColor(rawArtwork);
    if (cachedRealHex) return deriveAtmosphereFromHex(cachedRealHex);
    if (rawArtwork.startsWith('data:')) return deriveAtmosphereFromHex(dominantColor);
    return DEFAULT_ATMOSPHERE;
  };

  const [atmosphere, setAtmosphere] = useState<AlbumAtmosphere>(resolveInitialAtmosphere);

  useEffect(() => {
    if (!open) return;
    if (!rawArtwork) {
      setAtmosphere(deriveAtmosphereFromHex(dominantColor));
      return;
    }
    let cancelled = false;
    const cached = getCachedAlbumAtmosphere(rawArtwork);
    if (cached) {
      setAtmosphere(cached);
      return;
    }
    const verifiedHex = getCachedArtworkDominantColor(rawArtwork);
    if (verifiedHex) {
      setAtmosphere(deriveAtmosphereFromHex(verifiedHex));
    } else if (rawArtwork.startsWith('data:')) {
      setAtmosphere(deriveAtmosphereFromHex(dominantColor));
    }

    void extractAlbumAtmosphere(rawArtwork, verifiedHex ?? undefined).then((resolved) => {
      if (!cancelled) setAtmosphere(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [dominantColor, open, rawArtwork]);

  const scheduleExitAutoHide = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setExitVisible(false);
    }, EXIT_AUTO_HIDE_MS);
  }, []);

  const wakeExitButton = useCallback(() => {
    setExitVisible(true);
    scheduleExitAutoHide();
  }, [scheduleExitAutoHide]);

  // Minute-granularity clock check + 5s exit capsule auto-hide lifecycle
  useEffect(() => {
    if (!open) return;
    const initial = new Date();
    setNow(initial);
    setExitVisible(true);
    let lastMinuteKey = `${initial.getHours()}:${initial.getMinutes()}`;

    const tick = window.setInterval(() => {
      const next = new Date();
      const key = `${next.getHours()}:${next.getMinutes()}`;
      if (key !== lastMinuteKey) {
        lastMinuteKey = key;
        setNow(next);
        const mins = next.getMinutes();
        setDrift({
          x: Math.round(Math.sin(mins * 0.65) * 2),
          y: Math.round(Math.cos(mins * 0.5) * 2),
        });
      }
    }, 1000);

    scheduleExitAutoHide();
    return () => {
      window.clearInterval(tick);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [open, scheduleExitAutoHide]);

  if (!open) return null;

  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const dateLabel = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS_FULL[now.getDay()]}`;
  const fallbackDuration =
    Number.isFinite(track?.duration) && (track?.duration ?? 0) > 0 ? (track?.duration ?? 0) : 0;

  const lockVars = {
    '--lock-accent': atmosphere.accent,
    '--lock-accent-glow': hexWithAlpha(atmosphere.accent, 0.45),
  } as CSSProperties;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="桌面摆件模式"
      data-testid="standby-clock-overlay"
      data-atmosphere-mono={atmosphere.isMonochrome ? 'true' : 'false'}
      onPointerDownCapture={wakeExitButton}
      onClick={wakeExitButton}
      style={lockVars}
      className="fixed inset-0 z-[92] overflow-hidden bg-[#040406] text-[#f5f5f7] select-none"
    >
      {/* Layer 1: Album-colored ambient aura across both the artwork side and vinyl horizon */}
      <div
        aria-hidden="true"
        data-testid="lockscreen-ambient-layer"
        className="lockscreen-ambient-glow pointer-events-none absolute inset-[-6%]"
        style={{
          background: `
            radial-gradient(ellipse 62% 74% at 24% 50%, ${hexWithAlpha(atmosphere.ambient, 0.72)} 0%, rgba(4,4,6,0) 74%),
            radial-gradient(ellipse 56% 66% at 68% 48%, ${hexWithAlpha(atmosphere.sheen, 0.22)} 0%, rgba(4,4,6,0) 70%)
          `,
        }}
      />

      {/* Left Album Artwork overlapping deep under the vinyl */}
      <div aria-hidden="true" className="lockscreen-art-wrap pointer-events-none z-[2] overflow-hidden">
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
                  className="h-full w-full object-cover object-center opacity-[0.88] contrast-[1.04]"
                />
              ) : (
                <div className="h-full w-full bg-[radial-gradient(circle_at_35%_55%,rgba(255,255,255,0.06)_0%,rgba(4,4,6,0)_70%)]" />
              )}
            </div>
          );
        })}
        <div className="lockscreen-art-fade absolute inset-0" />
      </div>

      {/* Layer 2: Giant Album-Tinted Procedural Vinyl Disc overlapping the album cover */}
      <div className="lockscreen-vinyl-wrap pointer-events-none z-[5]">
        <AmbientVinylDisc
          isPlaying={isPlaying}
          atmosphere={atmosphere}
          className="h-full w-full"
        />
      </div>

      {/* Layer 2.5: Cloud-shaped album & vapour wisps clinging OVER the vinyl's overlapping grooves */}
      <LockscreenAlbumCloudBridge artworkUrl={rawArtwork} atmosphere={atmosphere} />

      {/* Layer 3: Single GPU-isolated Editorial Foreground (zero duplicate player blocks, zero flicker) */}
      <div
        className="lockscreen-layout"
        style={{ transform: 'translate3d(0, 0, 0)', backfaceVisibility: 'hidden' }}
      >
        <div className="relative z-30 flex shrink-0 items-center justify-between gap-4">
          <SharkWaveWordmark />
          <button
            type="button"
            data-testid="exit-standby-btn"
            data-visible={exitVisible ? 'true' : 'false'}
            aria-label="退出摆件模式"
            aria-hidden={!exitVisible}
            tabIndex={exitVisible ? 0 : -1}
            onClick={(e) => {
              e.stopPropagation();
              if (!exitVisible) return;
              onExit();
            }}
            className={[
              'standby-exit-capsule inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[10.5px] font-medium text-white/88',
              exitVisible
                ? 'pointer-events-auto translate-y-0 scale-100 opacity-100'
                : 'pointer-events-none -translate-y-0.5 scale-[0.86] opacity-0',
            ].join(' ')}
          >
            <X className="h-3 w-3 opacity-85" strokeWidth={2} />
            <span>退出</span>
          </button>
        </div>

        {/* Unified responsive editorial stage: single Clock + single Player block (with live lyrics) */}
        <div
          className="lockscreen-stage-body"
          style={{ transform: `translate3d(${drift.x}px, ${drift.y}px, 0)` }}
        >
          <div className="lockscreen-clock-block">
            <div
              data-testid="standby-clock-time"
              className="lockscreen-editorial-serif lockscreen-clock-digits text-white/95 tabular-nums drop-shadow-[0_4px_24px_rgba(0,0,0,0.65)]"
            >
              {hh}
              <span className="mx-[0.04em] opacity-72">:</span>
              {mm}
            </div>
            <p
              data-testid="standby-clock-date"
              className="lockscreen-editorial-serif lockscreen-date-line whitespace-nowrap text-white/58"
            >
              {dateLabel}
            </p>
          </div>

          <div
            data-testid="lockscreen-player-block"
            onClick={(e) => e.stopPropagation()}
            className="lockscreen-player-wrap"
          >
            {/* Thumbnail | Hairline | Editorial Serif Title & Muted Artist */}
            <div className="flex items-center gap-3">
              <div className="h-[40px] w-[40px] shrink-0 overflow-hidden rounded-[5px] border border-white/16 bg-[#0d0e12] shadow-[0_6px_18px_rgba(0,0,0,0.55)]">
                {artworkThumb ? (
                  <img
                    src={artworkThumb}
                    alt={track?.title || 'SharkWave'}
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-white/36">
                    <Disc3 className="h-5 w-5" strokeWidth={1.2} />
                  </div>
                )}
              </div>
              <span aria-hidden="true" className="h-7.5 w-px shrink-0 bg-white/20" />
              <div className="min-w-0 flex-1 text-left">
                <p className="lockscreen-editorial-serif truncate text-[16.5px] leading-tight font-normal tracking-[0.02em] text-white/95">
                  {track?.title || 'SharkWave'}
                </p>
                <p className="mt-0.5 truncate text-[10.5px] font-normal tracking-[0.04em] text-white/54">
                  {track?.artist || '未在播放'}
                </p>
              </div>
            </div>

            <LockscreenLiveLyrics
              track={track}
              rawLrc={rawLrc}
              showTranslation={showTranslation}
              lyricOffsetSec={lyricOffsetSec}
            />

            <LockscreenProgressRow
              fallbackTrackDuration={fallbackDuration}
              accentColor={atmosphere.accent}
              onSeek={onSeek}
            />

            {/* Minimal Transport Controls: Prev | Circular Ring Play/Pause | Next */}
            <div className="flex items-center justify-center gap-6 pt-0.5">
              <button
                type="button"
                aria-label="上一首"
                onClick={onPrev}
                className="flex h-8 w-8 items-center justify-center text-white/78 transition-transform duration-200 hover:scale-105 hover:text-white active:scale-90"
              >
                <SkipBack className="h-4 w-4 fill-current" strokeWidth={1.6} />
              </button>

              <button
                type="button"
                aria-label={isPlaying ? '暂停' : '播放'}
                onClick={onTogglePlay}
                style={{
                  borderColor: isPlaying
                    ? hexWithAlpha(atmosphere.accent, 0.78)
                    : 'rgba(255, 255, 255, 0.45)',
                  boxShadow: isPlaying
                    ? `0 0 18px ${hexWithAlpha(atmosphere.accent, 0.28)}`
                    : 'none',
                }}
                className="flex h-[34px] w-[34px] items-center justify-center rounded-full border bg-black/35 text-white/95 transition-transform duration-200 hover:scale-105 active:scale-92"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
                ) : (
                  <Play className="h-3.5 w-3.5 translate-x-[1px] fill-current" strokeWidth={1.6} />
                )}
              </button>

              <button
                type="button"
                aria-label="下一首"
                onClick={onNext}
                className="flex h-8 w-8 items-center justify-center text-white/78 transition-transform duration-200 hover:scale-105 hover:text-white active:scale-90"
              >
                <SkipForward className="h-4 w-4 fill-current" strokeWidth={1.6} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
