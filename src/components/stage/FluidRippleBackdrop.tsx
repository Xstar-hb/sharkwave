import { getOptimizedArtworkUrl } from '../../lib/artworkUrl';

interface FluidRippleBackdropProps {
  dominantColor: string;
  artwork?: string;
}

const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

function hexToRgb(hex: string): { r: number; g: number; b: number } {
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

/**
 * Silk / water-ripple organic flowing backdrop tinted by the active album cover color,
 * using GPU-lightweight 96px thumbnail wash + sculpted caustic ripple folds.
 */
export function FluidRippleBackdrop({ dominantColor, artwork }: FluidRippleBackdropProps) {
  const { r, g, b } = hexToRgb(dominantColor);
  const brightR = Math.min(255, Math.round(r * 1.42 + 34));
  const brightG = Math.min(255, Math.round(g * 1.42 + 34));
  const brightB = Math.min(255, Math.round(b * 1.42 + 34));
  const deepR = Math.max(6, Math.round(r * 0.28));
  const deepG = Math.max(8, Math.round(g * 0.28));
  const deepB = Math.max(12, Math.round(b * 0.28));
  const tinyArtwork = getOptimizedArtworkUrl(artwork, 96);

  return (
    <div
      aria-hidden="true"
      data-testid="fluid-ripple-backdrop"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{
        background: `linear-gradient(140deg, rgb(${deepR}, ${deepG}, ${deepB}) 0%, rgb(${Math.round(r * 0.22)}, ${Math.round(g * 0.24)}, ${Math.round(b * 0.26)}) 52%, #06080b 100%)`,
      }}
    >
      {/* Ultra-lightweight blurred 96px artwork color wash */}
      {tinyArtwork && (
        <img
          src={tinyArtwork}
          alt=""
          draggable={false}
          decoding="async"
          className="fluid-ripple-wave-1 absolute -inset-[14%] h-[128%] w-[128%] object-cover opacity-32 blur-[46px] saturate-[1.35]"
        />
      )}

      {/* Sculpted diagonal silk-water highlight ribbon 1 */}
      <div
        className="fluid-ripple-wave-1 absolute -left-[20%] -top-[24%] h-[132%] w-[112%] rounded-[44%] blur-[52px]"
        style={{
          background: `radial-gradient(ellipse 72% 38% at 28% 34%, rgba(${brightR}, ${brightG}, ${brightB}, 0.62) 0%, rgba(${r}, ${g}, ${b}, 0.22) 44%, transparent 74%)`,
        }}
      />

      {/* Sculpted counter-flowing water shadow & highlight ribbon 2 */}
      <div
        className="fluid-ripple-wave-2 absolute -bottom-[24%] -right-[16%] h-[126%] w-[110%] rounded-[48%] blur-[54px]"
        style={{
          background: `radial-gradient(ellipse 66% 36% at 68% 60%, rgba(${brightR}, ${brightG}, ${brightB}, 0.54) 0%, rgba(0, 0, 0, 0.24) 48%, transparent 76%)`,
        }}
      />

      {/* Distinct concentric liquid-water ripple bands */}
      <div
        className="fluid-ripple-wave-3 absolute -inset-[10%] blur-[22px]"
        style={{
          background: `repeating-radial-gradient(ellipse 56% 32% at 42% 48%, rgba(${brightR}, ${brightG}, ${brightB}, 0.26) 0px, rgba(${brightR}, ${brightG}, ${brightB}, 0.04) 26px, rgba(0, 0, 0, 0.22) 56px, rgba(${brightR}, ${brightG}, ${brightB}, 0.22) 92px)`,
        }}
      />

      {/* Gentle edge vignette to keep typography & vinyl crisp */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 84% 78% at 50% 48%, rgba(6,8,12,0.08) 0%, rgba(4,6,10,0.44) 100%)',
        }}
      />
    </div>
  );
}
