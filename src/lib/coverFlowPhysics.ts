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

export const GRAVITY_STOP_DEG = 8.0;
export const GRAVITY_START_DEG = 10.5;
export const GRAVITY_DEADZONE_DEG = 8.5;
export const GRAVITY_MAX_SPEED_CARDS_PER_SEC = 14;

/**
 * Maps relative gravity tilt angle (degrees from calibrated zero-point) to a continuous
 * non-linear CoverFlow glide speed in cards/sec with start/stop hysteresis:
 * - Start moving beyond ±10.5°; once moving, keep gliding until returning within ±8.0°
 * - Speed smoothly ramps from ~0.55 cards/sec up to 14 cards/sec without sudden jumps
 */
export function computeGravityVelocity(
  relativeTiltDeg: number,
  currentlyMoving = false,
): number {
  if (!Number.isFinite(relativeTiltDeg)) {
    return 0;
  }
  const absDeg = Math.abs(relativeTiltDeg);
  const threshold = currentlyMoving ? GRAVITY_STOP_DEG : GRAVITY_START_DEG;
  if (absDeg <= threshold) {
    return 0;
  }
  const sign = relativeTiltDeg > 0 ? 1 : -1;
  const active = Math.min(48, absDeg - GRAVITY_STOP_DEG);
  let speed: number;
  if (active <= 12) {
    // 8°..20° -> 0.55 .. 2.5 cards/sec
    const t = active / 12;
    speed = 0.55 + t * t * 1.95;
  } else if (active <= 27) {
    // 20°..35° -> 2.5 .. 7.0 cards/sec
    const t = (active - 12) / 15;
    speed = 2.5 + t * 4.5;
  } else {
    // 35°..56° -> 7.0 .. 14.0 cards/sec
    const t = Math.min(1, (active - 27) / 21);
    speed = 7.0 + t * (GRAVITY_MAX_SPEED_CARDS_PER_SEC - 7.0);
  }
  return sign * Math.min(GRAVITY_MAX_SPEED_CARDS_PER_SEC, speed);
}

export interface GravityCalibrator {
  reset: () => void;
  update: (rawTiltDeg: number) => number;
  isCalibrating: () => boolean;
  getBaseline: () => number | null;
}

const CALIBRATION_SKIP_SAMPLES = 2;
const CALIBRATION_WINDOW_SAMPLES = 10;
const CALIBRATION_MAX_SPREAD_DEG = 6.5;
const CALIBRATION_MAX_WAIT_SAMPLES = 26;
const SUSTAIN_START_SAMPLES = 2;
const BASELINE_MAX_ABS_DEG = 85;
const STATIONARY_DRIFT_ALPHA = 0.0018;

/**
 * Multi-sample baseline tracker for continuous gravity tilt browsing:
 * - Skips 2 initial tap-shake samples, then collects 10 calm samples (spread <= 6.5°) across [-85°, +85°]
 * - Requires 2 consecutive sustained samples beyond ±10.5° before starting motion (hand-tremor rejection)
 * - Uses 10.5° start / 8.0° stop hysteresis to eliminate unintentional drift
 * - Slowly adapts baseline during stationary micro-posture changes (< 7.5° offset)
 */
export function createGravityCalibrator(): GravityCalibrator {
  let skipRemaining = CALIBRATION_SKIP_SAMPLES;
  let calibWindow: number[] = [];
  let totalCalibSeen = 0;
  let baseline: number | null = null;
  let moving = false;
  let pendingStartStreak = 0;
  let pendingStartDir = 0;

  return {
    reset() {
      skipRemaining = CALIBRATION_SKIP_SAMPLES;
      calibWindow = [];
      totalCalibSeen = 0;
      baseline = null;
      moving = false;
      pendingStartStreak = 0;
      pendingStartDir = 0;
    },
    update(rawTiltDeg: number) {
      if (!Number.isFinite(rawTiltDeg)) {
        moving = false;
        pendingStartStreak = 0;
        return 0;
      }
      const clamped = Math.max(
        -BASELINE_MAX_ABS_DEG,
        Math.min(BASELINE_MAX_ABS_DEG, rawTiltDeg),
      );
      if (baseline === null) {
        if (skipRemaining > 0) {
          skipRemaining -= 1;
          return 0;
        }
        totalCalibSeen += 1;
        calibWindow.push(clamped);
        if (calibWindow.length > CALIBRATION_WINDOW_SAMPLES) {
          calibWindow.shift();
        }
        if (calibWindow.length >= CALIBRATION_WINDOW_SAMPLES) {
          let minVal = calibWindow[0];
          let maxVal = calibWindow[0];
          let sum = 0;
          for (const v of calibWindow) {
            if (v < minVal) minVal = v;
            if (v > maxVal) maxVal = v;
            sum += v;
          }
          if (
            maxVal - minVal <= CALIBRATION_MAX_SPREAD_DEG ||
            totalCalibSeen >= CALIBRATION_MAX_WAIT_SAMPLES
          ) {
            baseline = sum / calibWindow.length;
          }
        }
        return 0;
      }

      const relDeg = clamped - baseline;
      const candidateVel = computeGravityVelocity(relDeg, moving);

      if (!moving) {
        if (Math.abs(candidateVel) > 0) {
          // Unmistakable deliberate tilt (>= 13.5°) starts immediately; borderline tremor (10.5°..13.5°) requires 2 consecutive samples
          if (Math.abs(relDeg) >= GRAVITY_START_DEG + 3.0) {
            moving = true;
            pendingStartStreak = SUSTAIN_START_SAMPLES;
            pendingStartDir = Math.sign(candidateVel);
            return candidateVel;
          }
          const dir = Math.sign(candidateVel);
          pendingStartStreak = dir === pendingStartDir ? pendingStartStreak + 1 : 1;
          pendingStartDir = dir;
          if (pendingStartStreak >= SUSTAIN_START_SAMPLES) {
            moving = true;
            return candidateVel;
          }
          return 0;
        }
        pendingStartStreak = 0;
        pendingStartDir = 0;
        if (Math.abs(relDeg) < 7.5) {
          baseline += STATIONARY_DRIFT_ALPHA * (clamped - baseline);
        }
        return 0;
      }

      moving = Math.abs(candidateVel) > 0;
      if (!moving) {
        pendingStartStreak = 0;
        pendingStartDir = 0;
      }
      return candidateVel;
    },
    isCalibrating() {
      return baseline === null;
    },
    getBaseline() {
      return baseline;
    },
  };
}
