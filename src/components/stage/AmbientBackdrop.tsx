import { useEffect, useState } from 'react';

import { useMusicGlow } from '../../lib/useMusicGlow';

interface AmbientBackdropProps {
  isPlaying?: boolean;
  dominantColor: string;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface GradientLayer {
  color: string;
  spotlightBg: string;
  floorGlowBg: string;
}

const DEFAULT_SPOTLIGHT: RgbColor = { r: 106, g: 82, b: 64 };
const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

function parseHexToVividRgb(hex: string): RgbColor {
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

  const r0 = Number.parseInt(full.slice(0, 2), 16);
  const g0 = Number.parseInt(full.slice(2, 4), 16);
  const b0 = Number.parseInt(full.slice(4, 6), 16);

  // Boost cover color saturation slightly so every album unmistakably tints the stage
  const avg = (r0 + g0 + b0) / 3;
  const boost = 1.18;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return {
    r: clamp(avg + (r0 - avg) * boost),
    g: clamp(avg + (g0 - avg) * boost),
    b: clamp(avg + (b0 - avg) * boost),
  };
}

function buildGradientLayer(dominantColor: string): GradientLayer {
  const { r, g, b } = parseHexToVividRgb(dominantColor);
  return {
    color: dominantColor,
    spotlightBg: `radial-gradient(ellipse 84% 72% at 50% 42%, rgba(${r}, ${g}, ${b}, 0.72) 0%, rgba(${r}, ${g}, ${b}, 0.42) 34%, rgba(${r}, ${g}, ${b}, 0.16) 62%, rgba(5, 5, 7, 0) 88%)`,
    floorGlowBg: `radial-gradient(ellipse 68% 34% at 50% var(--shelf-bottom-y), rgba(${r}, ${g}, ${b}, 0.34) 0%, rgba(${r}, ${g}, ${b}, 0.12) 44%, rgba(5, 5, 7, 0) 80%)`,
  };
}

export function AmbientBackdrop({ dominantColor, isPlaying = false }: AmbientBackdropProps) {
  const glow = useMusicGlow(isPlaying);
  const [layerState, setLayerState] = useState<{
    slots: [GradientLayer, GradientLayer];
    front: 0 | 1;
  }>(() => {
    const initial = buildGradientLayer(dominantColor);
    return { slots: [initial, initial], front: 0 };
  });

  useEffect(() => {
    setLayerState((prev) => {
      if (prev.slots[prev.front].color === dominantColor) {
        return prev;
      }
      const nextFront: 0 | 1 = prev.front === 0 ? 1 : 0;
      const nextLayer = buildGradientLayer(dominantColor);
      const nextSlots: [GradientLayer, GradientLayer] =
        nextFront === 0 ? [nextLayer, prev.slots[1]] : [prev.slots[0], nextLayer];
      return { slots: nextSlots, front: nextFront };
    });
  }, [dominantColor]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-[#050507]"
    >
      <div ref={glow} className="absolute inset-0 motion-safe:transition-[transform,opacity] motion-safe:duration-100">
        {/* Two-layer opacity cross-fade so dominantColor radial spotlight transitions smoothly over 700ms */}
        {layerState.slots.map((layer, slotIdx) => (
          <div
            key={slotIdx}
            data-testid={`ambient-spotlight-layer-${slotIdx}`}
            className="absolute inset-0 transition-opacity duration-700 ease-out"
            style={{
              background: layer.spotlightBg,
              opacity: layerState.front === slotIdx ? 1 : 0,
              transform: 'translate3d(0, 0, 0)',
              willChange: 'opacity',
            }}
          />
        ))}
      </div>

      {/* Soft glossy obsidian floor separation locked to album shelf plane */}
      <div
        className="absolute inset-x-0 bottom-0"
        style={{
          top: 'calc(var(--shelf-bottom-y) - 24px)',
          background:
            'linear-gradient(180deg, rgba(5,5,7,0) 0%, rgba(3,3,5,0.62) 24px, #020203 100%)',
        }}
      />

      {/* Two-layer opacity cross-fade for specular floor bounce light */}
      {layerState.slots.map((layer, slotIdx) => (
        <div
          key={`floor-${slotIdx}`}
          className="absolute inset-0 transition-opacity duration-700 ease-out"
          style={{
            background: layer.floorGlowBg,
            opacity: layerState.front === slotIdx ? 1 : 0,
            transform: 'translate3d(0, 0, 0)',
            willChange: 'opacity',
          }}
        />
      ))}

      {/* Ultra-fine horizon crease right where sleeves rest */}
      <div
        className="absolute inset-x-0 h-px"
        style={{
          top: 'var(--shelf-bottom-y)',
          background:
            'linear-gradient(90deg, transparent 4%, rgba(255,255,255,0.16) 50%, transparent 96%)',
        }}
      />

      {/* Perimeter cinema vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 88% 82% at 50% 48%, transparent 52%, rgba(0,0,0,0.58) 100%)',
        }}
      />
    </div>
  );
}
