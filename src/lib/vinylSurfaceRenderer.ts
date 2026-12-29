import { hexToRgbTuple, type AlbumAtmosphere } from './albumAtmosphere';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgba(rgb: [number, number, number], a: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

function brighten(rgb: [number, number, number], add: number): [number, number, number] {
  return [
    Math.min(255, Math.round(rgb[0] + add)),
    Math.min(255, Math.round(rgb[1] + add)),
    Math.min(255, Math.round(rgb[2] + add)),
  ];
}

/**
 * Stationary base lighting canvas for the vinyl disc (zero CSS mix-blend-mode / mask FBOs).
 * Infuses the vinyl lacquer body and 3 anisotropic studio specular fans with the album's
 * extracted color palette so the disc unmistakably echoes the album cover.
 */
export function paintVinylLightingCanvas(
  canvas: HTMLCanvasElement,
  atmosphere: AlbumAtmosphere,
  size = 896,
): void {
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.492;
  const lacquer = hexToRgbTuple(atmosphere.vinylLacquer);
  const sheen = hexToRgbTuple(atmosphere.sheen);
  const secSheen = hexToRgbTuple(atmosphere.secondarySheen || atmosphere.sheen);
  const accent = hexToRgbTuple(atmosphere.accent);
  const crest = atmosphere.isMonochrome ? ([236, 239, 244] as [number, number, number]) : brighten(accent, 34);
  const secCrest = atmosphere.isMonochrome ? crest : brighten(secSheen, 42);

  ctx.clearRect(0, 0, size, size);

  // 1. Softly feathered outer rim + deep dark obsidian-lacquer body subtly undertoned by album hue
  const bodyGrad = ctx.createRadialGradient(cx, cy, R * 0.12, cx, cy, R);
  bodyGrad.addColorStop(0, 'rgba(4, 5, 7, 0.99)');
  bodyGrad.addColorStop(0.5, 'rgba(5, 6, 9, 0.98)');
  bodyGrad.addColorStop(0.56, rgba(lacquer, 0.96));
  bodyGrad.addColorStop(0.78, rgba(brighten(lacquer, 5), 0.96));
  bodyGrad.addColorStop(0.955, rgba(lacquer, 0.92));
  bodyGrad.addColorStop(0.988, 'rgba(5, 6, 8, 0.56)');
  bodyGrad.addColorStop(1, 'rgba(4, 4, 6, 0)');

  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // 2. Anisotropic specular studio fans strongly echoing the album's hue
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.986, 0, Math.PI * 2);
  ctx.arc(cx, cy, R * 0.465, 0, Math.PI * 2, true);
  ctx.clip();

  const conicSupported = typeof ctx.createConicGradient === 'function';
  if (conicSupported) {
    const fan = ctx.createConicGradient(-0.18, cx, cy);
    const darkValley = 'rgba(2, 3, 5, 0.62)';
    const midAlpha = atmosphere.isMonochrome ? 0.12 : 0.19;
    const highAlpha = atmosphere.isMonochrome ? 0.3 : 0.42;
    const crestAlpha = atmosphere.isMonochrome ? 0.48 : 0.58;

    fan.addColorStop(0.0, darkValley);
    fan.addColorStop(0.08, rgba(sheen, midAlpha));
    fan.addColorStop(0.13, rgba(sheen, highAlpha));
    fan.addColorStop(0.155, rgba(crest, crestAlpha));
    fan.addColorStop(0.18, rgba(sheen, highAlpha));
    fan.addColorStop(0.24, rgba(sheen, midAlpha * 0.55));
    fan.addColorStop(0.35, darkValley);
    fan.addColorStop(0.49, 'rgba(3, 4, 6, 0.48)');
    fan.addColorStop(0.55, rgba(secSheen, midAlpha * 0.88));
    fan.addColorStop(0.59, rgba(secSheen, highAlpha * 0.82));
    fan.addColorStop(0.61, rgba(secCrest, crestAlpha * 0.66));
    fan.addColorStop(0.66, rgba(secSheen, midAlpha * 0.62));
    fan.addColorStop(0.75, darkValley);
    fan.addColorStop(0.84, rgba(sheen, midAlpha * 0.92));
    fan.addColorStop(0.885, rgba(sheen, highAlpha * 0.88));
    fan.addColorStop(0.91, rgba(crest, crestAlpha * 0.76));
    fan.addColorStop(0.95, rgba(sheen, midAlpha * 0.55));
    fan.addColorStop(1.0, darkValley);

    ctx.fillStyle = fan;
    ctx.fillRect(0, 0, size, size);
  } else {
    // Fallback for test/older contexts without createConicGradient
    const fallbackGlow = ctx.createRadialGradient(cx * 0.65, cy * 0.55, R * 0.1, cx, cy, R);
    fallbackGlow.addColorStop(0, rgba(sheen, 0.42));
    fallbackGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = fallbackGlow;
    ctx.fillRect(0, 0, size, size);
  }

  // Subtle album-colored rim aura along the left & outer groove arc
  const rimGlow = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, R * 0.985);
  rimGlow.addColorStop(0, rgba(sheen, 0));
  rimGlow.addColorStop(0.6, rgba(sheen, atmosphere.isMonochrome ? 0.03 : 0.08));
  rimGlow.addColorStop(0.9, rgba(accent, atmosphere.isMonochrome ? 0.05 : 0.14));
  rimGlow.addColorStop(1, rgba(sheen, 0));
  ctx.fillStyle = rimGlow;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // 3. Generous inner editorial obsidian recess (houses clock & controls with razor-sharp contrast)
  const recess = ctx.createRadialGradient(cx, cy, R * 0.38, cx, cy, R * 0.575);
  recess.addColorStop(0, 'rgba(4, 5, 7, 0.99)');
  recess.addColorStop(0.72, 'rgba(5, 6, 9, 0.95)');
  recess.addColorStop(0.9, rgba(lacquer, 0.5));
  recess.addColorStop(1, 'rgba(5, 6, 9, 0)');
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.575, 0, Math.PI * 2);
  ctx.fillStyle = recess;
  ctx.fill();

  // Delicate album-tinted inner label ring hairline
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.512, 0, Math.PI * 2);
  ctx.lineWidth = (1.1 * size) / 896;
  ctx.strokeStyle = rgba(accent, atmosphere.isMonochrome ? 0.1 : 0.22);
  ctx.stroke();
}

