import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';
import type { StageBackdropStyle } from '../../types/music';

interface FluidRippleBackdropProps {
  dominantColor: string;
  artwork?: string;
  isPlaying?: boolean;
  backdropStyle?: StageBackdropStyle;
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
  let l = (max + min) / 2;
  let s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }

  h = (h + deltaDeg + 360) % 360;
  s = Math.min(0.88, Math.max(0.32, s * 1.28 + 0.12));
  l = Math.min(0.68, Math.max(0.28, l + lightnessBoost));

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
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
 * Apple Music-inspired dynamic ambient fluid backdrop:
 * dual counter-rotating blurred 96px cover meshes + dual harmonic aurora orbs
 * that breathe and swirl smoothly on the compositor thread when playing.
 */
export function FluidRippleBackdrop({
  dominantColor,
  artwork,
  isPlaying = true,
  backdropStyle = 'ambient',
}: FluidRippleBackdropProps) {
  const base = hexToRgb(dominantColor);
  const warmAccent = shiftHueColor(base, 26, 0.16);
  const coolAccent = shiftHueColor(base, -32, 0.08);
  const ringAccent = shiftHueColor(base, 12, 0.24);
  const deepR = Math.max(8, Math.round(base.r * 0.24));
  const deepG = Math.max(10, Math.round(base.g * 0.24));
  const deepB = Math.max(14, Math.round(base.b * 0.28));
  const tinyArtwork = getOptimizedArtworkUrl(artwork, 96);
  const playState: 'running' | 'paused' = isPlaying ? 'running' : 'paused';
  const rippleMode = backdropStyle === 'ripple';

  return (
    <div
      aria-hidden="true"
      data-testid="fluid-ripple-backdrop"
      data-backdrop-style={backdropStyle}
      data-motion-state={playState}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{
        contain: 'strict',
        background: `radial-gradient(ellipse 110% 95% at 36% 42%, rgb(${Math.round(base.r * 0.36)}, ${Math.round(base.g * 0.34)}, ${Math.round(base.b * 0.38)}) 0%, rgb(${deepR}, ${deepG}, ${deepB}) 58%, #05070a 100%)`,
      }}
    >
      {/* Layer 1: Primary slow clockwise orbiting blurred cover artwork mesh */}
      {tinyArtwork && (
        <img
          src={tinyArtwork}
          alt=""
          draggable={false}
          decoding="async"
          className={[
            'fluid-mesh-orbit-a absolute -inset-[28%] h-[156%] w-[156%] object-cover saturate-[1.85] brightness-[0.88]',
            rippleMode ? 'opacity-52 blur-[48px]' : 'opacity-62 blur-[42px]',
          ].join(' ')}
          style={{ animationPlayState: playState }}
        />
      )}

      {/* Layer 2: Counter-rotating luminous cover artwork veil for organic liquid color currents */}
      {tinyArtwork && (
        <img
          src={tinyArtwork}
          alt=""
          draggable={false}
          decoding="async"
          className={[
            'fluid-mesh-orbit-b absolute -inset-[32%] h-[164%] w-[164%] object-cover mix-blend-screen saturate-[2.05] brightness-[0.78]',
            rippleMode ? 'opacity-36 blur-[58px]' : 'opacity-44 blur-[52px]',
          ].join(' ')}
          style={{ animationPlayState: playState }}
        />
      )}

      {rippleMode ? (
        <>
          {/* Album-colored blurred water-ripple caustic glow wash */}
          <div
            data-testid="water-ripple-layer"
            className="water-ripple-caustic absolute inset-0"
            style={{
              animationPlayState: playState,
              background: `radial-gradient(circle at 50% 48%, rgba(${ringAccent.r}, ${ringAccent.g}, ${ringAccent.b}, 0.28) 0%, rgba(${warmAccent.r}, ${warmAccent.g}, ${warmAccent.b}, 0.16) 36%, rgba(${coolAccent.r}, ${coolAccent.g}, ${coolAccent.b}, 0.18) 64%, transparent 88%)`,
            }}
          />

          {/* 5 staggered concentric blurred luminous water-ripple rings */}
          {[
            { delay: '0s', size: 'min(76vw, 76vh)', color: warmAccent, borderAlpha: 0.42 },
            { delay: '-1.7s', size: 'min(84vw, 84vh)', color: ringAccent, borderAlpha: 0.36 },
            { delay: '-3.4s', size: 'min(92vw, 92vh)', color: coolAccent, borderAlpha: 0.34 },
            { delay: '-5.1s', size: 'min(100vw, 100vh)', color: warmAccent, borderAlpha: 0.28 },
            { delay: '-6.8s', size: 'min(108vw, 108vh)', color: ringAccent, borderAlpha: 0.24 },
          ].map((ring, idx) => (
            <div
              key={idx}
              data-testid="water-ripple-ring"
              className="water-ripple-ring"
              style={{
                width: ring.size,
                height: ring.size,
                animationDelay: ring.delay,
                animationPlayState: playState,
                border: `2.5px solid rgba(${ring.color.r}, ${ring.color.g}, ${ring.color.b}, ${ring.borderAlpha})`,
                background: `radial-gradient(circle, transparent 58%, rgba(${ring.color.r}, ${ring.color.g}, ${ring.color.b}, 0.24) 76%, rgba(${base.r}, ${base.g}, ${base.b}, 0.08) 90%, transparent 100%)`,
                boxShadow: `0 0 38px rgba(${ring.color.r}, ${ring.color.g}, ${ring.color.b}, 0.32), inset 0 0 28px rgba(${ring.color.r}, ${ring.color.g}, ${ring.color.b}, 0.2)`,
                filter: 'blur(9px)',
              }}
            />
          ))}
        </>
      ) : (
        <>
          {/* Layer 3: Warm harmonic aurora light orb (soft gradient, zero extra GPU blur FBO) */}
          <div
            className="fluid-aurora-glide-a absolute -left-[22%] -top-[28%] h-[128%] w-[108%] rounded-[46%]"
            style={{
              animationPlayState: playState,
              background: `radial-gradient(ellipse 64% 46% at 32% 38%, rgba(${warmAccent.r}, ${warmAccent.g}, ${warmAccent.b}, 0.52) 0%, rgba(${base.r}, ${base.g}, ${base.b}, 0.2) 44%, transparent 72%)`,
            }}
          />

          {/* Layer 4: Cool counter-drifting luminous caustic ribbon (soft gradient, zero extra GPU blur FBO) */}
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
