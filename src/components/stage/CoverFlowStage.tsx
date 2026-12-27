import { Disc3, Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AlbumCard } from '../../types/music';

interface CoverFlowStageProps {
  cards: AlbumCard[];
  activeIndex: number;
  currentCardId: string | null;
  isPlaying: boolean;
  onIndexChange: (index: number) => void;
  onPlayCard: (card: AlbumCard) => void;
  onHapticTick?: () => void;
  onOpenSources?: () => void;
}

const MAX_VISIBLE_OFFSET = 5;

const OFFSET_SLOTS = [
  { tx: 0, rotateY: 0, scale: 1, opacity: 1, dim: 0 },
  { tx: 0.72, rotateY: -48, scale: 0.86, opacity: 0.92, dim: 0.16 },
  { tx: 0.96, rotateY: -52, scale: 0.79, opacity: 0.78, dim: 0.28 },
  { tx: 1.18, rotateY: -54, scale: 0.72, opacity: 0.62, dim: 0.4 },
  { tx: 1.38, rotateY: -55, scale: 0.66, opacity: 0.44, dim: 0.52 },
  { tx: 1.56, rotateY: -56, scale: 0.6, opacity: 0.28, dim: 0.62 },
] as const;

function getCardGeometry(offset: number, dragShift: number) {
  const effective = offset + (Number.isFinite(dragShift) ? dragShift : 0);
  const abs = Math.abs(effective);
  if (!Number.isFinite(abs) || abs > MAX_VISIBLE_OFFSET + 0.65) {
    return null;
  }

  const sign = effective === 0 ? 0 : effective > 0 ? 1 : -1;
  const clamped = Math.min(abs, MAX_VISIBLE_OFFSET);
  const lowIdx = Math.floor(clamped);
  const highIdx = Math.min(lowIdx + 1, MAX_VISIBLE_OFFSET);
  const frac = clamped - lowIdx;

  const low = OFFSET_SLOTS[lowIdx];
  const high = OFFSET_SLOTS[highIdx];
  const lerp = (a: number, b: number) => a + (b - a) * frac;

  const tx = sign * lerp(low.tx, high.tx);
  const rotateY = sign * lerp(low.rotateY, high.rotateY);
  const scale = lerp(low.scale, high.scale);
  const opacity = lerp(low.opacity, high.opacity);
  const dim = lerp(low.dim, high.dim);
  const zIndex = Math.max(1, 30 - Math.round(abs * 3));

  return { tx, rotateY, scale, opacity, dim, zIndex };
}

function buildCardTransform(geometry: { tx: number; rotateY: number; scale: number }): string {
  // Translate downward by (1 - scale) * 0.5 * cardSize so every flanking cover's
  // bottom edge rests flush on the glossy floor plane and meets its mirror reflection.
  return `perspective(1200px) translateX(calc(-50% + ${geometry.tx} * var(--card-size))) translateY(calc((1 - ${geometry.scale}) * 0.5 * var(--card-size))) rotateY(${geometry.rotateY}deg) scale(${geometry.scale})`;
}

function CardSurface({ card, isHero }: { card: AlbumCard; isHero: boolean }) {
  if (card.artwork) {
    return (
      <img
        src={card.artwork}
        alt={card.title}
        draggable={false}
        className="h-full w-full object-cover"
      />
    );
  }
  return (
    <div
      className="flex h-full w-full flex-col items-center justify-center gap-2 text-white/45"
      style={{
        background: `linear-gradient(145deg, ${card.dominantColor}55 0%, #0d0e13 100%)`,
      }}
    >
      <Disc3 className={isHero ? 'h-12 w-12' : 'h-8 w-8'} strokeWidth={1.3} />
    </div>
  );
}

