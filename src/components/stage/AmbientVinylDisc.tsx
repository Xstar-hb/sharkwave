import { useEffect, useRef, useState } from 'react';
import type { AlbumAtmosphere } from '../../lib/albumAtmosphere';
import {
  paintVinylGrooveDisc,
  paintVinylLightingCanvas,
} from '../../lib/vinylSurfaceRenderer';

interface AmbientVinylDiscProps {
  isPlaying: boolean;
  atmosphere: AlbumAtmosphere;
  className?: string;
}

const TARGET_DEG_PER_SEC = 15; // calm ~24s per revolution

/**
 * Zero-FBO physical vinyl disc for SharkWave Ambient Lock Screen.
 *
 * Uses two pure Canvas 2D layers (zero CSS mix-blend-mode, zero CSS mask-image) so
 * Android WebView never suffers offscreen FBO tile eviction or UI flicker:
 *   1. Dual crossfading stationary lighting canvases infused with the album's hue.
 *   2. Once-painted rotating micro-groove overlay canvas driven by inertial RAF.
 */
export function AmbientVinylDisc({
  isPlaying,
  atmosphere,
  className = '',
}: AmbientVinylDiscProps) {
  const grooveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lightCanvasARef = useRef<HTMLCanvasElement | null>(null);
  const lightCanvasBRef = useRef<HTMLCanvasElement | null>(null);
  const rotorRef = useRef<HTMLDivElement | null>(null);

  const angleRef = useRef<number>(0);
  const velocityRef = useRef<number>(isPlaying ? TARGET_DEG_PER_SEC : 0);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);

  const [activeLightIdx, setActiveLightIdx] = useState<0 | 1>(0);
  const mountedRef = useRef<boolean>(false);
  const paletteKey = `${atmosphere.vinylLacquer}|${atmosphere.sheen}|${atmosphere.accent}|${atmosphere.isMonochrome}`;
  const prevKeyRef = useRef<string>('');

  // Paint physical micro-groove overlay once
  useEffect(() => {
    const canvas = grooveCanvasRef.current;
    if (!canvas) return;
    try {
      paintVinylGrooveDisc(canvas, 896);
    } catch {
      // jsdom canvas stub safe ignore
    }
  }, []);

  // Paint & smoothly crossfade album-tinted vinyl lighting when palette changes
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      prevKeyRef.current = paletteKey;
      try {
        if (lightCanvasARef.current) paintVinylLightingCanvas(lightCanvasARef.current, atmosphere, 896);
        if (lightCanvasBRef.current) paintVinylLightingCanvas(lightCanvasBRef.current, atmosphere, 896);
      } catch {
        // jsdom safe ignore
      }
      return;
    }

    if (paletteKey === prevKeyRef.current) return;
    prevKeyRef.current = paletteKey;

    setActiveLightIdx((prev) => {
      const next: 0 | 1 = prev === 0 ? 1 : 0;
      const targetCanvas = next === 0 ? lightCanvasARef.current : lightCanvasBRef.current;
      try {
        if (targetCanvas) paintVinylLightingCanvas(targetCanvas, atmosphere, 896);
      } catch {
        // jsdom safe ignore
      }
      return next;
    });
  }, [atmosphere, paletteKey]);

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
      data-sheen-color={atmosphere.sheen}
      className={['relative pointer-events-none select-none', className].join(' ')}
      style={{ transform: 'translate3d(0, 0, 0)', backfaceVisibility: 'hidden' }}
    >
      {/* Soft depth shadow behind vinyl disc */}
      <div className="ambient-vinyl-shadow absolute inset-[1.5%] rounded-full" />

      {/* Stationary album-tinted lacquer & anisotropic specular fan canvases */}
      <canvas
        ref={lightCanvasARef}
        width={896}
        height={896}
        className="absolute inset-0 h-full w-full transition-opacity duration-[950ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ opacity: activeLightIdx === 0 ? 1 : 0 }}
      />
      <canvas
        ref={lightCanvasBRef}
        width={896}
        height={896}
        className="absolute inset-0 h-full w-full transition-opacity duration-[950ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ opacity: activeLightIdx === 1 ? 1 : 0 }}
      />

      {/* Rotating physical micro-groove overlay */}
      <div
        ref={rotorRef}
        className="absolute inset-0"
        style={{
          willChange: 'transform',
          backfaceVisibility: 'hidden',
          transform: `translate3d(0, 0, 0) rotate(${angleRef.current.toFixed(2)}deg)`,
        }}
      >
        <canvas
          ref={grooveCanvasRef}
          width={896}
          height={896}
          className="h-full w-full"
        />
      </div>
    </div>
  );
}
