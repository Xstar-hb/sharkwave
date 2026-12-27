export interface PointerSample {
  x: number;
  t: number;
}

export interface FlickPlan {
  /** Unwrapped target slot index to settle onto */
  targetUnwrapped: number;
  /** Initial velocity in cards/sec (positive = advancing right/next, negative = left/prev) */
  initialVelocity: number;
  /** Whether to run free exponential coasting before handing off to the Apple spring */
  useCoast: boolean;
  /** Calibrated exponential decay rate (1/s) during Phase 1 coasting */
  coastFriction: number;
  /** Velocity threshold (cards/sec) where coasting hands off to the magnetic spring */
  handoffSpeed: number;
}

export const COAST_HANDOFF_SPEED = 2.2;
const DEFAULT_COAST_FRICTION = 3.1;
const MAX_VELOCITY_CARDS_PER_SEC = 30;

/**
 * Computes finger release velocity (in cards/sec) from recent pointer samples.
 * Positive velocity means swiping left (advancing to higher card indices).
 */
export function computeReleaseVelocity(
  samples: PointerSample[],
  now: number,
  pxPerCard: number,
): number {
  if (samples.length < 2 || !Number.isFinite(pxPerCard) || pxPerCard <= 0) {
    return 0;
  }
  const last = samples[samples.length - 1];
  // If user paused finger before lifting (> 85ms idle), treat as zero flick velocity
  if (now - last.t > 85) {
    return 0;
  }

  // Prefer the most recent ~30..80ms window so late acceleration isn't diluted by slow drag start
  let anchor = samples[0];
  for (let i = samples.length - 2; i >= 0; i -= 1) {
    anchor = samples[i];
    if (last.t - anchor.t >= 28) {
      break;
    }
  }

  const elapsedMs = last.t - anchor.t;
  if (elapsedMs < 10) {
    return 0;
  }

  const vxPxPerSec = (last.x - anchor.x) / (elapsedMs / 1000);
  const cardsPerSec = -vxPxPerSec / pxPerCard;
  return Math.max(-MAX_VELOCITY_CARDS_PER_SEC, Math.min(MAX_VELOCITY_CARDS_PER_SEC, cardsPerSec));
}

/**
 * Plans a velocity-proportional landing slot and two-phase coast -> Apple spring parameters.
 * Slow drag advances 0-1 card; medium flick coasts 2-5 cards; fast whip flick coasts 6-14 cards
 * starting at the exact finger speed and decelerating naturally (never constant-speed).
 */
export function planFlickLanding(params: {
  currentPos: number;
  dragBaseIndex: number;
  totalDeltaPx: number;
  velocityCardsPerSec: number;
  cardCount: number;
}): FlickPlan {
  const { currentPos, dragBaseIndex, totalDeltaPx, velocityCardsPerSec, cardCount } = params;
  if (cardCount <= 1) {
    return {
      targetUnwrapped: 0,
      initialVelocity: 0,
      useCoast: false,
      coastFriction: DEFAULT_COAST_FRICTION,
      handoffSpeed: COAST_HANDOFF_SPEED,
    };
  }

  const absVel = Math.abs(velocityCardsPerSec);
  const canWrap = cardCount >= 9;

  // Natural exponential coast travel: D = sign(v) * (|v| - v_h) / lambda + spring tail (~0.24)
  let projected = currentPos;
  if (absVel > COAST_HANDOFF_SPEED) {
    const coastDist = (absVel - COAST_HANDOFF_SPEED) / DEFAULT_COAST_FRICTION + 0.24;
    projected = currentPos + Math.sign(velocityCardsPerSec) * coastDist;
  } else {
    projected = currentPos + velocityCardsPerSec * 0.1;
  }

  // Guarantee at least a 1-card advance on deliberate short horizontal swipe
  // (unless finger reversed direction right before lifting)
  const reversalOpposesDelta =
    velocityCardsPerSec !== 0 && Math.sign(velocityCardsPerSec) === Math.sign(totalDeltaPx);
  if (
    Math.abs(totalDeltaPx) >= 34 &&
    Math.round(projected) === dragBaseIndex &&
    !reversalOpposesDelta
  ) {
    projected = dragBaseIndex + (totalDeltaPx < 0 ? 1 : -1);
  }

  let targetUnwrapped = Math.round(projected);
  if (!canWrap) {
    targetUnwrapped = Math.min(Math.max(0, targetUnwrapped), cardCount - 1);
  } else {
    const maxJump = Math.min(cardCount - 1, 16);
    const deltaJump = targetUnwrapped - dragBaseIndex;
    if (Math.abs(deltaJump) > maxJump) {
      targetUnwrapped = dragBaseIndex + Math.sign(deltaJump) * maxJump;
    }
  }

  const remainingDist = targetUnwrapped - currentPos;
  const movingTowardTarget =
    absVel > COAST_HANDOFF_SPEED + 0.4 &&
    Math.sign(remainingDist) === Math.sign(velocityCardsPerSec) &&
    Math.abs(remainingDist) >= 0.75;

  if (!movingTowardTarget) {
    return {
      targetUnwrapped,
      initialVelocity: Math.max(-5, Math.min(5, velocityCardsPerSec)),
      useCoast: false,
      coastFriction: DEFAULT_COAST_FRICTION,
      handoffSpeed: COAST_HANDOFF_SPEED,
    };
  }

  // Calibrate friction so exponential decay reaches handoffSpeed ~0.26 cards before target,
  // preserving true initial finger speed while landing crisply into the Apple spring rebound.
  const coastSpan = Math.max(0.35, Math.abs(remainingDist) - 0.26);
  const calibratedFriction = Math.max(
    1.8,
    Math.min(7.5, (absVel - COAST_HANDOFF_SPEED) / coastSpan),
  );

  return {
    targetUnwrapped,
    initialVelocity: velocityCardsPerSec,
    useCoast: true,
    coastFriction: calibratedFriction,
    handoffSpeed: COAST_HANDOFF_SPEED,
  };
}
