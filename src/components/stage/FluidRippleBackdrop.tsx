import { useEffect, useRef } from 'react';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import {
  hexToRgb,
  renderWaterCausticFrame,
  shiftHueColor,
} from '../../lib/waterCausticRenderer';
import type { StageBackdropStyle } from '../../types/music';

interface FluidRippleBackdropProps {
  dominantColor: string;
  artwork?: string;
  isPlaying?: boolean;
  backdropStyle?: StageBackdropStyle;
}

const CAUSTIC_WIDTH = 240;
const CAUSTIC_HEIGHT = 135;
const CAUSTIC_FRAME_INTERVAL_MS = 1000 / 24;

/**
 * Apple Music-inspired dynamic ambient fluid backdrop & flowing fluid-mist ripple mode:
 * - 'ambient': dual rotating blurred 96px cover meshes + soft harmonic aurora orbs (no mix-blend-screen FBO).
 * - 'ripple': single low-res GPU-upscaled canvas rendering organic billowing album-colored fluid plumes
 *   at ~24fps with zero CSS blur rings, eliminating Android WebView Skia tile clipping & dock flicker.
 */
export function FluidRippleBackdrop({
  dominantColor,
  artwork,
  isPlaying = true,
  backdropStyle = 'ambient',
}: FluidRippleBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const elapsedRef = useRef(0);
  const lastFrameTsRef = useRef<number | null>(null);

  const base = hexToRgb(dominantColor);
  const warmAccent = shiftHueColor(base, 26, 0.14);
  const coolAccent = shiftHueColor(base, -32, 0.06);
  const deepR = Math.max(8, Math.round(base.r * 0.22));
  const deepG = Math.max(10, Math.round(base.g * 0.22));
  const deepB = Math.max(14, Math.round(base.b * 0.26));
  const tinyArtwork = getOptimizedArtworkUrl(artwork, 96);
  const playState: 'running' | 'paused' = isPlaying ? 'running' : 'paused';
  const rippleMode = backdropStyle === 'ripple';

  useEffect(() => {
    if (!rippleMode) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    // Render an immediate static frame on mount, color change, or pause
    renderWaterCausticFrame(ctx, CAUSTIC_WIDTH, CAUSTIC_HEIGHT, elapsedRef.current, dominantColor);

    if (!isPlaying) {
      lastFrameTsRef.current = null;
      return;
    }

    let rafId: number | null = null;
    lastFrameTsRef.current = null;

    const tick = (now: number) => {
      if (lastFrameTsRef.current === null) {
        lastFrameTsRef.current = now;
      }
      const dt = now - lastFrameTsRef.current;
      if (dt >= CAUSTIC_FRAME_INTERVAL_MS) {
        elapsedRef.current += Math.min(dt, 120) / 1000;
        lastFrameTsRef.current = now;
        renderWaterCausticFrame(
          ctx!,
          CAUSTIC_WIDTH,
          CAUSTIC_HEIGHT,
          elapsedRef.current,
          dominantColor,
        );
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [dominantColor, isPlaying, rippleMode]);

  return (
    <div
      aria-hidden="true"
      data-testid="fluid-ripple-backdrop"
      data-backdrop-style={backdropStyle}
      data-motion-state={playState}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{
        contain: 'layout paint',
        background: `radial-gradient(ellipse 110% 95% at 36% 42%, rgb(${Math.round(base.r * 0.32)}, ${Math.round(base.g * 0.3)}, ${Math.round(base.b * 0.34)}) 0%, rgb(${deepR}, ${deepG}, ${deepB}) 58%, #05070a 100%)`,
      }}
    >
      {rippleMode ? (
        <div data-testid="water-ripple-layer" className="absolute inset-0">
          {/* Low-res canvas bilinear-upscaled by GPU -> silky blurred shimmering pool caustics */}
          <canvas
            ref={canvasRef}
            data-testid="water-ripple-canvas"
            width={CAUSTIC_WIDTH}
            height={CAUSTIC_HEIGHT}
            className="h-full w-full object-cover opacity-95"
            style={{
              transform: 'scale(1.06)',
              willChange: 'auto',
            }}
          />
          {/* Subtle depth tint veil keeping typography crisp while preserving vivid flowing plumes */}
          <div
            className="absolute inset-0"
            style={{
              background: `radial-gradient(ellipse 96% 90% at 50% 48%, rgba(${deepR}, ${deepG}, ${deepB}, 0.04) 0%, rgba(4, 6, 10, 0.2) 100%)`,
            }}
          />
        </div>
      ) : (
        <>
          {/* Layer 1: Primary slow clockwise orbiting blurred cover artwork mesh */}
          {tinyArtwork && (
            <img
              src={tinyArtwork}
              alt=""
              draggable={false}
              decoding="async"
              className="fluid-mesh-orbit-a absolute -inset-[28%] h-[156%] w-[156%] object-cover opacity-60 blur-[42px] saturate-[1.8] brightness-[0.86]"
              style={{ animationPlayState: playState }}
            />
          )}

          {/* Layer 2: Counter-rotating luminous cover artwork veil (no mix-blend-screen FBO) */}
          {tinyArtwork && (
            <img
              src={tinyArtwork}
              alt=""
              draggable={false}
              decoding="async"
              className="fluid-mesh-orbit-b absolute -inset-[32%] h-[164%] w-[164%] object-cover opacity-32 blur-[52px] saturate-[1.9] brightness-[0.76]"
              style={{ animationPlayState: playState }}
            />
          )}

          {/* Layer 3: Warm harmonic aurora light orb */}
          <div
            className="fluid-aurora-glide-a absolute -left-[22%] -top-[28%] h-[128%] w-[108%] rounded-[46%]"
            style={{
              animationPlayState: playState,
              background: `radial-gradient(ellipse 64% 46% at 32% 38%, rgba(${warmAccent.r}, ${warmAccent.g}, ${warmAccent.b}, 0.48) 0%, rgba(${base.r}, ${base.g}, ${base.b}, 0.18) 44%, transparent 72%)`,
            }}
          />

          {/* Layer 4: Cool counter-drifting luminous caustic ribbon */}
          <div
            className="fluid-aurora-glide-b absolute -bottom-[26%] -right-[22%] h-[126%] w-[108%] rounded-[48%]"
            style={{
              animationPlayState: playState,
              background: `radial-gradient(ellipse 62% 44% at 68% 62%, rgba(${coolAccent.r}, ${coolAccent.g}, ${coolAccent.b}, 0.42) 0%, rgba(${base.r}, ${base.g}, ${base.b}, 0.15) 46%, transparent 74%)`,
            }}
          />
        </>
      )}

      {/* Soft cinema vignette framing so typography, sleeve art & vinyl stay crisp */}
      <div
        className="absolute inset-0"
        style={{
          background: rippleMode
            ? 'radial-gradient(ellipse 88% 82% at 50% 48%, rgba(4,6,10,0.03) 0%, rgba(4,6,10,0.28) 100%)'
            : 'radial-gradient(ellipse 84% 78% at 50% 48%, rgba(4,6,10,0.08) 0%, rgba(4,6,10,0.5) 100%)',
        }}
      />
    </div>
  );
}
