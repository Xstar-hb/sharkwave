import type { StageTab } from '../types/music';
import { hexToRgbTuple } from './albumAtmosphere';

export const TOP_HUD_FALLBACK_COVER_COLOR = '#4a3d34';

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const TAB_HUE_SHIFT: Record<StageTab, number> = {
  albums: 0,
  playlists: 28,
  palette: -30,
  explore: 58,
};

export interface TopHudTabTint {
  rgb: string;
  hex: string;
  hueDeg: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) {
    return { h: 0, s: 0, l };
  }
  const delta = max - min;
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / delta + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / delta + 2;
  } else {
    h = (rn - gn) / delta + 4;
  }
  return { h: h * 60, s, l };
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) {
    [r, g, b] = [c, x, 0];
  } else if (hue < 120) {
    [r, g, b] = [x, c, 0];
  } else if (hue < 180) {
    [r, g, b] = [0, c, x];
  } else if (hue < 240) {
    [r, g, b] = [0, x, c];
  } else if (hue < 300) {
    [r, g, b] = [x, 0, c];
  } else {
    [r, g, b] = [c, 0, x];
  }
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export function normalizeCoverHex(color: string | undefined): string {
  if (typeof color !== 'string') {
    return TOP_HUD_FALLBACK_COVER_COLOR;
  }
  const trimmed = color.trim();
  if (!HEX_RE.test(trimmed)) {
    return TOP_HUD_FALLBACK_COVER_COLOR;
  }
  const digits = trimmed.slice(1);
  const full =
    digits.length === 3
      ? digits
          .split('')
          .map((char) => char + char)
          .join('')
      : digits;
  return `#${full.toUpperCase()}`;
}

/**
 * Derives a local top-bar glass tint from the current cover color. Each category
 * rotates the cover hue slightly so the moving indicator changes color with the
 * selection while remaining visibly tied to the cover.
 */
export function buildTopHudTabTint(
  coverColor: string | undefined,
  tab: StageTab,
): TopHudTabTint {
  const normalized = normalizeCoverHex(coverColor);
  const [r, g, b] = hexToRgbTuple(normalized);
  const hsl = rgbToHsl(r, g, b);
  const shiftedHue = hsl.h + (TAB_HUE_SHIFT[tab] ?? 0);
  const saturation = hsl.s < 0.1 ? 0.12 : clamp(hsl.s, 0.24, 0.7);
  const lightness = clamp(hsl.l, 0.5, 0.66);
  const [outR, outG, outB] = hslToRgb(shiftedHue, saturation, lightness).map((value) =>
    Math.max(0, Math.min(255, Math.round(value))),
  );
  const toHex = (value: number) => value.toString(16).padStart(2, '0');
  return {
    rgb: `${outR}, ${outG}, ${outB}`,
    hex: `#${toHex(outR)}${toHex(outG)}${toHex(outB)}`.toUpperCase(),
    hueDeg: ((shiftedHue % 360) + 360) % 360,
  };
}
