import { useListEntrance } from '../../lib/useListEntrance';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Disc3, Play, Shuffle } from 'lucide-react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import { COLOR_BUCKETS, computePaletteRingMarkers } from '../../lib/colorPalette';
import type { AlbumCard, ColorBucketId } from '../../types/music';

interface PaletteRadioViewProps {
  cards: AlbumCard[];
  allCards?: AlbumCard[];
  activeColor: ColorBucketId;
  currentCardId: string | null;
  isPlaying: boolean;
  onSelectColor: (color: ColorBucketId) => void;
  onPlayCard: (card: AlbumCard) => void;
  onPlayAllColorCards: (cards: AlbumCard[]) => void;
  onHapticTick?: () => void;
}

const BUCKET_META: Record<
  ColorBucketId,
  { title: string; tagline: string; angleDeg: number; tintHex: string }
> = {
  all: {
    title: '全彩漫游',
    tagline: '全色系氛围电台',
    angleDeg: 35,
    tintHex: '#D97706',
  },
  crimson: {
    title: '绯红律动',
    tagline: '热烈张力，脉搏明晰',
    angleDeg: 350,
    tintHex: '#C8324B',
  },
  amber: {
    title: '琥珀暖光',
    tagline: '落日胶片与醇厚原声',
    angleDeg: 42,
    tintHex: '#D97706',
  },
  emerald: {
    title: '翠林秘境',
    tagline: '清透自然，微风弦音',
    angleDeg: 145,
    tintHex: '#16A36E',
  },
  ocean: {
    title: '深海蓝调',
    tagline: '静谧辽阔夜间潮汐',
    angleDeg: 205,
    tintHex: '#0E78A8',
  },
  violet: {
    title: '紫罗兰梦',
    tagline: '霓虹折射与慢板合成',
    angleDeg: 275,
    tintHex: '#7C3AED',
  },
  obsidian: {
    title: '极夜黑白',
    tagline: '克制沉静深夜独白',
    angleDeg: 315,
    tintHex: '#475569',
  },
};

const WHEEL_ORDER: Array<Exclude<ColorBucketId, 'all'>> = [
  'crimson',
  'amber',
  'emerald',
  'ocean',
  'violet',
  'obsidian',
];

export function angleDegToColorBucket(deg: number): Exclude<ColorBucketId, 'all'> {
  const norm = ((deg % 360) + 360) % 360;
  if (norm >= 335 || norm < 25) return 'crimson';
  if (norm < 95) return 'amber';
  if (norm < 175) return 'emerald';
  if (norm < 245) return 'ocean';
  if (norm < 305) return 'violet';
  return 'obsidian';
}