/**
 * Rotating physical groove overlay canvas (painted ONCE; zero per-frame redraw, zero CSS blend FBO).
 * Transparent in the center recess and outside the outer bevel so spinning it over
 * `paintVinylLightingCanvas` creates realistic moving micro-grooves catching stationary light.
 */
export function paintVinylGrooveDisc(canvas: HTMLCanvasElement, size = 896): void {
  if (canvas.width !== size || canvas.height !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.492;
  const px = size / 896;
  const rand = mulberry32(20261229);

  ctx.clearRect(0, 0, size, size);

  const bands = [
    { start: 0.555, end: 0.632 },
    { start: 0.642, end: 0.738 },
    { start: 0.748, end: 0.862 },
    { start: 0.873, end: 0.964 },
  ];

  for (const band of bands) {
    const rStart = R * band.start;
    const rEnd = R * band.end;
    const step = 1.55 * px;
    let phase = rand() * Math.PI * 2;
    for (let r = rStart; r <= rEnd; r += step) {
      phase += 0.35 + rand() * 0.55;
      const mod = 0.5 + 0.5 * Math.sin(phase) * (0.45 + rand() * 0.55);
      const isRidge = rand() > 0.38;
      const alpha = isRidge ? 0.032 + mod * 0.085 : 0.22 + mod * 0.24;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.lineWidth = (0.65 + rand() * 0.55) * px;
      ctx.strokeStyle = isRidge
        ? `rgba(240, 244, 250, ${alpha.toFixed(3)})`
        : `rgba(0, 0, 0, ${alpha.toFixed(3)})`;
      ctx.stroke();
    }

    // Smooth dark track-gap band between songs
    ctx.beginPath();
    ctx.arc(cx, cy, rEnd + 1.8 * px, 0, Math.PI * 2);
    ctx.lineWidth = 2.6 * px;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.56)';
    ctx.stroke();
  }

  // Organic partial groove arcs that visibly convey gentle rotation
  for (let i = 0; i < 48; i += 1) {
    const r = R * (0.52 + rand() * 0.445);
    const a0 = rand() * Math.PI * 2;
    const span = 0.22 + rand() * 0.9;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + span);
    ctx.lineWidth = (0.75 + rand() * 1.1) * px;
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.025 + rand() * 0.055).toFixed(3)})`;
    ctx.stroke();
  }

  // Subtle physical outer bevel (kept soft so album cloud overlap blends seamlessly)
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.98, 0, Math.PI * 2);
  ctx.lineWidth = 1.6 * px;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.stroke();

  // Fine surface micro-grain
  for (let i = 0; i < 520; i += 1) {
    const r = R * (0.51 + Math.sqrt(rand()) * 0.46);
    const angle = rand() * Math.PI * 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    ctx.fillStyle =
      rand() > 0.45
        ? `rgba(255, 255, 255, ${(0.018 + rand() * 0.032).toFixed(3)})`
        : `rgba(0, 0, 0, ${(0.16 + rand() * 0.18).toFixed(3)})`;
    ctx.fillRect(x, y, 1.3 * px, 1.3 * px);
  }
}

export function buildVinylSheenGradient(sheenHex: string, isMonochrome: boolean): string {
  const rgb = hexToRgbTuple(sheenHex);
  const a = isMonochrome ? 0.34 : 0.48;
  return `conic-gradient(from -8deg, rgba(0,0,0,0.4) 0deg, ${rgba(rgb, a)} 52deg, rgba(0,0,0,0.3) 140deg, ${rgba(rgb, a * 0.85)} 220deg, ${rgba(rgb, a * 0.95)} 320deg, rgba(0,0,0,0.4) 360deg)`;
}
