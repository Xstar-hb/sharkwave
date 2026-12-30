import { useEffect, useRef, useState } from 'react';
import {
  createSlowFrameTracker,
  isMotionDegraded,
  useMotionDegraded,
  type SlowFrameTracker,
} from './motionDegrade';
import { stepSpring, type SpringConfig, type SpringState } from './springPhysics';

const DEFAULT_REST_DELTA = 0.001;
const DEFAULT_REST_SPEED = 0.01;
const MAX_FRAME_DT_SEC = 0.064;
const FIRST_FRAME_DT_SEC = 1 / 60;

/**
 * RAF-driven interruptible spring value. Retargeting mid-flight keeps the current
 * position and velocity, and the loop parks itself as soon as the spring settles.
 * It snaps immediately under prefers-reduced-motion, when RAF is unavailable, or
 * once sustained slow frames mark the page session motion-degraded (preventing a
 * slow-frame tail from continuing to schedule work).
 */
export function useSpringValue(
  target: number,
  config: SpringConfig,
  reducedMotion = false,
): number {
  const degraded = useMotionDegraded();
  const shouldSnap = reducedMotion || degraded;
  const [value, setValue] = useState(target);
  const stateRef = useRef<SpringState>({ value: target, velocity: 0 });
  const targetRef = useRef(target);
  const configRef = useRef(config);
  const snapRef = useRef(shouldSnap);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const slowFramesRef = useRef<SlowFrameTracker | null>(null);
  if (slowFramesRef.current === null) {
    slowFramesRef.current = createSlowFrameTracker();
  }

  configRef.current = config;
  snapRef.current = shouldSnap;

  useEffect(() => {
    targetRef.current = target;
    const cancelPendingFrame = () => {
      if (
        rafRef.current !== null &&
        typeof window !== 'undefined' &&
        typeof window.cancelAnimationFrame === 'function'
      ) {
        window.cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = null;
    };

    const restDelta = configRef.current.restDelta ?? DEFAULT_REST_DELTA;
    const restSpeed = configRef.current.restSpeed ?? DEFAULT_REST_SPEED;

    if (shouldSnap) {
      cancelPendingFrame();
      lastTsRef.current = null;
      slowFramesRef.current?.reset();
      stateRef.current = { value: target, velocity: 0 };
      setValue(target);
      return;
    }

    const current = stateRef.current;
    if (
      Math.abs(current.value - target) <= restDelta &&
      Math.abs(current.velocity) <= restSpeed
    ) {
      cancelPendingFrame();
      lastTsRef.current = null;
      slowFramesRef.current?.reset();
      if (current.value !== target) {
        stateRef.current = { value: target, velocity: 0 };
        setValue(target);
      }
      return;
    }

    if (
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      stateRef.current = { value: target, velocity: 0 };
      setValue(target);
      return;
    }

    const tick = (timestamp: number) => {
      rafRef.current = null;
      const previous = lastTsRef.current;
      lastTsRef.current = timestamp;
      if (previous !== null) {
        slowFramesRef.current?.record(timestamp - previous);
      }
      if (snapRef.current || isMotionDegraded()) {
        stateRef.current = { value: targetRef.current, velocity: 0 };
        lastTsRef.current = null;
        slowFramesRef.current?.reset();
        setValue(targetRef.current);
        return;
      }
      const dt =
        previous === null
          ? FIRST_FRAME_DT_SEC
          : Math.min(MAX_FRAME_DT_SEC, Math.max(0.001, (timestamp - previous) / 1000));
      const next = stepSpring(stateRef.current, targetRef.current, dt, configRef.current);
      stateRef.current = { value: next.value, velocity: next.velocity };
      if (next.settled) {
        lastTsRef.current = null;
        rafRef.current = null;
        slowFramesRef.current?.reset();
      } else {
        rafRef.current = window.requestAnimationFrame(tick);
      }
      setValue(next.value);
    };

    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(tick);
    }

    return () => {
      cancelPendingFrame();
      // Preserve the last frame timestamp while an animation is in-flight so
      // retargeting keeps measuring real frame cadence across rapid switches.
      if (snapRef.current) {
        lastTsRef.current = null;
      }
    };
  }, [target, config, shouldSnap]);

  useEffect(() => {
    return () => {
      if (
        rafRef.current !== null &&
        typeof window !== 'undefined' &&
        typeof window.cancelAnimationFrame === 'function'
      ) {
        window.cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = null;
      lastTsRef.current = null;
    };
  }, []);

  return value;
}
