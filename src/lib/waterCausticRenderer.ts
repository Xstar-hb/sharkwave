export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

export function hexToRgb(hex: string): Rgb {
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

/** Shift RGB hue smoothly by deltaDeg while controlling luminance & chroma. */
export function shiftHueColor({ r, g, b }: Rgb, deltaDeg: number, lightnessBoost = 0.14): Rgb {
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
  s = Math.min(0.84, Math.max(0.28, s * 1.2 + 0.1));
  l = Math.min(0.62, Math.max(0.2, l + lightnessBoost));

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

// Reusable ImageData buffer cache per canvas context size to avoid per-frame allocations
const imageDataCache = new WeakMap<CanvasRenderingContext2D, ImageData>();

/**
 * Fast deterministic integer hash returning [0..1] for smooth 2D value noise.
 */
function hash2D(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Smooth Hermite-interpolated 2D value noise returning [0..1].
 */
function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * 3-octave fractal Brownian motion (FBM) for broad organic fluid-mist plumes.
 */
function fbm3(x: number, y: number): number {
  let value = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < 3; i += 1) {
    value += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.04;
    amp *= 0.49;
  }
  return value;
}

/**
 * Renders slow-moving, billowing, organic album-colored fluid-mist currents (matching Fig 4)
 * directly into a low-res canvas (e.g. 240x135). GPU bilinear upscaling produces soft,
 * un-muddied optical smoothness with zero CSS blur FBO cost on Android WebView.
 */
export function renderWaterCausticFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  timeSec: number,
  dominantColor: string,
): void {
  if (width <= 0 || height <= 0) return;

  let imageData = imageDataCache.get(ctx);
  if (!imageData || imageData.width !== width || imageData.height !== height) {
    imageData = ctx.createImageData(width, height);
    imageDataCache.set(ctx, imageData);
  }
  const data = imageData.data;

  // Slowly drift album hue (±14 deg) for calm organic color breathing
  const hueDrift = Math.sin(timeSec * 0.14) * 14;
  const rawBase = hexToRgb(dominantColor);
  const deepTint = shiftHueColor(rawBase, hueDrift * 0.35, -0.22);
  const fluidMid = shiftHueColor(rawBase, hueDrift, -0.02);
  const mistCrest = shiftHueColor(rawBase, hueDrift * 1.1 + 10, 0.22);

  const deepR = Math.max(8, Math.round(deepTint.r * 0.44));
  const deepG = Math.max(12, Math.round(deepTint.g * 0.48));
  const deepB = Math.max(16, Math.round(deepTint.b * 0.52));

  const midR = Math.min(210, Math.round(fluidMid.r * 0.86));
  const midG = Math.min(218, Math.round(fluidMid.g * 0.9));
  const midB = Math.min(224, Math.round(fluidMid.b * 0.92));

  // Softly luminous mist ribbons tinted by the album (clear organic detail, never glaring)
  const crestR = Math.min(228, Math.round(mistCrest.r * 0.78 + 38));
  const crestG = Math.min(234, Math.round(mistCrest.g * 0.8 + 42));
  const crestB = Math.min(238, Math.round(mistCrest.b * 0.82 + 44));

  const aspect = width / height;
  const invW = 1 / width;
  const invH = 1 / height;
  const t = timeSec * 0.85;

  for (let py = 0; py < height; py += 1) {
    const ny = py * invH;
    const baseY = ny * 2.15;
    const dy = (ny - 0.5) * 1.05;
    const dy2 = dy * dy;

    for (let px = 0; px < width; px += 1) {
      const nx = px * invW;
      const baseX = nx * 2.15 * aspect;

      // 2-level domain-warped FBM creating billowing underwater silk / mist plumes
      const qx = fbm3(baseX + t * 0.07, baseY + t * 0.045);
      const qy = fbm3(baseX + 5.2 - t * 0.055, baseY + 1.3 + t * 0.06);

      const rx = fbm3(baseX + 2.1 * qx + 1.7 + t * 0.045, baseY + 2.1 * qy + 9.2 - t * 0.038);
      const plume = fbm3(baseX + 1.65 * rx - t * 0.03, baseY + 1.65 * qy + t * 0.028);

      // Shape billowing mid-currents and luminous silk crests with soft contrast
      const bodyRaw = Math.max(0, Math.min(1, (plume - 0.22) / 0.62));
      const bodyMix = bodyRaw * bodyRaw * (3 - 2 * bodyRaw);

      const crestSignal = Math.max(0, Math.min(1, (plume * 0.68 + rx * 0.36 - 0.46) / 0.4));
      const crestMix = crestSignal * crestSignal * (3 - 2 * crestSignal) * 0.66;

      // Subtle atmospheric depth framing (keeps flowing plumes vivid across the full frame)
      const dx = (nx - 0.48) * 1.08;
      const vig = Math.max(0.68, Math.min(1.0, 1.06 - (dx * dx + dy2) * 0.34));

      const bFactor = Math.min(1, bodyMix * vig);
      const cFactor = Math.min(0.64, crestMix * vig);

      const rCol = deepR + (midR - deepR) * bFactor;
      const gCol = deepG + (midG - deepG) * bFactor;
      const bCol = deepB + (midB - deepB) * bFactor;

      const idx = (py * width + px) * 4;
      data[idx] = Math.min(255, Math.round(rCol * (1 - cFactor) + crestR * cFactor));
      data[idx + 1] = Math.min(255, Math.round(gCol * (1 - cFactor) + crestG * cFactor));
      data[idx + 2] = Math.min(255, Math.round(bCol * (1 - cFactor) + crestB * cFactor));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imageData, 0, 0);
}
