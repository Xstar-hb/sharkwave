import { Disc3, Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import {
  COAST_HANDOFF_SPEED,
  computeReleaseVelocity,
  planFlickLanding,
  type FlickPlan,
  type PointerSample,
} from '../../lib/coverFlowPhysics';
import type { AlbumCard } from '../../types/music';

interface CoverFlowStageProps {
  cards: AlbumCard[];
  activeIndex: number;
  currentCardId: string | null;
  isPlaying: boolean;
  gravityEnabled?: boolean;
  gravityVelocityRef?: React.MutableRefObject<number>;
  onIndexChange: (index: number) => void;
  onPlayCard: (card: AlbumCard) => void;
  onAutoPlayCard?: (card: AlbumCard) => void;
  onHapticTick?: () => void;
  onOpenSources?: () => void;
}

const MAX_VISIBLE_OFFSET = 8;
const MOUNT_BUFFER_OFFSET = 14;
const WINDOW_SHIFT_THRESHOLD = 5;
const MAX_REFLECT_OFFSET = 4;
const MAX_PRELOAD_CACHE = 300;
const preloadedArtworkUrls = new Set<string>();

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

interface CardGeometry {
  tx: number;
  rotateY: number;
  scale: number;
  opacity: number;
  dim: number;
  zIndex: number;
  visible: boolean;
}

function getCardGeometry(effectiveOffset: number, cardCount = 20): CardGeometry {
  const abs = Math.abs(effectiveOffset);
  // Prevent wrap-around seam teleportation when 9 <= cardCount <= 16 by fading out before half-deck
  const maxVisibleRadius =
    cardCount >= 9 ? Math.min(MAX_VISIBLE_OFFSET, cardCount / 2 - 0.55) : MAX_VISIBLE_OFFSET;
  if (!Number.isFinite(abs) || abs > maxVisibleRadius + 0.45) {
    const sign = effectiveOffset >= 0 ? 1 : -1;
    return {
      tx: sign * 2.7,
      rotateY: sign * -60,
      scale: 0.48,
      opacity: 0,
      dim: 0.7,
      zIndex: 0,
      visible: false,
    };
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
  let opacity = lerp(low.opacity, high.opacity);
  if (abs > maxVisibleRadius - 0.8) {
    const fadeFactor = Math.max(0, Math.min(1, (maxVisibleRadius + 0.45 - abs) / 1.25));
    opacity *= fadeFactor;
  }
  const dim = lerp(low.dim, high.dim);
  const zIndex = Math.max(1, 200 - Math.round(abs * 24));

  return { tx, rotateY, scale, opacity, dim, zIndex, visible: opacity > 0.01 };
}

function buildCardTransform(
  geometry: { tx: number; rotateY: number; scale: number },
  cardSizePx = 0,
): string {
  // Prefer pure numeric pixel transforms (zero CSS calc()/var() parsing per frame at 120Hz/144Hz).
  if (cardSizePx > 0) {
    const txPx = geometry.tx * cardSizePx;
    const tyPx = (1 - geometry.scale) * 0.5 * cardSizePx;
    return `perspective(1280px) translate3d(${txPx.toFixed(2)}px, ${tyPx.toFixed(2)}px, 0px) rotateY(${geometry.rotateY.toFixed(2)}deg) scale(${geometry.scale.toFixed(4)})`;
  }
  return `perspective(1280px) translate3d(calc(${geometry.tx.toFixed(4)} * var(--card-size)), calc((1 - ${geometry.scale.toFixed(4)}) * 0.5 * var(--card-size)), 0px) rotateY(${geometry.rotateY.toFixed(2)}deg) scale(${geometry.scale.toFixed(4)})`;
}

function CardSurface({ card, isHero }: { card: AlbumCard; isHero: boolean }) {
  const optimizedSrc = getOptimizedArtworkUrl(card.artwork, 360);
  if (optimizedSrc) {
    return (
      <img
        src={optimizedSrc}
        alt={card.title}
        draggable={false}
        decoding="async"
        loading="eager"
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

export function CoverFlowStage({
  cards,
  activeIndex,
  currentCardId,
  isPlaying,
  gravityEnabled = false,
  gravityVelocityRef,
  onIndexChange,
  onPlayCard,
  onAutoPlayCard,
  onHapticTick,
  onOpenSources,
}: CoverFlowStageProps) {
  const safeIndex =
    cards.length > 0 ? Math.min(Math.max(0, activeIndex), cards.length - 1) : 0;
  const activeCard = cards[safeIndex] ?? null;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const cardSizePxRef = useRef(0);
  const dragRafRef = useRef<number | null>(null);
  const cardNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const dimNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const reflectNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const reflectDimNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());

  const pointerStartXRef = useRef<number | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const capturedPointerRef = useRef(false);
  const wasMovingOnPointerDownRef = useRef(false);
  const dragStartPosRef = useRef(safeIndex);
  const dragPxPerCardRef = useRef(114);
  const hasDraggedRef = useRef(false);
  const resetDragFlagTimerRef = useRef<number | null>(null);
  const samplesRef = useRef<PointerSample[]>([]);
  const lastWheelAtRef = useRef(0);

  // Continuous visual camera position in card-index coordinates (mutated directly in RAF)
  const visualPosRef = useRef(safeIndex);
  const velocityRef = useRef(0);
  const targetPosRef = useRef(safeIndex);
  const rafRef = useRef<number | null>(null);
  const lastFrameAtRef = useRef(0);
  const lastHapticSlotRef = useRef(safeIndex);
  const prevSettledIndexRef = useRef(safeIndex);
  const settleTimerRef = useRef<number | null>(null);
  const pendingAutoPlayIdxRef = useRef<number | null>(null);
  const motionDrivenByUserRef = useRef(false);
  const gravityRafRef = useRef<number | null>(null);
  const gravityActiveMotionRef = useRef(false);
  const gravityLastFrameRef = useRef(0);

  // Hysteresis window center: only shifts React DOM pool every 5 cards when deck > 29,
  // eliminating mid-flick DOM mount/unmount churn and Android WebView GPU tile eviction.
  const [windowCenter, setWindowCenter] = useState(safeIndex);
  const windowCenterRef = useRef(safeIndex);
  windowCenterRef.current = windowCenter;
  const lastGravitySyncAtRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [hasMovedDuringDrag, setHasMovedDuringDrag] = useState(false);
  const [isSettling, setIsSettling] = useState(false);

  const cardsRef = useRef(cards);
  cardsRef.current = cards;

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

  const maybeShiftWindowCenter = useCallback(
    (slot: number, force = false) => {
      const count = cardsRef.current.length;
      if (count <= MOUNT_BUFFER_OFFSET * 2 + 1) {
        return;
      }
      const dist = Math.abs(wrapCardOffset(slot - windowCenterRef.current, count));
      if (force ? slot !== windowCenterRef.current : dist >= WINDOW_SHIFT_THRESHOLD) {
        windowCenterRef.current = slot;
        setWindowCenter(slot);
      }
    },
    [],
  );

  // Apply 3D CoverFlow transforms directly to mounted DOM nodes without triggering React re-renders
  const applyVisualPositionToDom = useCallback(
    (pos: number) => {
      const list = cardsRef.current;
      const count = list.length;
      if (count === 0) return;

      const cardSizePx = cardSizePxRef.current;
      const wCenter = windowCenterRef.current;

      const updateSlot = (idx: number) => {
        const card = list[idx];
        if (!card) return;
        const offset = wrapCardOffset(idx - pos, count);
        const geo = getCardGeometry(offset, count);
        const transformStr = buildCardTransform(geo, cardSizePx);

        const el = cardNodeMapRef.current.get(card.id);
        if (el) {
          el.style.transform = transformStr;
          el.style.opacity = geo.visible ? geo.opacity.toFixed(3) : '0';
          el.style.zIndex = String(geo.zIndex);
          el.style.pointerEvents = geo.visible ? 'auto' : 'none';
        }
        const dimEl = dimNodeMapRef.current.get(card.id);
        if (dimEl) {
          dimEl.style.opacity = geo.dim > 0.01 ? geo.dim.toFixed(3) : '0';
        }

        const relEl = reflectNodeMapRef.current.get(card.id);
        if (relEl) {
          const reflectVisible = geo.visible && Math.abs(offset) <= MAX_REFLECT_OFFSET + 0.45;
          relEl.style.transform = transformStr;
          relEl.style.opacity = reflectVisible ? geo.opacity.toFixed(3) : '0';
          relEl.style.zIndex = String(geo.zIndex);
        }
        const relDimEl = reflectDimNodeMapRef.current.get(card.id);
        if (relDimEl) {
          relDimEl.style.opacity =
            geo.dim > 0.01 ? Math.min(0.72, geo.dim + 0.08).toFixed(3) : '0';
        }
      };

      if (count <= MOUNT_BUFFER_OFFSET * 2 + 1) {
        for (let idx = 0; idx < count; idx += 1) {
          updateSlot(idx);
        }
      } else {
        for (let d = -MOUNT_BUFFER_OFFSET; d <= MOUNT_BUFFER_OFFSET; d += 1) {
          updateSlot(((wCenter + d) % count + count) % count);
        }
      }
    },
    [],
  );

  const stopPhysics = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
  }, []);

  const startPhysics = useCallback(
    (plan: FlickPlan, triggerAutoPlay: boolean, drivenByUser: boolean) => {
      stopPhysics();
      targetPosRef.current = plan.targetUnwrapped;
      velocityRef.current = plan.initialVelocity;
      lastFrameAtRef.current = performance.now();
      motionDrivenByUserRef.current = drivenByUser;
      setIsSettling(true);

      let phase: 'coast' | 'spring' = plan.useCoast ? 'coast' : 'spring';
      const finalWrapped = wrapIndex(Math.round(plan.targetUnwrapped));
      pendingAutoPlayIdxRef.current = triggerAutoPlay ? finalWrapped : null;

      const step = (now: number) => {
        // Support exact frame deltas up to 240Hz (120Hz = 8.33ms, 144Hz = 6.94ms)
        const dt = Math.min(0.032, Math.max(0.002, (now - lastFrameAtRef.current) / 1000));
        lastFrameAtRef.current = now;

        if (phase === 'coast') {
          // Phase 1: True velocity-proportional exponential deceleration (feels directly tied to flick speed)
          visualPosRef.current += velocityRef.current * dt;
          velocityRef.current *= Math.exp(-plan.coastFriction * dt);

          const remaining = targetPosRef.current - visualPosRef.current;
          const movingAwayOrPast =
            Math.sign(remaining) !== Math.sign(velocityRef.current) &&
            Math.abs(remaining) > 0.02;

          if (
            Math.abs(velocityRef.current) <= plan.handoffSpeed ||
            Math.abs(remaining) <= 0.34 ||
            movingAwayOrPast
          ) {
            phase = 'spring';
          }
        } else {
          // Phase 2: Under-damped Apple magnetic spring for subtle crisp overshoot & elastic rebound
          const stiffness = 205;
          const damping = 16.5;
          const displacement = visualPosRef.current - targetPosRef.current;
          const accel = -stiffness * displacement - damping * velocityRef.current;

          velocityRef.current += accel * dt;
          visualPosRef.current += velocityRef.current * dt;
        }

        applyVisualPositionToDom(visualPosRef.current);

        const crossed = wrapIndex(Math.round(visualPosRef.current));
        if (crossed !== lastHapticSlotRef.current) {
          lastHapticSlotRef.current = crossed;
          onHapticTick?.();
          maybeShiftWindowCenter(crossed);
        }

        const settled =
          phase === 'spring' &&
          Math.abs(visualPosRef.current - targetPosRef.current) < 0.005 &&
          Math.abs(velocityRef.current) < 0.04;

        if (settled) {
          visualPosRef.current = finalWrapped;
          targetPosRef.current = finalWrapped;
          velocityRef.current = 0;
          rafRef.current = null;
          motionDrivenByUserRef.current = false;
          maybeShiftWindowCenter(finalWrapped, true);
          applyVisualPositionToDom(finalWrapped);
          setIsSettling(false);

          if (pendingAutoPlayIdxRef.current !== null) {
            const playIdx = pendingAutoPlayIdxRef.current;
            pendingAutoPlayIdxRef.current = null;
            const settledCard = cardsRef.current[playIdx];
            if (settledCard && settledCard.tracks.length > 0) {
              onAutoPlayCard?.(settledCard);
            }
          }
          return;
        }

        rafRef.current = window.requestAnimationFrame(step);
      };

      rafRef.current = window.requestAnimationFrame(step);
    },
    [
      applyVisualPositionToDom,
      maybeShiftWindowCenter,
      onAutoPlayCard,
      onHapticTick,
      stopPhysics,
      wrapIndex,
    ],
  );

  // Deduplicated preload of nearby optimized thumbnails so images are decoded well before entering view
  useEffect(() => {
    if (typeof Image === 'undefined' || cards.length === 0) return;
    const radius = Math.min(MOUNT_BUFFER_OFFSET, Math.floor(cards.length / 2));
    for (let d = -radius; d <= radius; d += 1) {
      const idx = wrapIndex(windowCenter + d);
      const src = getOptimizedArtworkUrl(cards[idx]?.artwork, 360);
      if (src && !src.startsWith('data:') && !preloadedArtworkUrls.has(src)) {
        if (preloadedArtworkUrls.size >= MAX_PRELOAD_CACHE) {
          const oldest = preloadedArtworkUrls.values().next().value;
          if (oldest) preloadedArtworkUrls.delete(oldest);
        }
        preloadedArtworkUrls.add(src);
        const pre = new Image();
        pre.decoding = 'async';
        pre.src = src;
      }
    }
  }, [cards, windowCenter, wrapIndex]);

  // Reset physics cleanly when the card deck changes (tab/filter/source switch)
  const deckKey = `${cards.length}:${cards[0]?.id ?? ''}:${cards[cards.length - 1]?.id ?? ''}`;
  const prevDeckKeyRef = useRef(deckKey);
  useEffect(() => {
    if (prevDeckKeyRef.current !== deckKey) {
      prevDeckKeyRef.current = deckKey;
      stopPhysics();
      pendingAutoPlayIdxRef.current = null;
      motionDrivenByUserRef.current = false;
      gravityActiveMotionRef.current = false;
      velocityRef.current = 0;
      visualPosRef.current = safeIndex;
      targetPosRef.current = safeIndex;
      prevSettledIndexRef.current = safeIndex;
      lastHapticSlotRef.current = safeIndex;
      windowCenterRef.current = safeIndex;
      setWindowCenter(safeIndex);
      setIsSettling(false);
    }
  }, [deckKey, safeIndex, stopPhysics]);

  // Sync external activeIndex changes (keyboard arrows, scrubber, random pick)
  useEffect(() => {
    if (prevSettledIndexRef.current !== safeIndex) {
      prevSettledIndexRef.current = safeIndex;

      if (!isDragging && !gravityActiveMotionRef.current) {
        const currentTargetWrapped = wrapIndex(Math.round(targetPosRef.current));
        const isTrulyExternal = rafRef.current === null || currentTargetWrapped !== safeIndex;
        if (isTrulyExternal) {
          const delta = wrapCardOffset(safeIndex - visualPosRef.current, cards.length);
          const absDelta = Math.abs(delta);
          const isLargeExternalJump =
            cards.length > MOUNT_BUFFER_OFFSET * 2 + 1 &&
            absDelta > MOUNT_BUFFER_OFFSET - MAX_VISIBLE_OFFSET;

          if (isLargeExternalJump) {
            // Pre-sync hysteresis window to destination and approach from 4 cards out so large jumps never thrash DOM
            const approachStart = safeIndex - Math.sign(delta) * 4;
            visualPosRef.current = approachStart;
            lastHapticSlotRef.current = wrapIndex(Math.round(approachStart));
            maybeShiftWindowCenter(safeIndex, true);
            applyVisualPositionToDom(approachStart);
          }

          if (lastHapticSlotRef.current !== safeIndex) {
            onHapticTick?.();
            lastHapticSlotRef.current = wrapIndex(Math.round(visualPosRef.current));
          }

          const nextDelta = wrapCardOffset(safeIndex - visualPosRef.current, cards.length);
          const nextTarget = visualPosRef.current + nextDelta;
          startPhysics(
            {
              targetUnwrapped: nextTarget,
              initialVelocity: Math.max(-4, Math.min(4, velocityRef.current)),
              useCoast: false,
              coastFriction: 3.1,
              handoffSpeed: COAST_HANDOFF_SPEED,
            },
            false,
            false,
          );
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
  }, [
    applyVisualPositionToDom,
    cards.length,
    isDragging,
    maybeShiftWindowCenter,
    onHapticTick,
    safeIndex,
    startPhysics,
    wrapIndex,
  ]);

  // Observe stage height ONCE on mount (never reconnect ResizeObserver on card crossings)
  const hasCards = cards.length > 0;
  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    const syncSize = () => {
      const h = stageRef.current?.clientHeight ?? 0;
      if (h > 40) {
        cardSizePxRef.current = h;
      }
      applyVisualPositionToDom(visualPosRef.current);
    };
    syncSize();
    if (!stageEl || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver(syncSize);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [applyVisualPositionToDom, hasCards]);

  // Re-apply transforms right after the offscreen hysteresis buffer shifts or deck changes
  useLayoutEffect(() => {
    applyVisualPositionToDom(visualPosRef.current);
  }, [applyVisualPositionToDom, windowCenter, deckKey]);

  useEffect(() => {
    return () => {
      stopPhysics();
      if (gravityRafRef.current !== null) {
        window.cancelAnimationFrame(gravityRafRef.current);
        gravityRafRef.current = null;
      }
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      if (resetDragFlagTimerRef.current !== null) {
        window.clearTimeout(resetDragFlagTimerRef.current);
      }
    };
  }, [stopPhysics]);

  // Continuous 60fps analog gravity glide driven directly by tilt angle speed (cards/sec)
  useEffect(() => {
    if (!gravityEnabled || !gravityVelocityRef || cards.length <= 1) {
      if (gravityRafRef.current !== null) {
        window.cancelAnimationFrame(gravityRafRef.current);
        gravityRafRef.current = null;
      }
      return;
    }

    gravityLastFrameRef.current = performance.now();

    const tickGravity = (now: number) => {
      // Exact delta floor down to 2ms so 120Hz/144Hz/240Hz displays pace without micro-stutter
      const dt = Math.min(0.032, Math.max(0.002, (now - gravityLastFrameRef.current) / 1000));
      gravityLastFrameRef.current = now;

      const targetVel = gravityVelocityRef.current;

      if (pointerStartXRef.current === null) {
        if (Math.abs(targetVel) > 0.05) {
          if (!gravityActiveMotionRef.current) {
            stopPhysics();
            pendingAutoPlayIdxRef.current = null;
            motionDrivenByUserRef.current = true;
            gravityActiveMotionRef.current = true;
            setIsSettling(true);
          }

          // Smoothly track tilt-angle velocity so acceleration & deceleration feel fluid and analog
          velocityRef.current += (targetVel - velocityRef.current) * Math.min(1, dt * 8.5);
          let nextPos = visualPosRef.current + velocityRef.current * dt;

          if (cardsRef.current.length < 9) {
            const maxIdx = Math.max(0, cardsRef.current.length - 1);
            if (nextPos < 0) {
              nextPos = 0;
              velocityRef.current = 0;
            } else if (nextPos > maxIdx) {
              nextPos = maxIdx;
              velocityRef.current = 0;
            }
          }

          visualPosRef.current = nextPos;
          applyVisualPositionToDom(nextPos);

          const crossed = wrapIndex(Math.round(nextPos));
          if (crossed !== lastHapticSlotRef.current) {
            lastHapticSlotRef.current = crossed;
            onHapticTick?.();
            maybeShiftWindowCenter(crossed);
            // Throttle parent index sync during high-speed gravity glide to avoid full-App re-render storms
            if (now - lastGravitySyncAtRef.current >= 240) {
              lastGravitySyncAtRef.current = now;
              prevSettledIndexRef.current = crossed;
              onIndexChange(crossed);
            }
          }
        } else if (gravityActiveMotionRef.current) {
          // Phone returned to level dead zone: gently spring-snap into nearest album and auto-play
          gravityActiveMotionRef.current = false;
          const clampedVel = Math.max(-4.2, Math.min(4.2, velocityRef.current * 0.45));
          let snapTarget = Math.round(visualPosRef.current + clampedVel * 0.14);
          if (cardsRef.current.length < 9) {
            snapTarget = Math.min(Math.max(0, snapTarget), cardsRef.current.length - 1);
          }
          const wrappedTarget = wrapIndex(snapTarget);
          prevSettledIndexRef.current = wrappedTarget;
          onIndexChange(wrappedTarget);
          startPhysics(
            {
              targetUnwrapped: snapTarget,
              initialVelocity: clampedVel,
              useCoast: false,
              coastFriction: 3.1,
              handoffSpeed: COAST_HANDOFF_SPEED,
            },
            true,
            true,
          );
        }
      }

      gravityRafRef.current = window.requestAnimationFrame(tickGravity);
    };

    gravityRafRef.current = window.requestAnimationFrame(tickGravity);

    return () => {
      if (gravityRafRef.current !== null) {
        window.cancelAnimationFrame(gravityRafRef.current);
        gravityRafRef.current = null;
      }
      if (gravityActiveMotionRef.current) {
        gravityActiveMotionRef.current = false;
        velocityRef.current = 0;
        const settledIdx = wrapIndex(Math.round(visualPosRef.current));
        visualPosRef.current = settledIdx;
        targetPosRef.current = settledIdx;
        prevSettledIndexRef.current = settledIdx;
        maybeShiftWindowCenter(settledIdx, true);
        applyVisualPositionToDom(settledIdx);
        onIndexChange(settledIdx);
        setIsSettling(false);
      }
    };
  }, [
    applyVisualPositionToDom,
    cards.length,
    gravityEnabled,
    gravityVelocityRef,
    maybeShiftWindowCenter,
    onHapticTick,
    onIndexChange,
    startPhysics,
    stopPhysics,
    wrapIndex,
  ]);

  const measurePxPerCard = useCallback(() => {
    const stageH = stageRef.current?.clientHeight ?? 0;
    if (stageH > 60) {
      return Math.max(88, Math.min(132, stageH * 0.72));
    }
    return 112;
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (
        pointerStartXRef.current !== null ||
        (e.button !== 0 && e.pointerType === 'mouse') ||
        !Number.isFinite(e.clientX)
      ) {
        return;
      }
      wasMovingOnPointerDownRef.current =
        rafRef.current !== null || gravityActiveMotionRef.current;
      gravityActiveMotionRef.current = false;
      stopPhysics();
      pendingAutoPlayIdxRef.current = null;
      motionDrivenByUserRef.current = true;

      if (cards.length >= 9) {
        const normalized = ((visualPosRef.current % cards.length) + cards.length) % cards.length;
        visualPosRef.current = normalized;
        applyVisualPositionToDom(normalized);
        maybeShiftWindowCenter(wrapIndex(Math.round(normalized)));
      }

      dragPxPerCardRef.current = measurePxPerCard();
      pointerStartXRef.current = e.clientX;
      activePointerIdRef.current = Number.isFinite(e.pointerId) ? e.pointerId : null;
      capturedPointerRef.current = false;
      dragStartPosRef.current = visualPosRef.current;
      hasDraggedRef.current = false;
      samplesRef.current = [{ x: e.clientX, t: performance.now() }];
      lastHapticSlotRef.current = wrapIndex(Math.round(visualPosRef.current));
      setHasMovedDuringDrag(false);
      setIsDragging(true);
    },
    [
      applyVisualPositionToDom,
      cards.length,
      maybeShiftWindowCenter,
      measurePxPerCard,
      stopPhysics,
      wrapIndex,
    ],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (pointerStartXRef.current === null || !Number.isFinite(e.clientX)) {
        return;
      }
      if (
        activePointerIdRef.current !== null &&
        Number.isFinite(e.pointerId) &&
        e.pointerId !== activePointerIdRef.current
      ) {
        return;
      }
      const now = performance.now();
      const deltaPx = e.clientX - pointerStartXRef.current;
      if (Math.abs(deltaPx) > 5) {
        if (!hasDraggedRef.current) {
          hasDraggedRef.current = true;
          setHasMovedDuringDrag(true);
        }
        // Only capture pointer once a genuine drag begins so normal child button clicks never get swallowed
        if (
          !capturedPointerRef.current &&
          typeof e.currentTarget.setPointerCapture === 'function' &&
          Number.isFinite(e.pointerId)
        ) {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
            capturedPointerRef.current = true;
          } catch {
            // Ignore synthetic events without active pointer id
          }
        }
      }

      samplesRef.current.push({ x: e.clientX, t: now });
      while (samplesRef.current.length > 2 && now - samplesRef.current[0].t > 80) {
        samplesRef.current.shift();
      }

      const pxPerCard = dragPxPerCardRef.current;
      let nextPos = dragStartPosRef.current - deltaPx / pxPerCard;

      // Rubber-band edge resistance when card count doesn't wrap
      if (cards.length < 9 && cards.length > 0) {
        const maxIdx = cards.length - 1;
        if (nextPos < 0) {
          nextPos = nextPos * 0.3;
        } else if (nextPos > maxIdx) {
          nextPos = maxIdx + (nextPos - maxIdx) * 0.3;
        }
      }

      visualPosRef.current = nextPos;
      // Coalesce high-rate touch digitizer events (240-360Hz) cleanly onto the display's 120Hz/144Hz VSync
      if (dragRafRef.current === null) {
        dragRafRef.current = window.requestAnimationFrame(() => {
          dragRafRef.current = null;
          applyVisualPositionToDom(visualPosRef.current);
        });
      }

      if (cards.length > 1) {
        const crossedSlot = wrapIndex(Math.round(nextPos));
        if (crossedSlot !== lastHapticSlotRef.current) {
          lastHapticSlotRef.current = crossedSlot;
          onHapticTick?.();
          maybeShiftWindowCenter(crossedSlot);
        }
      }
    },
    [applyVisualPositionToDom, cards.length, maybeShiftWindowCenter, onHapticTick, wrapIndex],
  );

  const finishDrag = useCallback(
    (endClientX?: number, pointerId?: number) => {
      if (pointerStartXRef.current === null) {
        return;
      }
      if (
        activePointerIdRef.current !== null &&
        typeof pointerId === 'number' &&
        Number.isFinite(pointerId) &&
        pointerId !== activePointerIdRef.current
      ) {
        return;
      }
      const now = performance.now();
      const finalX =
        typeof endClientX === 'number' && Number.isFinite(endClientX)
          ? endClientX
          : samplesRef.current[samplesRef.current.length - 1]?.x ?? pointerStartXRef.current;
      const totalDeltaPx = finalX - pointerStartXRef.current;
      const velocityCardsPerSec = computeReleaseVelocity(
        samplesRef.current,
        now,
        dragPxPerCardRef.current,
      );

      pointerStartXRef.current = null;
      activePointerIdRef.current = null;
      capturedPointerRef.current = false;
      samplesRef.current = [];
      setIsDragging(false);
      setHasMovedDuringDrag(false);

      // Clear drag-suppression flag right after the current click turn so keyboard Enter/Space stays active
      if (resetDragFlagTimerRef.current !== null) {
        window.clearTimeout(resetDragFlagTimerRef.current);
      }
      resetDragFlagTimerRef.current = window.setTimeout(() => {
        resetDragFlagTimerRef.current = null;
        hasDraggedRef.current = false;
        wasMovingOnPointerDownRef.current = false;
      }, 0);

      if (cards.length <= 1) {
        startPhysics(
          {
            targetUnwrapped: 0,
            initialVelocity: 0,
            useCoast: false,
            coastFriction: 3.1,
            handoffSpeed: COAST_HANDOFF_SPEED,
          },
          false,
          false,
        );
        return;
      }

      const dragBaseIndex = Math.round(dragStartPosRef.current);
      const plan = planFlickLanding({
        currentPos: visualPosRef.current,
        dragBaseIndex,
        totalDeltaPx,
        velocityCardsPerSec,
        cardCount: cards.length,
      });

      const wrappedTarget = wrapIndex(plan.targetUnwrapped);
      const changed = wrappedTarget !== safeIndex;

      if (changed) {
        onIndexChange(wrappedTarget);
      }
      startPhysics(plan, changed, true);
    },
    [cards.length, onIndexChange, safeIndex, startPhysics, wrapIndex],
  );

  // Guard against pointer releases occurring outside the stage
  useEffect(() => {
    if (!isDragging) return;
    const onGlobalUp = (e: PointerEvent) => finishDrag(e.clientX, e.pointerId);
    const onGlobalCancel = (e: PointerEvent) => finishDrag(undefined, e.pointerId);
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
        startPhysics(
          {
            targetUnwrapped: visualPosRef.current + stepDelta,
            initialVelocity: stepDelta * 3.8,
            useCoast: false,
            coastFriction: 3.1,
            handoffSpeed: COAST_HANDOFF_SPEED,
          },
          true,
          true,
        );
      }
    },
    [cards.length, onIndexChange, safeIndex, startPhysics, wrapIndex],
  );

  // Generous hysteresis-buffered mounted window: for decks <= 29 cards mounts once and NEVER churns DOM mid-swipe;
  // for large decks shifts only every 5 cards (strictly swapping opacity:0 off-screen slots at ±14).
  const mountedItems = useMemo(() => {
    if (cards.length === 0) return [];
    if (cards.length <= MOUNT_BUFFER_OFFSET * 2 + 1) {
      return cards.map((card, index) => ({
        card,
        index,
        approxOffset: wrapCardOffset(index - windowCenter, cards.length),
      }));
    }
    const seen = new Set<string>();
    const out: Array<{ card: AlbumCard; index: number; approxOffset: number }> = [];
    for (let d = -MOUNT_BUFFER_OFFSET; d <= MOUNT_BUFFER_OFFSET; d += 1) {
      const idx = ((windowCenter + d) % cards.length + cards.length) % cards.length;
      const card = cards[idx];
      if (!card || seen.has(card.id)) continue;
      seen.add(card.id);
      out.push({ card, index: idx, approxOffset: d });
    }
    return out;
  }, [cards, windowCenter]);

  const reflectItems = useMemo(() => {
    if (cards.length <= MOUNT_BUFFER_OFFSET * 2 + 1) {
      return mountedItems;
    }
    return mountedItems.filter(
      (item) => Math.abs(item.approxOffset) <= MAX_REFLECT_OFFSET + WINDOW_SHIFT_THRESHOLD + 1,
    );
  }, [cards.length, mountedItems]);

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

  const isHeroPlaying = currentCardId === activeCard.id && isPlaying;
  const isMoving = hasMovedDuringDrag || isSettling;
  const showPlayControl = !isMoving;

  return (
    <section
      aria-label="3D 唱片舞台"
      className="relative z-10 flex h-full w-full touch-none select-none items-center justify-center overflow-hidden"
      style={{
        isolation: 'isolate',
        contain: 'layout style paint',
        transform: 'translate3d(0, 0, 0)',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishDrag(e.clientX, e.pointerId)}
      onPointerCancel={(e) => finishDrag(undefined, e.pointerId)}
      onWheel={handleWheel}
    >
      {/* Centered stage geometry container (clean cover-only stage; track metadata lives in bottom dock) */}
      <div
        ref={stageRef}
        className="relative w-full"
        style={{
          height: 'var(--card-size)',
          transform: 'translateY(var(--stage-offset-y))',
        }}
      >
        {/* Upper shelf cards (direct-DOM 120Hz/144Hz GPU transforms, zero mid-flick React re-renders) */}
        <div className="relative h-full w-full">
          {mountedItems.map(({ card, index }) => {
            const isHero = index === safeIndex;
            const initialOffset = wrapCardOffset(index - visualPosRef.current, cards.length);
            const initialGeo = getCardGeometry(initialOffset, cards.length);
            const isInteractiveFlank = !isHero && initialGeo.visible;

            return (
              <div
                key={card.id}
                ref={(node) => {
                  if (node) {
                    cardNodeMapRef.current.set(card.id, node);
                  } else {
                    cardNodeMapRef.current.delete(card.id);
                  }
                }}
                role={isInteractiveFlank ? 'button' : undefined}
                aria-hidden={!isInteractiveFlank ? true : undefined}
                tabIndex={isInteractiveFlank ? 0 : -1}
                aria-label={isInteractiveFlank ? `切换到 ${card.title}` : undefined}
                onClick={(e) => {
                  if (hasDraggedRef.current || wasMovingOnPointerDownRef.current) {
                    e.preventDefault();
                    return;
                  }
                  if (isHero) {
                    onPlayCard(card);
                  } else {
                    onIndexChange(index);
                    const stepDelta = wrapCardOffset(index - visualPosRef.current, cards.length);
                    const absStep = Math.abs(stepDelta);
                    const clickVel = Math.sign(stepDelta) * Math.min(12, Math.max(3.2, absStep * 2.6));
                    const useCoast = absStep >= 2;
                    startPhysics(
                      {
                        targetUnwrapped: visualPosRef.current + stepDelta,
                        initialVelocity: useCoast ? clickVel : Math.sign(stepDelta) * 3.2,
                        useCoast,
                        coastFriction: useCoast
                          ? Math.max(2.2, (Math.abs(clickVel) - COAST_HANDOFF_SPEED) / Math.max(0.4, absStep - 0.3))
                          : 3.1,
                        handoffSpeed: COAST_HANDOFF_SPEED,
                      },
                      true,
                      true,
                    );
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
                  marginLeft: 'calc(var(--card-size) * -0.5)',
                  opacity: initialGeo.visible ? initialGeo.opacity : 0,
                  zIndex: initialGeo.zIndex,
                  transform: buildCardTransform(initialGeo, cardSizePxRef.current),
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  boxShadow: '0 18px 36px -10px rgba(0,0,0,0.82)',
                }}
              >
                <CardSurface card={card} isHero={isHero} />
                <div
                  ref={(node) => {
                    if (node) {
                      dimNodeMapRef.current.set(card.id, node);
                    } else {
                      dimNodeMapRef.current.delete(card.id);
                    }
                  }}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-black"
                  style={{ opacity: initialGeo.dim > 0.01 ? initialGeo.dim : 0 }}
                />
                {/* Uniform hairline specular edge glint (constant across slots -> zero mid-flick repaint) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-[inherit]"
                  style={{
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.2)',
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
            if (hasDraggedRef.current || wasMovingOnPointerDownRef.current) {
              e.preventDefault();
              return;
            }
            e.stopPropagation();
            onPlayCard(activeCard);
          }}
          className="group absolute left-1/2 top-0 z-[220] flex -translate-x-1/2 cursor-pointer items-center justify-center rounded-[6px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60"
          style={{
            width: 'var(--card-size)',
            height: 'var(--card-size)',
          }}
        >
          <span
            data-testid="coverflow-play-disc"
            className={[
              'flex h-12 w-12 items-center justify-center rounded-full border border-white/45 bg-black/42 text-white shadow-[0_10px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.36)] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
              showPlayControl
                ? isHeroPlaying
                  ? 'opacity-100 translate-y-0 scale-100 backdrop-blur-md bg-black/48 ring-4 ring-white/12 group-hover:scale-108'
                  : 'opacity-100 translate-y-0 scale-95 backdrop-blur-md group-hover:scale-108 group-hover:bg-black/48'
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

        {/* Glossy obsidian mirror reflection clipped strictly above the bottom dock using a zero-FBO gradient veil */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 overflow-hidden"
          style={{
            top: 'calc(100% + 2px)',
            height: 'min(calc(var(--card-size) * 0.38), max(44px, calc(50vh - var(--card-size) * 0.5 - 64px)))',
            contain: 'layout style paint',
          }}
        >
          <div
            className="relative w-full"
            style={{
              height: 'var(--card-size)',
              transform: 'scaleY(-1) translateZ(0)',
              transformOrigin: 'center top',
              marginTop: 'var(--card-size)',
            }}
          >
            {reflectItems.map(({ card, index }) => {
              const initialOffset = wrapCardOffset(index - visualPosRef.current, cards.length);
              const initialGeo = getCardGeometry(initialOffset, cards.length);
              const reflectVisible =
                initialGeo.visible && Math.abs(initialOffset) <= MAX_REFLECT_OFFSET + 0.45;
              return (
                <div
                  key={`reflect-${card.id}`}
                  ref={(node) => {
                    if (node) {
                      reflectNodeMapRef.current.set(card.id, node);
                    } else {
                      reflectNodeMapRef.current.delete(card.id);
                    }
                  }}
                  className="absolute left-1/2 top-0 overflow-hidden rounded-[6px] bg-[#101116]"
                  style={{
                    width: 'var(--card-size)',
                    height: 'var(--card-size)',
                    marginLeft: 'calc(var(--card-size) * -0.5)',
                    opacity: reflectVisible ? initialGeo.opacity : 0,
                    zIndex: initialGeo.zIndex,
                    transform: buildCardTransform(initialGeo, cardSizePxRef.current),
                    backfaceVisibility: 'hidden',
                    WebkitBackfaceVisibility: 'hidden',
                  }}
                >
                  <CardSurface card={card} isHero={false} />
                  <div
                    ref={(node) => {
                      if (node) {
                        reflectDimNodeMapRef.current.set(card.id, node);
                      } else {
                        reflectDimNodeMapRef.current.delete(card.id);
                      }
                    }}
                    className="absolute inset-0 bg-black"
                    style={{
                      opacity:
                        initialGeo.dim > 0.01 ? Math.min(0.72, initialGeo.dim + 0.08) : 0,
                    }}
                  />
                </div>
              );
            })}
          </div>
          {/* Zero-FBO obsidian floor fade veil (replaces -webkit-mask-image so Android Skia never flickers) */}
          <div className="coverflow-reflection-veil pointer-events-none absolute inset-0 z-[230]" />
        </div>
      </div>
    </section>
  );
}
