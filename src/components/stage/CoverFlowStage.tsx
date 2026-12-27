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
  onAutoPlayCard?: (card: AlbumCard) => void;
  onHapticTick?: () => void;
  onOpenSources?: () => void;
}

const MAX_VISIBLE_OFFSET = 8;

const OFFSET_SLOTS = [
  { tx: 0, rotateY: 0, scale: 1, opacity: 1, dim: 0 },
  { tx: 0.72, rotateY: -46, scale: 0.88, opacity: 0.96, dim: 0.12 },
  { tx: 0.98, rotateY: -50, scale: 0.82, opacity: 0.88, dim: 0.22 },
  { tx: 1.24, rotateY: -53, scale: 0.76, opacity: 0.78, dim: 0.31 },
  { tx: 1.49, rotateY: -55, scale: 0.71, opacity: 0.67, dim: 0.39 },
  { tx: 1.74, rotateY: -56, scale: 0.66, opacity: 0.56, dim: 0.46 },
  { tx: 1.98, rotateY: -57, scale: 0.61, opacity: 0.44, dim: 0.53 },
  { tx: 2.22, rotateY: -58, scale: 0.57, opacity: 0.32, dim: 0.6 },
  { tx: 2.46, rotateY: -59, scale: 0.53, opacity: 0.2, dim: 0.67 },
] as const;

const DRAG_PX_PER_CARD = 128;

export function wrapCardOffset(rawOffset: number, count: number): number {
  if (count < 9) {
    return rawOffset;
  }
  const half = count / 2;
  let wrapped = ((rawOffset % count) + count) % count;
  if (wrapped > half) {
    wrapped -= count;
  }
  return wrapped;
}

function getCardGeometry(effectiveOffset: number) {
  const abs = Math.abs(effectiveOffset);
  if (!Number.isFinite(abs) || abs > MAX_VISIBLE_OFFSET + 0.65) {
    return null;
  }

  const sign = effectiveOffset === 0 ? 0 : effectiveOffset > 0 ? 1 : -1;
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
  const zIndex = Math.max(1, 40 - Math.round(abs * 4));

  return { tx, rotateY, scale, opacity, dim, zIndex };
}

function buildCardTransform(geometry: { tx: number; rotateY: number; scale: number }): string {
  // Align every flanking sleeve bottom flush with the obsidian reflection plane.
  return `perspective(1280px) translateX(calc(-50% + ${geometry.tx} * var(--card-size))) translateY(calc((1 - ${geometry.scale}) * 0.5 * var(--card-size))) rotateY(${geometry.rotateY}deg) scale(${geometry.scale})`;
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
        background: `linear-gradient(145deg, ${card.dominantColor}66 0%, #0d0e13 100%)`,
      }}
    >
      <Disc3 className={isHero ? 'h-12 w-12' : 'h-8 w-8'} strokeWidth={1.3} />
    </div>
  );
}

interface PointerSample {
  x: number;
  t: number;
}

