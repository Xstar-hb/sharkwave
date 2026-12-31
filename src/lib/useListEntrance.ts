import { useCallback, useRef } from 'react';
import { claimQueueReveal, getQueueRevealDelayMs, QUEUE_REVEAL_FIRST_SCREEN_ROWS } from './queueReveal';
import { usePrefersReducedMotion } from './motionPreference';
import { useMotionDegraded } from './motionDegrade';

// Callback refs run after the whole list is committed. Empty/loading views never claim a reveal.
export function useListEntrance(viewId: string) {
  const reduced = usePrefersReducedMotion();
  const degraded = useMotionDegraded();
  const running = useRef<Animation[]>([]);
  return useCallback((root: HTMLElement | null) => {
    if (!root) {
      running.current.forEach(animation => animation.cancel());
      running.current = [];
      return;
    }
    // Wait until after StrictMode's mount/unmount replay and the first layout.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || !root.isConnected || !root.children.length ||
          !claimQueueReveal(viewId) || reduced || degraded) return;
      for (const row of Array.from(root.children).slice(0, QUEUE_REVEAL_FIRST_SCREEN_ROWS)) {
        if (typeof row.animate !== 'function') continue;
        running.current.push(row.animate([
          { opacity: 0, translate: '0 12px' },
          { opacity: 1, translate: '0 0' },
        ], { duration: 330, delay: getQueueRevealDelayMs(running.current.length),
          easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
      }
    });
    return () => {
      cancelled = true;
      running.current.forEach(animation => animation.cancel());
      running.current = [];
    };
  }, [viewId, reduced, degraded]);
}
