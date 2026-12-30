import { useSyncExternalStore } from 'react';

/** A frame longer than this (below ~20fps) counts as a sustained slow-frame sample. */
export const SLOW_FRAME_THRESHOLD_MS = 50;
/** Consecutive slow frames required before the page session degrades motion. */
export const SLOW_FRAME_STREAK_LIMIT = 2;

let sessionDegraded = false;
const listeners = new Set<() => void>();

export function isMotionDegraded(): boolean {
  return sessionDegraded;
}

function getServerMotionDegradedSnapshot(): boolean {
  return false;
}

export function markMotionDegraded(): void {
  if (sessionDegraded) return;
  sessionDegraded = true;
  for (const listener of Array.from(listeners)) {
    listener();
  }
}

export interface SlowFrameTracker {
  /** Returns true only when this call completes a consecutive slow-frame streak. */
  record: (deltaMs: number) => boolean;
  reset: () => void;
}

export function createSlowFrameTracker(
  thresholdMs = SLOW_FRAME_THRESHOLD_MS,
  streakLimit = SLOW_FRAME_STREAK_LIMIT,
): SlowFrameTracker {
  let streak = 0;
  return {
    record(deltaMs: number): boolean {
      if (sessionDegraded) return false;
      if (!Number.isFinite(deltaMs) || deltaMs <= 0) return false;
      if (deltaMs >= thresholdMs) {
        streak += 1;
        if (streak >= streakLimit) {
          markMotionDegraded();
          return true;
        }
      } else {
        streak = 0;
      }
      return false;
    },
    reset() {
      streak = 0;
    },
  };
}

export function subscribeMotionDegraded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMotionDegraded(): boolean {
  return useSyncExternalStore(
    subscribeMotionDegraded,
    isMotionDegraded,
    getServerMotionDegradedSnapshot,
  );
}

export function resetMotionDegradeForTests(): void {
  sessionDegraded = false;
  for (const listener of Array.from(listeners)) {
    listener();
  }
}
