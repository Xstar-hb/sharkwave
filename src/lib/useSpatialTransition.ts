import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

export type SpatialPhase = 'entering' | 'open' | 'exiting';
export type SpatialFallbackCorner = 'tl' | 'bl' | 'tr' | 'br';

interface SpatialMetrics {
  origin: string;
  dx: number;
  dy: number;
}

const IS_TEST_ENV = import.meta.env?.MODE === 'test';
const EXIT_DURATION_MS = IS_TEST_ENV ? 0 : 200;

function defaultMetricsForCorner(corner: SpatialFallbackCorner): SpatialMetrics {
  switch (corner) {
    case 'tl':
      return { origin: '20px -8px', dx: -8, dy: -10 };
    case 'tr':
      return { origin: 'calc(100% - 24px) -8px', dx: 8, dy: -10 };
    case 'bl':
      return { origin: '24px calc(100% + 10px)', dx: -8, dy: 12 };
    case 'br':
    default:
      return { origin: 'calc(100% - 24px) calc(100% + 10px)', dx: 8, dy: 12 };
  }
}

function findVisibleTriggerRect(selector: string): DOMRect | null {
  if (typeof document === 'undefined' || !selector) return null;
  const nodes = document.querySelectorAll(selector);
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const el = nodes[i];
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return rect;
    }
  }
  return null;
}

/**
 * Spatial "from where it came, to where it goes" presence & origin hook.
 * Measures the live trigger button against the floating panel to anchor `transform-origin`
 * and directional offset, playing a soft Apple spring on open and reversing smoothly on close.
 */
export function useSpatialTransition(
  open: boolean,
  anchorSelector: string,
  fallbackCorner: SpatialFallbackCorner,
) {
  const [shouldRender, setShouldRender] = useState(open);
  const [phase, setPhase] = useState<SpatialPhase>(open ? 'open' : 'exiting');
  const [metrics, setMetrics] = useState<SpatialMetrics>(() =>
    defaultMetricsForCorner(fallbackCorner),
  );
  const panelRef = useRef<HTMLElement | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (raf1Ref.current !== null) window.cancelAnimationFrame(raf1Ref.current);
    if (raf2Ref.current !== null) window.cancelAnimationFrame(raf2Ref.current);
    if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);

    if (open) {
      setShouldRender(true);
      setPhase('entering');
      raf1Ref.current = window.requestAnimationFrame(() => {
        raf2Ref.current = window.requestAnimationFrame(() => {
          setPhase('open');
        });
      });
    } else if (shouldRender) {
      setPhase('exiting');
      if (EXIT_DURATION_MS === 0) {
        setShouldRender(false);
        return;
      }
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null;
        setShouldRender(false);
      }, EXIT_DURATION_MS);
    }

    return () => {
      if (raf1Ref.current !== null) window.cancelAnimationFrame(raf1Ref.current);
      if (raf2Ref.current !== null) window.cancelAnimationFrame(raf2Ref.current);
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !shouldRender) return;
    const panelEl = panelRef.current;
    const triggerRect = findVisibleTriggerRect(anchorSelector);
    if (!panelEl || !triggerRect) {
      setMetrics(defaultMetricsForCorner(fallbackCorner));
      return;
    }
    const panelRect = panelEl.getBoundingClientRect();
    if (panelRect.width <= 0 || panelRect.height <= 0) {
      setMetrics(defaultMetricsForCorner(fallbackCorner));
      return;
    }

    const triggerCx = triggerRect.left + triggerRect.width * 0.5;
    const triggerCy = triggerRect.top + triggerRect.height * 0.5;
    const panelCx = panelRect.left + panelRect.width * 0.5;
    const panelCy = panelRect.top + panelRect.height * 0.5;

    const ox = Math.round(triggerCx - panelRect.left);
    const oy = Math.round(triggerCy - panelRect.top);
    const dx = Math.max(-18, Math.min(18, Math.round((triggerCx - panelCx) * 0.06)));
    const dy = Math.max(-18, Math.min(18, Math.round((triggerCy - panelCy) * 0.08)));

    setMetrics({
      origin: `${ox}px ${oy}px`,
      dx,
      dy,
    });
  }, [anchorSelector, fallbackCorner, open, shouldRender]);

  const isVisible = phase === 'open';
  const isExiting = phase === 'exiting';

  const panelStyle: CSSProperties = {
    transformOrigin: metrics.origin,
    opacity: isVisible ? 1 : 0,
    transform: isVisible
      ? 'translate3d(0, 0, 0) scale(1)'
      : `translate3d(${metrics.dx}px, ${metrics.dy}px, 0) scale(0.86)`,
    transition: isExiting
      ? `opacity ${EXIT_DURATION_MS - 20}ms ease-out, transform ${EXIT_DURATION_MS}ms cubic-bezier(0.32, 0, 0.67, 0)`
      : 'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 300ms cubic-bezier(0.24, 1.18, 0.38, 1)',
    willChange: 'transform, opacity',
  };

  const backdropStyle: CSSProperties = {
    opacity: isVisible ? 1 : 0,
    transition: isExiting
      ? `opacity ${EXIT_DURATION_MS - 15}ms ease-out`
      : 'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)',
  };

  return {
    shouldRender,
    phase,
    isExiting,
    panelRef,
    panelStyle,
    backdropStyle,
  };
}
