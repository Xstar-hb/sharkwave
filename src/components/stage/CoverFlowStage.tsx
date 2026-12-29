import { Disc3, Play } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { warmDeckArtworks } from '../../lib/artworkDeckCache';
import {
  COAST_HANDOFF_SPEED,
  computeReleaseVelocity,
  planFlickLanding,
  type FlickPlan,
  type PointerSample,
} from '../../lib/coverFlowPhysics';
import { syncSingleLeafPool, wrapCardOffset } from '../../lib/coverFlowPoolSync';
import type { AlbumCard } from '../../types/music';
import { CoverFlowDomPool, REFLECT_POOL_SIZE, UPPER_POOL_SIZE } from './CoverFlowDomPool';

export { wrapCardOffset };

interface CoverFlowStageProps {
  cards: AlbumCard[];
  activeIndex: number;
  currentCardId: string | null;
  isPlaying: boolean;
  hidePlayDisc?: boolean;
  gravityEnabled?: boolean;
  gravityVelocityRef?: React.MutableRefObject<number>;
  onIndexChange: (index: number) => void;
  onPlayCard: (card: AlbumCard) => void;
  onAutoPlayCard?: (card: AlbumCard) => void;
  onHapticTick?: (speedCardsPerSec?: number) => void;
  onUserTouchInterrupt?: () => void;
  onOpenSources?: () => void;
}

const UPPER_POOL_RADIUS = Math.floor(UPPER_POOL_SIZE / 2); // 9 -> covers [-9..+9] (19 slots)
const REFLECT_POOL_RADIUS = Math.floor(REFLECT_POOL_SIZE / 2); // 3 -> covers [-3..+3] (7 slots)

