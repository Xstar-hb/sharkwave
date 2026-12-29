/**
 * Procedural high-craft vinyl surface renderer for SharkWave Ambient Lock Screen.
 *
 * Splits the disc into two layers so the lighting stays realistic while spinning:
 *   1. Groove plate (`paintVinylGrooveDisc`): hundreds of music-modulated micro-grooves,
 *      smooth dead-wax track gaps, outer lip bevel, inner matte-black label recess,
 *      and delicate surface micro-grain. Cached once per canvas size — zero per-frame redraw.
 *   2. Anisotropic specular fan sheen (`paintVinylSheenOverlay`): stationary soft radial
 *      light wedges tinted subtly with the album's secondary atmosphere color.
 */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [168, 174, 182];
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

/** Paints the rotating physical vinyl groove plate onto `canvas`. */
export function paintVinylGrooveDisc(canvas: HTMLCanvasElement, size = 1024): void {
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.492;
  const rand = mulberry32(20261229);

  ctx.clearRect(0, 0, size, size);

  // Base obsidian lacquer disc body
  const baseGrad = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R);
  baseGrad.addColorStop(0, '#040406');
  baseGrad.addColorStop(0.46, '#070709');
  baseGrad.addColorStop(0.51, '#0b0b0e');
  baseGrad.addColorStop(0.75, '#0e0f12');
  baseGrad.addColorStop(0.95, '#09090c');
  baseGrad.addColorStop(1, '#030304');

  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = baseGrad;
  ctx.fill();

  // Subtle track-band definitions (realistic LP quiet gaps between songs)
  const bands = [
    { start: 0.545, end: 0.618 },
    { start: 0.628, end: 0.728 },
    { start: 0.738, end: 0.858 },
    { start: 0.869, end: 0.962 },
  ];

  // Dead-wax run-out area sheen inside first track
  const deadWaxGrad = ctx.createRadialGradient(cx, cy, R * 0.47, cx, cy, R * 0.545);
  deadWaxGrad.addColorStop(0, 'rgba(255,255,255,0.00)');
  deadWaxGrad.addColorStop(0.4, 'rgba(255,255,255,0.025)');
  deadWaxGrad.addColorStop(0.85, 'rgba(255,255,255,0.01)');
  deadWaxGrad.addColorStop(1, 'rgba(255,255,255,0.04)');
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.545, 0, Math.PI * 2);
  ctx.arc(cx, cy, R * 0.47, 0, Math.PI * 2, true);
  ctx.fillStyle = deadWaxGrad;
  ctx.fill();

  // Hundreds of micro-grooves with subtle organic audio-modulation variance
  const pxScale = size / 1024;
  ctx.save();
  for (const band of bands) {
    const rStart = R * band.start;
    const rEnd = R * band.end;
    const step = 1.65 * pxScale;
    let phase = rand() * Math.PI * 2;
    for (let r = rStart; r <= rEnd; r += step) {
      phase += 0.34 + rand() * 0.55;
      const modulation = 0.5 + 0.5 * Math.sin(phase) * (0.45 + rand() * 0.55);
      const isHighlight = rand() > 0.34;
      const alpha = isHighlight
        ? 0.028 + modulation * 0.078
        : 0.14 + modulation * 0.12;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.lineWidth = (0.62 + rand() * 0.55) * pxScale;
      ctx.strokeStyle = isHighlight
        ? `rgba(225, 228, 234, ${alpha.toFixed(3)})`
        : `rgba(0, 0, 0, ${alpha.toFixed(3)})`;
      ctx.stroke();
    }

    // Crisp darker smooth gap separator marking the outer edge of each song band
    ctx.beginPath();
    ctx.arc(cx, cy, rEnd + 1.8 * pxScale, 0, Math.PI * 2);
    ctx.lineWidth = 2.6 * pxScale;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.58)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, rEnd + 3.4 * pxScale, 0, Math.PI * 2);
    ctx.lineWidth = 0.9 * pxScale;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
    ctx.stroke();
  }

  // Subtle concentric micro-scuff arcs that rotate naturally with the disc
  for (let i = 0; i < 42; i += 1) {
    const r = R * (0.51 + rand() * 0.465);
    const a0 = rand() * Math.PI * 2;
    const span = 0.18 + rand() * 0.95;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + span);
    ctx.lineWidth = (0.7 + rand() * 1.1) * pxScale;
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.018 + rand() * 0.045).toFixed(3)})`;
    ctx.stroke();
  }

  // Delicate outer lead-in bevel rim (subtle physical lip without bright white ring)
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.992, 0, Math.PI * 2);
  ctx.lineWidth = 2.4 * pxScale;
  ctx.strokeStyle = 'rgba(218, 222, 230, 0.12)';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.976, 0, Math.PI * 2);
  ctx.lineWidth = 4.2 * pxScale;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.stroke();

  // Inner matte-black editorial zone bezel (transition from dead-wax into clock/player recess)
  const recessGrad = ctx.createRadialGradient(cx, cy, R * 0.36, cx, cy, R * 0.515);
  recessGrad.addColorStop(0, 'rgba(5, 5, 7, 1)');
  recessGrad.addColorStop(0.76, 'rgba(6, 6, 9, 0.96)');
  recessGrad.addColorStop(0.92, 'rgba(9, 9, 12, 0.55)');
  recessGrad.addColorStop(1, 'rgba(9, 9, 12, 0)');
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.515, 0, Math.PI * 2);
  ctx.fillStyle = recessGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.482, 0, Math.PI * 2);
  ctx.lineWidth = 1.1 * pxScale;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
  ctx.stroke();

  // Subtle organic vinyl surface grain dots (keeps material photographic, never plastic)
  for (let i = 0; i < 650; i += 1) {
    const r = R * (0.49 + Math.sqrt(rand()) * 0.49);
    const angle = rand() * Math.PI * 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    const bright = rand() > 0.45;
    ctx.fillStyle = bright
      ? `rgba(255, 255, 255, ${(0.015 + rand() * 0.03).toFixed(3)})`
      : `rgba(0, 0, 0, ${(0.12 + rand() * 0.16).toFixed(3)})`;
    ctx.fillRect(x, y, 1.3 * pxScale, 1.3 * pxScale);
  }
  ctx.restore();
}

/**
 * Generates a stationary anisotropic specular sheen CSS conic-gradient tinted softly
 * by the album's secondary atmosphere color (`sheenHex`). Zero bright rings, zero neon.
 */
export function buildVinylSheenGradient(sheenHex: string, isMonochrome: boolean): string {
  const [r, g, b] = parseHex(sheenHex);
  const tintAlpha = isMonochrome ? 0.34 : 0.38;
  const softAlpha = isMonochrome ? 0.1 : 0.14;
  const highlight = `rgba(${Math.min(255, r + 52)}, ${Math.min(255, g + 52)}, ${Math.min(255, b + 52)}, ${tintAlpha})`;
  const mid = `rgba(${r}, ${g}, ${b}, ${softAlpha})`;
  const dark = 'rgba(0, 0, 0, 0.46)';

  // Three cinema studio-light specular fans matching the reference lighting:
  // upper-right crest (above clock), upper-left crest (merging into artwork), and lower-left balance
  return `conic-gradient(
    from -8deg,
    ${dark} 0deg,
    rgba(255,255,255,0.03) 18deg,
    ${mid} 32deg,
    ${highlight} 44deg,
    rgba(255,255,255,0.62) 52deg,
    ${highlight} 60deg,
    ${mid} 76deg,
    rgba(0,0,0,0.22) 108deg,
    ${dark} 142deg,
    rgba(0,0,0,0.16) 174deg,
    ${mid} 196deg,
    ${highlight} 214deg,
    rgba(255,255,255,0.34) 222deg,
    ${mid} 240deg,
    rgba(0,0,0,0.28) 268deg,
    rgba(0,0,0,0.12) 288deg,
    ${mid} 302deg,
    ${highlight} 314deg,
    rgba(255,255,255,0.48) 322deg,
    ${mid} 336deg,
    rgba(255,255,255,0.04) 348deg,
    ${dark} 360deg
  )`;
}
