import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { watchSpectrum } from '../../audio/spectrumMeter';
import { useForeground } from '../../lib/useMusicGlow';
import { MusicEnvelope } from '../../lib/musicEnvelope';
import { usePrefersReducedMotion } from '../../lib/motionPreference';
import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import {
  createWaterMotion,
  hexToRgb,
  renderWaterCausticFrame,
  shiftHueColor,
} from '../../lib/waterCausticRenderer';
import type { StageBackdropStyle } from '../../types/music';

// Independent of the canvas surface, so a missed compositor tile never
// exposes a different screen underneath the player or album detail.
export function stageBaseColor(color: string) {
  const { r, g, b } = hexToRgb(color);
  return `rgb(${Math.max(8, Math.round(r * .32))}, ${Math.max(10, Math.round(g * .3))}, ${Math.max(14, Math.round(b * .34))})`;
}

interface FluidRippleBackdropProps {
  dominantColor: string;
  artwork?: string;
  isPlaying?: boolean;
  backdropStyle?: StageBackdropStyle;
}

export function FluidRippleBackdrop({
  dominantColor,
  artwork,
  isPlaying = true,
  backdropStyle = 'ambient',
}: FluidRippleBackdropProps) {
  const reduced = usePrefersReducedMotion();
  const visible = useForeground();
  const running = isPlaying && visible && !reduced;
  const tiny = backdropStyle === 'ambient' ? getOptimizedArtworkUrl(artwork, 96) : '';
  const requested = useMemo(() => ({
    id: backdropStyle + ':' + dominantColor + ':' + tiny, backdropStyle, dominantColor, tinyArtwork: tiny,
  }), [backdropStyle, dominantColor, tiny]);
  const [base, setBase] = useState(requested);
  const [incoming, setIncoming] = useState<typeof requested | null>(null);
  const front = useRef<HTMLDivElement>(null);

  // Keep the last fully painted scene beneath the incoming one. Rapid taps coalesce
  // into the latest request while fading, so at most two surfaces exist at once.
  useLayoutEffect(() => {
    if (incoming || requested.id === base.id) return;
    if (reduced || typeof HTMLElement.prototype.animate !== 'function') setBase(requested);
    else setIncoming(requested);
  }, [base, incoming, reduced, requested]);

  useLayoutEffect(() => {
    if (!incoming || !front.current) return;
    const finish = () => {
      setBase(incoming);
      setIncoming(null);
    };
    if (reduced) return finish();
    const fade = front.current.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 320, easing: 'cubic-bezier(.32,.04,.22,1)',
    });
    fade.onfinish = finish;
    return () => {
      fade.onfinish = null;
      fade.cancel();
    };
  }, [incoming, reduced]);

  return (
    <div
      aria-hidden="true"
      data-testid="fluid-ripple-backdrop"
      data-backdrop-style={backdropStyle}
      data-motion-state={running ? 'running' : 'paused'}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ contain: 'layout paint', willChange: 'opacity', backgroundColor: stageBaseColor(dominantColor) }}
    >
      {(incoming ? [base, incoming] : [base]).map(scene => (
        <div
          key={scene.id}
          ref={scene === incoming ? front : undefined}
          className="absolute inset-0"
        >
          <BackdropLayer {...scene} active={!incoming || scene === incoming} running={running} />
        </div>
      ))}
    </div>
  );
}

