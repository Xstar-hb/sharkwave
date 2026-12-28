import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import type { StageBackdropStyle } from '../../types/music';

interface FluidRippleBackdropProps {
  dominantColor: string;
  artwork?: string;
  isPlaying?: boolean;
  variant?: StageBackdropStyle;
}

const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function hexToRgb(hex: string): Rgb {
  const m = HEX_RE.exec((hex || '').trim());
  if (!m) return { r: 34, g: 82, b: 88 };
  const raw = m[1];
  const full =
    raw.length === 3 ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}` : raw;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

/** Shift RGB hue smoothly by deltaDeg while boosting luminance & chroma for rich ambient orbs. */
function shiftHueColor({ r, g, b }: Rgb, deltaDeg: number, lightnessBoost = 0.14): Rgb {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  const l = (max + min) / 2;
  let s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }

  h = (h + deltaDeg + 360) % 360;
  s = Math.min(0.88, Math.max(0.32, s * 1.28 + 0.12));
  const boostedL = Math.min(0.68, Math.max(0.28, l + lightnessBoost));

  const c = (1 - Math.abs(2 * boostedL - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = boostedL - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

/**
 * Dual-mode album-color playback backdrop:
 * - 'ambient': counter-rotating blurred cover meshes + breathing harmonic aurora orbs
 * - 'ripple': deep blurred album-tinted water pool with expanding concentric blurred ripples & caustics
 */
export function FluidRippleBackdrop({
  dominantColor,
  artwork,
  isPlaying = true,
  variant = 'ripple',
}: FluidRippleBackdropProps) {
  const base = hexToRgb(dominantColor);
  const warmAccent = shiftHueColor(base, 26, 0.16);
  const coolAccent = shiftHueColor(base, -32, 0.08);
  const deepR = Math.max(8, Math.round(base.r * 0.24));
  const deepG = Math.max(10, Math.round(base.g * 0.24));
  const deepB = Math.max(14, Math.round(base.b * 0.28));
  const tinyArtwork = getOptimizedArtworkUrl(artwork, 96);
  const playState: 'running' | 'paused' = isPlaying ? 'running' : 'paused';

  const rippleRings = [
    { left: '54%', top: '48%', size: '56vmax', delay: '0s', duration: '9.5s', color: warmAccent },
    { left: '54%', top: '48%', size: '56vmax', delay: '-3.2s', duration: '9.5s', color: base },
    { left: '54%', top: '48%', size: '56vmax', delay: '-6.4s', duration: '9.5s', color: coolAccent },
    { left: '34%', top: '38%', size: '48vmax', delay: '-1.4s', duration: '11.5s', color: coolAccent },
    { left: '34%', top: '38%', size: '48vmax', delay: '-5.2s', duration: '11.5s', color: warmAccent },
    { left: '34%', top: '38%', size: '48vmax', delay: '-8.9s', duration: '11.5s', color: base },
  ];

  return (
    <div
      aria-hidden="true"
      data-testid="fluid-ripple-backdrop"
      data-backdrop-variant={variant}
      data-motion-state={playState}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{
        contain: 'strict',
        background: `radial-gradient(ellipse 110% 95% at 36% 42%, rgb(${Math.round(base.r * 0.36)}, ${Math.round(base.g * 0.34)}, ${Math.round(base.b * 0.38)}) 0%, rgb(${deepR}, ${deepG}, ${deepB}) 58%, #05070a 100%)`,
      }}
    >
      {variant === 'ripple' ? (
        <>
          {tinyArtwork && (
            <img
              src={tinyArtwork}
              alt=""
              draggable={false}
              decoding="async"
              className="absolute -inset-[20%] h-[140%] w-[140%] object-cover opacity-38 blur-[36px] saturate-[1.7] brightness-[0.82]"
            />
          )}

          {/* Concentric blurred water ripples tinted by the active album palette */}
          {rippleRings.map((ring, idx) => (
            <div
              key={idx}
              className="water-ripple-ring"
              style={{
                left: ring.left,
                top: ring.top,
                width: ring.size,
                height: ring.size,
                animationDelay: ring.delay,
                animationDuration: ring.duration,
                animationPlayState: playState,
                borderColor: `rgba(${ring.color.r}, ${ring.color.g}, ${ring.color.b}, 0.52)`,
                boxShadow: `0 0 44px rgba(${ring.color.r}, ${ring.color.g}, ${ring.color.b}, 0.28), inset 0 0 36px rgba(${ring.color.r}, ${ring.color.g}, ${ring.color.b}, 0.2)`,
                background: `radial-gradient(circle, transparent 58%, rgba(${ring.color.r}, ${ring.color.g}, ${ring.color.b}, 0.14) 72%, transparent 80%)`,
              }}
            />
          ))}

          {/* Slow caustic water-light veils */}
          <div
            className="water-caustic-wave absolute -inset-[24%] mix-blend-screen"
            style={{
              animationPlayState: playState,
              background: `radial-gradient(ellipse 68% 42% at 32% 48%, rgba(${warmAccent.r}, ${warmAccent.g}, ${warmAccent.b}, 0.36) 0%, transparent 72%)`,
            }}
          />
          <div
            className="water-caustic-wave absolute -inset-[24%] mix-blend-screen"
            style={{
              animationPlayState: playState,
              animationDelay: '-6s',
              animationDirection: 'reverse',
              background: `radial-gradient(ellipse 66% 44% at 70% 56%, rgba(${coolAccent.r}, ${coolAccent.g}, ${coolAccent.b}, 0.34) 0%, transparent 72%)`,
            }}
          />
        </>
      ) : (
        <>
          {tinyArtwork && (
            <img
              src={tinyArtwork}
              alt=""
              draggable={false}
              decoding="async"
              className="fluid-mesh-orbit-a absolute -inset-[28%] h-[156%] w-[156%] object-cover opacity-62 blur-[42px] saturate-[1.85] brightness-[0.88]"
              style={{ animationPlayState: playState }}
            />
          )}

          {tinyArtwork && (
            <img
              src={tinyArtwork}
              alt=""
              draggable={false}
              decoding="async"
              className="fluid-mesh-orbit-b absolute -inset-[32%] h-[164%] w-[164%] object-cover opacity-44 mix-blend-screen blur-[52px] saturate-[2.05] brightness-[0.78]"
              style={{ animationPlayState: playState }}
            />
          )}

          <div
            className="fluid-aurora-glide-a absolute -left-[22%] -top-[28%] h-[128%] w-[108%] rounded-[46%]"
            style={{
              animationPlayState: playState,
              background: `radial-gradient(ellipse 64% 46% at 32% 38%, rgba(${warmAccent.r}, ${warmAccent.g}, ${warmAccent.b}, 0.52) 0%, rgba(${base.r}, ${base.g}, ${base.b}, 0.2) 44%, transparent 72%)`,
            }}
          />

          <div
            className="fluid-aurora-glide-b absolute -bottom-[26%] -right-[22%] h-[126%] w-[108%] rounded-[48%]"
            style={{
              animationPlayState: playState,
              background: `radial-gradient(ellipse 62% 44% at 68% 62%, rgba(${coolAccent.r}, ${coolAccent.g}, ${coolAccent.b}, 0.46) 0%, rgba(${base.r}, ${base.g}, ${base.b}, 0.16) 46%, transparent 74%)`,
            }}
          />
        </>
      )}

      {/* Soft cinema vignette framing so typography, sleeve art & translucent vinyl stay crisp */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 84% 78% at 50% 48%, rgba(4,6,10,0.08) 0%, rgba(4,6,10,0.48) 100%)',
        }}
      />
    </div>
  );
}