export function CoverFlowStage({
  cards,
  activeIndex,
  currentCardId,
  isPlaying,
  onIndexChange,
  onPlayCard,
  onAutoPlayCard,
  onHapticTick,
  onOpenSources,
}: CoverFlowStageProps) {
  const safeIndex =
    cards.length > 0 ? Math.min(Math.max(0, activeIndex), cards.length - 1) : 0;
  const activeCard = cards[safeIndex] ?? null;

  const pointerStartXRef = useRef<number | null>(null);
  const dragStartPosRef = useRef(safeIndex);
  const hasDraggedRef = useRef(false);
  const samplesRef = useRef<PointerSample[]>([]);
  const lastWheelAtRef = useRef(0);

  // Continuous visual camera position in card-index coordinates for 60fps spring-inertia physics
  const visualPosRef = useRef(safeIndex);
  const velocityRef = useRef(0);
  const targetPosRef = useRef(safeIndex);
  const rafRef = useRef<number | null>(null);
  const lastFrameAtRef = useRef(0);
  const lastHapticSlotRef = useRef(safeIndex);
  const prevSettledIndexRef = useRef(safeIndex);
  const settleTimerRef = useRef<number | null>(null);
  const pendingAutoPlayIdxRef = useRef<number | null>(null);

  const [visualPos, setVisualPos] = useState(safeIndex);
  const [isDragging, setIsDragging] = useState(false);
  const [isSettling, setIsSettling] = useState(false);

  const stopSpring = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const wrapIndex = useCallback(
    (idx: number) => {
      if (cards.length <= 0) return 0;
      if (cards.length >= 9) {
        return ((idx % cards.length) + cards.length) % cards.length;
      }
      return Math.min(Math.max(0, idx), cards.length - 1);
    },
    [cards.length],
  );

  const startSpringTo = useCallback(
    (targetIdx: number, initialVelocity = 0, triggerAutoPlay = false) => {
      stopSpring();
      targetPosRef.current = targetIdx;
      velocityRef.current = initialVelocity;
      lastFrameAtRef.current = performance.now();
      setIsSettling(true);

      const finalWrapped = wrapIndex(Math.round(targetIdx));
      pendingAutoPlayIdxRef.current = triggerAutoPlay ? finalWrapped : null;

      const step = (now: number) => {
        const dt = Math.min(0.032, Math.max(0.008, (now - lastFrameAtRef.current) / 1000));
        lastFrameAtRef.current = now;

        // Under-damped Apple-style spring: responsive velocity tracking + subtle crisp bounce
        const stiffness = 215;
        const damping = 19.5;
        const displacement = visualPosRef.current - targetPosRef.current;
        const accel = -stiffness * displacement - damping * velocityRef.current;

        velocityRef.current += accel * dt;
        visualPosRef.current += velocityRef.current * dt;

        const crossed = wrapIndex(Math.round(visualPosRef.current));
        if (crossed !== lastHapticSlotRef.current) {
          lastHapticSlotRef.current = crossed;
          onHapticTick?.();
        }

        const settled =
          Math.abs(visualPosRef.current - targetPosRef.current) < 0.006 &&
          Math.abs(velocityRef.current) < 0.04;

        if (settled) {
          visualPosRef.current = finalWrapped;
          targetPosRef.current = finalWrapped;
          velocityRef.current = 0;
          rafRef.current = null;
          setVisualPos(finalWrapped);
          setIsSettling(false);

          if (pendingAutoPlayIdxRef.current !== null) {
            const playIdx = pendingAutoPlayIdxRef.current;
            pendingAutoPlayIdxRef.current = null;
            const settledCard = cards[playIdx];
            if (settledCard && settledCard.tracks.length > 0) {
              onAutoPlayCard?.(settledCard);
            }
          }
          return;
        }

        setVisualPos(visualPosRef.current);
        rafRef.current = window.requestAnimationFrame(step);
      };

      rafRef.current = window.requestAnimationFrame(step);
    },
    [cards, onAutoPlayCard, onHapticTick, stopSpring, wrapIndex],
  );

  // Keep visualPos bounded if the visible card list length changes (e.g., switching tabs/filters)
  const prevLenRef = useRef(cards.length);
  useEffect(() => {
    if (prevLenRef.current !== cards.length) {
      prevLenRef.current = cards.length;
      stopSpring();
      pendingAutoPlayIdxRef.current = null;
      visualPosRef.current = safeIndex;
      targetPosRef.current = safeIndex;
      prevSettledIndexRef.current = safeIndex;
      lastHapticSlotRef.current = safeIndex;
      setVisualPos(safeIndex);
      setIsSettling(false);
    }
  }, [cards.length, safeIndex, stopSpring]);

  // Sync external activeIndex changes (keyboard arrows, scrubber, random pick, gravity mode)
  useEffect(() => {
    if (prevSettledIndexRef.current !== safeIndex) {
      const previouslyTicked = lastHapticSlotRef.current === safeIndex;
      prevSettledIndexRef.current = safeIndex;

      if (!isDragging) {
        if (!previouslyTicked) {
          lastHapticSlotRef.current = safeIndex;
          onHapticTick?.();
        }
        // Only run spring animation if visualPos isn't already targeting safeIndex via flick
        const currentTargetWrapped = wrapIndex(Math.round(targetPosRef.current));
        if (rafRef.current === null || currentTargetWrapped !== safeIndex) {
          const delta = wrapCardOffset(safeIndex - visualPosRef.current, cards.length);
          targetPosRef.current = visualPosRef.current + delta;
          startSpringTo(targetPosRef.current, velocityRef.current, false);
        }
      }

      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      setIsSettling(true);
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        if (rafRef.current === null) {
          setIsSettling(false);
        }
      }, 300);
    }
  }, [cards.length, isDragging, onHapticTick, safeIndex, startSpringTo, wrapIndex]);

  useEffect(() => {
    return () => {
      stopSpring();
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, [stopSpring]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if ((e.button !== 0 && e.pointerType === 'mouse') || !Number.isFinite(e.clientX)) {
        return;
      }
      stopSpring();
      pendingAutoPlayIdxRef.current = null;
      if (cards.length >= 9) {
        const normalized = ((visualPosRef.current % cards.length) + cards.length) % cards.length;
        visualPosRef.current = normalized;
        setVisualPos(normalized);
      }
      pointerStartXRef.current = e.clientX;
      dragStartPosRef.current = visualPosRef.current;
      hasDraggedRef.current = false;
      samplesRef.current = [{ x: e.clientX, t: performance.now() }];
      lastHapticSlotRef.current = wrapIndex(Math.round(visualPosRef.current));
      setIsDragging(true);
    },
    [cards.length, stopSpring, wrapIndex],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (pointerStartXRef.current === null || !Number.isFinite(e.clientX)) {
        return;
      }
      const now = performance.now();
      const deltaPx = e.clientX - pointerStartXRef.current;
      if (Math.abs(deltaPx) > 6) {
        hasDraggedRef.current = true;
      }

      samplesRef.current.push({ x: e.clientX, t: now });
      while (samplesRef.current.length > 6 && now - samplesRef.current[0].t > 100) {
        samplesRef.current.shift();
      }

      let nextPos = dragStartPosRef.current - deltaPx / DRAG_PX_PER_CARD;

      // Rubber-band edge bounce resistance when card count doesn't wrap
      if (cards.length < 9 && cards.length > 0) {
        const maxIdx = cards.length - 1;
        if (nextPos < 0) {
          nextPos = nextPos * 0.32;
        } else if (nextPos > maxIdx) {
          nextPos = maxIdx + (nextPos - maxIdx) * 0.32;
        }
      }

      visualPosRef.current = nextPos;
      setVisualPos(nextPos);

      if (cards.length > 1) {
        const crossedSlot = wrapIndex(Math.round(nextPos));
        if (crossedSlot !== lastHapticSlotRef.current) {
          lastHapticSlotRef.current = crossedSlot;
          onHapticTick?.();
        }
      }
    },
    [cards.length, onHapticTick, wrapIndex],
  );

  const finishDrag = useCallback(
    (endClientX?: number) => {
      if (pointerStartXRef.current === null) {
        return;
      }
      const finalX =
        typeof endClientX === 'number' && Number.isFinite(endClientX)
          ? endClientX
          : samplesRef.current[samplesRef.current.length - 1]?.x ?? pointerStartXRef.current;
      const totalDeltaPx = finalX - pointerStartXRef.current;

      // Estimate finger release velocity (cards per second) from recent pointer history
      let velocityCardsPerSec = 0;
      const samples = samplesRef.current;
      if (samples.length >= 2) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        const elapsedMs = last.t - first.t;
        const staleHoldMs = performance.now() - last.t;
        if (elapsedMs >= 16 && staleHoldMs <= 90) {
          const dtSec = elapsedMs / 1000;
          const vxPxPerSec = (last.x - first.x) / dtSec;
          velocityCardsPerSec = Math.max(-18, Math.min(18, -vxPxPerSec / DRAG_PX_PER_CARD));
        }
      }

      pointerStartXRef.current = null;
      samplesRef.current = [];
      setIsDragging(false);

      if (cards.length <= 1) {
        startSpringTo(0, 0, false);
        return;
      }

      const dragBaseIndex = Math.round(dragStartPosRef.current);

      // Project velocity-proportional inertial landing slot (slow drag -> 1 card, fast flick -> 2-6 cards)
      const momentumCards = velocityCardsPerSec * 0.16;
      let projected = visualPosRef.current + momentumCards;

      // Guarantee single-card advance on deliberate short swipe
      if (Math.abs(totalDeltaPx) >= 40 && Math.round(projected) === dragBaseIndex) {
        projected = dragBaseIndex + (totalDeltaPx < 0 ? 1 : -1);
      }

      let snappedUnwrapped = Math.round(projected);
      if (cards.length < 9) {
        snappedUnwrapped = Math.min(Math.max(0, snappedUnwrapped), cards.length - 1);
      } else {
        const maxJump = Math.min(cards.length - 1, 9);
        const deltaJump = snappedUnwrapped - dragBaseIndex;
        if (Math.abs(deltaJump) > maxJump) {
          snappedUnwrapped = dragBaseIndex + Math.sign(deltaJump) * maxJump;
        }
      }

      const wrappedTarget = wrapIndex(snappedUnwrapped);
      const changed = wrappedTarget !== safeIndex;

      if (changed) {
        onIndexChange(wrappedTarget);
      }
      startSpringTo(snappedUnwrapped, velocityCardsPerSec, changed);
    },
    [cards.length, onIndexChange, safeIndex, startSpringTo, wrapIndex],
  );

  // Guard against pointer releases occurring over z-50 HUD pills or outside the stage
  useEffect(() => {
    if (!isDragging) return;
    const onGlobalUp = (e: PointerEvent) => finishDrag(e.clientX);
    const onGlobalCancel = () => finishDrag();
    window.addEventListener('pointerup', onGlobalUp);
    window.addEventListener('pointercancel', onGlobalCancel);
    return () => {
      window.removeEventListener('pointerup', onGlobalUp);
      window.removeEventListener('pointercancel', onGlobalCancel);
    };
  }, [finishDrag, isDragging]);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if (cards.length <= 1) {
        return;
      }
      const now = Date.now();
      if (now - lastWheelAtRef.current < 140) {
        return;
      }
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 12) {
        return;
      }
      lastWheelAtRef.current = now;
      const next = wrapIndex(safeIndex + (delta > 0 ? 1 : -1));
      if (next !== safeIndex) {
        onIndexChange(next);
        const stepDelta = wrapCardOffset(next - visualPosRef.current, cards.length);
        startSpringTo(visualPosRef.current + stepDelta, stepDelta * 3.5, true);
      }
    },
    [cards.length, onIndexChange, safeIndex, startSpringTo, wrapIndex],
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
            可免扫码登录网易云、QQ音乐、酷狗或扫描本地音乐，开始你的黑胶舞台体验。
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

  const displayIdx = wrapIndex(Math.round(visualPos));
  const displayCard = isDragging ? (cards[displayIdx] ?? activeCard) : activeCard;
  const isHeroPlaying = currentCardId === activeCard.id && isPlaying;
  const isMoving =
    (isDragging && Math.abs(visualPos - dragStartPosRef.current) > 0.04) || isSettling;
  const showPlayControl = !isMoving;
  const heroArtist = displayCard.tracks[0]?.artist || displayCard.subtitle;

  const visibleItems = cards
    .map((card, index) => {
      const effectiveOffset = wrapCardOffset(index - visualPos, cards.length);
      const geometry = getCardGeometry(effectiveOffset);
      return geometry ? { card, index, effectiveOffset, geometry } : null;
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
            {displayCard.title}
          </h2>
          <p className="max-w-[76vw] truncate text-[clamp(11px,1.5vh,12.5px)] font-normal tracking-wide text-white/62 drop-shadow-[0_1px_10px_rgba(0,0,0,0.7)]">
            {heroArtist} · {displayCard.tracks.length} 首
          </p>
        </div>

        {/* Upper shelf cards (60fps spring-driven flat sibling transforms) */}
        <div className="relative h-full w-full">
          {visibleItems.map(({ card, index, effectiveOffset, geometry }) => {
            const isHero = Math.abs(effectiveOffset) < 0.35;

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
                    const stepDelta = wrapCardOffset(index - visualPosRef.current, cards.length);
                    startSpringTo(visualPosRef.current + stepDelta, stepDelta * 3, true);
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
                className="group absolute left-1/2 top-0 cursor-pointer overflow-hidden rounded-[6px] border border-white/15 bg-[#101116]"
                style={{
                  width: 'var(--card-size)',
                  height: 'var(--card-size)',
                  opacity: geometry.opacity,
                  zIndex: geometry.zIndex,
                  transform: buildCardTransform(geometry),
                  boxShadow: isHero
                    ? `0 26px 52px -12px rgba(0,0,0,0.88), 0 0 42px -10px ${card.dominantColor}88, 0 0 0 1px rgba(255,255,255,0.12)`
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
                      ? 'inset 0 1px 0 rgba(255,255,255,0.28)'
                      : 'inset 0 1px 0 rgba(255,255,255,0.12)',
                  }}
                />
              </div>
            );
          })}
        </div>

        {/* Independent flat overlay for hero click-to-play; play disc hides during motion and floats in once centered */}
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
              'flex h-12 w-12 items-center justify-center rounded-full border border-white/45 bg-black/38 text-white shadow-[0_10px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.36)] backdrop-blur-md transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
              showPlayControl
                ? isHeroPlaying
                  ? 'opacity-100 translate-y-0 scale-100 bg-black/48 ring-4 ring-white/12 group-hover:scale-108'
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

        {/* Independent glossy obsidian mirror reflection layer (stronger specular bounce) */}
        <div
          aria-hidden="true"
          className="coverflow-reflection-mask pointer-events-none absolute inset-x-0 overflow-hidden"
          style={{
            top: 'calc(100% + 2px)',
            height: 'var(--card-size)',
            opacity: 0.96,
          }}
        >
          <div
            className="relative h-full w-full"
            style={{
              transform: 'scaleY(-1)',
              filter: 'blur(0.75px) saturate(1.18)',
            }}
          >
            {visibleItems.map(({ card, effectiveOffset, geometry }) => (
              <div
                key={`reflect-${card.id}`}
                className="absolute left-1/2 top-0 overflow-hidden rounded-[6px] bg-[#101116]"
                style={{
                  width: 'var(--card-size)',
                  height: 'var(--card-size)',
                  opacity: geometry.opacity,
                  zIndex: geometry.zIndex,
                  transform: buildCardTransform(geometry),
                }}
              >
                <CardSurface card={card} isHero={Math.abs(effectiveOffset) < 0.35} />
                {geometry.dim > 0.01 && (
                  <div
                    className="absolute inset-0 bg-black"
                    style={{ opacity: Math.min(0.72, geometry.dim + 0.08) }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