export function CoverFlowStage({
  cards,
  activeIndex,
  currentCardId,
  isPlaying,
  onIndexChange,
  onPlayCard,
  onHapticTick,
  onOpenSources,
}: CoverFlowStageProps) {
  const safeIndex =
    cards.length > 0 ? Math.min(Math.max(0, activeIndex), cards.length - 1) : 0;
  const activeCard = cards[safeIndex] ?? null;

  const pointerStartXRef = useRef<number | null>(null);
  const hasDraggedRef = useRef(false);
  const lastWheelAtRef = useRef(0);
  const lastHapticSlotRef = useRef(safeIndex);
  const prevSettledIndexRef = useRef(safeIndex);
  const settleTimerRef = useRef<number | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isSettling, setIsSettling] = useState(false);

  const dragShift = Math.max(-2.4, Math.min(2.4, dragOffsetPx / 135));

  // Hide center play disc while switching cards and float it in once the card settles at center.
  useEffect(() => {
    if (prevSettledIndexRef.current !== safeIndex) {
      const previouslyTicked = lastHapticSlotRef.current === safeIndex;
      prevSettledIndexRef.current = safeIndex;
      lastHapticSlotRef.current = safeIndex;
      if (!previouslyTicked) {
        onHapticTick?.();
      }
      setIsSettling(true);
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        setIsSettling(false);
      }, 300);
    }
  }, [onHapticTick, safeIndex]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if ((e.button !== 0 && e.pointerType === 'mouse') || !Number.isFinite(e.clientX)) {
        return;
      }
      pointerStartXRef.current = e.clientX;
      hasDraggedRef.current = false;
      lastHapticSlotRef.current = safeIndex;
      setIsDragging(true);
      setDragOffsetPx(0);
    },
    [safeIndex],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (pointerStartXRef.current === null || !Number.isFinite(e.clientX)) {
        return;
      }
      const delta = e.clientX - pointerStartXRef.current;
      if (Math.abs(delta) > 8) {
        hasDraggedRef.current = true;
      }
      setDragOffsetPx(delta);

      if (cards.length > 1) {
        const nextShift = Math.max(-2.4, Math.min(2.4, delta / 135));
        const crossedSlot = Math.min(
          Math.max(0, Math.round(safeIndex - nextShift)),
          cards.length - 1,
        );
        if (crossedSlot !== lastHapticSlotRef.current) {
          lastHapticSlotRef.current = crossedSlot;
          onHapticTick?.();
        }
      }
    },
    [cards.length, onHapticTick, safeIndex],
  );

  const finishDrag = useCallback(
    (endClientX?: number) => {
      if (pointerStartXRef.current === null) {
        return;
      }
      const delta =
        typeof endClientX === 'number' && Number.isFinite(endClientX)
          ? endClientX - pointerStartXRef.current
          : dragOffsetPx;
      pointerStartXRef.current = null;
      setIsDragging(false);
      setDragOffsetPx(0);

      if (cards.length <= 1 || Math.abs(delta) < 42) {
        return;
      }
      const steps = Math.round(-delta / 135);
      const step = steps === 0 ? (delta < 0 ? 1 : -1) : steps;
      const next = Math.min(Math.max(0, safeIndex + step), cards.length - 1);
      if (next !== safeIndex) {
        onIndexChange(next);
      }
    },
    [cards.length, dragOffsetPx, onIndexChange, safeIndex],
  );

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if (cards.length <= 1) {
        return;
      }
      const now = Date.now();
      if (now - lastWheelAtRef.current < 150) {
        return;
      }
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 12) {
        return;
      }
      lastWheelAtRef.current = now;
      const next = Math.min(
        Math.max(0, safeIndex + (delta > 0 ? 1 : -1)),
        cards.length - 1,
      );
      if (next !== safeIndex) {
        onIndexChange(next);
      }
    },
    [cards.length, onIndexChange, safeIndex],
  );

  if (!activeCard) {
    return (
      <section
        aria-label="唱片舞台"
        className="relative z-10 flex h-full w-full items-center justify-center px-6"
      >
        <div className="apple-glass-pill flex max-w-sm flex-col items-center gap-3 rounded-[28px] px-8 py-7 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/8 text-white/65">
            <Disc3 className="h-6 w-6" strokeWidth={1.5} />
          </div>
          <p className="text-[15px] font-medium tracking-tight text-white/92">
            暂无可展示的唱片
          </p>
          <p className="text-[12px] leading-relaxed text-white/50">
            可导入音源插件、同步歌单或扫描本地音乐，开始你的黑胶舞台体验。
          </p>
          {onOpenSources && (
            <button
              type="button"
              onClick={onOpenSources}
              className="apple-glass-chip mt-1 rounded-full px-4 py-1.5 text-[12px] font-medium text-white/88"
            >
              管理音源与曲库
            </button>
          )}
        </div>
      </section>
    );
  }

  const isHeroPlaying = currentCardId === activeCard.id && isPlaying;
  const isMoving = (isDragging && Math.abs(dragOffsetPx) > 4) || isSettling;
  const showPlayControl = !isMoving;
  const heroArtist = activeCard.tracks[0]?.artist || activeCard.subtitle;
  const visibleItems = cards
    .map((card, index) => {
      const offset = index - safeIndex;
      const geometry = getCardGeometry(offset, dragShift);
      return geometry ? { card, index, offset, geometry } : null;
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  return (
    <section
      aria-label="3D 唱片舞台"
      className="relative z-10 flex h-full w-full touch-pan-y items-center justify-center overflow-hidden"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishDrag(e.clientX)}
      onPointerCancel={() => finishDrag()}
      onWheel={handleWheel}
    >
      {/* Centered stage geometry container */}
      <div
        className="relative w-full"
        style={{
          height: 'var(--card-size)',
          transform: 'translateY(var(--stage-offset-y))',
        }}
      >
        {/* Floating hero title & subtitle directly above the centered cover */}
        <div
          className="pointer-events-none absolute inset-x-0 z-30 flex flex-col items-center gap-0.5 px-6 text-center"
          style={{ bottom: 'calc(100% + var(--title-gap))' }}
        >
          <h2
            data-testid="coverflow-active-title"
            className="max-w-[76vw] truncate text-[clamp(16px,2.5vh,22px)] font-semibold tracking-tight text-white/95 drop-shadow-[0_2px_14px_rgba(0,0,0,0.65)]"
          >
            {activeCard.title}
          </h2>
          <p className="max-w-[76vw] truncate text-[clamp(11px,1.5vh,12.5px)] font-normal tracking-wide text-white/58 drop-shadow-[0_1px_10px_rgba(0,0,0,0.7)]">
            {heroArtist} · {activeCard.tracks.length} 首
          </p>
        </div>

        {/* Upper shelf cards (flat sibling transforms; no preserve-3d + backdrop-filter mixing) */}
        <div className="relative h-full w-full">
          {visibleItems.map(({ card, index, offset, geometry }) => {
            const isHero = offset === 0;
            const transitionStyle = isDragging
              ? 'opacity 220ms ease'
              : 'transform 560ms cubic-bezier(0.22, 1, 0.36, 1), opacity 420ms ease';

            return (
              <div
                key={card.id}
                role={isHero ? undefined : 'button'}
                aria-hidden={isHero ? true : undefined}
                tabIndex={isHero ? -1 : 0}
                aria-label={isHero ? undefined : `切换到 ${card.title}`}
                onClick={(e) => {
                  if (hasDraggedRef.current) {
                    e.preventDefault();
                    return;
                  }
                  if (isHero) {
                    onPlayCard(card);
                  } else {
                    onIndexChange(index);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (isHero) {
                      onPlayCard(card);
                    } else {
                      onIndexChange(index);
                    }
                  }
                }}
                className="group absolute left-1/2 top-0 cursor-pointer overflow-hidden rounded-[6px] border border-white/14 bg-[#101116]"
                style={{
                  width: 'var(--card-size)',
                  height: 'var(--card-size)',
                  opacity: geometry.opacity,
                  zIndex: geometry.zIndex,
                  transform: buildCardTransform(geometry),
                  transition: transitionStyle,
                  boxShadow: isHero
                    ? `0 24px 48px -12px rgba(0,0,0,0.86), 0 0 0 1px rgba(255,255,255,0.08)`
                    : '0 18px 34px -10px rgba(0,0,0,0.78)',
                  willChange: 'transform, opacity',
                }}
              >
                <CardSurface card={card} isHero={isHero} />
                {geometry.dim > 0.01 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-black"
                    style={{ opacity: geometry.dim }}
                  />
                )}
                {/* Hairline specular edge glint */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-[inherit]"
                  style={{
                    boxShadow: isHero
                      ? 'inset 0 1px 0 rgba(255,255,255,0.22)'
                      : 'inset 0 1px 0 rgba(255,255,255,0.1)',
                  }}
                />
              </div>
            );
          })}
        </div>

        {/* Independent flat overlay for hero click-to-play; play disc hides during slide and floats in once centered */}
        <button
          type="button"
          data-testid="coverflow-active-card"
          data-play-visible={showPlayControl ? 'true' : 'false'}
          aria-label={`${isHeroPlaying ? '暂停' : '播放'} ${activeCard.title}`}
          onClick={(e) => {
            if (hasDraggedRef.current) {
              e.preventDefault();
              return;
            }
            e.stopPropagation();
            onPlayCard(activeCard);
          }}
          className="group absolute left-1/2 top-0 z-40 flex -translate-x-1/2 cursor-pointer items-center justify-center rounded-[6px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60"
          style={{
            width: 'var(--card-size)',
            height: 'var(--card-size)',
          }}
        >
          <span
            data-testid="coverflow-play-disc"
            className={[
              'flex h-12 w-12 items-center justify-center rounded-full border border-white/40 bg-black/38 text-white shadow-[0_10px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.34)] backdrop-blur-md transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
              showPlayControl
                ? isHeroPlaying
                  ? 'opacity-100 translate-y-0 scale-100 bg-black/48 ring-4 ring-white/10 group-hover:scale-108'
                  : 'opacity-100 translate-y-0 scale-95 group-hover:scale-108 group-hover:bg-black/48'
                : 'pointer-events-none opacity-0 translate-y-2.5 scale-75',
            ].join(' ')}
          >
            {isHeroPlaying ? (
              <span className="flex items-center gap-1" aria-hidden="true">
                <span className="vinyl-eq-bar h-3.5 w-[2.5px] rounded-full bg-white" />
                <span
                  className="vinyl-eq-bar h-4 w-[2.5px] rounded-full bg-white"
                  style={{ animationDelay: '180ms' }}
                />
                <span
                  className="vinyl-eq-bar h-3 w-[2.5px] rounded-full bg-white"
                  style={{ animationDelay: '360ms' }}
                />
              </span>
            ) : (
              <Play className="h-5 w-5 translate-x-[1.5px] fill-current" />
            )}
          </span>
          {isHeroPlaying && <Pause className="sr-only" />}
        </button>

        {/* Independent floor mirror reflection layer (zero backdrop-filter inside) */}
        <div
          aria-hidden="true"
          className="coverflow-reflection-mask pointer-events-none absolute inset-x-0 overflow-hidden"
          style={{
            top: 'calc(100% + 2px)',
            height: 'var(--card-size)',
            opacity: 0.78,
          }}
        >
          <div
            className="relative h-full w-full"
            style={{
              transform: 'scaleY(-1)',
              filter: 'blur(1.5px)',
            }}
          >
            {visibleItems.map(({ card, offset, geometry }) => {
              const transitionStyle = isDragging
                ? 'opacity 220ms ease'
                : 'transform 560ms cubic-bezier(0.22, 1, 0.36, 1), opacity 420ms ease';

              return (
                <div
                  key={`reflect-${card.id}`}
                  className="absolute left-1/2 top-0 overflow-hidden rounded-[6px] bg-[#101116]"
                  style={{
                    width: 'var(--card-size)',
                    height: 'var(--card-size)',
                    opacity: geometry.opacity,
                    zIndex: geometry.zIndex,
                    transform: buildCardTransform(geometry),
                    transition: transitionStyle,
                  }}
                >
                  <CardSurface card={card} isHero={offset === 0} />
                  {geometry.dim > 0.01 && (
                    <div
                      className="absolute inset-0 bg-black"
                      style={{ opacity: Math.min(0.85, geometry.dim + 0.14) }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