export function CoverFlowStage({
  cards,
  activeIndex,
  currentCardId,
  isPlaying,
  hidePlayDisc = false,
  gravityEnabled = false,
  gravityVelocityRef,
  onIndexChange,
  onPlayCard,
  onAutoPlayCard,
  onHapticTick,
  onUserTouchInterrupt,
  onOpenSources,
}: CoverFlowStageProps) {
  const safeIndex =
    cards.length > 0 ? Math.min(Math.max(0, activeIndex), cards.length - 1) : 0;
  const activeCard = cards[safeIndex] ?? null;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const cardSizePxRef = useRef(0);
  const dragRafRef = useRef<number | null>(null);

  // Permanent 19-slot upper + 7-slot reflection DOM refs & pigeonhole allocators
  const upperSlotElsRef = useRef<Array<HTMLImageElement | null>>(
    new Array(UPPER_POOL_SIZE).fill(null),
  );
  const reflectSlotElsRef = useRef<Array<HTMLImageElement | null>>(
    new Array(REFLECT_POOL_SIZE).fill(null),
  );
  const upperSlotToCardRef = useRef<Int32Array>(new Int32Array(UPPER_POOL_SIZE).fill(-1));
  const upperCardToSlotRef = useRef<Map<number, number>>(new Map());
  const upperSlotSrcRef = useRef<string[]>(new Array(UPPER_POOL_SIZE).fill(''));
  const reflectSlotToCardRef = useRef<Int32Array>(new Int32Array(REFLECT_POOL_SIZE).fill(-1));
  const reflectCardToSlotRef = useRef<Map<number, number>>(new Map());
  const reflectSlotSrcRef = useRef<string[]>(new Array(REFLECT_POOL_SIZE).fill(''));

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
  const lastGravitySyncAtRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [hasMovedDuringDrag, setHasMovedDuringDrag] = useState(false);
  const [isSettling, setIsSettling] = useState(false);

  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const safeIndexRef = useRef(safeIndex);
  safeIndexRef.current = safeIndex;
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;
  const onPlayCardRef = useRef(onPlayCard);
  onPlayCardRef.current = onPlayCard;
  const onUserTouchInterruptRef = useRef(onUserTouchInterrupt);
  onUserTouchInterruptRef.current = onUserTouchInterrupt;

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

  const resetPoolBindings = useCallback(() => {
    upperSlotToCardRef.current.fill(-1);
    upperCardToSlotRef.current.clear();
    upperSlotSrcRef.current.fill('');
    reflectSlotToCardRef.current.fill(-1);
    reflectCardToSlotRef.current.clear();
    reflectSlotSrcRef.current.fill('');
    for (let s = 0; s < UPPER_POOL_SIZE; s += 1) {
      const el = upperSlotElsRef.current[s];
      if (el) {
        el.style.visibility = 'hidden';
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      }
    }
    for (let s = 0; s < REFLECT_POOL_SIZE; s += 1) {
      const el = reflectSlotElsRef.current[s];
      if (el) {
        el.style.visibility = 'hidden';
        el.style.opacity = '0';
      }
    }
  }, []);

  // Write direct-DOM 3D CoverFlow transforms onto the fixed single-leaf <img> pool (zero FBO, zero React churn)
  const applyVisualPositionToDom = useCallback((pos: number) => {
    const list = cardsRef.current;
    if (list.length === 0) return;

    const cardSizePx = cardSizePxRef.current;
    const currentSafe = safeIndexRef.current;

    syncSingleLeafPool({
      poolSize: UPPER_POOL_SIZE,
      radius: UPPER_POOL_RADIUS,
      pos,
      safeIndex: currentSafe,
      cards: list,
      cardSizePx,
      isReflection: false,
      slotEls: upperSlotElsRef.current,
      slotToCard: upperSlotToCardRef.current,
      cardToSlot: upperCardToSlotRef.current,
      slotSrcCache: upperSlotSrcRef.current,
    });

    syncSingleLeafPool({
      poolSize: REFLECT_POOL_SIZE,
      radius: REFLECT_POOL_RADIUS,
      pos,
      safeIndex: currentSafe,
      cards: list,
      cardSizePx,
      isReflection: true,
      slotEls: reflectSlotElsRef.current,
      slotToCard: reflectSlotToCardRef.current,
      cardToSlot: reflectCardToSlotRef.current,
      slotSrcCache: reflectSlotSrcRef.current,
    });
  }, []);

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
        const dt = Math.min(0.032, Math.max(0.002, (now - lastFrameAtRef.current) / 1000));
        lastFrameAtRef.current = now;

        if (phase === 'coast') {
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
          onHapticTick?.(Math.abs(velocityRef.current));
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
    [applyVisualPositionToDom, onAutoPlayCard, onHapticTick, stopPhysics, wrapIndex],
  );

  // Gently warm the entire deck's optimized 300px thumbnails in small batches so fast flicks never hit un-decoded images
  const deckKey = `${cards.length}:${cards[0]?.id ?? ''}:${cards[cards.length - 1]?.id ?? ''}`;
  useEffect(() => {
    if (cards.length === 0) return;
    return warmDeckArtworks(
      cards.map((c) => c.artwork),
      safeIndexRef.current,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckKey]);

  // Reset pool bindings & physics ONLY when the card deck actually changes (never on safeIndex changes!)
  const prevDeckKeyRef = useRef(deckKey);
  useLayoutEffect(() => {
    const nextSafe = safeIndexRef.current;
    if (prevDeckKeyRef.current !== deckKey) {
      prevDeckKeyRef.current = deckKey;
      stopPhysics();
      pendingAutoPlayIdxRef.current = null;
      motionDrivenByUserRef.current = false;
      gravityActiveMotionRef.current = false;
      velocityRef.current = 0;
      visualPosRef.current = nextSafe;
      targetPosRef.current = nextSafe;
      prevSettledIndexRef.current = nextSafe;
      lastHapticSlotRef.current = nextSafe;
      setIsSettling(false);
    }
    resetPoolBindings();
    applyVisualPositionToDom(visualPosRef.current);
  }, [applyVisualPositionToDom, cards, deckKey, resetPoolBindings, stopPhysics]);

  // Update flank accessibility attributes when activeIndex changes without resetting/churning DOM slots
  useLayoutEffect(() => {
    applyVisualPositionToDom(visualPosRef.current);
  }, [applyVisualPositionToDom, safeIndex]);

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
          const isLargeExternalJump = cards.length > UPPER_POOL_SIZE && absDelta > 7;

          if (isLargeExternalJump) {
            const approachStart = safeIndex - Math.sign(delta) * 4;
            visualPosRef.current = approachStart;
            lastHapticSlotRef.current = wrapIndex(Math.round(approachStart));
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

  // Continuous high-refresh analog gravity glide driven directly by tilt angle speed (cards/sec)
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
            onHapticTick?.(Math.abs(velocityRef.current));
            if (now - lastGravitySyncAtRef.current >= 240) {
              lastGravitySyncAtRef.current = now;
              prevSettledIndexRef.current = crossed;
              onIndexChange(crossed);
            }
          }
        } else if (gravityActiveMotionRef.current) {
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
      onUserTouchInterruptRef.current?.();
      stopPhysics();
      pendingAutoPlayIdxRef.current = null;
      motionDrivenByUserRef.current = true;

      if (cards.length >= 9) {
        const normalized = ((visualPosRef.current % cards.length) + cards.length) % cards.length;
        visualPosRef.current = normalized;
        applyVisualPositionToDom(normalized);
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
    [applyVisualPositionToDom, cards.length, measurePxPerCard, stopPhysics, wrapIndex],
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

      if (cards.length < 9 && cards.length > 0) {
        const maxIdx = cards.length - 1;
        if (nextPos < 0) {
          nextPos = nextPos * 0.3;
        } else if (nextPos > maxIdx) {
          nextPos = maxIdx + (nextPos - maxIdx) * 0.3;
        }
      }

      visualPosRef.current = nextPos;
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
          const dragSpeed = Math.abs(
            computeReleaseVelocity(samplesRef.current, now, pxPerCard),
          );
          onHapticTick?.(dragSpeed);
        }
      }
    },
    [applyVisualPositionToDom, cards.length, onHapticTick, wrapIndex],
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
      onUserTouchInterruptRef.current?.();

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

  const activateCardAtIndex = useCallback(
    (index: number) => {
      const list = cardsRef.current;
      const card = list[index];
      if (!card) return;
      if (index === safeIndexRef.current) {
        onPlayCardRef.current(card);
        return;
      }
      onIndexChangeRef.current(index);
      const stepDelta = wrapCardOffset(index - visualPosRef.current, list.length);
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
    },
    [startPhysics],
  );

  const handleSlotClick = useCallback(
    (slotIndex: number) => {
      if (hasDraggedRef.current || wasMovingOnPointerDownRef.current) {
        return;
      }
      const cardIdx = upperSlotToCardRef.current[slotIndex];
      if (cardIdx >= 0) {
        activateCardAtIndex(cardIdx);
      }
    },
    [activateCardAtIndex],
  );

  const handleSlotKeyDown = useCallback(
    (slotIndex: number, e: React.KeyboardEvent<HTMLImageElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      const cardIdx = upperSlotToCardRef.current[slotIndex];
      if (cardIdx < 0) return;
      const card = cardsRef.current[cardIdx];
      if (!card) return;
      if (cardIdx === safeIndexRef.current) {
        onPlayCardRef.current(card);
      } else {
        onIndexChangeRef.current(cardIdx);
      }
    },
    [],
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

  const isHeroPlaying = currentCardId === activeCard.id && isPlaying;
  const isMoving = hasMovedDuringDrag || isSettling;
  const showPlayControl = !isMoving && !hidePlayDisc;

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
      <div
        ref={stageRef}
        className="relative w-full"
        style={{
          height: 'var(--card-size)',
          transform: 'translateY(var(--stage-offset-y))',
        }}
      >
        <CoverFlowDomPool
          upperSlotRefs={upperSlotElsRef}
          reflectSlotRefs={reflectSlotElsRef}
          onSlotClick={handleSlotClick}
          onSlotKeyDown={handleSlotKeyDown}
        />

        {/* Independent flat overlay for hero click-to-play (zero offscreen FBO blur) */}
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
              'flex h-12 w-12 items-center justify-center rounded-full border border-white/45 bg-black/62 text-white shadow-[0_10px_28px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.36)] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
              showPlayControl
                ? isHeroPlaying
                  ? 'opacity-100 translate-y-0 scale-100 bg-black/68 ring-4 ring-white/12 group-hover:scale-108'
                  : 'opacity-100 translate-y-0 scale-95 group-hover:scale-108 group-hover:bg-black/68'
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
        </button>
      </div>
    </section>
  );
}