export function PaletteRadioView({
  cards,
  allCards,
  activeColor,
  currentCardId,
  isPlaying,
  onSelectColor,
  onPlayCard,
  onPlayAllColorCards,
  onHapticTick,
}: PaletteRadioViewProps) {
  const paletteEntrance = useListEntrance('PaletteRadioView-palette');
  const meta = BUCKET_META[activeColor] ?? BUCKET_META.all;
  const densitySource = allCards ?? cards;
  const { markers: ringMarkers, bucketCounts } = useMemo(
    () => computePaletteRingMarkers(densitySource),
    [densitySource],
  );
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const lastBucketRef = useRef<ColorBucketId>(activeColor);
  const [dragAngleDeg, setDragAngleDeg] = useState<number | null>(null);

  const effectiveAngleDeg = dragAngleDeg ?? meta.angleDeg;
  const rad = ((effectiveAngleDeg - 90) * Math.PI) / 180;
  const dotX = 50 + Math.cos(rad) * 41;
  const dotY = 50 + Math.sin(rad) * 41;

  const updateFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const el = wheelRef.current;
      if (!el || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
        return;
      }
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      if (Math.hypot(dx, dy) < 6) {
        return;
      }
      const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360;
      setDragAngleDeg(deg);

      const picked = angleDegToColorBucket(deg);
      if (picked !== lastBucketRef.current) {
        lastBucketRef.current = picked;
        onSelectColor(picked);
        onHapticTick?.();
      }
    },
    [onHapticTick, onSelectColor],
  );

  const handleWheelPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (draggingRef.current || (e.button !== 0 && e.pointerType === 'mouse')) return;
      draggingRef.current = true;
      activePointerIdRef.current = Number.isFinite(e.pointerId) ? e.pointerId : null;
      lastBucketRef.current = activeColor;
      if (typeof e.currentTarget.setPointerCapture === 'function' && Number.isFinite(e.pointerId)) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events in unit tests
        }
      }
      updateFromClientPoint(e.clientX, e.clientY);
    },
    [activeColor, updateFromClientPoint],
  );

  const handleWheelPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      if (
        activePointerIdRef.current !== null &&
        Number.isFinite(e.pointerId) &&
        e.pointerId !== activePointerIdRef.current
      ) {
        return;
      }
      updateFromClientPoint(e.clientX, e.clientY);
    },
    [updateFromClientPoint],
  );

  const handleWheelPointerUp = useCallback((e?: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    if (
      e &&
      activePointerIdRef.current !== null &&
      Number.isFinite(e.pointerId) &&
      e.pointerId !== activePointerIdRef.current
    ) {
      return;
    }
    draggingRef.current = false;
    activePointerIdRef.current = null;
    setDragAngleDeg(null);
  }, []);

  const handleRandomColor = () => {
    const candidates = WHEEL_ORDER.filter((id) => id !== activeColor);
    const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? 'crimson';
    lastBucketRef.current = pick;
    onSelectColor(pick);
    onHapticTick?.();
  };

  return (
    <section
      data-testid="palette-radio-view"
      aria-label="黑胶色盘电台"
      className="relative z-10 h-full w-full overflow-hidden px-4 pt-[66px] pb-[58px] sm:px-7 sm:pt-[76px] sm:pb-[66px]"
    >
      <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-3 min-[560px]:flex-row min-[560px]:items-stretch min-[560px]:gap-4">
        {/* Compact Top-Left Color-Wheel Panel (Plan A: Minimal Symmetric Console) */}
        <aside
          data-testid="palette-wheel-panel"
          className="glass-scroll relative flex max-h-full shrink-0 flex-col justify-between gap-2 overflow-y-auto rounded-[20px] border border-white/14 px-2.5 py-2 shadow-[0_18px_44px_-14px_rgba(0,0,0,0.78)] backdrop-blur-2xl min-[560px]:w-[224px] min-[560px]:self-start lg:w-[244px] lg:p-2.5"
          style={{
            background: `linear-gradient(155deg, ${meta.tintHex}28 0%, rgba(16, 16, 22, 0.86) 62%, rgba(10, 10, 14, 0.94) 100%)`,
          }}
        >
          {/* Compact wheel + de-duplicated metadata row */}
          <div className="flex items-center gap-2.5">
            {/* Interactive 360-degree draggable/slidable hue wheel */}
            <div
              ref={wheelRef}
              role="slider"
              tabIndex={0}
              aria-label="滑动或点击色轮切换色调"
              aria-valuemin={0}
              aria-valuemax={360}
              aria-valuenow={Math.round(effectiveAngleDeg)}
              aria-valuetext={meta.title}
              data-testid="palette-color-wheel"
              onPointerDown={handleWheelPointerDown}
              onPointerMove={handleWheelPointerMove}
              onPointerUp={handleWheelPointerUp}
              onPointerCancel={handleWheelPointerUp}
              onLostPointerCapture={handleWheelPointerUp}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  e.stopPropagation();
                  const curIdx = WHEEL_ORDER.indexOf(
                    activeColor === 'all' ? 'crimson' : activeColor,
                  );
                  const next = WHEEL_ORDER[(curIdx + 1) % WHEEL_ORDER.length];
                  lastBucketRef.current = next;
                  onSelectColor(next);
                  onHapticTick?.();
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  e.stopPropagation();
                  const curIdx = WHEEL_ORDER.indexOf(
                    activeColor === 'all' ? 'crimson' : activeColor,
                  );
                  const prev =
                    WHEEL_ORDER[(curIdx - 1 + WHEEL_ORDER.length) % WHEEL_ORDER.length];
                  lastBucketRef.current = prev;
                  onSelectColor(prev);
                  onHapticTick?.();
                }
              }}
              className="relative flex h-[96px] w-[96px] shrink-0 touch-none select-none cursor-grab items-center justify-center rounded-full shadow-[0_10px_24px_rgba(0,0,0,0.55)] active:cursor-grabbing lg:h-[104px] lg:w-[104px]"
              style={{
                background:
                  'conic-gradient(from 0deg, #E11D48 0deg, #F59E0B 65deg, #10B981 145deg, #0EA5E9 215deg, #8B5CF6 285deg, #475569 325deg, #E11D48 360deg)',
              }}
            >
              {/* Concentration markers sitting strictly inside the 32%..50% colored band */}
              {ringMarkers.map((marker) => {
                const mRad = ((marker.angleDeg - 90) * Math.PI) / 180;
                const dotRadii =
                  marker.dotCount === 3
                    ? [36.5, 41.5, 46]
                    : marker.dotCount === 2
                      ? [38.5, 44.5]
                      : [41.5];
                return dotRadii.map((rPct, dIdx) => {
                  const mx = 50 + Math.cos(mRad) * rPct;
                  const my = 50 + Math.sin(mRad) * rPct;
                  const dotSize = dIdx === 0 ? 3.2 + marker.density * 2.0 : 2.5 + marker.density * 1.2;
                  return (
                    <span
                      key={`${marker.sector}-${dIdx}`}
                      aria-hidden="true"
                      data-testid="palette-density-dot"
                      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/35"
                      style={{
                        left: `${mx.toFixed(2)}%`,
                        top: `${my.toFixed(2)}%`,
                        width: `${dotSize.toFixed(1)}px`,
                        height: `${dotSize.toFixed(1)}px`,
                        backgroundColor: 'rgba(255, 255, 255, 0.94)',
                        opacity: +(0.52 + marker.density * 0.44).toFixed(2),
                        boxShadow: `0 0 6px ${marker.color}`,
                      }}
                    />
                  );
                });
              })}

              {/* Clickable wheel center hub: clean count + one-tap reset to 'all' */}
              <button
                type="button"
                data-testid="palette-wheel-reset-btn"
                aria-label="重置为全彩漫游"
                aria-pressed={activeColor === 'all'}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  lastBucketRef.current = 'all';
                  onSelectColor('all');
                  onHapticTick?.();
                }}
                className="relative z-10 flex h-[62%] w-[62%] cursor-pointer flex-col items-center justify-center rounded-full border border-white/16 bg-[#111117]/95 px-1 text-center shadow-inner transition-transform hover:scale-[1.03] active:scale-[0.95]"
              >
                <span className="text-[16px] leading-none font-bold tracking-tight text-white tabular-nums">
                  {cards.length}
                </span>
                <span className="mt-1 text-[8px] font-medium tracking-wide text-white/56">
                  {activeColor === 'all' ? '张 · 全彩' : '点击复原'}
                </span>
              </button>

              {/* Luminous draggable ring thumb */}
              <span
                aria-hidden="true"
                data-testid="palette-wheel-thumb"
                className="pointer-events-none absolute z-20 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/45 shadow-[0_0_12px_rgba(255,255,255,0.95)]"
                style={{ left: `${dotX}%`, top: `${dotY}%` }}
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <p className="text-[9.5px] tracking-wide text-white/50">滑动色轮切色</p>
                {activeColor !== 'all' && (
                  <button
                    type="button"
                    aria-pressed={false}
                    onClick={() => {
                      lastBucketRef.current = 'all';
                      onSelectColor('all');
                      onHapticTick?.();
                    }}
                    className="rounded-full border border-white/15 bg-white/8 px-1.5 py-0 text-[8.5px] font-medium text-white/75 transition-colors hover:bg-white/16 hover:text-white"
                  >
                    全部
                  </button>
                )}
              </div>
              <h2 className="mt-0.5 truncate text-[14.5px] font-bold tracking-tight text-white">
                {meta.title}
              </h2>
              <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-white/58">
                {meta.tagline}
              </p>
            </div>
          </div>

          {/* Symmetric 2x3 chromatic hue grid (no orphan trailing row) */}
          <div
            role="group"
            aria-label="色盘筛选"
            data-testid="palette-bucket-grid"
            className="grid grid-cols-2 gap-1.5"
          >
            {COLOR_BUCKETS.filter(
              (bucket): bucket is typeof bucket & { id: Exclude<ColorBucketId, 'all'> } =>
                bucket.id !== 'all',
            ).map((bucket) => {
              const isActive = activeColor === bucket.id;
              const count = bucketCounts[bucket.id] ?? 0;
              return (
                <button
                  key={bucket.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => {
                    lastBucketRef.current = bucket.id;
                    onSelectColor(bucket.id);
                    onHapticTick?.();
                  }}
                  className={[
                    'apple-glass-chip flex items-center justify-between gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium whitespace-nowrap transition-all active:scale-96',
                    isActive
                      ? 'border-white/42 bg-white/22 text-white shadow-sm'
                      : 'text-white/72 hover:text-white',
                  ].join(' ')}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-full ring-1 ring-white/30"
                      style={{ background: bucket.swatch }}
                    />
                    <span className="truncate">{bucket.label}</span>
                  </span>
                  <span className="shrink-0 text-[9px] text-white/48 tabular-nums">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Symmetric 2-column actions harmonized with active palette hue (no harsh white block) */}
          <div data-testid="palette-action-grid" className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={cards.length === 0}
              onClick={() => onPlayAllColorCards(cards)}
              style={{
                background: `linear-gradient(180deg, ${meta.tintHex}5c 0%, ${meta.tintHex}2a 100%)`,
                borderColor: `${meta.tintHex}85`,
                boxShadow: `inset 0 1px 0 rgba(255,255,255,0.32), 0 8px 18px -8px ${meta.tintHex}70`,
              }}
              className="apple-glass-chip inline-flex h-7.5 w-full items-center justify-center gap-1 rounded-full border px-2 text-[10px] font-semibold whitespace-nowrap text-white/95 transition-all duration-200 hover:brightness-110 active:scale-95 disabled:opacity-45"
            >
              <Play className="h-2.5 w-2.5 shrink-0 fill-current" />
              <span>播放同色系</span>
            </button>
            <button
              type="button"
              onClick={handleRandomColor}
              className="apple-glass-chip inline-flex h-7.5 w-full items-center justify-center gap-1 rounded-full px-2 text-[10px] font-medium whitespace-nowrap text-white/86 hover:text-white"
            >
              <Shuffle className="h-2.5 w-2.5 shrink-0" />
              <span>随机色系</span>
            </button>
          </div>
        </aside>

        {/* Right Side: Immediately Visible Same-Hue Albums Grid */}
        <div className="glass-scroll flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
          <div className="flex items-center gap-2 px-0.5">
            <h3 className="text-[12px] font-semibold text-white/88">同色系唱片</h3>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/60 tabular-nums">
              {cards.length}
            </span>
          </div>

          {cards.length === 0 ? (
            <div className="apple-glass-pill rounded-2xl px-5 py-6 text-center text-[12px] text-white/55">
              该色系下暂无唱片，可滑动左上角色轮切换其他色调。
            </div>
          ) : (
            <div ref={paletteEntrance} className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-5">
              {cards.map((card) => {
                const isCurr = currentCardId === card.id && isPlaying;
                const thumbSrc = getOptimizedArtworkUrl(card.artwork, 300);
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => onPlayCard(card)}
                    className="group flex flex-col gap-1.5 rounded-[12px] border border-white/10 bg-white/[0.04] p-1.5 text-left transition-all duration-250 hover:-translate-y-0.5 hover:border-white/24 hover:bg-white/[0.08]"
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-[8px] bg-[#101116]">
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt={card.title}
                          draggable={false}
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-400 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-white/35">
                          <Disc3 className="h-7 w-7" strokeWidth={1.3} />
                        </div>
                      )}
                      <span
                        className={[
                          'absolute right-1.5 bottom-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white backdrop-blur-sm transition-opacity',
                          isCurr ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
                        ].join(' ')}
                      >
                        <Play className="h-2.5 w-2.5 translate-x-[0.5px] fill-current" />
                      </span>
                    </div>
                    <div className="min-w-0 px-0.5">
                      <p className="truncate text-[11px] font-medium text-white/92">
                        {card.title}
                      </p>
                      <p className="truncate text-[9.5px] text-white/50">
                        {card.tracks[0]?.artist || card.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