function BackdropLayer({ dominantColor, tinyArtwork, backdropStyle, running, active }: {
  dominantColor: string;
  tinyArtwork: string;
  backdropStyle: StageBackdropStyle;
  running: boolean;
  active: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const elapsedRef = useRef(0);

  const base = hexToRgb(dominantColor);
  const warmAccent = shiftHueColor(base, 26, 0.14);
  const coolAccent = shiftHueColor(base, -32, 0.06);
  const deepR = Math.max(8, Math.round(base.r * 0.22));
  const deepG = Math.max(10, Math.round(base.g * 0.22));
  const deepB = Math.max(14, Math.round(base.b * 0.26));
  const ambientRef = useRef<HTMLDivElement>(null);
  const playState = running && active ? 'running' : 'paused';
  const rippleMode = backdropStyle !== 'ambient';
  const width = backdropStyle === 'veil' ? 320 : backdropStyle === 'silk' ? 192 : 240;
  const height = width * 9 / 16;

  // Paint before the first composite. Freezing an outgoing canvas must not
  // replace its music-reactive pixels with a newly sampled, unmodulated frame.
  useLayoutEffect(() => {
    if (!active) return;
    const ambient = ambientRef.current;
    let present: ReturnType<typeof createWaterMotion> | undefined;
    if (backdropStyle !== 'ambient') {
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;
      if (!running) {
        if (elapsedRef.current > 0) return;
        renderWaterCausticFrame(ctx, width, height, elapsedRef.current, dominantColor, backdropStyle);
        return;
      }
      present = createWaterMotion(ctx, width, height, elapsedRef.current, dominantColor, backdropStyle);
    }
    if (!running) return;

    const envelope = new MusicEnvelope();
    let stopped = false;
    const stop = watchSpectrum(bands => envelope.sample(bands));
    let previous: number | undefined;
    let rafId: number;
    const tick = (now: number) => {
      if (stopped) return;
      if (previous !== undefined && now > previous) {
        const seconds = Math.min(0.1, (now - previous) / 1000);
        envelope.advance(seconds);
        const { bass, treble } = envelope;
        if (ambient) {
          ambient.style.transform = 'scale(' + (1 + bass * 0.085) + ')';
          ambient.style.opacity = String(0.83 + 0.17 * treble);
        } else if (present) {
          const speed = backdropStyle === 'silk' ? 0.82 + bass * 1.52 : 0.94 + bass * 0.78;
          elapsedRef.current += Math.min(0.1, seconds * speed);
          present(elapsedRef.current, bass, treble);
        }
      }
      previous = now;
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      stopped = true;
      stop();
      window.cancelAnimationFrame(rafId);
    };
  }, [active, dominantColor, running, backdropStyle, width, height]);

  return (
    <div
      className="absolute inset-0 overflow-hidden"
      style={{
        background: `radial-gradient(ellipse 110% 95% at 36% 42%, rgb(${Math.round(base.r * 0.32)}, ${Math.round(base.g * 0.3)}, ${Math.round(base.b * 0.34)}) 0%, rgb(${deepR}, ${deepG}, ${deepB}) 58%, #05070a 100%)`,
      }}
    >
      {rippleMode ? (
        <div data-testid={active ? 'water-ripple-layer' : undefined} className="absolute inset-0">
          {/* Low-res canvas bilinear-upscaled by GPU -> soft silk highlights */}
          <canvas
            ref={canvasRef}
            data-testid={active ? 'water-ripple-canvas' : undefined}
            width={width}
            height={height}
            className="h-full w-full object-cover opacity-95"
            style={{
              transform: 'scale(1.06)',
              willChange: 'auto',
            }}
          />
          {/* Subtle depth tint veil keeping typography crisp while preserving satin highlights */}
          <div
            className="absolute inset-0"
            style={{
              background: `radial-gradient(ellipse 96% 90% at 50% 48%, rgba(${deepR}, ${deepG}, ${deepB}, 0.04) 0%, rgba(4, 6, 10, 0.2) 100%)`,
            }}
          />
        </div>
      ) : (
        <div ref={ambientRef} className="absolute inset-0">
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
        </div>
      )}

      {/* Soft cinema vignette framing so typography, sleeve art & vinyl stay crisp */}
      <div
        className="absolute inset-0"
        style={{
          background: backdropStyle === 'silk'
            ? 'radial-gradient(ellipse 88% 82% at 50% 48%, transparent 44%, rgba(4,6,10,0.14) 100%)'
            : rippleMode
            ? 'radial-gradient(ellipse 88% 82% at 50% 48%, rgba(4,6,10,0.03) 0%, rgba(4,6,10,0.28) 100%)'
            : 'radial-gradient(ellipse 84% 78% at 50% 48%, rgba(4,6,10,0.08) 0%, rgba(4,6,10,0.5) 100%)',
        }}
      />
    </div>
  );
}
