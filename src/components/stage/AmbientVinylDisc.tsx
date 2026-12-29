import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildVinylSheenGradient,
  paintVinylGrooveDisc,
} from '../../lib/vinylSurfaceRenderer';

interface AmbientVinylDiscProps {
  isPlaying: boolean;
  sheenColor: string;
  isMonochrome: boolean;
  className?: string;
}

const TARGET_DEG_PER_SEC = 15; // calm ~24s per revolution

/**
 * Physical high-craft vinyl disc component for the SharkWave Ambient Lock Screen.
 *
 * Uses a once-painted procedural groove canvas with RAF inertial spin-up / coast-down
 * underneath a stationary anisotropic specular sheen that smoothly crossfades when
 * the album atmosphere changes.
 */
export function AmbientVinylDisc({
  isPlaying,
  sheenColor,
  isMonochrome,
  className = '',
}: AmbientVinylDiscProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rotorRef = useRef<HTMLDivElement | null>(null);
  const angleRef = useRef<number>(0);
  const velocityRef = useRef<number>(isPlaying ? TARGET_DEG_PER_SEC : 0);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);

  // Dual-layer sheen crossfade so color transitions happen smoothly over ~950ms
  const nextSheen = useMemo(
    () => buildVinylSheenGradient(sheenColor, isMonochrome),
    [isMonochrome, sheenColor],
  );
  const [sheenLayers, setSheenLayers] = useState<[string, string]>([nextSheen, nextSheen]);
  const [activeLayer, setActiveLayer] = useState<0 | 1>(0);
  const prevSheenRef = useRef<string>(nextSheen);

  useEffect(() => {
    if (nextSheen === prevSheenRef.current) return;
    prevSheenRef.current = nextSheen;
    setActiveLayer((prev) => {
      const nextIdx: 0 | 1 = prev === 0 ? 1 : 0;
      setSheenLayers((layers) => {
        const copy: [string, string] = [layers[0], layers[1]];
        copy[nextIdx] = nextSheen;
        return copy;
      });
      return nextIdx;
    });
  }, [nextSheen]);

  // Paint physical micro-groove plate once (zero per-frame canvas redraws)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      paintVinylGrooveDisc(canvas, 1024);
    } catch {
      // jsdom or restricted canvas contexts fall back cleanly to radial sheen layers
    }
  }, []);

  // Inertial RAF rotation loop: spins continuously while playing, coasts to stop on pause
  useEffect(() => {
    isPlayingRef.current = isPlaying;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const tick = (ts: number) => {
      const last = lastTsRef.current ?? ts;
      const dt = Math.min(0.064, Math.max(0.001, (ts - last) / 1000));
      lastTsRef.current = ts;

      const target = isPlayingRef.current ? TARGET_DEG_PER_SEC : 0;
      const tau = isPlayingRef.current ? 0.55 : 0.85;
      const alpha = 1 - Math.exp(-dt / tau);
      velocityRef.current += (target - velocityRef.current) * alpha;

      if (!isPlayingRef.current && velocityRef.current < 0.08) {
        velocityRef.current = 0;
        lastTsRef.current = null;
        rafRef.current = null;
        return;
      }

      angleRef.current = (angleRef.current + velocityRef.current * dt) % 360;
      if (rotorRef.current) {
        rotorRef.current.style.transform = `translate3d(0, 0, 0) rotate(${angleRef.current.toFixed(2)}deg)`;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    if (rafRef.current === null && (isPlaying || velocityRef.current > 0.08)) {
      lastTsRef.current = null;
      rafRef.current = window.requestAnimationFrame(tick);
    }

    return () => {
      // Keep running only while unmounted cleanup stops RAF
      if (rafRef.current !== null && !isPlayingRef.current && velocityRef.current < 0.08) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      data-testid="ambient-vinyl-disc"
      data-spinning={isPlaying ? 'true' : 'false'}
      className={['ambient-vinyl-shell pointer-events-none select-none', className].join(' ')}
    >
      {/* Subtle outer rim depth shadow separating vinyl from artwork behind */}
      <div className="ambient-vinyl-shadow absolute inset-0 rounded-full" />

      {/* Rotating procedural micro-groove plate */}
      <div
        ref={rotorRef}
        className="absolute inset-0 rounded-full"
        style={{
          willChange: 'transform',
          transform: `translate3d(0, 0, 0) rotate(${angleRef.current.toFixed(2)}deg)`,
        }}
      >
        <canvas
          ref={canvasRef}
          width={1024}
          height={1024}
          className="h-full w-full rounded-full"
        />
      </div>

      {/* Stationary anisotropic specular fan sheen (2 crossfading album-tinted layers) */}
      <div
        className="ambient-vinyl-sheen absolute inset-0 rounded-full"
        style={{
          backgroundImage: sheenLayers[0],
          opacity: activeLayer === 0 ? 0.92 : 0,
        }}
      />
      <div
        className="ambient-vinyl-sheen absolute inset-0 rounded-full"
        style={{
          backgroundImage: sheenLayers[1],
          opacity: activeLayer === 1 ? 0.92 : 0,
        }}
      />

      {/* Crisp inner matte-black editorial label recess + ultra-fine bevel */}
      <div className="ambient-vinyl-recess absolute inset-0 rounded-full" />

      {/* Subtle fine photographic film grain over grooves */}
      <div className="ambient-vinyl-microgrooves absolute inset-0 rounded-full" />
    </div>
  );
}
