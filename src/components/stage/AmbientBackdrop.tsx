import { useMemo } from 'react';

interface AmbientBackdropProps {
  dominantColor: string;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

const DEFAULT_SPOTLIGHT: RgbColor = { r: 106, g: 82, b: 64 };
const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

function parseHexToRestrainedRgb(hex: string): RgbColor {
  if (typeof hex !== 'string') {
    return DEFAULT_SPOTLIGHT;
  }
  const match = HEX_RE.exec(hex.trim());
  if (!match) {
    return DEFAULT_SPOTLIGHT;
  }
  const raw = match[1];
  const full =
    raw.length === 3
      ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`
      : raw;

  // Slightly restrain brightness so bright covers retain the serene obsidian cinema mood
  const scale = 0.72;
  return {
    r: Math.round(Number.parseInt(full.slice(0, 2), 16) * scale),
    g: Math.round(Number.parseInt(full.slice(2, 4), 16) * scale),
    b: Math.round(Number.parseInt(full.slice(4, 6), 16) * scale),
  };
}

export function AmbientBackdrop({ dominantColor }: AmbientBackdropProps) {
  const { spotlightBg, floorGlowBg } = useMemo(() => {
    const { r, g, b } = parseHexToRestrainedRgb(dominantColor);
    const spotlight = `radial-gradient(ellipse 68% 58% at 50% 44%, rgba(${r}, ${g}, ${b}, 0.44) 0%, rgba(${r}, ${g}, ${b}, 0.24) 34%, rgba(${r}, ${g}, ${b}, 0.08) 60%, rgba(5, 5, 7, 0) 82%)`;
    const floorGlow = `radial-gradient(ellipse 52% 24% at 50% var(--shelf-bottom-y), rgba(${r}, ${g}, ${b}, 0.14) 0%, rgba(5, 5, 7, 0) 76%)`;
    return { spotlightBg: spotlight, floorGlowBg: floorGlow };
  }, [dominantColor]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-[#050507]"
    >
      {/* Wide, restrained dome spotlight matching reference-vinyl-coverflow.jpg */}
      <div
        className="absolute inset-0 transition-[background] duration-700 ease-out"
        style={{ background: spotlightBg }}
      />

      {/* Soft glossy obsidian floor separation locked to album shelf plane */}
      <div
        className="absolute inset-x-0 bottom-0"
        style={{
          top: 'calc(var(--shelf-bottom-y) - 24px)',
          background:
            'linear-gradient(180deg, rgba(5,5,7,0) 0%, rgba(3,3,5,0.82) 24px, #020203 100%)',
        }}
      />

      {/* Faint specular bounce light across the floor plane */}
      <div
        className="absolute inset-0 transition-[background] duration-700 ease-out"
        style={{ background: floorGlowBg }}
      />

      {/* Ultra-fine horizon crease right where sleeves rest */}
      <div
        className="absolute inset-x-0 h-px"
        style={{
          top: 'var(--shelf-bottom-y)',
          background:
            'linear-gradient(90deg, transparent 8%, rgba(255,255,255,0.08) 50%, transparent 92%)',
        }}
      />

      {/* Perimeter cinema vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 84% 78% at 50% 48%, transparent 48%, rgba(0,0,0,0.68) 100%)',
        }}
      />
    </div>
  );
}
